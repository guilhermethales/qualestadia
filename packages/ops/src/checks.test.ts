/** Checagens de estado do sweeper e alertas de estado (abrir, manter, resolver, reabrir) em banco efêmero. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { dispatchAlerts, syncStateAlerts } from "./alerts";
import { COLLECTION_CHECKS, STATE_CHECKS, runStateChecks } from "./checks";
import { healthcheckUrlFromEnv, pingHealthcheck } from "./heartbeat";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = new Date("2026-12-22T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

describe("checagens de estado", () => {
  let db: AnyDatabase;
  let client: Awaited<ReturnType<typeof createTestDb>>["client"];
  let destId: string;
  const src: Record<string, string> = {};

  const run = async (source: string, status: "held" | "promoted" | "completed" | "failed", startedAt: Date, revision = startedAt.toISOString(), error?: string) =>
    (await db.insert(schema.importRun).values({ sourceId: src[source]!, destinationId: destId, sourceRevision: revision, status, startedAt, error }).returning())[0]!.id;

  const keys = async () => (await runStateChecks(db, { now })).alerts.map((a) => a.key).sort();

  beforeAll(async () => {
    ({ db, client } = await createTestDb());
    await client.exec("SET ROLE qe_worker");
    destId = (await db.insert(schema.destination).values({ slug: "tiradentes", name: "Tiradentes" }).returning())[0]!.id;
    for (const key of ["cadastur", "booking_coleta", "site_oficial"] as const) src[key] = (await db.insert(schema.source).values({ key, name: key }).returning())[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await client.close();
  });

  it("banco sem problemas: nenhum alerta, todas as checagens avaliadas", async () => {
    expect(await runStateChecks(db, { now })).toEqual({ alerts: [], checked: [...STATE_CHECKS], failed: [] });
  });

  it("lote retido só conta se for o mais recente da fonte; descoberta e ota.verify à parte", async () => {
    // Site oficial: retido e depois promovido (como no staging) → nada.
    await run("site_oficial", "held", ago(26 * HOUR), undefined, "error_rate: 36% de falhas (limite 20%)");
    await run("site_oficial", "promoted", ago(25 * HOUR));
    // Cadastur: promovido e depois retido → alerta. Falha depois não substitui o retido.
    await run("cadastur", "promoted", ago(100 * DAY), "Segundo Trimestre 2026");
    const held = await run("cadastur", "held", ago(2 * DAY), "Terceiro Trimestre 2026", "count_drop: caiu 15%");
    await run("cadastur", "failed", ago(DAY), "Quarto Trimestre 2026");
    // Booking: a descoberta promovida não esconde um ota.verify retido.
    await run("booking_coleta", "promoted", ago(3 * DAY));
    const verifyHeld = await run("booking_coleta", "held", ago(HOUR), "verify:2026-12-22T11:00:00.000Z", "empty_field: name");
    const r = await runStateChecks(db, { now });
    expect(r.alerts.map((a) => a.key).sort()).toEqual([`import_held__${held}`, `import_held__${verifyHeld}`].sort());
    const a = r.alerts.find((x) => x.key === `import_held__${held}`)!;
    expect(a).toMatchObject({ level: "warn", title: "Lote retido: cadastur", destination: "tiradentes" });
    expect(a.body).toContain("count_drop: caiu 15%");
    expect(a.body).toContain(`pnpm qe import:promote ${held}`);
    expect(r.alerts.find((x) => x.key === `import_held__${verifyHeld}`)!.title).toBe("Lote retido: booking_coleta (ota.verify)");
    // Promover resolve.
    await db.update(schema.importRun).set({ status: "promoted" }).where(eq(schema.importRun.id, held));
    await db.update(schema.importRun).set({ status: "promoted" }).where(eq(schema.importRun.id, verifyHeld));
    expect(await keys()).toEqual([]);
  });

  it("erro registrado por um job, nos últimos 7 dias", async () => {
    const [old] = await db.insert(schema.jobEvent).values({ job: "ota.verify", level: "error", message: "antigo", createdAt: ago(8 * DAY) }).returning();
    const [warn] = await db.insert(schema.jobEvent).values({ job: "measure.route", level: "warn", message: "rota absurda", createdAt: ago(HOUR) }).returning();
    const [err] = await db
      .insert(schema.jobEvent)
      .values({ job: "ota.verify", level: "error", message: "40 de 50 anúncios fora do ar em booking_coleta", data: { destination: "tiradentes" }, createdAt: ago(HOUR) })
      .returning();
    const r = await runStateChecks(db, { now });
    expect(r.alerts).toEqual([
      expect.objectContaining({ key: `job_error__${err!.id}`, level: "error", title: "ota.verify: 40 de 50 anúncios fora do ar em booking_coleta", destination: "tiradentes" }),
    ]);
    expect([old, warn].map((x) => `job_error__${x!.id}`)).not.toContain(r.alerts[0]!.key);
    await db.delete(schema.jobEvent);
  });

  it("revalidação: só a que foi tentada e não confirmou em 1 h; publicação parada depois de desfazer; listas abaixo do mínimo", async () => {
    const pub = async (createdAt: Date, belowMinimum: unknown[] = []) =>
      (await db.insert(schema.publication).values({ destinationId: destId, reason: "manual", counts: { belowMinimum }, createdAt }).returning())[0]!.id;
    const lists = [
      { list: "selecao:hidro-a-15-min-do-largo-das-forras", count: 0, min: 3 },
      { list: "faceta:quarto-sem-degraus", count: 0, min: 2 },
    ];
    const p1 = await pub(ago(3 * HOUR), lists);
    const p2 = await pub(ago(2 * HOUR), lists);
    const p3 = await pub(ago(10 * 60_000), lists);
    await db.update(schema.destination).set({ currentPublicationId: p3 }).where(eq(schema.destination.id, destId));
    await db.insert(schema.pendingRevalidation).values([
      // Sem REVALIDATE_URL ninguém tenta: não avisa.
      { publicationId: p1, tags: ["destination:tiradentes"], attempts: 0 },
      { publicationId: p2, tags: ["destination:tiradentes"], attempts: 3, lastAttemptAt: ago(HOUR) },
      // Recente demais.
      { publicationId: p3, tags: ["destination:tiradentes"], attempts: 1, lastAttemptAt: ago(5 * 60_000) },
    ]);
    let r = await runStateChecks(db, { now });
    const reval = r.alerts.find((a) => a.key === "revalidation__tiradentes")!;
    expect(reval.body).toMatch(/^1 versão desde .*, 3 tentativas/);
    expect(reval.data).toEqual({ publications: [p2], attempts: 3 });
    const below = r.alerts.find((a) => a.key.startsWith("below_minimum__tiradentes__"))!;
    expect(below).toMatchObject({ level: "warn", title: "2 listas abaixo do mínimo na versão no ar" });
    expect(below.body).toBe("faceta:quarto-sem-degraus (0 de 2), selecao:hidro-a-15-min-do-largo-das-forras (0 de 3). Ficam fora do sitemap e com noindex.");
    expect(r.alerts.some((a) => a.key.startsWith("publish_held__"))).toBe(false);

    // Desfazer: a versão no ar deixa de ser a mais nova. Só a contagem mudar mantém a chave das listas.
    await db.update(schema.publication).set({ counts: { belowMinimum: lists.map((l) => ({ ...l, count: 1 })) } }).where(eq(schema.publication.id, p2));
    await db.update(schema.destination).set({ currentPublicationId: p2 }).where(eq(schema.destination.id, destId));
    r = await runStateChecks(db, { now });
    expect(r.alerts.find((a) => a.key === `publish_held__tiradentes__${p2}`)!.body).toContain(`a mais nova é a ${p3}`);
    expect(r.alerts.find((a) => a.key.startsWith("below_minimum__"))!.key).toBe(below.key);
    // Lista nova abaixo do mínimo: outra chave.
    await db.update(schema.publication).set({ counts: { belowMinimum: [...lists, { list: "regiao:centro", count: 2, min: 3 }] } }).where(eq(schema.publication.id, p2));
    expect((await runStateChecks(db, { now })).alerts.find((a) => a.key.startsWith("below_minimum__"))!.key).not.toBe(below.key);

    await db.update(schema.destination).set({ currentPublicationId: null }).where(eq(schema.destination.id, destId));
    await db.delete(schema.publication);
    expect(await keys()).toEqual([]);
  });

  it("links do Booking e do Airbnb envelhecendo (10 dias) e fora do site (14), só de hospedagens que o ota.verify relê", async () => {
    const prop = async (slug: string, status: "draft" | "published" | "hidden") =>
      (await db.insert(schema.property).values({ destinationId: destId, slug, name: slug, kind: "pousada", status }).returning())[0]!.id;
    const link = async (propertyId: string, channel: "booking" | "airbnb" | "official_site", verifiedAt: Date, status: "ok" | "broken" = "ok") =>
      db.insert(schema.bookingLink).values({ propertyId, channel, url: `https://x.test/${propertyId}/${channel}/${verifiedAt.getTime()}`, status, verifiedAt });
    const a = await prop("pousada-a", "published");
    const b = await prop("pousada-b", "draft");
    const hidden = await prop("pousada-oculta", "hidden");
    await link(a, "booking", ago(11 * DAY));
    await link(b, "booking", ago(12 * DAY));
    await link(a, "airbnb", ago(15 * DAY));
    await link(a, "booking", ago(2 * DAY)); // em dia
    await link(b, "airbnb", ago(20 * DAY), "broken"); // quebrado é outro assunto
    await link(hidden, "booking", ago(30 * DAY)); // ninguém relê
    await link(a, "official_site", ago(30 * DAY)); // site oficial desligado
    const r = await runStateChecks(db, { now });
    expect(r.alerts.map((x) => [x.key, x.level, x.title])).toEqual([
      ["links_expiring__tiradentes__booking", "warn", "2 links do Booking sem verificação há mais de 10 dias"],
      ["links_expired__tiradentes__airbnb", "error", "1 link do Airbnb fora do site: sem verificação há mais de 14 dias"],
    ]);
    // Sem coleta (staging com QE_COLLECT=off): as checagens de link contam como conferidas e sem nada aberto.
    const skipped = await runStateChecks(db, { now, skip: COLLECTION_CHECKS });
    expect(skipped.alerts.filter((x) => x.key.startsWith("links_"))).toEqual([]);
    expect(skipped.checked).toEqual([...STATE_CHECKS]);
  });
});

describe("alertas de estado", () => {
  let db: AnyDatabase;
  let client: Awaited<ReturnType<typeof createTestDb>>["client"];
  const t = (h: number) => new Date(now.getTime() + h * HOUR);
  const sent: string[] = [];
  const notifier = { channel: "fake", send: async (html: string) => void sent.push(html) };
  const dispatch = (h: number) => dispatchAlerts(db, { notifier, env: "staging", now: t(h) });
  const row = async (key: string) => (await db.select().from(schema.opsAlert).where(eq(schema.opsAlert.key, key)))[0];

  beforeAll(async () => {
    ({ db, client } = await createTestDb());
    await client.exec("SET ROLE qe_worker");
    await db.insert(schema.destination).values({ slug: "tiradentes", name: "Tiradentes" });
  }, 60_000);
  afterAll(async () => {
    await client.close();
  });

  const held = { key: "import_held__r1", level: "warn" as const, title: "Lote retido: cadastur", body: "count_drop", destination: "tiradentes" };

  it("abre e avisa uma vez; a mesma condição na rodada seguinte não avisa de novo, nem depois de 24 h", async () => {
    expect(await syncStateAlerts(db, { alerts: [held], checks: ["import_held"], now: t(0) })).toEqual({ opened: ["import_held__r1"], resolved: [] });
    expect((await dispatch(0.1)).sent).toBe(1);
    expect(sent[0]).toContain("Lote retido: cadastur");
    expect(await syncStateAlerts(db, { alerts: [{ ...held, body: "count_drop (texto novo)" }], checks: ["import_held"], now: t(0.25) })).toEqual({ opened: [], resolved: [] });
    expect(await row("import_held__r1")).toMatchObject({ occurrences: 1, body: "count_drop (texto novo)", resolvedAt: null });
    await syncStateAlerts(db, { alerts: [held], checks: ["import_held"], now: t(30) });
    expect((await dispatch(30)).due).toBe(0);
  });

  it("condição que acaba é resolvida; checagem que falhou não resolve; se voltar, reabre e avisa de novo", async () => {
    // Rodada em que a checagem de lotes falhou: o alerta fica aberto.
    expect(await syncStateAlerts(db, { alerts: [], checks: ["job_error"], now: t(31) })).toEqual({ opened: [], resolved: [] });
    expect(await syncStateAlerts(db, { alerts: [], checks: ["import_held", "job_error"], now: t(32) })).toEqual({ opened: [], resolved: ["import_held__r1"] });
    expect((await row("import_held__r1"))!.resolvedAt).toEqual(t(32));
    expect(await syncStateAlerts(db, { alerts: [held], checks: ["import_held"], now: t(40) })).toEqual({ opened: ["import_held__r1"], resolved: [] });
    expect(await row("import_held__r1")).toMatchObject({ resolvedAt: null, notifiedAt: null, occurrences: 1, firstSeenAt: t(40) });
    expect((await dispatch(40.1)).sent).toBe(1);
  });

  it("resolvido antes de ser avisado não sai; alertas de evento e de outras checagens ficam intactos", async () => {
    await db.insert(schema.opsAlert).values({ key: "job_failed__publish__x", level: "error", title: "falhou", firstSeenAt: t(41), lastSeenAt: t(41) });
    await db.insert(schema.opsAlert).values({ key: "links_expiring__tiradentes__booking", level: "warn", title: "links", firstSeenAt: t(0), lastSeenAt: t(0), notifiedAt: t(0), notifiedOccurrences: 1 });
    await syncStateAlerts(db, { alerts: [{ key: "queue_stuck__publish", level: "error", title: "Fila publish parada" }], checks: ["queue_stuck"], now: t(41) });
    expect(await syncStateAlerts(db, { alerts: [], checks: ["queue_stuck", "import_held"], now: t(41.1) })).toEqual({ opened: [], resolved: ["import_held__r1", "queue_stuck__publish"] });
    const r = await dispatch(41.2);
    expect(r.sent).toBe(1);
    expect(sent.at(-1)).toContain("falhou");
    expect(sent.at(-1)).not.toContain("parada");
    expect((await row("links_expiring__tiradentes__booking"))!.resolvedAt).toBeNull();
  });

  it("recusa alerta fora das checagens da rodada (um erro de prefixo resolveria tudo o mais)", async () => {
    await expect(syncStateAlerts(db, { alerts: [held], checks: ["import"], now: t(50) })).rejects.toThrow(/fora das checagens/);
  });
});

describe("vigia (Healthchecks.io)", () => {
  it("URL opcional, só https", () => {
    expect(healthcheckUrlFromEnv({})).toBeUndefined();
    expect(healthcheckUrlFromEnv({ HEALTHCHECK_PING_URL: "https://hc-ping.com/abc/" })).toBe("https://hc-ping.com/abc");
    expect(() => healthcheckUrlFromEnv({ HEALTHCHECK_PING_URL: "hc-ping.com/abc" })).toThrow(/https/);
  });

  it("sinal de vida e de falha; erro não lança e não mostra a URL", async () => {
    const calls: { url: string; body: string }[] = [];
    const ok = (async (url: string, init: RequestInit) => (calls.push({ url, body: String(init.body) }), new Response("OK"))) as unknown as typeof fetch;
    expect(await pingHealthcheck("https://hc-ping.com/abc", "ok", "rodada ok", { fetch: ok })).toEqual({ ok: true });
    expect(await pingHealthcheck("https://hc-ping.com/abc", "fail", "x".repeat(20_000), { fetch: ok })).toEqual({ ok: true });
    expect(calls.map((c) => [c.url, c.body.length])).toEqual([
      ["https://hc-ping.com/abc", 9],
      ["https://hc-ping.com/abc/fail", 10_000],
    ]);
    const down = (async (url: string) => {
      throw new TypeError(`fetch failed: ${url}`);
    }) as unknown as typeof fetch;
    expect(await pingHealthcheck("https://hc-ping.com/abc", "ok", "", { fetch: down })).toEqual({ ok: false, error: "fetch failed: <HEALTHCHECK_PING_URL>" });
    const refused = (async () => new Response("not found", { status: 404 })) as unknown as typeof fetch;
    expect(await pingHealthcheck("https://hc-ping.com/abc", "ok", "", { fetch: refused })).toEqual({ ok: false, error: "HTTP 404" });
  });
});
