import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "@qe/db/migrate";
import { VerificationError, listCopies, runBackup, verifyBackup } from "./backup";
import { copyKeys } from "./retention";
import { POSTGRES_IMAGE } from "./sandbox";
import { s3Store, type BackupStore } from "./store";

/**
 * O caminho inteiro em Docker: um Postgres provisionado e migrado como o da produção → `pg_dump` →
 * armazenamento S3 local → restauração conferida. `pnpm --filter @qe/backup test:e2e`; na CI, a
 * Action `backup-test.yml`, só em PR que mexe no backup.
 */
const S3_IMAGE = "versity/versitygw:v1.12.0";
const MINUTE = 60_000;

const suffix = randomBytes(4).toString("hex");
const [db, s3] = [`qe-e2e-db-${suffix}`, `qe-e2e-s3-${suffix}`];
// O pg_dump roda em outro contêiner. No Docker Desktop, ele alcança o 127.0.0.1 da máquina; no Linux, não.
const bind = process.platform === "linux" ? "0.0.0.0" : "127.0.0.1";
const secret = randomBytes(16).toString("hex");
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const portOf = (name: string, port: number) => docker("port", name, `${port}/tcp`).split("\n")[0]!.split(":").pop()!;
async function until(ready: () => Promise<unknown>) {
  for (let i = 0; ; i++) {
    try {
      return await ready();
    } catch (e) {
      if (i > 240) throw e;
      await sleep(500);
    }
  }
}

describe.skipIf(!process.env.BACKUP_E2E)("backup de ponta a ponta", () => {
  const env = "development";
  let admin: postgres.Sql;
  let store: BackupStore;
  let endpoint: string;
  let url: (user: string) => string;

  beforeAll(async () => {
    docker("run", "-d", "--name", db, "--platform", "linux/amd64", "-e", `POSTGRES_PASSWORD=${secret}`, "-p", `${bind}::5432`, POSTGRES_IMAGE);
    docker("run", "-d", "--name", s3, "-p", "127.0.0.1::7070", "--entrypoint", "sh", S3_IMAGE, "-c", `mkdir -p /data/qe-backup-test /tmp/meta && exec versitygw --access test --secret ${secret} --region auto posix --sidecar /tmp/meta /data`);

    await until(async () => docker("exec", db, "pg_isready", "-h", "127.0.0.1"));
    url = (user) => `postgres://${user}:${secret}@localhost:${portOf(db, 5432)}/qe`;
    const root = postgres(url("postgres").replace(/qe$/, "postgres"), { max: 1 });
    await root.unsafe("create database qe template template0");
    await root.end();
    admin = postgres(url("postgres"), { max: 2, onnotice: () => {} });
    await admin.unsafe(readFileSync(fileURLToPath(new URL("../../db/scripts/provision.sql", import.meta.url)), "utf8"));
    await admin.unsafe(`alter role qe_migrate password '${secret}'; alter role qe_backup login password '${secret}'`);
    await runMigrations(url("qe_migrate"));
    await admin.unsafe(`alter role qe_readonly login password '${secret}'`);
    await admin`insert into destination (slug, name) values ('tiradentes', 'Tiradentes')`;
    await admin`insert into ops_alert (key, level, title) select 'k' || i, 'warn', 'ação ' || i from generate_series(1, 500) i`;

    endpoint = `http://127.0.0.1:${portOf(s3, 7070)}`;
    store = s3Store({ endpoint, bucket: "qe-backup-test", accessKeyId: "test", secretAccessKey: secret });
    await until(() => store.list(""));
  }, 5 * MINUTE);

  afterAll(async () => {
    await admin?.end();
    docker("rm", "-f", "-v", db, s3);
  });

  let id: string;

  it("copia como qe_backup, com o banco recebendo escrita, e confere pelo que está no bucket", async () => {
    let writing = true;
    const writer = (async () => {
      for (let i = 0; writing; i++) {
        await admin`insert into ops_alert (key, level, title) values (${`durante-${i}`}, 'warn', 'durante')`;
        await sleep(20);
      }
    })();
    const report = await runBackup({ databaseUrl: url("qe_backup"), env, store }).finally(() => (writing = false));
    await writer;
    id = report.id;
    expect(report.tables).toBeGreaterThan(40);
    expect(await listCopies(store, env)).toMatchObject([{ id, verified: true, bytes: report.bytes }]);
  }, 5 * MINUTE);

  it("sem assinatura, o bucket não entrega a cópia", async () => {
    const res = await fetch(`${endpoint}/qe-backup-test/${copyKeys(env, id).dump}`);
    expect(res.status).toBe(403);
  });

  it("acusa arquivo corrompido e conteúdo diferente da origem", async () => {
    const other = copyKeys(env, "20200101T000000Z");
    const good = copyKeys(env, id);
    const dump = await store.get(good.dump);
    const manifest = JSON.parse(Buffer.from(await store.get(good.manifest)).toString());

    await store.put(other.manifest, JSON.stringify(manifest));
    await store.put(other.dump, dump.slice(0, dump.length - 1));
    await expect(verifyBackup({ env, store, id: "20200101T000000Z" })).rejects.toThrow(/sha256 does not match/);

    manifest.inventory.tables["public.ops_alert"].rows += 1;
    manifest.inventory.structure.push("index | public | perdido");
    await store.put(other.manifest, JSON.stringify(manifest));
    await store.put(other.dump, dump);
    // Em paralelo, a cópia boa, que é a mais nova, continua passando.
    const [failed, newest] = await Promise.allSettled([verifyBackup({ env, store, id: "20200101T000000Z" }), verifyBackup({ env, store })]);
    expect(newest).toMatchObject({ status: "fulfilled", value: { id } });
    const reason = (failed as PromiseRejectedResult).reason;
    expect(reason).toBeInstanceOf(VerificationError);
    expect(reason.message).toMatch(/table public\.ops_alert: row count differs; missing or changed after restore: index \| public \| perdido/);
  }, 5 * MINUTE);

  it("usuário que não lê tudo falha antes de enviar qualquer coisa", async () => {
    const before = await store.list("");
    await expect(runBackup({ databaseUrl: url("qe_readonly"), env, store })).rejects.toThrow(/permission denied/);
    expect(await store.list("")).toEqual(before);
  }, 5 * MINUTE);

  it("qe_backup não grava", async () => {
    const sql = postgres(url("qe_backup"), { max: 1 });
    await expect(sql`delete from ops_alert`).rejects.toThrow(/read-only transaction/);
    await sql`set default_transaction_read_only = off`;
    await expect(sql`delete from ops_alert`).rejects.toThrow(/permission denied/);
    await sql.end();
  });

  it("não deixa contêiner nem arquivo temporário", () => {
    expect(docker("ps", "-a", "--filter", "name=^qe-backup-", "--format", "{{.Names}}")).toBe("");
    expect(readdirSync(tmpdir()).filter((f) => f.startsWith("qe-backup-"))).toEqual([]);
  });
});
