import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { parseDatabaseUrl } from "./config";
import { diffInventory, diffSequences, readInventory, readRoles, readSequences, type Inventory, type Sequences } from "./inventory";
import { copyId, copyKeys, expiredCopies, groupCopies, type Copy } from "./retention";
import { withSandbox, type Sandbox } from "./sandbox";
import type { BackupStore } from "./store";

/** O que se sabe da origem no instante da cópia; vai para o bucket ao lado do `.dump`. */
export interface Manifest {
  takenAt: string;
  bytes: number;
  sha256: string;
  /** Papéis citados na cópia, a criar antes de restaurar. */
  roles: string[];
  inventory: Inventory;
  sequences: { before: Sequences; after: Sequences };
}

export interface BackupReport {
  id: string;
  bytes: number;
  tables: number;
  dumpSeconds: number;
  verifySeconds: number;
  removed: string[];
}

/** A cópia existe, mas não restaurou igual à origem. */
export class VerificationError extends Error {}

type Log = (line: string) => void;

const sha256 = (body: Uint8Array) => createHash("sha256").update(body).digest("hex");
const seconds = (since: number) => Math.round((Date.now() - since) / 1000);
/** Diferenças citadas na mensagem de erro; o resto só é contado. */
const DIFFS_SHOWN = 10;

/**
 * Copia o banco e só considera a cópia boa depois de baixá-la do bucket e restaurá-la igual (ADR-0050):
 *
 * 1. `pg_dump` e inventário da origem, no mesmo snapshot, só com leitura;
 * 2. envio do `.dump` e do `.json`;
 * 3. conferência a partir do que está no bucket, e a marca `.verified.json`;
 * 4. só então, a retenção. Rodada que falha não apaga nada.
 */
export async function runBackup(input: { databaseUrl: string; env: string; store: BackupStore; log?: Log; now?: () => Date }): Promise<BackupReport> {
  const { env, store, log = () => {}, now = () => new Date() } = input;
  return withSandbox(async (sandbox) => {
    const started = Date.now();
    const { dump, manifest } = await dumpSource(input.databaseUrl, sandbox, now());
    const id = copyId(new Date(manifest.takenAt));
    const keys = copyKeys(env, id);
    await store.put(keys.dump, dump);
    await store.put(keys.manifest, JSON.stringify(manifest));
    const dumpSeconds = seconds(started);
    log(`copy ${id} uploaded: ${dump.length} bytes in ${dumpSeconds} s`);

    const verifyStarted = Date.now();
    await verifyInSandbox(store, env, id, sandbox);
    const verifySeconds = seconds(verifyStarted);
    await store.put(keys.verified, JSON.stringify({ verifiedAt: now().toISOString() }));
    log(`copy ${id} restored and equal to the source: ${Object.keys(manifest.inventory.tables).length} tables in ${verifySeconds} s`);

    const removed = expiredCopies(await listCopies(store, env), now());
    // O `.dump` sai por último: se a limpeza parar no meio, a próxima rodada ainda encontra a cópia.
    for (const copy of removed) for (const key of [...copy.keys].sort((a, b) => Number(a.endsWith(".dump")) - Number(b.endsWith(".dump")))) await store.delete(key);
    if (removed.length) log(`${removed.length} expired copies removed`);
    return { id, bytes: dump.length, tables: Object.keys(manifest.inventory.tables).length, dumpSeconds, verifySeconds, removed: removed.map((c) => c.id) };
  });
}

/** Confere uma cópia do bucket (sem `id`, a mais nova) sem acessar a origem. */
export async function verifyBackup(input: { env: string; store: BackupStore; id?: string }): Promise<{ id: string; seconds: number }> {
  const id = input.id ?? (await listCopies(input.store, input.env))[0]?.id;
  if (!id) throw new Error(`no copies in ${input.env}/`);
  const started = Date.now();
  await withSandbox((sandbox) => verifyInSandbox(input.store, input.env, id, sandbox));
  return { id, seconds: seconds(started) };
}

export async function listCopies(store: BackupStore, env: string): Promise<Copy[]> {
  return groupCopies(env, await store.list(`${env}/`));
}

/** Baixa o `.dump` e o manifesto e confere o sha256. */
export async function downloadCopy(store: BackupStore, env: string, id: string): Promise<{ dump: Uint8Array; manifest: Manifest }> {
  const keys = copyKeys(env, id);
  const manifest = JSON.parse(Buffer.from(await store.get(keys.manifest)).toString("utf8")) as Manifest;
  const dump = await store.get(keys.dump);
  if (sha256(dump) !== manifest.sha256) throw new VerificationError(`copy ${id}: sha256 does not match the manifest`);
  return { dump, manifest };
}

async function dumpSource(databaseUrl: string, sandbox: Sandbox, takenAt: Date): Promise<{ dump: Uint8Array; manifest: Manifest }> {
  const source = parseDatabaseUrl(databaseUrl);
  const client = postgres({
    host: source.host,
    port: Number(source.port),
    user: source.user,
    password: source.password,
    database: source.database,
    ssl: source.local ? false : "require",
    max: 1,
    connect_timeout: 20,
    connection: { default_transaction_read_only: true },
    onnotice: () => {},
  });
  try {
    const { inventory, roles, before } = await client.begin("isolation level repeatable read read only", async (tx) => {
      const [row] = await tx`select pg_export_snapshot() as snapshot`;
      const before = await readSequences(tx);
      // O pg_dump só importa o snapshot enquanto esta transação está aberta: espera os dois, mesmo com erro.
      const [dumped, read] = await Promise.allSettled([
        sandbox.dump(source, row!.snapshot as string, "source.dump"),
        readInventory(tx).then(async (inventory) => ({ inventory, roles: await readRoles(tx) })),
      ]);
      // Consulta que falha desfaz a transação, e o pg_dump falha por perder o snapshot: a causa vem primeiro.
      if (read.status === "rejected") throw read.reason;
      if (dumped.status === "rejected") throw dumped.reason;
      return { ...read.value, before };
    });
    const after = await readSequences(client);
    if (!inventory.tables["public.destination"]?.rows) throw new Error("source database has no destinations: refusing to treat it as a good copy");
    const dump = await readFile(join(sandbox.dir, "source.dump"));
    return { dump, manifest: { takenAt: takenAt.toISOString(), bytes: dump.length, sha256: sha256(dump), roles, inventory, sequences: { before, after } } };
  } finally {
    await client.end({ timeout: 5 });
  }
}

async function verifyInSandbox(store: BackupStore, env: string, id: string, sandbox: Sandbox): Promise<void> {
  const { dump, manifest } = await downloadCopy(store, env, id);
  await writeFile(join(sandbox.dir, "downloaded.dump"), dump, { mode: 0o600 });
  const restored = await sandbox.restore("downloaded.dump", manifest.roles);
  const { inventory, sequences } = await restored.begin("read only", async (tx) => ({ inventory: await readInventory(tx), sequences: await readSequences(tx) }));
  const diffs = [...diffInventory(manifest.inventory, inventory), ...diffSequences(manifest.sequences.before, manifest.sequences.after, sequences)];
  if (!diffs.length) return;
  const more = diffs.length > DIFFS_SHOWN ? `; and ${diffs.length - DIFFS_SHOWN} more` : "";
  throw new VerificationError(`copy ${id} restored different from the source: ${diffs.slice(0, DIFFS_SHOWN).join("; ")}${more}`);
}
