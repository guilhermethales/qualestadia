import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { ALERT_COOLDOWN_MS, alertKey, buildMessages, dispatchAlerts, formatAlert, raiseAlert, type AlertRow } from "./alerts";
import { MAX_MESSAGE_LENGTH, NotifyError, logNotifier, opsEnvFromEnv, telegramConfigFromEnv, telegramNotifier, type Notifier } from "./notifier";

const HOUR = 3_600_000;

/** Canal falso: guarda as mensagens; `failNext` faz o próximo envio falhar. */
function fakeNotifier() {
  const n = {
    channel: "fake",
    sent: [] as string[],
    failNext: 0,
    async send(html: string) {
      if (n.failNext > 0) {
        n.failNext -= 1;
        throw new NotifyError("telegram: Too Many Requests: retry after 5", 5);
      }
      n.sent.push(html);
    },
  };
  return n satisfies Notifier;
}

describe("Telegram", () => {
  const config = { botToken: "123:SEGREDO", chatId: "-5445166937" };

  it("envia HTML para o grupo, sem prévia de links", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const n = telegramNotifier(config, {
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
      }) as typeof fetch,
    });
    await n.send("<b>[staging]</b> oi");
    expect(calls).toEqual([
      {
        url: "https://api.telegram.org/bot123:SEGREDO/sendMessage",
        body: { chat_id: "-5445166937", text: "<b>[staging]</b> oi", parse_mode: "HTML", link_preview_options: { is_disabled: true } },
      },
    ]);
  });

  it("recusa e falha de rede viram NotifyError sem o token", async () => {
    const refused = telegramNotifier(config, {
      fetch: (async () => new Response(JSON.stringify({ ok: false, description: "Too Many Requests: retry after 7", parameters: { retry_after: 7 } }), { status: 429 })) as unknown as typeof fetch,
    });
    await expect(refused.send("x")).rejects.toMatchObject({ name: "NotifyError", retryAfterS: 7, message: "telegram: Too Many Requests: retry after 7" });

    const offline = telegramNotifier(config, {
      fetch: (async (url: string) => {
        throw new TypeError("fetch failed", { cause: new Error(`connect ECONNREFUSED ${url}`) });
      }) as unknown as typeof fetch,
    });
    const e = (await offline.send("x").catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(NotifyError);
    expect(e.message).toMatch(/ECONNREFUSED/);
    expect(e.message).not.toContain("SEGREDO");
  });

  it("configuração: as duas variáveis juntas; QE_ENV abre a mensagem", () => {
    expect(telegramConfigFromEnv({})).toBeUndefined();
    expect(telegramConfigFromEnv({ TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "-1" })).toEqual({ botToken: "t", chatId: "-1" });
    expect(() => telegramConfigFromEnv({ TELEGRAM_BOT_TOKEN: "t" })).toThrow(/falta TELEGRAM_CHAT_ID/);
    expect(opsEnvFromEnv({})).toBe("development");
    expect(opsEnvFromEnv({ QE_ENV: "staging" })).toBe("staging");
    expect(() => opsEnvFromEnv({ QE_ENV: "stg" })).toThrow(/QE_ENV inválido/);
  });

  it("sem canal, a mensagem vai para o log sem as marcas do HTML", async () => {
    const lines: string[] = [];
    await logNotifier((l) => lines.push(l)).send("<b>[local]</b> a &lt; b &amp; c");
    expect(lines).toEqual(["[local] a < b & c"]);
  });
});

describe("mensagens", () => {
  const row = (over: Partial<AlertRow> = {}): AlertRow => ({
    id: 1,
    level: "error",
    title: "publish.destination falhou depois de 5 tentativas",
    body: "lock timeout",
    destination: "tiradentes",
    occurrences: 1,
    notifiedOccurrences: 0,
    firstSeenAt: new Date("2026-12-22T13:00:00Z"),
    notifiedAt: null,
    ...over,
  });

  it("título, destino e detalhe, com o HTML escapado; repetições", () => {
    expect(formatAlert(row({ body: "a < b & <script>" }))).toBe("🔴 <b>publish.destination falhou depois de 5 tentativas</b>\ntiradentes · a &lt; b &amp; &lt;script&gt;");
    expect(formatAlert(row({ level: "warn", destination: null, body: null }))).toBe("🟠 <b>publish.destination falhou depois de 5 tentativas</b>");
    expect(formatAlert(row({ occurrences: 3 }))).toContain("<i>3 vezes desde 22/12, 10:00</i>");
    expect(formatAlert(row({ occurrences: 4, notifiedOccurrences: 3, notifiedAt: new Date("2026-12-21T12:30:00Z") }))).toContain("<i>De novo: 1 vez desde o aviso de 21/12, 09:30</i>");
  });

  it("muitos alertas viram várias mensagens abaixo do limite, cada uma com o ambiente", () => {
    const rows = Array.from({ length: 12 }, (_, i) => row({ id: i + 1, body: "x".repeat(900) }));
    const messages = buildMessages(rows, "staging");
    expect(messages.length).toBeGreaterThan(1);
    expect(messages.flatMap((m) => m.alerts.map((a) => a.id))).toEqual(rows.map((r) => r.id));
    for (const m of messages) {
      expect(m.html.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
      expect(m.html.startsWith(`<b>[staging]</b>${m.alerts.length > 1 ? ` ${m.alerts.length} alertas` : ""}\n\n`)).toBe(true);
    }
    // Um alerta enorme é cortado sem quebrar uma entidade.
    const [huge] = buildMessages([row({ body: "&".repeat(5000) })], "production");
    expect(huge!.html.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(huge!.html).toMatch(/(&amp;)+…$/);
  });

  it("chave: partes ausentes viram '-', sem espaços nem dois-pontos", () => {
    expect(alertKey("job_failed", "publish", "publish.destination", undefined)).toBe("job_failed__publish__publish.destination__-");
    expect(alertKey("x", "a b:c")).toBe("x__a_b_c");
  });
});

describe("alertas no banco", () => {
  let db: AnyDatabase;
  let client: Awaited<ReturnType<typeof createTestDb>>["client"];
  const t0 = new Date("2026-12-22T12:00:00Z");
  const at = (h: number) => new Date(t0.getTime() + h * HOUR);

  beforeAll(async () => {
    ({ db, client } = await createTestDb());
    await db.insert(schema.destination).values({ slug: "tiradentes", name: "Tiradentes" });
    // Como no worker: o qe_worker grava e envia.
    await client.exec("SET ROLE qe_worker");
  }, 60_000);
  afterAll(async () => {
    await client.close();
  });
  beforeEach(async () => {
    await db.delete(schema.opsAlert);
  });

  const alert = async (key: string) => (await db.select().from(schema.opsAlert).where(eq(schema.opsAlert.key, key)))[0]!;

  it("o mesmo problema soma ocorrências e é avisado uma vez; volta depois de 24 h só se aconteceu de novo", async () => {
    const n = fakeNotifier();
    const input = { key: "import_held__run1", level: "warn" as const, title: "lote retido: cadastur", destination: "tiradentes" };
    expect(await raiseAlert(db, { ...input, now: at(0) })).toMatchObject({ occurrences: 1 });
    expect(await raiseAlert(db, { ...input, now: at(0.1) })).toMatchObject({ occurrences: 2 });
    expect((await alert("import_held__run1")).destinationId).not.toBeNull();

    expect(await dispatchAlerts(db, { notifier: n, env: "staging", now: at(0.2) })).toEqual({ due: 1, sent: 1, messages: 1, pending: 0 });
    expect(n.sent).toHaveLength(1);
    expect(n.sent[0]).toContain("<b>[staging]</b>\n\n🟠 <b>lote retido: cadastur</b>\ntiradentes");
    expect(n.sent[0]).toContain("2 vezes desde");
    expect(await alert("import_held__run1")).toMatchObject({ notifiedOccurrences: 2, failedAttempts: 0 });

    // De novo dentro das 24 h: conta, mas não avisa.
    await raiseAlert(db, { ...input, now: at(1) });
    expect((await dispatchAlerts(db, { notifier: n, env: "staging", now: at(2) })).due).toBe(0);
    // Depois das 24 h: avisa com as repetições desde o último aviso.
    expect((await dispatchAlerts(db, { notifier: n, env: "staging", now: at(24.3) })).sent).toBe(1);
    expect(n.sent[1]).toContain("De novo: 1 vez desde o aviso de");
    // Sem repetição depois do aviso, nada sai, mesmo passadas as 24 h.
    expect((await dispatchAlerts(db, { notifier: n, env: "staging", now: at(60) })).due).toBe(0);
  });

  it("envio que falha deixa o alerta pendente com o erro; a rodada seguinte envia", async () => {
    const n = fakeNotifier();
    await raiseAlert(db, { key: "a", level: "warn", title: "aviso", now: at(0) });
    await raiseAlert(db, { key: "b", level: "error", title: "erro", now: at(0) });
    n.failNext = 1;
    const failed = await dispatchAlerts(db, { notifier: n, env: "production", now: at(0.1) });
    expect(failed).toMatchObject({ due: 2, sent: 0, pending: 2, error: expect.stringMatching(/Too Many Requests/) });
    expect(await alert("a")).toMatchObject({ notifiedAt: null, failedAttempts: 1, lastError: expect.stringMatching(/retry after/) });

    const ok = await dispatchAlerts(db, { notifier: n, env: "production", now: at(0.2) });
    expect(ok).toEqual({ due: 2, sent: 2, messages: 1, pending: 0 });
    // Erros primeiro.
    expect(n.sent[0]!.indexOf("erro")).toBeLessThan(n.sent[0]!.indexOf("aviso"));
    expect(await alert("a")).toMatchObject({ failedAttempts: 0, lastError: null });
  });

  it("destino desconhecido não impede o alerta", async () => {
    await raiseAlert(db, { key: "c", level: "error", title: "x", destination: "nao-existe", now: at(0) });
    expect((await alert("c")).destinationId).toBeNull();
  });

  it("recusa chave com espaço", async () => {
    await expect(raiseAlert(db, { key: "a b", level: "warn", title: "x" })).rejects.toThrow(/chave de alerta inválida/);
  });

  it("cooldown padrão de 24 h", () => {
    expect(ALERT_COOLDOWN_MS).toBe(24 * HOUR);
  });
});
