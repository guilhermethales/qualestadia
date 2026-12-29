import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "@qe/db/migrate";
import { listCopies, runBackup, verifyBackup } from "./backup";
import { BackupError } from "./errors";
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
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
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
    docker("run", "-d", "--name", s3, "-p", "127.0.0.1::7070", "--entrypoint", "sh", S3_IMAGE, "-c", `mkdir -p /data/qe-backup-test /data/qe-backup-linha /data/qe-backup-indice /data/qe-backup-outro /tmp/meta && exec versitygw --access test --secret ${secret} --region auto posix --sidecar /tmp/meta /data`);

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

    // Tabela em que o REVOKE deixa só o dono: a permissão aparece por extenso na origem e vazia na cópia.
    await admin.unsafe("set role qe_migrate; create table public.so_do_dono (id int); revoke all on public.so_do_dono from qe_worker, qe_readonly; reset role");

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
    await expect(verifyBackup({ env, store, id: "20200101T000000Z" })).rejects.toThrow(/sha256 of copy .* does not match/);

    manifest.inventory.tables["public.ops_alert"].rows += 1;
    manifest.inventory.structure["index public.perdido"] = "create index";
    await store.put(other.manifest, JSON.stringify(manifest));
    await store.put(other.dump, dump);
    // Em paralelo, a cópia boa, que é a mais nova, continua passando e recupera a marca de conferida.
    await store.delete(good.verified);
    expect((await listCopies(store, env))[0]).toMatchObject({ id, verified: false });
    const [failed, newest] = await Promise.allSettled([verifyBackup({ env, store, id: "20200101T000000Z" }), verifyBackup({ env, store })]);
    expect(newest).toMatchObject({ status: "fulfilled", value: { id } });
    const reason = (failed as PromiseRejectedResult).reason;
    expect(reason).toBeInstanceOf(BackupError);
    expect(reason.message).toBe("compare: copy 20200101T000000Z restored different from the source: table public.ops_alert: row count differs; index public.perdido: missing after restore");
    expect(await listCopies(store, env)).toMatchObject([{ id, verified: true }, { id: "20200101T000000Z", verified: false }]);
  }, 5 * MINUTE);

  it("usuário que não lê tudo falha antes de enviar qualquer coisa", async () => {
    const before = await store.list("");
    await expect(runBackup({ databaseUrl: url("qe_readonly"), env, store })).rejects.toThrow(/^read the source: postgres error 42501$/);
    expect(await store.list("")).toEqual(before);
  }, 5 * MINUTE);

  describe("dado do banco não sai no log nem no aviso", () => {
    // As funções só reclamam no banco restaurado: a origem aceita a linha, e a restauração, não.
    const cases = {
      linha: {
        sql: "create function public.aceita(text) returns boolean language sql immutable as $$ select current_database() like 'qe%' $$; alter table public.contato add constraint aceita check (public.aceita(email))",
        message: "restore: pg_restore exited with 1 (check constraint violated, table public.contato)",
      },
      indice: {
        sql: "create function public.chave(text) returns text language sql immutable as $$ select case when current_database() like 'qe%' then $1 else left($1, 8) end $$; create unique index contato_tel on public.contato (public.chave(tel))",
        message: "restore: pg_restore exited with 1 (duplicate key, table public.contato)",
      },
      outro: {
        sql: "create function public.explode(text) returns text language plpgsql immutable as $$ begin if current_database() not like 'qe%' then raise exception 'falhou em %', $1; end if; return $1; end $$; create index contato_email on public.contato (public.explode(email))",
        message: "restore: pg_restore exited with 1 (unexpected error, table public.contato)",
      },
    };

    it.concurrent.each(Object.entries(cases))("%s", async (name, { sql, message }) => {
      const database = `qe_${name}`;
      await admin.unsafe(`create database ${database} template template0`);
      const source = postgres(url("postgres").replace(/qe$/, database), { max: 1, onnotice: () => {} });
      await source.unsafe(`create table public.destination (id int); insert into public.destination values (1);
        create table public.contato (id int, email text, tel text);
        insert into public.contato values (1, 'hospede.ficticio@example.com', '+5532999990001'), (2, 'outra.ficticia@example.com', '+5532999990002')`);
      await source.unsafe(sql);
      await source.end();

      // A CLI como a Action a roda, com o envio ao Healthchecks.io trocado por um arquivo.
      const dir = mkdtempSync(join(tmpdir(), "qe-e2e-"));
      const fakeFetch = `import { appendFileSync } from "node:fs"; globalThis.fetch = async (url, init) => (appendFileSync(${JSON.stringify(join(dir, "pings"))}, url + " " + init.body + "\\n"), new Response())`;
      const run = await new Promise<{ code: unknown; output: string }>((resolve) =>
        execFile(
          "pnpm",
          ["-s", "qe", "backup:run"],
          {
            cwd: repoRoot,
            env: {
              ...process.env,
              NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(fakeFetch)}`,
              GITHUB_ACTIONS: "true",
              GITHUB_OUTPUT: join(dir, "output"),
              QE_ENV: env,
              DATABASE_URL: url("qe_backup").replace(/qe$/, database),
              BACKUP_R2_ENDPOINT: endpoint,
              BACKUP_R2_BUCKET: `qe-backup-${name}`, // um por caso: rodadas no mesmo segundo teriam o mesmo nome,
              BACKUP_R2_ACCESS_KEY_ID: "test",
              BACKUP_R2_SECRET_ACCESS_KEY: secret,
              HEALTHCHECK_PING_URL: "https://hc.test/uuid",
            },
          },
          (error, stdout, stderr) => resolve({ code: error?.code, output: stdout + stderr }),
        ),
      );
      const pings = readFileSync(join(dir, "pings"), "utf8");
      const notified = readFileSync(join(dir, "output"), "utf8");
      rmSync(dir, { recursive: true });
      expect(run.output).toContain(`ERRO ${message}\n`);
      expect(run.code).toBe(1);
      expect(pings).toBe(`https://hc.test/uuid/fail backup falhou: ${message}\n`);
      expect(notified).toBe("notified=true\n");
      expect(run.output + pings + notified).not.toMatch(/ficti|example|\+55|99999|qe_backup|localhost|127\.0/);
    }, 5 * MINUTE);
  });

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
