import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backupStoreConfigFromEnv, copyKeys, downloadCopy, listCopies, redactor, runBackup, s3Store, verifyBackup, type BackupStore } from "@qe/backup";
import { healthcheckUrlFromEnv, opsEnvFromEnv, pingHealthcheck } from "@qe/ops";

/**
 * Backup do banco (ADR-0050; recuperação em docs/runbooks/recuperacao-do-banco.md). Exige Docker e as
 * variáveis `BACKUP_R2_*`. O ambiente (`QE_ENV`) é a pasta no bucket.
 *
 * A saída vai para o log público da Action: nada de credencial, endereço ou contagem de linhas. Do
 * erro sai só a mensagem, limpa: os objetos de erro do SDK e do postgres.js levam endereço e consulta.
 */
async function withStore(work: (store: BackupStore, env: string) => Promise<void>, onError?: (message: string) => Promise<void>) {
  try {
    await work(s3Store(backupStoreConfigFromEnv(process.env)), opsEnvFromEnv(process.env));
  } catch (e) {
    const message = redactor(process.env)(e instanceof Error ? e.message || e.name : String(e));
    console.error(`ERRO ${message}`);
    process.exitCode = 1;
    await onError?.(message);
  }
}

const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

/**
 * `pnpm qe backup:run`: copia o banco de DATABASE_URL (qe_backup), confere restaurando e limpa as
 * cópias vencidas. O resultado vai ao Healthchecks.io (HEALTHCHECK_PING_URL), que avisa no Telegram
 * quando a rodada falha ou não chega. Na Action, a URL é obrigatória: sem ela, ninguém seria avisado.
 */
export async function backupRunCommand() {
  const pingUrl = healthcheckUrlFromEnv(process.env);
  if (!pingUrl && process.env.GITHUB_ACTIONS) throw new Error("backup:run na Action exige HEALTHCHECK_PING_URL (secret BACKUP_HEALTHCHECK_PING_URL).");
  const ping = async (status: "ok" | "fail", body: string) => {
    if (!pingUrl) return;
    const sent = await pingHealthcheck(pingUrl, status, body);
    if (!sent.ok) console.error(`aviso ao Healthchecks.io falhou: ${sent.error}`);
  };
  await withStore(
    async (store, env) => {
      const databaseUrl = process.env.DATABASE_URL;
      if (!databaseUrl) throw new Error("backup:run exige DATABASE_URL (usuário qe_backup).");
      const r = await runBackup({ databaseUrl, env, store, log: (line) => console.log(line) });
      const summary = `backup ${r.id}: ${megabytes(r.bytes)}, ${r.tables} tabelas, cópia em ${r.dumpSeconds} s, restauração conferida em ${r.verifySeconds} s, ${r.removed.length} vencida(s) apagada(s)`;
      console.log(summary);
      await ping("ok", summary);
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

/** `pnpm qe backup:verify [id]`: baixa e restaura uma cópia (padrão: a mais nova) num Postgres descartável e compara com o que foi lido da origem. */
export async function backupVerifyCommand(args: string[]) {
  await withStore(async (store, env) => {
    const r = await verifyBackup({ env, store, id: args[0] });
    console.log(`cópia ${r.id}: restaurou igual à origem (${r.seconds} s)`);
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
