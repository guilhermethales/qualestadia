/** `price.collect` em banco efêmero (PGlite), como `qe_worker`, com um leitor de preços falso. */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAmenityMap, loadAttributeDefinitions } from "@qe/content";
import { syncAttributeCatalog } from "@qe/curation";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { contentHash, type ExternalRecord, type NormalizedFields, type PriceQuery, type PriceRead, type PriceReader } from "@qe/sources";
import { importBatch } from "./import";
import { collectPrices, pricesCollectedToday } from "./prices";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
const amenities = loadAmenityMap();
const LARGO = { lat: -21.1105, lng: -44.177 };
const east = (m: number) => ({ lat: LARGO.lat, lng: LARGO.lng + m / (111_320 * Math.cos((LARGO.lat * Math.PI) / 180)) });
// Segunda-feira, 21/12/2026, 7h em Brasília.
const NOW = new Date("2026-12-21T10:00:00Z");
const meter = (requests = 1) => ({ source: "booking", requests, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] });

function hotel(slug: string, name: string, m: number): ExternalRecord {
  const fields: NormalizedFields = { name, kind: "pousada", location: { ...east(m), precision: "exact" }, amenities: ["Jardim"], listing: { verifiedAt: "2026-12-20" } };
  return { externalId: slug, url: `https://www.booking.com/hotel/br/${slug}.html`, fetchedAt: "2026-12-20T09:00:00.000Z", contentHash: contentHash(fields), fields, raw: {} };
}

/** Leitor falso: cada busca devolve o que `answer` mandar; guarda as buscas. */
function fakeReader(answer: (q: PriceQuery) => { reads: PriceRead[]; complete: boolean }) {
  const queries: PriceQuery[] = [];
  let closed = false;
  const reader: PriceReader = {
    async search(q) {
      queries.push(q);
      return answer(q);
    },
    meter: { summary: () => meter(queries.length) },
    async close() {
      closed = true;
    },
  };
  return { reader, queries, closed: () => closed };
}

const read = (externalId: string, total: number): PriceRead => ({ externalId, total, taxesIncluded: "unknown" });
const everyone = () => ({ reads: [read("preco-a", 100_000), read("preco-b", 140_000), read("nao-vinculado", 90_000)], complete: true });

const collect = (reader: PriceReader, over: Partial<Parameters<typeof collectPrices>[1]> = {}) =>
  collectPrices(db, { destination: "tiradentes", source: "booking_coleta", occupancies: [{ adults: 2, children: 0 }], openReader: async () => reader, now: NOW, ...over });

async function samples() {
  return db
    .select({ externalId: schema.externalRef.externalId, q: schema.priceQuote })
    .from(schema.priceQuote)
    .innerJoin(schema.externalRef, eq(schema.externalRef.id, schema.priceQuote.externalRefId))
    .orderBy(schema.priceQuote.checkin, schema.externalRef.externalId);
}

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await db.transaction((tx) => syncAttributeCatalog(tx, loadAttributeDefinitions(), () => {}).then(() => undefined));
  await client.exec("SET ROLE qe_worker");
  const t = new Date("2026-12-20T09:00:00Z").toISOString();
  const r = await importBatch(db, {
    batch: {
      source: "booking_coleta",
      destination: "tiradentes",
      revision: t,
      mode: "discovery",
      collectedAt: t,
      complete: true,
      meter: meter(),
      records: [hotel("preco-a", "Pousada Preço A", 0), hotel("preco-b", "Pousada Preço B", 3000)],
      notes: [],
    },
    destinationName: "Tiradentes",
    amenities,
    now: new Date(t),
  });
  expect(r.status).toBe("promoted");
}, 60_000);
afterAll(async () => {
  await client.close();
});

describe("collectPrices", () => {
  it("prévia busca e conta, sem gravar", async () => {
    const fake = fakeReader(everyone);
    const r = await collect(fake.reader, { dryRun: true });
    expect(r).toMatchObject({ linked: 2, written: 6, empty: false, aborted: false });
    expect(await samples()).toEqual([]);
    expect(await pricesCollectedToday(db, "booking_coleta", "tiradentes", NOW)).toBe(false);
  });

  it("rodízio: 1 fim de semana e 2 dias de semana; uma amostra por anúncio vinculado", async () => {
    const fake = fakeReader(everyone);
    const r = await collect(fake.reader);
    // Segunda, 21/12: o primeiro check-in possível é quarta, 23/12.
    expect(fake.queries).toEqual([
      { checkin: "2026-12-23", checkout: "2026-12-25", adults: 2, children: 0 },
      { checkin: "2026-12-25", checkout: "2026-12-27", adults: 2, children: 0 },
      { checkin: "2026-12-27", checkout: "2026-12-29", adults: 2, children: 0 },
    ]);
    expect(fake.closed()).toBe(true);
    expect(r).toMatchObject({ linked: 2, written: 6, empty: false, aborted: false });
    expect(r.searches.map((s) => [s.kind, s.found, s.matched])).toEqual([
      ["weekday", 3, 2],
      ["weekend", 3, 2],
      ["weekday", 3, 2],
    ]);
    const rows = await samples();
    expect(rows).toHaveLength(6);
    expect(rows.map((x) => x.externalId)).not.toContain("nao-vinculado");
    const first = rows[0]!.q;
    expect(first).toMatchObject({ kind: "quote", checkin: "2026-12-23", adults: 2, children: 0, amountMin: 100_000, per: "total", taxesIncluded: "unknown" });
    // A validade termina no check-in (meia-noite de Brasília), antes dos 14 dias.
    expect(first.validUntil.toISOString()).toBe("2026-12-23T03:00:00.000Z");
    expect(rows.find((x) => x.q.checkin === "2026-12-27")!.q.validUntil.toISOString()).toBe("2026-12-27T03:00:00.000Z");
    expect(await pricesCollectedToday(db, "booking_coleta", "tiradentes", NOW)).toBe(true);
    expect(await pricesCollectedToday(db, "booking_coleta", "tiradentes", new Date("2026-12-22T10:00:00Z"))).toBe(false);
    const [ev] = await db.select().from(schema.jobEvent).where(eq(schema.jobEvent.job, "price.collect"));
    expect(ev).toMatchObject({ level: "info" });
  });

  it("no dia seguinte, as estadias ainda sem amostra", async () => {
    const fake = fakeReader(everyone);
    await collect(fake.reader, { now: new Date("2026-12-22T10:00:00Z") });
    // A de 23/12 já tem amostra; vêm 28 e 29/12 e o fim de semana de 01/01.
    expect(fake.queries.map((q) => q.checkin)).toEqual(["2026-12-28", "2026-12-29", "2027-01-01"]);
  });

  it("amostras vencidas ficam no banco como histórico e não contam no rodízio", async () => {
    const before = (await samples()).length;
    expect(before).toBeGreaterThan(0);
    const later = new Date("2027-01-04T10:00:00Z");
    // Todas venceram (no check-in ou 14 dias depois da coleta), e nenhuma é apagada.
    const fake = fakeReader(() => ({ reads: [], complete: true }));
    const r = await collect(fake.reader, { now: later });
    expect(r.empty).toBe(true);
    expect(await samples()).toHaveLength(before);
    // O rodízio só olha as válidas: as estadias já coletadas voltam a ser candidatas.
    expect(fake.queries).toHaveLength(3);
  });

  it("busca interrompida sem resultado para a rodada e vira erro no job_event", async () => {
    const fake = fakeReader(() => ({ reads: [], complete: false }));
    const r = await collect(fake.reader, { now: new Date("2027-01-05T10:00:00Z") });
    expect(fake.queries).toHaveLength(1);
    expect(r).toMatchObject({ aborted: true, empty: true, written: 0 });
    const [ev] = await db
      .select()
      .from(schema.jobEvent)
      .where(sql`${schema.jobEvent.job} = 'price.collect' and ${schema.jobEvent.level} = 'error'`)
      .orderBy(sql`${schema.jobEvent.id} desc`)
      .limit(1);
    expect(ev?.message).toMatch(/interrompida/);
  });

  it("família de 4 no destino: as buscas de cada ocupação", async () => {
    const fake = fakeReader(everyone);
    await collect(fake.reader, {
      now: new Date("2027-01-06T10:00:00Z"),
      occupancies: [
        { adults: 2, children: 0 },
        { adults: 2, children: 2 },
      ],
    });
    expect(fake.queries.map((q) => `${q.adults}+${q.children}`)).toEqual(["2+0", "2+0", "2+0", "2+2", "2+2", "2+2"]);
  });
});
