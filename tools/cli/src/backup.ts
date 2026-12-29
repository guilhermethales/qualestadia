import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  BackupError,
  backupEnvFromEnv,
  backupStoreConfigFromEnv,
  copyKeys,
  downloadCopy,
  listCopies,
  publicMessage,
  runBackup,
  s3Store,
  verifyBackup,
  type BackupStore,
} from "@qe/backup";
import { healthcheckUrlFromEnv, pingHealthcheck } from "@qe/ops";

/**
 * Backup do banco (ADR-0050; recuperação em docs/runbooks/recuperacao-do-banco.md). Exige Docker, as
 * variáveis `BACKUP_R2_*` e `QE_ENV`, que é a pasta no bucket e não tem padrão.
 *
 * A saída vai para o log público da Action. De uma falha, só sai o que `publicMessage` monta: etapa,
 * código e nome de tabela, nunca o texto do erro. Detalhe para diagnosticar: runbook, seção 2.
 */
async function withStore(work: (store: BackupStore, env: string) => Promise<void>, onError?: (message: string) => Promise<void>) {
  // Erro solto, fora de qualquer `await`: o Node imprimiria o objeto inteiro, com a linha do banco.
  const onStray = () => {
    console.error("ERRO unexpected error");
    process.exit(1);
  };
  process.once("uncaughtException", onStray).once("unhandledRejection", onStray);
  try {
    await work(s3Store(backupStoreConfigFromEnv(process.env)), backupEnvFromEnv(process.env));
  } catch (e) {
    const message = publicMessage(e);
    console.error(`ERRO ${message}`);
    process.exitCode = 1;
    await onError?.(message);
  } finally {
    process.off("uncaughtException", onStray).off("unhandledRejection", onStray);
  }
}

const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

const PING_ATTEMPTS = 3;
const PING_RETRY_MS = 5_000;

/**
 * `pnpm qe backup:run`: copia o banco de DATABASE_URL (qe_backup), confere restaurando e limpa as
 * cópias vencidas. O resultado vai ao Healthchecks.io (HEALTHCHECK_PING_URL), que avisa no Telegram
 * quando a rodada falha ou não chega. Na Action, a URL é obrigatória: sem ela, ninguém seria avisado.
 */
export async function backupRunCommand(opts: { pingRetryMs?: number } = {}) {
  const pingUrl = healthcheckUrlFromEnv(process.env);
  if (!pingUrl && process.env.GITHUB_ACTIONS) throw new Error("backup:run na Action exige HEALTHCHECK_PING_URL (secret BACKUP_HEALTHCHECK_PING_URL).");
  const ping = async (status: "ok" | "fail", body: string) => {
    if (!pingUrl) return;
    for (let attempt = 1; attempt <= PING_ATTEMPTS; attempt++) {
      if ((await pingHealthcheck(pingUrl, status, body)).ok) {
        // Diz à Action que o aviso saiu: sem isso, o passo seguinte avisa por conta própria.
        if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "notified=true\n");
        return;
      }
      if (attempt < PING_ATTEMPTS) await sleep(opts.pingRetryMs ?? PING_RETRY_MS);
    }
    console.error("o aviso ao Healthchecks.io não saiu");
  };
  await withStore(
    async (store, env) => {
      const databaseUrl = process.env.DATABASE_URL;
      if (!databaseUrl) throw new BackupError("configuration", "missing DATABASE_URL (qe_backup)");
      const { cleanup, ...r } = await runBackup({ databaseUrl, env, store, log: (line) => console.log(line) });
      const summary = `backup ${r.id}: ${megabytes(r.bytes)}, ${r.tables} tabelas, cópia em ${r.dumpSeconds} s, restauração conferida em ${r.verifySeconds} s`;
      if (cleanup.error) {
        const message = `${summary}. A cópia está boa, mas a limpeza das vencidas falhou: ${publicMessage(cleanup.error)}; ${cleanup.failed.length} cópia(s) vencida(s) continuam no bucket`;
        console.error(message);
        process.exitCode = 1;
        await ping("fail", message);
        return;
      }
      const message = `${summary}, ${cleanup.removed.length} vencida(s) apagada(s)`;
      console.log(message);
      await ping("ok", message);
    },
    (message) => ping("fail", `backup falhou: ${message}`),
  );
}

/** `pnpm qe backup:list`: as cópias no bucket, da mais nova para a mais antiga. */
export async function backupListCommand() {
  await withStore(async (store, env) => {
    const copies = await listCopies(store, env);
    for (const c of copies) console.log(`${c.id}  ${c.bytes === undefined ? "sem o .dump" : megabytes(c.bytes)}  ${c.verified ? "conferida" : "NÃO CONFERIDA"}`);
    console.log(`${copies.length} cópia(s) em ${env}/`);
  });
}

/**
 * `pnpm qe backup:verify [id]`: baixa e restaura uma cópia (padrão: a mais nova) num Postgres
 * descartável, compara com o que foi lido da origem e a marca como conferida.
 */
export async function backupVerifyCommand(args: string[]) {
  await withStore(async (store, env) => {
    const r = await verifyBackup({ env, store, id: args[0] });
    console.log(`cópia ${r.id}: restaurou igual à origem (${r.seconds} s) e está marcada como conferida`);
  });
}

/** `pnpm qe backup:download <id> <pasta>`: baixa o `.dump`, com o sha256 conferido, para restaurar à mão. */
export async function backupDownloadCommand(args: string[]) {
  const [id, dir] = args;
  if (!id || !dir) throw new Error("uso: pnpm qe backup:download <id> <pasta>");
  await withStore(async (store, env) => {
    const { dump, manifest } = await downloadCopy(store, env, id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, copyKeys(env, id).dump.replace("/", "-"));
    writeFileSync(file, dump, { mode: 0o600 });
    console.log(`${file} (${megabytes(dump.length)}, sha256 conferido)`);
    console.log(`papéis a criar antes de restaurar: ${manifest.roles.join(", ")}`);
  });
}
