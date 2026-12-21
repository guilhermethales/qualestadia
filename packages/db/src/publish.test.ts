/**
 * Publicação versionada (ADR-0005, ADR-0021): conjunto conferido antes, tudo numa transação,
 * ponteiro trocado no fim, versões antigas limpas.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { loadDemoCatalog } from "@qe/content";
import type { DestinationCatalog } from "@qe/domain";
import { createTestDb } from "./testing";
import { KEEP_PUBLICATIONS, publish, PublicationError, type AnyDatabase } from "./publish";
import { publishDemoCatalog } from "./demo";
import * as s from "./schema";

let db: AnyDatabase;
let client: PGlite;
let demo: DestinationCatalog;

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  demo = loadDemoCatalog("tiradentes");
}, 60_000);
afterAll(async () => {
  await client.close();
});

const published = () => demo.properties.filter((p) => p.status === "published");

async function pointer(slug = "tiradentes") {
  const [d] = await db.select({ id: s.destination.currentPublicationId }).from(s.destination).where(eq(s.destination.slug, slug));
  return d?.id ?? null;
}

function input(overrides: Partial<Parameters<typeof publish>[1]> = {}): Parameters<typeof publish>[1] {
  return {
    destination: "tiradentes",
    isDemo: true,
    generatedAt: new Date(),
    regions: demo.regions,
    places: demo.places,
    properties: published(),
    reason: "demo",
    ...overrides,
  };
}

describe("publish", () => {
  it("publica o catálogo fictício e põe a versão no ar", async () => {
    const { publicationId } = await publishDemoCatalog(db, demo, "Tiradentes");
    expect(await pointer()).toBe(publicationId);
    const props = await db.select().from(s.pubProperty).where(eq(s.pubProperty.publicationId, publicationId));
    expect(props.map((p) => p.slug).sort()).toEqual(published().map((p) => p.slug).sort());
    expect(props.some((p) => p.slug === "pousada-ladeira-do-sol")).toBe(false); // rascunho
    const links = await db.select().from(s.pubBookingLink).where(eq(s.pubBookingLink.publicationId, publicationId));
    expect(links).toHaveLength(published().flatMap((p) => p.links).length);
    const [rev] = await db.select().from(s.pendingRevalidation).where(eq(s.pendingRevalidation.publicationId, publicationId));
    expect(rev?.tags).toEqual(["destination:tiradentes"]);
  });

  it("documento fora do formato barra a versão inteira, antes de gravar", async () => {
    const before = await pointer();
    const [first, ...rest] = published();
    const broken = { ...first!, id: "nao-e-uuid" };
    await expect(publish(db, input({ properties: [broken, ...rest] }))).rejects.toThrow(PublicationError);
    await expect(publish(db, input({ properties: [{ ...first!, status: "draft" }] }))).rejects.toThrow(/não é publicável/);
    await expect(publish(db, input({ isDemo: false }))).rejects.toThrow(/isDemo/);
    expect(await pointer()).toBe(before);
  });

  it("erro no meio da transação mantém a versão anterior no ar", async () => {
    const before = await pointer();
    const count = (await db.select().from(s.publication)).length;
    const [first] = published();
    // Mesmo id duas vezes: passa no zod, falha na chave primária de pub.property.
    await expect(publish(db, input({ properties: [first!, { ...first!, slug: "outra" }] }))).rejects.toThrow();
    expect(await pointer()).toBe(before);
    expect(await db.select().from(s.publication)).toHaveLength(count);
  });

  it(`guarda só as ${KEEP_PUBLICATIONS} últimas versões do destino`, async () => {
    for (let i = 0; i < KEEP_PUBLICATIONS + 2; i++) await publish(db, input());
    const [dest] = await db.select().from(s.destination).where(eq(s.destination.slug, "tiradentes"));
    const versions = await db.select().from(s.publication).where(eq(s.publication.destinationId, dest!.id));
    expect(versions).toHaveLength(KEEP_PUBLICATIONS);
    expect(versions.map((v) => v.id)).toContain(dest!.currentPublicationId);
  });

  it("o demo nunca substitui uma versão com dados reais", async () => {
    const real = published().map((p) => ({ ...p, isDemo: false }));
    await publish(db, input({ isDemo: false, properties: real, reason: "coleta" }));
    await expect(publishDemoCatalog(db, demo, "Tiradentes")).rejects.toThrow(/dados reais/);
  });

  it("destino inexistente é recusado", async () => {
    await expect(publish(db, input({ destination: "nao-existe" }))).rejects.toThrow(/não existe/);
  });
});
