import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import postgres from "postgres";
import type { SourceDatabase } from "./config";
import { BackupError, inStage, toolError, type Stage } from "./errors";

/**
 * Postgres 18.7 com PostGIS 3.7.0, as versões da produção (conferidas em 2026-12-29). Fixada por
 * digest: a tag muda de conteúdo, e esta imagem recebe a senha do `qe_backup` e a cópia do banco. Se
 * a produção mudar de versão, a conferência acusa a extensão. Como trocar:
 * docs/runbooks/recuperacao-do-banco.md, seção 2.
 */
export const POSTGRES_IMAGE = "postgis/postgis:18-3.7@sha256:5444531ee802df86c55f9c9b36f95b1c56b99768278c48105e9e927fe8359a7a";

const READY_TIMEOUT_MS = 120_000;
const DATABASE = "restored";

interface Failure {
  stage: Stage;
  tool: string;
  /** Tabelas que a mensagem de erro pode citar. */
  tables?: string[];
}

/** Roda o Docker. A saída de erro cita linhas do banco: só `toolError` a lê, e ela não sai daqui. */
function docker(args: string[], failure: Failure, env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err = (err + d).slice(-4_000)));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(toolError(failure.stage, failure.tool, code, err, failure.tables ?? []))));
  });
}

export interface Sandbox {
  /** Pasta só do usuário, apagada no fim. */
  dir: string;
  /** `pg_dump` da origem, no snapshot indicado, para um arquivo da pasta. */
  dump(source: SourceDatabase, snapshot: string, file: string, tables: string[]): Promise<void>;
  /** Restaura um arquivo da pasta num banco vazio, com donos e permissões, e abre a conexão com ele. */
  restore(file: string, roles: string[], tables: string[]): Promise<postgres.Sql>;
}

/**
 * Postgres descartável em Docker, com uma pasta temporária: dá o `pg_dump` da versão certa e o banco
 * da restauração. Contêiner, volume e arquivos somem no fim, com erro ou interrupção.
 */
export async function withSandbox<T>(work: (sandbox: Sandbox) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "qe-backup-"));
  const container = `qe-backup-${randomBytes(6).toString("hex")}`;
  const password = randomBytes(24).toString("hex");
  let client: postgres.Sql | undefined;
  const cleanUp = () => {
    try {
      execFileSync("docker", ["rm", "--force", "--volumes", container], { stdio: "ignore" });
    } catch {
      // o contêiner não chegou a subir
    }
    rmSync(dir, { recursive: true, force: true });
  };
  const interrupted = () => {
    cleanUp();
    process.exit(130);
  };
  process.once("SIGINT", interrupted).once("SIGTERM", interrupted);

  const exec = (args: string[], failure: Failure, env: Record<string, string> = {}) =>
    // Só os nomes das variáveis vão no comando: a senha não aparece na lista de processos.
    docker(["exec", ...Object.keys(env).flatMap((k) => ["--env", k]), container, ...args], failure, env);
  const starting: Failure = { stage: "start the sandbox", tool: "docker" };

  try {
    await docker(
      // prettier-ignore
      ["run", "--detach", "--name", container, "--platform", "linux/amd64", "--env", "POSTGRES_PASSWORD", "--publish", "127.0.0.1::5432", "--add-host", "host.docker.internal:host-gateway", "--volume", `${dir}:/backup`, POSTGRES_IMAGE],
      starting,
      { POSTGRES_PASSWORD: password },
    );
    return await work({
      dir,
      async dump(source, snapshot, file, tables) {
        await exec(["pg_dump", "--format=custom", `--snapshot=${snapshot}`, "--lock-wait-timeout=30s", `--file=/backup/${file}`], { stage: "dump", tool: "pg_dump", tables }, {
          PGHOST: source.local ? "host.docker.internal" : source.host,
          PGPORT: source.port,
          PGUSER: source.user,
          PGPASSWORD: source.password,
          PGDATABASE: source.database,
          PGSSLMODE: source.local ? "prefer" : "require",
          PGCONNECT_TIMEOUT: "20",
          PGOPTIONS: "-c default_transaction_read_only=on",
        });
      },
      async restore(file, roles, tables) {
        // Por TCP: durante a inicialização, a imagem sobe um servidor temporário só no socket.
        const deadline = Date.now() + READY_TIMEOUT_MS;
        while (!(await exec(["pg_isready", "--quiet", "--host=127.0.0.1"], starting).then(() => true, () => false))) {
          if (Date.now() > deadline) throw new BackupError("start the sandbox", "postgres did not become ready");
          await sleep(500);
        }
        const port = Number((await docker(["port", container, "5432/tcp"], starting)).split("\n")[0]!.split(":").pop());
        const connect = (database: string) => postgres({ host: "127.0.0.1", port, user: "postgres", password, database, max: 1, onnotice: () => {} });
        const admin = connect("postgres");
        await inStage("start the sandbox", async () => {
          for (const role of roles) await admin`create role ${admin(role)} nologin`;
          await admin.unsafe(`create database ${DATABASE} template template0`);
        }).finally(() => admin.end());
        await exec(["pg_restore", "--username=postgres", `--dbname=${DATABASE}`, "--exit-on-error", `/backup/${file}`], { stage: "restore", tool: "pg_restore", tables });
        client = connect(DATABASE);
        return client;
      },
    });
  } finally {
    process.off("SIGINT", interrupted).off("SIGTERM", interrupted);
    await client?.end({ timeout: 5 }).catch(() => {});
    cleanUp();
  }
}
