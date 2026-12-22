/** `ota.verify` em banco efêmero (PGlite), como `qe_worker`, com um leitor de anúncios falso. */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAmenityMap, loadAttributeDefinitions } from "@qe/content";
import { syncAttributeCatalog } from "@qe/curation";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { contentHash, type ExternalRecord, type ListingRead, type ListingReader, type NormalizedFields, type SourceBatch } from "@qe/sources";
import { batchGateFailures } from "./gates";
import { importBatch } from "./import";
import { planVerification, verifyListings } from "./verify";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
const amenities = loadAmenityMap();
const LARGO = { lat: -21.1105, lng: -44.177 };
const east = (m: number) => ({ lat: LARGO.lat, lng: LARGO.lng + m / (111_320 * Math.cos((LARGO.lat * Math.PI) / 180)) });
const NOW = new Date("2026-12-21T10:00:00Z");
// Relógio sempre para frente: a validade das observações (valid_from ≤ valid_to) exige.
let clockMs = Date.UTC(2026, 11, 21, 8, 0);
const tick = () => new Date((clockMs += 60_000));
const advanceTo = (d: Date) => {
  clockMs = Math.max(clockMs, d.getTime());
};

const meter = (requests = 10) => ({ source: "booking", requests, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] });

function booking(slug: string, name: string, m: number, day: string, extra: Partial<NormalizedFields> = {}): ExternalRecord {
  const fields: NormalizedFields = {
    name,
    kind: "pousada",
    location: { ...east(m), precision: "exact" },
    amenities: ["Piscina ao ar livre", "Jardim"],
    parking: "on_site",
    listing: { verifiedAt: day },
    ...extra,
  };
  return { externalId: slug, url: `https://www.booking.com/hotel/br/${slug}.html`, fetchedAt: `${day}T09:00:00.000Z`, contentHash: contentHash(fields), fields, raw: {} };
}

function discovery(records: ExternalRecord[], over: Partial<SourceBatch> = {}): SourceBatch {
  const t = tick();
  return {
    source: "booking_coleta",
    destination: "tiradentes",
    revision: t.toISOString(),
    mode: "discovery",
    collectedAt: t.toISOString(),
    complete: true,
    meter: meter(),
    records,
    notes: [],
    ...over,
  };
}

const importDiscovery = (records: ExternalRecord[], over: Partial<SourceBatch> = {}) =>
  importBatch(db, { batch: discovery(records, over), destinationName: "Tiradentes", amenities, now: tick() });

/** Leitor falso: cada anúncio responde o que o teste mandar; conta leituras e fechamento. */
function fakeReader(answers: Record<string, ListingRead>) {
  const reads: string[] = [];
  let closed = false;
  const reader: ListingReader = {
    async read(id) {
      reads.push(id);
      return answers[id] ?? { status: "unavailable", reason: "no answer" };
    },
    meter: { summary: () => meter(reads.length) },
    async close() {
      closed = true;
    },
  };
  return { reader, reads, closed: () => closed };
}

const verify = (answers: Record<string, ListingRead>, over: Partial<Parameters<typeof verifyListings>[1]> = {}) => {
  const fake = fakeReader(answers);
  advanceTo(over.now ?? NOW);
  const run = verifyListings(db, {
    destination: "tiradentes",
    destinationName: "Tiradentes",
    source: "booking_coleta",
    amenities,
    now: NOW,
    openReader: async () => fake.reader,
    ...over,
  });
  return { run, fake };
};

async function linkOf(externalId: string) {
  const [r] = await db
    .select({ link: schema.bookingLink })
    .from(schema.bookingLink)
    .innerJoin(schema.externalRef, eq(schema.externalRef.id, schema.bookingLink.externalRefId))
    .where(eq(schema.externalRef.externalId, externalId));
  return r!.link;
}

async function attrs(propertyId: string) {
  const rows = await db
    .select({ key: schema.attributeDefinition.key, state: schema.attributeValue.state })
    .from(schema.attributeValue)
    .innerJoin(schema.attributeDefinition, eq(schema.attributeDefinition.id, schema.attributeValue.attributeId))
    .where(eq(schema.attributeValue.propertyId, propertyId));
  return Object.fromEntries(rows.map((r) => [r.key, r.state]));
}

const day = (d: Date | null) => d?.toISOString().slice(0, 10);

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await db.transaction((tx) => syncAttributeCatalog(tx, loadAttributeDefinitions(), () => {}).then(() => undefined));
  await client.exec("SET ROLE qe_worker");
  // Três hotéis: dois lidos há 11 dias, um ontem.
  const r = await importDiscovery([
    booking("pousada-a", "Pousada A", 0, "2026-12-10"),
    booking("pousada-b", "Pousada B", 2000, "2026-12-10"),
    booking("pousada-c", "Pousada C", 4000, "2026-12-20"),
  ]);
  expect(r.status).toBe("promoted");
}, 60_000);
afterAll(async () => {
  await client.close();
});

describe("planVerification", () => {
  it("relê só os links checados há staleAfterDays dias ou mais, os mais antigos primeiro", async () => {
    const plan = await planVerification(db, { destination: "tiradentes", source: "booking_coleta", now: NOW });
    expect(plan.map((p) => p.externalId)).toEqual(["pousada-a", "pousada-b"]);
    // Checado no dia 15 (6 dias antes do dia 21) entra; no dia 16, não.
    expect((await planVerification(db, { destination: "tiradentes", source: "booking_coleta", now: new Date("2026-12-16T23:00:00Z") })).length).toBe(2);
    expect((await planVerification(db, { destination: "tiradentes", source: "booking_coleta", now: new Date("2026-12-15T23:00:00Z") })).length).toBe(0);
    expect((await planVerification(db, { destination: "tiradentes", source: "booking_coleta", now: NOW, all: true })).length).toBe(3);
    expect(await planVerification(db, { destination: "tiradentes", source: "airbnb_coleta", now: NOW })).toEqual([]);
  });

  it("recusa janela que deixaria o link vencer antes da releitura", async () => {
    await expect(planVerification(db, { destination: "tiradentes", source: "booking_coleta", staleAfterDays: 14 })).rejects.toThrow(/staleAfterDays/);
  });
});

describe("verifyListings", () => {
  it("sem nada a reler, não abre o leitor", async () => {
    let opened = false;
    const r = await verifyListings(db, {
      destination: "tiradentes",
      destinationName: "Tiradentes",
      source: "airbnb_coleta",
      amenities,
      now: NOW,
      openReader: async () => {
        opened = true;
        throw new Error("não devia abrir");
      },
    });
    expect(opened).toBe(false);
    expect(r).toMatchObject({ planned: 0, changed: false, import: null });
  });

  it("página lida renova a verificação e atualiza comodidades; 404 deixa o link quebrado", async () => {
    const before = await linkOf("pousada-a");
    const { run, fake } = verify({
      // Releitura de hoje: o jardim sumiu do anúncio.
      "pousada-a": { status: "ok", record: booking("pousada-a", "Pousada A", 0, "2026-12-21", { amenities: ["Piscina ao ar livre"] }) },
      "pousada-b": { status: "gone", reason: "HTTP 404" },
    });
    const r = await run;
    expect(fake.reads).toEqual(["pousada-a", "pousada-b"]);
    expect(fake.closed()).toBe(true);
    expect(r).toMatchObject({ planned: 2, read: { ok: 1, gone: 1, unavailable: 0 }, broken: 1, aborted: false, goneSuspicious: false, changed: true });
    expect(r.import?.status).toBe("promoted");

    const a = await linkOf("pousada-a");
    expect(a.id).toBe(before.id);
    expect(a.status).toBe("ok");
    expect(day(a.verifiedAt)).toBe("2026-12-21");
    // Comodidade ausente no anúncio volta a "a confirmar" (sem linha), nunca "não".
    expect(await attrs(a.propertyId)).toEqual({ piscina: "yes", estacionamento: "yes" });

    const b = await linkOf("pousada-b");
    expect(b.status).toBe("broken");
    expect(day(b.verifiedAt)).toBe("2026-12-10");
    expect(b.checkedAt?.toISOString()).toBe(NOW.toISOString());

    const events = await db.select().from(schema.jobEvent).where(and(eq(schema.jobEvent.job, "ota.verify"), eq(schema.jobEvent.subjectId, b.id)));
    expect(events).toHaveLength(1);
    expect(events[0]!.level).toBe("warn");

    // A checagem de hoje (sucesso ou quebrado) tira os dois da próxima rodada.
    expect(await planVerification(db, { destination: "tiradentes", source: "booking_coleta", now: NOW })).toEqual([]);

    // A releitura anda com o last_seen_at, não com o last_discovered_at (denominador da cobertura).
    const [ref] = await db.select().from(schema.externalRef).where(eq(schema.externalRef.externalId, "pousada-a"));
    expect(day(ref!.lastSeenAt)).toBe("2026-12-21");
    expect(day(ref!.lastDiscoveredAt)).toBe("2026-12-10");
  });

  it("reimportar a leitura antiga não desfaz o quebrado nem a verificação mais nova", async () => {
    // Uma descoberta que reaproveita leituras antigas do cache (dia 10) chega depois.
    const r = await importDiscovery([
      booking("pousada-a", "Pousada A", 0, "2026-12-10"),
      booking("pousada-b", "Pousada B", 2000, "2026-12-10"),
      booking("pousada-c", "Pousada C", 4000, "2026-12-20"),
    ]);
    expect(r.status).toBe("promoted");
    expect(day((await linkOf("pousada-a")).verifiedAt)).toBe("2026-12-21");
    expect((await linkOf("pousada-b")).status).toBe("broken");
  });

  it("leitura sem sucesso não muda nada; leituras seguidas sem sucesso param a rodada", async () => {
    const before = await linkOf("pousada-c");
    const later = new Date("2026-12-28T10:00:00Z");
    // Ordem da rodada: C (checado dia 20), B (quebrado dia 21, 10h), A (verificado dia 21, 12h).
    const { run, fake } = verify(
      {
        "pousada-c": { status: "unavailable", reason: "redirected to the city page (blocked)", blocked: true },
        "pousada-b": { status: "unavailable", reason: "HTTP 403", blocked: true },
        "pousada-a": { status: "ok", record: booking("pousada-a", "Pousada A", 0, "2026-12-28") },
      },
      { now: later, maxConsecutiveFailures: 2 },
    );
    const r = await run;
    expect(r).toMatchObject({ read: { ok: 0, unavailable: 2, blocked: 2 }, aborted: true, changed: false, import: null });
    expect(fake.reads).toEqual(["pousada-c", "pousada-b"]);
    expect(fake.closed()).toBe(true);
    const after = await linkOf("pousada-c");
    expect(after.verifiedAt).toEqual(before.verifiedAt);
    expect(after.checkedAt).toEqual(before.checkedAt);
    expect(day((await linkOf("pousada-a")).verifiedAt)).toBe("2026-12-21");
  });

  it("anúncios fora do ar demais na mesma rodada não quebram nenhum link", async () => {
    const later = new Date("2026-12-28T10:00:00Z");
    const gone: ListingRead = { status: "gone", reason: "HTTP 404" };
    // Até 3 anúncios fora do ar sempre valem, mesmo que sejam todos os da rodada.
    const { run } = verify({ "pousada-a": gone, "pousada-b": gone, "pousada-c": gone }, { now: later, maxGoneRate: 0.2 });
    const r = await run;
    expect(r.read.gone).toBe(3);
    expect(r.goneSuspicious).toBe(false);
    expect(r.broken).toBe(3);
    // Quatro de quatro fora do ar passa do limite (3, ou 20% da rodada): suspeita de bloqueio.
    await importDiscovery(
      ["d", "e", "f", "g"].map((x, i) => booking(`pousada-${x}`, `Pousada ${x.toUpperCase()}`, 6000 + i * 2000, "2026-12-10")),
    );
    const { run: run2 } = verify(
      { "pousada-d": gone, "pousada-e": gone, "pousada-f": gone, "pousada-g": gone },
      { now: later },
    );
    const r2 = await run2;
    expect(r2.read.gone).toBe(4);
    expect(r2.goneSuspicious).toBe(true);
    expect(r2.broken).toBe(0);
    expect((await linkOf("pousada-d")).status).toBe("ok");
    const [err] = await db.select().from(schema.jobEvent).where(and(eq(schema.jobEvent.job, "ota.verify"), eq(schema.jobEvent.level, "error")));
    expect(err?.message).toMatch(/suspeita de bloqueio/);
  });

  it("o 404 não vale para o link que mudou durante a rodada", async () => {
    const later = new Date("2026-12-29T10:00:00Z");
    const d = await linkOf("pousada-d");
    const e = await linkOf("pousada-e");
    const bl = schema.bookingLink;
    // Ordem da rodada: D, E, F, G (checados no dia 10). A, B e C foram checados no dia 28.
    const { run } = verify(
      {},
      {
        now: later,
        openReader: async () => ({
          meter: { summary: () => meter(4) },
          async read(id): Promise<ListingRead> {
            // Enquanto a rodada lia: D passou para outro anúncio (curadoria) e E foi checado de novo.
            if (id === "pousada-d") await db.update(bl).set({ externalRefId: null }).where(eq(bl.id, d.id));
            if (id === "pousada-e") await db.update(bl).set({ checkedAt: new Date("2026-12-29T09:00:00Z") }).where(eq(bl.id, e.id));
            return id === "pousada-d" || id === "pousada-e" ? { status: "gone", reason: "HTTP 404" } : { status: "unavailable", reason: "timeout" };
          },
          async close() {},
        }),
      },
    );
    const r = await run;
    expect(r).toMatchObject({ planned: 4, read: { gone: 2, unavailable: 2 }, goneSuspicious: false, broken: 0, changed: false });
    const [dAfter] = await db.select().from(bl).where(eq(bl.id, d.id));
    const [eAfter] = await db.select().from(bl).where(eq(bl.id, e.id));
    expect(dAfter!.status).toBe("ok");
    expect(eAfter!.status).toBe("ok");
    expect(eAfter!.checkedAt?.toISOString()).toBe("2026-12-29T09:00:00.000Z");
  });
});

describe("portões do lote do ota.verify", () => {
  const recs = (n: number, fields: Partial<NormalizedFields> = {}) =>
    Array.from({ length: n }, (_, i) => booking(`v-${i}`, `V ${i}`, i * 300, "2026-12-21", fields));
  const verifyBatch = (records: ExternalRecord[], over: Partial<SourceBatch> = {}): SourceBatch => ({
    ...discovery(records),
    mode: "verify",
    revision: `verify:${tick().toISOString()}`,
    ...over,
  });

  it("só o campo esvaziado vale: falhas, lote incompleto e contagem menor não retêm", () => {
    const previous = { seen: 100, filled_name: 100, filled_location: 100, filled_verified: 100, filled_amenities: 95 };
    const failing = { ...meter(30), failures: 20, failureRate: 0.67 };
    expect(batchGateFailures(verifyBatch(recs(10), { complete: false, meter: failing }), previous)).toEqual([]);
    expect(batchGateFailures(verifyBatch(recs(12, { amenities: [] })), previous)).toEqual([expect.stringMatching(/^field_emptied: amenities/)]);
    // Amostra pequena (poucos links vencendo no dia) não é comparada.
    expect(batchGateFailures(verifyBatch(recs(3, { amenities: [] })), previous)).toEqual([]);
  });

  it("a descoberta não usa o lote do ota.verify como linha de base da contagem", async () => {
    // A descoberta anterior deste arquivo trouxe 4 hotéis; esta traz 5.
    const base = Array.from({ length: 5 }, (_, i) => booking(`base-${i}`, `Base ${i}`, 20_000 + i * 300, "2026-12-21"));
    expect((await importDiscovery(base)).status).toBe("promoted");
    const v = await importBatch(db, { batch: verifyBatch(recs(20)), destinationName: "Tiradentes", amenities, now: tick() });
    expect(v.status).toBe("promoted");
    // Contra o ota.verify (20 registros), 5 seria queda; contra a descoberta anterior (5), não é.
    const d = await importDiscovery(base);
    expect(d.gateFailures).toEqual([]);
    expect(d.status).toBe("promoted");
  });

  it("lote pequeno do ota.verify não vira a referência do próximo", async () => {
    // Referência: o lote de 20 com comodidades (a descoberta de 5 também é amostra pequena).
    const small = await importBatch(db, { batch: verifyBatch(recs(1, { amenities: [] })), destinationName: "Tiradentes", amenities, now: tick() });
    expect(small.status).toBe("promoted");
    const next = await importBatch(db, { batch: verifyBatch(recs(20, { amenities: [] })), destinationName: "Tiradentes", amenities, now: tick() });
    expect(next.status).toBe("held");
    expect(next.gateFailures).toEqual([expect.stringMatching(/^field_emptied: amenities/)]);
  });
});

describe("nota do anúncio (ADR-0017)", () => {
  const rated = (day: string, rating?: NormalizedFields["rating"], over: Partial<ExternalRecord> = {}) => ({
    ...booking("nota-a", "Pousada Nota", 60_000, day, { rating }),
    ...over,
  });
  const importVerify = (records: ExternalRecord[]) =>
    importBatch(db, { batch: { ...discovery(records), mode: "verify", revision: `verify:${tick().toISOString()}` }, destinationName: "Tiradentes", amenities, now: tick() });
  async function ratingOf(externalId: string) {
    const [r] = await db
      .select({ rating: schema.listingRating })
      .from(schema.listingRating)
      .innerJoin(schema.externalRef, eq(schema.externalRef.id, schema.listingRating.externalRefId))
      .where(eq(schema.externalRef.externalId, externalId));
    return r?.rating;
  }
  const nine = { score: 9.4, scale: 10 as const, reviewCount: 171, subscores: [{ key: "hotel_clean", label: "Limpeza", score: 9.5 }] };

  it("página lida com nota grava uma linha por anúncio, com a data da leitura", async () => {
    expect((await importVerify([rated("2026-12-21", nine)])).status).toBe("promoted");
    const r = await ratingOf("nota-a");
    expect(r).toMatchObject({ score: "9.40", scale: 10, reviewCount: 171, subscores: nine.subscores });
    expect(r!.observedAt.toISOString()).toBe("2026-12-21T09:00:00.000Z");
    // Ler de novo com uma avaliação a mais atualiza a mesma linha.
    await importVerify([rated("2026-12-22", { ...nine, reviewCount: 172 })]);
    expect(await ratingOf("nota-a")).toMatchObject({ reviewCount: 172 });
  });

  it("leitura mais antiga (cache da descoberta) ou parcial não muda a nota", async () => {
    await importVerify([rated("2026-12-15", { ...nine, score: 7 })]);
    await importVerify([rated("2026-12-15")]);
    await importVerify([rated("2026-12-23", undefined, { partial: true })]);
    expect(await ratingOf("nota-a")).toMatchObject({ score: "9.40", reviewCount: 172 });
  });

  it("página lida sem nota apaga a anterior", async () => {
    await importVerify([rated("2026-12-23")]);
    expect(await ratingOf("nota-a")).toBeUndefined();
  });

  it("nota sumindo de todas as páginas retém o lote (layout novo)", () => {
    const previous = { seen: 100, filled_name: 100, filled_location: 100, filled_verified: 100, filled_amenities: 95, filled_rating: 80 };
    const recs = Array.from({ length: 12 }, (_, i) => booking(`r-${i}`, `R ${i}`, i * 300, "2026-12-21"));
    expect(batchGateFailures({ ...discovery(recs), mode: "verify" }, previous)).toEqual([expect.stringMatching(/^field_emptied: rating/)]);
  });
});

describe("lista de comodidades do anúncio (ADR-0017)", () => {
  const listed = (day: string, extra: Partial<NormalizedFields> = {}, over: Partial<ExternalRecord> = {}) => ({
    ...booking("lista-a", "Pousada Lista", 70_000, day, extra),
    ...over,
  });
  const importVerify = (records: ExternalRecord[]) =>
    importBatch(db, { batch: { ...discovery(records), mode: "verify", revision: `verify:${tick().toISOString()}` }, destinationName: "Tiradentes", amenities, now: tick() });
  async function listOf(externalId: string) {
    const [r] = await db
      .select({ list: schema.listingAmenities })
      .from(schema.listingAmenities)
      .innerJoin(schema.externalRef, eq(schema.externalRef.id, schema.listingAmenities.externalRefId))
      .where(eq(schema.externalRef.externalId, externalId));
    return r?.list;
  }
  const groups = [
    { name: "Área ao ar livre", items: ["Jardim"] },
    { name: "Piscina", items: ["Piscina ao ar livre"] },
  ];

  it("página lida grava os grupos; sem grupos, um grupo só com as comodidades", async () => {
    await importVerify([listed("2026-12-21", { amenityGroups: groups })]);
    const r = await listOf("lista-a");
    expect(r!.groups).toEqual(groups);
    expect(r!.observedAt.toISOString()).toBe("2026-12-21T09:00:00.000Z");
    await importVerify([listed("2026-12-22")]);
    expect((await listOf("lista-a"))!.groups).toEqual([{ items: ["Piscina ao ar livre", "Jardim"] }]);
  });

  it("leitura mais antiga ou parcial não muda a lista; página lida sem comodidades apaga", async () => {
    await importVerify([listed("2026-12-15", { amenityGroups: groups })]);
    await importVerify([listed("2026-12-23", { amenityGroups: groups }, { partial: true })]);
    expect((await listOf("lista-a"))!.groups).toEqual([{ items: ["Piscina ao ar livre", "Jardim"] }]);
    await importVerify([listed("2026-12-23", { amenities: [] })]);
    expect(await listOf("lista-a")).toBeUndefined();
  });
});
