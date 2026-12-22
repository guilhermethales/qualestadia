/** Junção e desfazer com fotos (ADR-0009, ADR-0029), em banco efêmero, como `qe_worker`. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAttributeDefinitions } from "@qe/content";
import { syncAttributeCatalog } from "@qe/curation";
import { ensureDestination, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { mergeProperties, undoMerge } from "./merge";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
let destinationId: string;
const sources: Record<string, string> = {};
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 11, 21, 12, clock++));

async function property(slug: string, source: "booking_coleta" | "airbnb_coleta", externalId: string) {
  const [p] = await db.insert(schema.property).values({ destinationId, slug, name: slug, kind: "pousada" }).returning();
  const [r] = await db.insert(schema.externalRef).values({ sourceId: sources[source]!, externalId, propertyId: p!.id }).returning();
  return { id: p!.id, refId: r!.id, sourceId: sources[source]! };
}

const photo = (p: { id: string; refId: string; sourceId: string }, hash: string, position: number) =>
  db
    .insert(schema.mediaAsset)
    .values({
      propertyId: p.id,
      sourceId: p.sourceId,
      externalRefId: p.refId,
      originUrl: `https://x/${hash}-${p.refId}.jpg`,
      storageKey: `media/${hash}.jpg`,
      contentHash: hash,
      width: 1200,
      height: 800,
      alt: "Foto",
      license: "ota_listing",
      status: "approved",
      position,
    })
    .returning()
    .then((r) => r[0]!);

const merge = (survivorId: string, absorbedId: string) =>
  db.transaction((tx) => mergeProperties({ tx, destinationId, now: tick(), log: () => {}, bump: () => {} }, survivorId, absorbedId, "name_distance", 0.9));

const media = (id: string) => db.select().from(schema.mediaAsset).where(eq(schema.mediaAsset.id, id)).then((r) => r[0]!);

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await db.transaction((tx) => syncAttributeCatalog(tx, loadAttributeDefinitions(), () => {}).then(() => undefined));
  await ensureDestination(db, "tiradentes", "Tiradentes");
  destinationId = (await db.select().from(schema.destination))[0]!.id;
  for (const key of ["booking_coleta", "airbnb_coleta"] as const) sources[key] = (await db.insert(schema.source).values({ key, name: key }).returning())[0]!.id;
  await client.exec("SET ROLE qe_worker");
}, 60_000);
afterAll(async () => {
  await client.close();
});

describe("junção com fotos", () => {
  it("a mesma foto aprovada nas duas não impede a junção: a da absorvida fica oculta com origem e hash; desfazer a aprova de novo", async () => {
    const booking = await property("pousada-a", "booking_coleta", "pousada-a");
    const airbnb = await property("pousada-a-airbnb", "airbnb_coleta", "111");
    const kept = await photo(booking, "same", 0);
    const twin = await photo(airbnb, "same", 0);
    const other = await photo(airbnb, "other", 1);

    const mergeId = await merge(booking.id, airbnb.id);
    expect(await media(twin.id)).toMatchObject({ propertyId: booking.id, status: "hidden", statusReason: "merge_duplicate", contentHash: "same", originUrl: twin.originUrl });
    expect(await media(other.id)).toMatchObject({ propertyId: booking.id, status: "approved" });
    expect(await media(kept.id)).toMatchObject({ propertyId: booking.id, status: "approved" });

    await undoMerge(db, mergeId, { now: tick() });
    expect(await media(twin.id)).toMatchObject({ propertyId: airbnb.id, status: "approved", statusReason: null });
    expect(await media(other.id)).toMatchObject({ propertyId: airbnb.id, status: "approved" });
    expect(await media(kept.id)).toMatchObject({ propertyId: booking.id, status: "approved" });
  });

  it("desfazer devolve também a foto coletada depois da junção, pelo anúncio de onde veio", async () => {
    const booking = await property("pousada-b", "booking_coleta", "pousada-b");
    const airbnb = await property("pousada-b-airbnb", "airbnb_coleta", "222");
    // A sobrevivente já tinha passado pela rodada de fotos: com o anúncio que chega, volta à próxima.
    await db.update(schema.property).set({ mediaCheckedAt: tick() }).where(eq(schema.property.id, booking.id));
    const mergeId = await merge(booking.id, airbnb.id);
    const [survivor] = await db.select({ at: schema.property.mediaCheckedAt }).from(schema.property).where(eq(schema.property.id, booking.id));
    expect(survivor!.at).toBeNull();
    // Depois da junção, o media.ingest grava na sobrevivente as fotos dos dois anúncios.
    const fromBooking = await photo({ ...booking }, "b1", 0);
    const fromAirbnb = await photo({ ...airbnb, id: booking.id }, "a1", 1);

    await undoMerge(db, mergeId, { now: tick() });
    expect(await media(fromAirbnb.id)).toMatchObject({ propertyId: airbnb.id });
    expect(await media(fromBooking.id)).toMatchObject({ propertyId: booking.id });
  });
});
