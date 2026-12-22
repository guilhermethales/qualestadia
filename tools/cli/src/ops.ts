import { createDb } from "@qe/db";
import { ENV_LABEL, alertKey, dispatchAlerts, formatWhen, opsEnvFromEnv, raiseAlert, runStateChecks, telegramConfigFromEnv, telegramNotifier, testMessage } from "@qe/ops";
import { lostPublishRequests } from "@qe/publish";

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

/** Folga do worker para um pedido de publicação sem atendimento (janela de 15 min + 10 min). */
const LOST_PUBLISH_AFTER_MS = 25 * 60_000;

/**
 * `pnpm qe ops:check [destino]`: roda as checagens de estado do `sweeper.reconcile` (ADR-0024) e lista
 * o que estaria aberto como alerta agora, sem gravar nem enviar nada. Serve para conferir um alerta
 * que chegou no grupo ou para ver o estado antes de subir o worker. A fila parada precisa do Redis e
 * só o worker confere.
 */
export async function opsCheckCommand(args: string[]) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("ops:check exige DATABASE_URL (qe_readonly basta).");
  const only = args.find((a) => !a.startsWith("--"));
  const { db, client } = createDb(url, { max: 2, prepare: true });
  try {
    const now = new Date();
    const r = await runStateChecks(db, { now });
    const alerts = only ? r.alerts.filter((a) => a.destination === only) : r.alerts;
    const lost = (await lostPublishRequests(db, { now, olderThanMs: LOST_PUBLISH_AFTER_MS })).filter((l) => !only || l.destination === only);
    for (const a of alerts) {
      console.log(`${a.level === "error" ? "ERRO " : "aviso"} ${a.destination ? `${a.destination} · ` : ""}${a.title}`);
      if (a.body) console.log(`      ${a.body}`);
      console.log(`      chave: ${a.key}`);
    }
    for (const l of lost) console.log(`aviso ${l.destination} · pedido de publicação de ${formatWhen(l.requestedAt)} sem atendimento (o sweeper pede de novo)`);
    for (const f of r.failed) console.log(`ERRO checagem ${f.check} falhou: ${f.error}`);
    if (!alerts.length && !lost.length && !r.failed.length) console.log(`nada aberto${only ? ` em ${only}` : ""} (${r.checked.length} checagens)`);
    if (r.failed.length) process.exitCode = 1;
  } finally {
    await client.end();
  }
}
