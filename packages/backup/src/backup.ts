import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { parseDatabaseUrl } from "./config";
import { BackupError, inStage, publicMessage } from "./errors";
import { diffInventory, diffSequences, readInventory, readRoles, readSequences, readTableNames, type Inventory, type Sequences } from "./inventory";
import { copyId, copyKeys, copyPrefixes, expiredCopies, groupCopies, type Copy } from "./retention";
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
  cleanup: CleanupReport;
}

/** `failed`: vencidas que continuam no bucket. Não invalida a cópia nova; a próxima rodada tenta de novo. */
export interface CleanupReport {
  removed: string[];
  failed: string[];
  error?: BackupError;
}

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
 * 3. conferência a partir do que está no bucket, e a marca de conferida;
 * 4. só então, a retenção. Rodada que falha antes disso não apaga nada.
 */
export async function runBackup(input: { databaseUrl: string; env: string; store: BackupStore; log?: Log; now?: () => Date }): Promise<BackupReport> {
  const { env, store, log = () => {}, now = () => new Date() } = input;
  return withSandbox(async (sandbox) => {
    const started = Date.now();
    const { dump, manifest } = await dumpSource(input.databaseUrl, sandbox, now());
    const id = copyId(new Date(manifest.takenAt));
    const keys = copyKeys(env, id);
    await inStage("upload", async () => {
      await store.put(keys.dump, dump);
      await store.put(keys.manifest, JSON.stringify(manifest));
    });
    const dumpSeconds = seconds(started);
    log(`copy ${id} uploaded: ${dump.length} bytes in ${dumpSeconds} s`);

    const verifyStarted = Date.now();
    await verifyInSandbox(store, env, id, sandbox);
    await markVerified(store, env, id, now());
    const verifySeconds = seconds(verifyStarted);
    const tables = Object.keys(manifest.inventory.tables).length;
    log(`copy ${id} restored and equal to the source: ${tables} tables in ${verifySeconds} s`);

    return { id, bytes: dump.length, tables, dumpSeconds, verifySeconds, cleanup: await removeExpired(store, env, now()) };
  });
}

/** Confere uma cópia do bucket (sem `id`, a mais nova) sem acessar a origem, e a marca como conferida. */
export async function verifyBackup(input: { env: string; store: BackupStore; id?: string; now?: () => Date }): Promise<{ id: string; seconds: number }> {
  const { env, store, now = () => new Date() } = input;
  const id = input.id ?? (await listCopies(store, env))[0]?.id;
  if (!id) throw new BackupError("download", "there are no copies in the bucket");
  const started = Date.now();
  await withSandbox((sandbox) => verifyInSandbox(store, env, id, sandbox));
  await markVerified(store, env, id, now());
  return { id, seconds: seconds(started) };
}

/** Grava a marca uma vez só: a data que vale é a da primeira conferência. */
export async function markVerified(store: BackupStore, env: string, id: string, now: Date): Promise<void> {
  await inStage("mark as verified", async () => {
    const key = copyKeys(env, id).verified;
    if ((await store.list(key)).length) return;
    await store.put(key, JSON.stringify({ verifiedAt: now.toISOString() }));
  });
}

/** Apaga as vencidas, uma a uma: a que não sai não impede as outras. Nunca lança. */
export async function removeExpired(store: BackupStore, env: string, now: Date): Promise<CleanupReport> {
  const report: CleanupReport = { removed: [], failed: [] };
  let expired: Copy[] = [];
  try {
    expired = expiredCopies(await listCopies(store, env), now);
  } catch (e) {
    report.error = new BackupError("clean up", publicMessage(e));
  }
  for (const copy of expired) {
    try {
      await inStage("clean up", async () => {
        for (const key of copy.keys) await store.delete(key);
      });
      report.removed.push(copy.id);
    } catch (e) {
      report.failed.push(copy.id);
      report.error ??= e as BackupError;
    }
  }
  return report;
}

export async function listCopies(store: BackupStore, env: string): Promise<Copy[]> {
  return inStage("download", async () => groupCopies(env, (await Promise.all(copyPrefixes(env).map((prefix) => store.list(prefix)))).flat()));
}

/** Baixa o `.dump` e o manifesto e confere o sha256. */
export async function downloadCopy(store: BackupStore, env: string, id: string): Promise<{ dump: Uint8Array; manifest: Manifest }> {
  return inStage("download", async () => {
    const keys = copyKeys(env, id);
    const manifest = JSON.parse(Buffer.from(await store.get(keys.manifest)).toString("utf8")) as Manifest;
    const dump = await store.get(keys.dump);
    if (sha256(dump) !== manifest.sha256) throw new BackupError("download", `sha256 of copy ${id} does not match its manifest`);
    return { dump, manifest };
  });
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
    const tables = await inStage("connect to the source", () => readTableNames(client));
    const { inventory, roles, before, after } = await inStage("read the source", async () => {
      const read = await client.begin("isolation level repeatable read read only", async (tx) => {
        const [row] = await tx`select pg_export_snapshot() as snapshot`;
        const before = await readSequences(tx);
        // O pg_dump só importa o snapshot enquanto esta transação está aberta: espera os dois, mesmo com erro.
        const [dumped, read] = await Promise.allSettled([
          sandbox.dump(source, row!.snapshot as string, "source.dump", tables),
          readInventory(tx).then(async (inventory) => ({ inventory, roles: await readRoles(tx) })),
        ]);
        // Consulta que falha desfaz a transação, e o pg_dump falha por perder o snapshot: a causa vem primeiro.
        if (read.status === "rejected") throw read.reason;
        if (dumped.status === "rejected") throw dumped.reason;
        return { ...read.value, before };
      });
      return { ...read, after: await readSequences(client) };
    });
    if (!inventory.tables["public.destination"]?.rows) throw new BackupError("read the source", "the database has no destinations, so this would not be a good copy");
    const dump = await readFile(join(sandbox.dir, "source.dump"));
    return { dump, manifest: { takenAt: takenAt.toISOString(), bytes: dump.length, sha256: sha256(dump), roles, inventory, sequences: { before, after } } };
  } finally {
    await client.end({ timeout: 5 });
  }
}

async function verifyInSandbox(store: BackupStore, env: string, id: string, sandbox: Sandbox): Promise<void> {
  const { dump, manifest } = await downloadCopy(store, env, id);
  await writeFile(join(sandbox.dir, "downloaded.dump"), dump, { mode: 0o600 });
  const restored = await sandbox.restore("downloaded.dump", manifest.roles, Object.keys(manifest.inventory.tables));
  await inStage("compare", async () => {
    const { inventory, sequences } = await restored.begin("read only", async (tx) => ({ inventory: await readInventory(tx), sequences: await readSequences(tx) }));
    const diffs = [...diffInventory(manifest.inventory, inventory), ...diffSequences(manifest.sequences.before, manifest.sequences.after, sequences)];
    if (!diffs.length) return;
    const more = diffs.length > DIFFS_SHOWN ? `; and ${diffs.length - DIFFS_SHOWN} more` : "";
    throw new BackupError("compare", `copy ${id} restored different from the source: ${diffs.slice(0, DIFFS_SHOWN).join("; ")}${more}`);
  });
}
