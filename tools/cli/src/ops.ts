import { createDb } from "@qe/db";
import { ENV_LABEL, alertKey, dispatchAlerts, opsEnvFromEnv, raiseAlert, telegramConfigFromEnv, telegramNotifier, testMessage } from "@qe/ops";

/**
 * `pnpm qe ops:alert-test [--db]`: confere o envio dos alertas (ADR-0024). Exige TELEGRAM_BOT_TOKEN e
 * TELEGRAM_CHAT_ID; QE_ENV abre a mensagem (sem ele, "local").
 *
 * - Sem `--db`: manda uma mensagem de teste direto pelo bot. Confere o token e o grupo.
 * - Com `--db`: faz o caminho do worker. Grava um alerta de teste no banco de DATABASE_URL (qe_worker)
 *   e envia os pendentes, como o `ops.notify`. Envia também o que mais estiver pendente nesse banco.
 */
export async function opsAlertTestCommand(args: string[]) {
  const telegram = telegramConfigFromEnv(process.env);
  if (!telegram) throw new Error("ops:alert-test exige TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID.");
  const env = opsEnvFromEnv(process.env);
  const notifier = telegramNotifier(telegram);
  if (!args.includes("--db")) {
    await notifier.send(testMessage(env));
    console.log(`mensagem de teste enviada ao grupo ${telegram.chatId} [${ENV_LABEL[env]}]`);
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("ops:alert-test --db exige DATABASE_URL (usuário qe_worker).");
  const { db, client } = createDb(url, { max: 2, prepare: true });
  try {
    const now = new Date();
    await raiseAlert(db, {
      key: alertKey("test", now.toISOString()),
      level: "warn",
      title: "Teste de alerta pelo banco",
      body: "gravado e enviado por pnpm qe ops:alert-test --db",
      now,
    });
    const r = await dispatchAlerts(db, { notifier, env, now });
    if (r.error) throw new Error(`envio falhou; ${r.pending} alerta(s) continuam pendentes no banco: ${r.error}`);
    console.log(`${r.sent} alerta(s) enviados em ${r.messages} mensagem(ns) ao grupo ${telegram.chatId} [${ENV_LABEL[env]}]`);
  } finally {
    await client.end();
  }
}
