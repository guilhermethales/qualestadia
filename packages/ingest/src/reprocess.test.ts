/**
 * Reprocessamento por regra nova (ADR-0032), em banco efêmero (PGlite), como `qe_worker`. O estado
 * antigo é montado pelo próprio importador, com o tipo que as regras de antes davam ao rótulo.
 */
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAmenityMap, loadAttributeDefinitions } from "@qe/content";
import { RESOLVER_REVISION, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { syncAttributeCatalog } from "@qe/curation";
import { contentHash, type AdapterKey, type ExternalRecord, type NormalizedFields, type SourceBatch } from "@qe/sources";
import { importBatch } from "./import";
import { mergeProperties } from "./merge";
import { reprocessDestination, staleDestinations } from "./reprocess";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
const amenities = loadAmenityMap();
const LARGO = { lat: -21.1105, lng: -44.177 };
const east = (m: number) => ({ lat: LARGO.lat, lng: LARGO.lng + m / (111_320 * Math.cos((LARGO.lat * Math.PI) / 180)) });
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 11, 24, 10, clock++));
const DAY = "2026-12-24";

const rec = (externalId: string, fields: NormalizedFields, url?: string): ExternalRecord => ({ externalId, fetchedAt: `${DAY}T09:00:00.000Z`, contentHash: contentHash(fields), fields, raw: {}, url });
function batch(source: AdapterKey, records: ExternalRecord[]): SourceBatch {
  const t = tick();
  return {
    source,
    destination: "tiradentes",
    revision: t.toISOString(),
    mode: "discovery",
    collectedAt: t.toISOString(),
    complete: true,
    meter: { source, requests: 10, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] },
    records,
    notes: [],
  };
}
const run = (b: SourceBatch) => importBatch(db, { batch: b, destinationName: "Tiradentes", amenities, now: tick(), force: true });

async function propertyOf(source: string, externalId: string) {
  const [r] = await db
    .select({ property: schema.property })
    .from(schema.externalRef)
    .innerJoin(schema.source, eq(schema.source.id, schema.externalRef.sourceId))
    .innerJoin(schema.property, eq(schema.property.id, schema.externalRef.propertyId))
    .where(and(eq(schema.source.key, source as schema.SourceKey), eq(schema.externalRef.externalId, externalId)));
  return r!.property;
}
async function currentKinds(propertyId: string) {
  const rows = await db
    .select({ source: schema.source.key, value: schema.claim.value })
    .from(schema.claim)
    .innerJoin(schema.source, eq(schema.source.id, schema.claim.sourceId))
    .where(and(eq(schema.claim.subjectId, propertyId), eq(schema.claim.fieldKey, "core:kind"), isNull(schema.claim.validTo)));
  return Object.fromEntries(rows.map((r) => [r.source, (r.value as { kind: string }).kind]));
}
/** Como estava antes da regra nova: resolvida pela revisão anterior. */
const markOld = (id: string, kind?: "hotel") => db.update(schema.property).set({ resolverRevision: 0, ...(kind ? { kind } : {}) }).where(eq(schema.property.id, id));

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await db.transaction((tx) => syncAttributeCatalog(tx, loadAttributeDefinitions(), () => {}).then(() => undefined));
  await client.exec("SET ROLE qe_worker");
}, 60_000);
afterAll(async () => {
  await client.close();
});

describe("reprocessDestination", () => {
  let solar: string;
  let pousada: string;
  let resort: string;
  let flat: string;

  it("monta o estado antigo: hospedagem nova nasce na revisão atual", async () => {
    // Booking com o tipo que a regra antiga dava ao "Hotel" genérico; "Resort" é categoria específica.
    await run(
      batch("booking_coleta", [
        rec("br/solar", { name: "Solar das Flores", kind: "hotel", kindLabel: "Hotel", location: { ...east(0), precision: "exact" } }),
        rec("br/pousada", { name: "Pousada do Morro", kind: "hotel", kindLabel: "Hotel", location: { ...east(5000), precision: "exact" } }),
        rec("br/resort", { name: "Serra Azul", kind: "hotel", kindLabel: "Resort", location: { ...east(10000), precision: "exact" } }),
      ]),
    );
    // Airbnb: casa inteira (fica com a Solar pela junção abaixo) e um flat que a regra antiga punha como hotel.
    const listing = (id: string, name: string, kind: NormalizedFields["kind"], kindLabel: string, m: number) =>
      rec(id, { name, kind, kindLabel, location: { ...east(m), precision: "approx" }, listing: { verifiedAt: DAY, roomListing: false, hostId: `h-${id}`, title: name } }, `https://www.airbnb.com.br/rooms/${id}`);
    await run(batch("airbnb_coleta", [listing("501", "Casa no Solar", "casa", "Espaço inteiro: casa", 20000), listing("502", "Flat Térreo", "hotel", "Espaço inteiro: flat", 25000)]));

    solar = (await propertyOf("booking_coleta", "br/solar")).id;
    const casa = (await propertyOf("airbnb_coleta", "501")).id;
    const destinationId = (await propertyOfDest()).id;
    await db.transaction((tx) => mergeProperties({ tx, destinationId, now: tick(), log: () => {}, bump: () => {} }, solar, casa, "name_distance", 0.9));
    pousada = (await propertyOf("booking_coleta", "br/pousada")).id;
    resort = (await propertyOf("booking_coleta", "br/resort")).id;
    flat = (await propertyOf("airbnb_coleta", "502")).id;

    expect((await propertyOf("airbnb_coleta", "502")).resolverRevision).toBe(RESOLVER_REVISION);
    expect(await staleDestinations(db)).toEqual([]);
    for (const id of [solar, pousada, resort, flat]) await markOld(id, "hotel");
    expect(await staleDestinations(db)).toEqual(["tiradentes"]);
    expect(await currentKinds(solar)).toEqual({ booking_coleta: "hotel", airbnb_coleta: "casa" });
  });

  it("prévia não grava nada", async () => {
    const r = await reprocessDestination(db, { destination: "tiradentes", now: tick(), dryRun: true });
    expect(r).toMatchObject({ properties: 4, dryRun: true });
    expect(await currentKinds(solar)).toEqual({ booking_coleta: "hotel", airbnb_coleta: "casa" });
    expect(await staleDestinations(db)).toEqual(["tiradentes"]);
  });

  it("refaz o tipo pelo rótulo do bruto, sem coleta: genérico sai, específico fica", async () => {
    const r = await reprocessDestination(db, { destination: "tiradentes", now: tick() });
    expect(r).toMatchObject({ properties: 4, kindClaimsClosed: 2, kindClaimsChanged: 1 });
    // "Hotel" genérico do Booking encerrado: vale o Airbnb.
    expect(await currentKinds(solar)).toEqual({ airbnb_coleta: "casa" });
    expect((await propertyOf("booking_coleta", "br/solar")).kind).toBe("casa");
    // Nome diz pousada.
    expect((await propertyOf("booking_coleta", "br/pousada")).kind).toBe("pousada");
    // "Resort" é específico: continua hotel.
    expect(await currentKinds(resort)).toEqual({ booking_coleta: "hotel" });
    expect((await propertyOf("booking_coleta", "br/resort")).kind).toBe("hotel");
    // Flat do Airbnb refeito como casa, com a mesma data de observação.
    expect(await currentKinds(flat)).toEqual({ airbnb_coleta: "casa" });
    expect((await propertyOf("airbnb_coleta", "502")).kind).toBe("casa");
    expect(await staleDestinations(db)).toEqual([]);
  });

  it("de novo não faz nada", async () => {
    expect(await reprocessDestination(db, { destination: "tiradentes", now: tick() })).toMatchObject({ properties: 0 });
  });
});

async function propertyOfDest() {
  const [d] = await db.select({ id: schema.destination.id }).from(schema.destination).where(eq(schema.destination.slug, "tiradentes"));
  return d!;
}
