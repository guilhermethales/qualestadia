/** reviews.refresh em banco efêmero (PGlite), como `qe_worker`, com o Google e a IA simulados. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDestination, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { ProviderStoppedError, zeroUsage, type LlmClient } from "@qe/llm";
import { GoogleStoppedError, type GoogleReader, type PlaceReviews } from "./dataforseo";
import { decidePlace, pendingPlaces, refreshReviews, type RefreshReviewsInput } from "./refresh";
import { loadReviewGuide, type SummaryOutput } from "./summary";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let destinationId: string;
const guide = loadReviewGuide();
const LARGO = { lat: -21.1104, lng: -44.1769 };
const DAY = 86_400_000;
const T0 = new Date("2026-12-24T12:00:00Z");
const after = (days: number) => new Date(T0.getTime() + days * DAY);

const read = (n: number, over: Partial<PlaceReviews> = {}): PlaceReviews => {
  const reviews = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, text: `Texto ${i}`, stars: 5, date: "2026-11-01" }));
  return { score: 4.6, reviewCount: 120, ids: reviews.map((r) => r.id), reviews, ...over };
};
const output: SummaryOutput = {
  resumo: "Os hóspedes elogiam a limpeza dos quartos e a atenção da equipe durante toda a estadia, do começo ao fim. Também falam bem do café servido de manhã.",
  elogios: [{ tema: "Quartos limpos", topico: "limpeza", ids: [1, 2, 3] }],
  atencao: [],
  topicos: [{ topico: "limpeza", positivos: [1, 2, 3], negativos: [] }],
};

/** Google simulado: acha o lugar pelo nome (`places`) e devolve `next` em toda leitura. */
function fakes(places: Record<string, { title: string; m?: number } | null>, next: () => PlaceReviews = () => read(10)) {
  const calls = { places: [] as string[], depths: [] as number[], llm: 0 };
  const google: GoogleReader = {
    async places(qs) {
      calls.places.push(...qs.map((q) => q.keyword));
      const found = new Map(
        qs.map((q) => {
          const hit = Object.entries(places).find(([name]) => q.keyword.startsWith(name))?.[1] ?? null;
          return [q.id, hit && { placeId: `place-${hit.title}`, title: hit.title, location: { lat: q.location.lat + (hit.m ?? 0) / 111_000, lng: q.location.lng } }] as const;
        }),
      );
      return { found, costUsd: 0.0015 * qs.length };
    },
    async reviews(qs) {
      calls.depths.push(...qs.map((q) => q.depth));
      return { found: new Map(qs.map((q) => [q.id, next()])), costUsd: 0.001 * qs.length };
    },
  };
  const llm = { json: async () => (calls.llm++, { value: output, usage: { ...zeroUsage(), costUsd: 0.003 } }) } as unknown as LlmClient;
  return { google, llm, calls };
}

const run = (f: Pick<RefreshReviewsInput, "google" | "llm">, now = T0, over: Partial<RefreshReviewsInput> = {}, limit?: number) =>
  refreshReviews(db, {
    config: { slug: "tiradentes", name: "Tiradentes", municipalities: [{ uf: "MG", name: "Tiradentes" }], googleReviews: limit ? { limit } : {} },
    guide,
    now: () => now,
    ...f,
    ...over,
  });

let rooms = 0;
async function add(name: string, opts: { precision?: "entrance" | "approx"; booking?: boolean; airbnb?: boolean; kind?: "pousada" | "casa"; status?: "published" | "draft" } = {}) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const [p] = await db.insert(schema.property).values({ destinationId, slug, name, kind: opts.kind ?? "pousada", location: LARGO, locationPrecision: opts.precision ?? "entrance", status: opts.status ?? "published" }).returning();
  if (opts.booking !== false) await db.insert(schema.bookingLink).values({ propertyId: p!.id, channel: "booking", url: `https://www.booking.com/hotel/br/${slug}.html`, status: "ok", verifiedAt: T0 });
  if (opts.airbnb) await db.insert(schema.bookingLink).values({ propertyId: p!.id, channel: "airbnb", url: `https://www.airbnb.com.br/rooms/${1000 + ++rooms}`, status: "ok", verifiedAt: T0 });
  return p!.id;
}
const summaries = () => db.select().from(schema.reviewSummary);
const ratings = () => db.select().from(schema.listingRating);

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await client.exec("SET ROLE qe_worker");
  destinationId = (await db.transaction((tx) => ensureDestination(tx, "tiradentes", "Tiradentes"))) as unknown as string;
  const [d] = await db.select({ id: schema.destination.id }).from(schema.destination).where(eq(schema.destination.slug, "tiradentes"));
  destinationId = d!.id;
}, 60_000);
afterAll(() => client.close());
beforeEach(async () => {
  await client.exec("RESET ROLE; TRUNCATE google_place, review_summary, listing_rating, external_ref, raw.record, booking_link, property CASCADE; SET ROLE qe_worker");
});

describe("reviews.refresh", () => {
  it("liga sozinha só com o mesmo nome e perto; o resto espera ou fica fora", async () => {
    await add("Pousada Alfa");
    await add("Pousada Beta");
    await add("Pousada Gama");
    await add("Pousada Delta");
    await add("Sem ponto exato", { precision: "approx" });
    await add("Sem Booking", { booking: false });
    await add("Rascunho", { status: "draft" });
    const f = fakes({ "Pousada Alfa": { title: "Pousada Alfa" }, "Pousada Beta": { title: "Pousada Beta", m: 400 }, "Pousada Gama": { title: "Restaurante do Zé" } });
    const r = await run(f);
    expect(f.calls.places).toHaveLength(4);
    expect(f.calls.places).toContain("Pousada Alfa Tiradentes MG");
    expect(r).toMatchObject({ candidates: 4, enrolled: 4, matched: 1, notFound: 1, read: 1, failed: 0, changed: true, summaries: { approved: 1 } });
    expect(r.pending.map((p) => p.slug).sort()).toEqual(["pousada-beta", "pousada-gama"]);
    expect(await ratings()).toMatchObject([{ score: "4.60", scale: 5, reviewCount: 120 }]);
    expect(await summaries()).toMatchObject([{ status: "approved", text: output.resumo, praises: [{ theme: "Quartos limpos", reviews: 3 }], reviewsRead: 10 }]);

    // Uma pessoa decide: aceita uma, recusa a outra.
    expect(await pendingPlaces(db, "tiradentes")).toHaveLength(2);
    await decidePlace(db, "tiradentes", "pousada-beta", true);
    await decidePlace(db, "tiradentes", "pousada-gama", false);
    expect(await pendingPlaces(db, "tiradentes")).toEqual([]);
    const again = await run(f, after(1));
    expect(again).toMatchObject({ planned: { lookups: 0, checks: 0, fullReads: 1, summaries: 1 }, read: 1 });
    expect(await ratings()).toHaveLength(2);
  });

  it("só no Airbnb: entra pousada com nome próprio, sem repetir a que já está na lista", async () => {
    const airbnb = { booking: false, airbnb: true, precision: "approx" as const };
    await add("Pousada Alfa");
    // Com Booking entra qualquer nome e tipo, procurado como está.
    await add("Suíte Dois", { kind: "casa" });
    await add("Pousada Alfa, Quarto 16", airbnb);
    await add("Pousada Beta, Quarto com duas camas 2", airbnb);
    await add("Pousada Gama - Suíte Luxo", airbnb);
    await add("Quarto Deluxe", airbnb);
    await add("Pouso Delta", { ...airbnb, kind: "casa" });
    const f = fakes({ "Pousada Beta": { title: "Beta Pousada", m: 400 }, "Pousada Gama": { title: "Pousada Gama", m: 700 } });
    const r = await run(f);
    expect(f.calls.places.sort()).toEqual(["Pousada Alfa Tiradentes MG", "Pousada Beta Tiradentes MG", "Pousada Gama Tiradentes MG", "Suíte Dois Tiradentes MG"]);
    // Ponto do Airbnb é deslocado: até 500 m com o mesmo nome; mais longe, uma pessoa decide.
    expect(r).toMatchObject({ candidates: 4, matched: 1, notFound: 2 });
    expect(r.pending.map((p) => p.title)).toEqual(["Pousada Gama"]);
  });

  it("o limite do piloto vale entre rodadas", async () => {
    for (const n of ["Um", "Dois", "Tres"]) await add(`Pousada ${n}`);
    const f = fakes({});
    expect(await run(f, T0, {}, 2)).toMatchObject({ candidates: 3, enrolled: 2, notFound: 2 });
    expect(await run(f, after(1), {}, 2)).toMatchObject({ enrolled: 2, planned: { lookups: 0 }, changed: false });
    // 90 dias depois, procura de novo quem não estava no Maps.
    expect(await run(f, after(91), {}, 2)).toMatchObject({ planned: { lookups: 2 } });
  });

  it("antes de 15 dias não gasta nada; depois, só a leitura curta se nada mudou", async () => {
    await add("Pousada Alfa");
    const f = fakes({ "Pousada Alfa": { title: "Pousada Alfa" } });
    await run(f);
    expect(f.calls).toMatchObject({ depths: [100], llm: 1 });
    expect(await run(f, after(14))).toMatchObject({ googleUsd: 0, llmUsd: 0, changed: false });
    const r = await run(f, after(15));
    expect(r).toMatchObject({ planned: { checks: 1, fullReads: 0, summaries: 0 }, read: 1, changed: true });
    expect(f.calls).toMatchObject({ depths: [100, 10], llm: 1 });
    expect((await ratings())[0]!.observedAt).toEqual(after(15));
  });

  it("5 comentários novos ou nota diferente: relê tudo e refaz o resumo; menos que isso, não", async () => {
    await add("Pousada Alfa");
    let now = read(10);
    const f = fakes({ "Pousada Alfa": { title: "Pousada Alfa" } }, () => now);
    await run(f);
    now = read(10, { ids: ["n1", "n2", "n3", "n4", "r0"] });
    expect(await run(f, after(15))).toMatchObject({ planned: { fullReads: 0 } });
    now = read(10, { ids: ["n1", "n2", "n3", "n4", "n5"] });
    expect(await run(f, after(30))).toMatchObject({ planned: { checks: 1, fullReads: 1, summaries: 1 } });
    now = read(10, { score: 4.5 });
    expect(await run(f, after(45))).toMatchObject({ planned: { checks: 1, fullReads: 1, summaries: 1 } });
    expect(f.calls.llm).toBe(3);
  });

  it("a IA parou: guarda o que foi lido e resume na próxima, sem pagar a leitura de novo", async () => {
    await add("Pousada Alfa");
    const f = fakes({ "Pousada Alfa": { title: "Pousada Alfa" } });
    const broke = { json: async () => Promise.reject(new ProviderStoppedError("sem saldo")) } as unknown as LlmClient;
    expect(await run({ google: f.google, llm: broke })).toMatchObject({ read: 1, stopped: "sem saldo", changed: true });
    expect(await summaries()).toEqual([]);
    expect(await run(f, after(1))).toMatchObject({ googleUsd: 0, summaries: { approved: 1 } });
    expect(f.calls.depths).toEqual([100]);
  });

  it("respeita o teto de gasto da IA", async () => {
    for (let i = 0; i < 12; i++) await add(`Pousada Numero ${"abcdefghijkl"[i]!.repeat(6)}`);
    const places = Object.fromEntries((await db.select({ name: schema.property.name }).from(schema.property)).map((p) => [p.name, { title: p.name }]));
    const r = await run(fakes(places), T0, { maxLlmUsd: 0.006 });
    expect(r.matched).toBe(12);
    expect(r.stopped).toContain("teto");
    // Até 4 em paralelo podem terminar depois de o teto ser atingido.
    expect(r.summaries.approved).toBeLessThanOrEqual(6);
    expect(await summaries()).toHaveLength(r.summaries.approved);
  });

  it("poucos comentários: guarda a nota, sem resumo, sem chamar a IA", async () => {
    await add("Pousada Alfa");
    const f = fakes({ "Pousada Alfa": { title: "Pousada Alfa" } }, () => read(3));
    expect(await run(f)).toMatchObject({ summaries: { insufficient: 1 }, llmUsd: 0 });
    expect(await ratings()).toHaveLength(1);
    expect(f.calls.llm).toBe(0);
  });

  it("sem saldo no Google: para e avisa; prévia não chama nem grava", async () => {
    await add("Pousada Alfa");
    const f = fakes({});
    expect(await run({}, T0, { dryRun: true })).toMatchObject({ planned: { lookups: 1 }, changed: false });
    const stopped: GoogleReader = { ...f.google, places: () => Promise.reject(new GoogleStoppedError("Payment Required")) };
    expect(await run({ google: stopped, llm: f.llm })).toMatchObject({ stopped: "Payment Required", changed: false });
    expect(await db.select().from(schema.googlePlace)).toEqual([]);
  });

  it("dois cadastros para o mesmo lugar: o segundo espera a decisão", async () => {
    await add("Pousada Alfa");
    await add("Pousada Alfa Anexo");
    const f = fakes({ "Pousada Alfa Anexo": { title: "Pousada Alfa" }, "Pousada Alfa": { title: "Pousada Alfa" } });
    const g: GoogleReader = { ...f.google, places: async (qs) => ({ costUsd: 0, found: new Map(qs.map((q) => [q.id, { placeId: "um-so", title: q.keyword.replace(" Tiradentes MG", ""), location: q.location }])) }) };
    const r = await run({ google: g, llm: f.llm });
    expect(r.matched).toBe(1);
    expect(r.pending).toHaveLength(1);
    await expect(decidePlace(db, "tiradentes", r.pending[0]!.slug, true)).rejects.toThrow(/already belongs/);
  });
});
