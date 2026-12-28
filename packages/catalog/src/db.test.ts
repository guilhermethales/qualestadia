/** Comportamentos do leitor do banco que o modo JSON não tem: relógio da requisição, versão no ar e desfazer. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadDemoCatalog } from "@qe/content";
import { ensureDestination, publish, publishDemoCatalog, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { distanceM, type Property } from "@qe/domain";
import { DbCatalogReader, DemoInProductionError } from "./db";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
const demo = loadDemoCatalog("tiradentes");
// Versão "real" (não fictícia) com os documentos do demo: aí a validade dos links segue o relógio.
// Links fictícios (example.com) trocados por URLs dos canais: dado real só aceita o domínio do canal.
const asReal = (p: Property): Property => ({
  ...p,
  isDemo: false,
  links: p.links.map((l) => ({
    ...l,
    url: l.channel === "airbnb" ? `https://www.airbnb.com.br/rooms/${l.id}` : l.channel === "booking" ? `https://www.booking.com/hotel/br/${p.slug}.html` : l.url,
  })),
});
const real = demo.properties.filter((p) => p.status === "published").map(asReal);
const sobrado = "pousada-sobrado-das-forras";

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await ensureDestination(db, "tiradentes", "Tiradentes");
}, 60_000);
afterAll(() => client.close());

const at = (iso: string) => new DbCatalogReader(db, { now: () => new Date(`${iso}T12:00:00Z`) });

describe("notícias do dia (ADR-0038)", () => {
  const story = (slug: string, day: string) => ({ slug, title: slug, description: "", lead: "", date: day, updated: day, sections: [], sources: [] });
  it("o site lê as que estão no ar, da mais nova para a mais antiga; a retirada some", async () => {
    await db.insert(schema.pubNews).values(["2026-12-26", "2026-12-27", "2026-12-28"].map((day, i) => ({ destination: "tiradentes", slug: `n${i}`, day, data: story(`n${i}`, day), model: "fake", withdrawnAt: i === 1 ? new Date() : null })));
    await client.exec("SET ROLE qe_web");
    try {
      expect((await at("2026-12-28").news("tiradentes")).map((n) => n.slug)).toEqual(["n2", "n0"]);
      expect(await at("2026-12-28").news("milagres")).toEqual([]);
    } finally {
      await client.exec("RESET ROLE");
    }
  });
  it("banco ainda sem a tabela (build da promoção): sem notícias, em vez de derrubar o build", async () => {
    await client.exec("ALTER TABLE pub.news RENAME TO news_away");
    try {
      expect(await at("2026-12-28").news("tiradentes")).toEqual([]);
    } finally {
      await client.exec("ALTER TABLE pub.news_away RENAME TO news");
    }
  });
});

describe("DbCatalogReader", () => {
  it("destino sem versão publicada: sem bundle, listas e fichas vazias", async () => {
    const r = at("2026-12-18");
    expect(await r.destination("tiradentes")).toBeNull();
    expect(await r.listProperties("tiradentes")).toEqual([]);
    expect(await r.getProperty("tiradentes", sobrado)).toBeNull();
  });

  it("fora do demo, a validade dos links segue o relógio da requisição (ADR-0020)", async () => {
    await publish(db, {
      destination: "tiradentes",
      isDemo: false,
      generatedAt: new Date("2026-12-18T12:00:00Z"),
      regions: demo.regions,
      places: demo.places,
      properties: real,
      reason: "coleta",
    });
    const fresh = await at("2026-12-18").getProperty("tiradentes", sobrado);
    expect(fresh!.links.some((l) => l.status === "ok")).toBe(true);
    // Meses depois, sem nova verificação: links vencem, a ficha fica e as listas a tiram.
    const later = at("2027-06-01");
    const stale = await later.getProperty("tiradentes", sobrado);
    expect(stale!.links.every((l) => l.status !== "ok")).toBe(true);
    expect(await later.listProperties("tiradentes")).toEqual([]);
  });

  it("desfazer = apontar para a versão anterior; o leitor passa a ver a anterior", async () => {
    const [dest] = await db.select().from(schema.destination).where(eq(schema.destination.slug, "tiradentes"));
    const before = dest!.currentPublicationId!;
    const renamed = real.map((p) => (p.slug === sobrado ? { ...p, name: "Sobrado Renomeado" } : p));
    await publish(db, {
      destination: "tiradentes",
      isDemo: false,
      generatedAt: new Date(),
      regions: demo.regions,
      places: demo.places,
      properties: renamed,
      reason: "curadoria",
    });
    const r = at("2026-12-18");
    expect((await r.getProperty("tiradentes", sobrado))!.name).toBe("Sobrado Renomeado");
    await db.update(schema.destination).set({ currentPublicationId: before }).where(eq(schema.destination.id, dest!.id));
    expect((await r.getProperty("tiradentes", sobrado))!.name).toBe("Pousada Sobrado das Forras");
  });

  it("redirects e encerradas vêm da versão no ar; a encerrada sugere as reserváveis mais perto", async () => {
    const closed = real.find((p) => p.slug === sobrado)!;
    const { publicationId } = await publish(db, {
      destination: "tiradentes",
      isDemo: false,
      generatedAt: new Date("2026-12-18T12:00:00Z"),
      regions: demo.regions,
      places: demo.places,
      properties: real.filter((p) => p.slug !== sobrado),
      closed: [{ id: closed.id, slug: sobrado, name: closed.name, closedAt: new Date("2026-12-17T15:00:00Z"), location: { lat: closed.lat, lng: closed.lng }, regionSlug: closed.region }],
      redirects: [{ fromPath: "/hospedagem/sobrado-antigo", toPath: `/hospedagem/${sobrado}` }],
      reason: "coleta",
    });
    const r = at("2026-12-18");
    expect(await r.routing("tiradentes")).toEqual({ redirects: { "/hospedagem/sobrado-antigo": `/hospedagem/${sobrado}` }, closed: [sobrado] });
    expect(await r.getProperty("tiradentes", sobrado)).toBeNull();
    const info = (await r.closedProperty("tiradentes", sobrado))!;
    expect(info).toMatchObject({ slug: sobrado, name: closed.name, closedAt: "2026-12-17" });
    expect(info.nearby.length).toBe(5);
    expect(info.nearby.some((p) => p.slug === sobrado)).toBe(false);
    const d = (p: Property) => distanceM({ lat: closed.lat, lng: closed.lng }, { lat: p.lat, lng: p.lng });
    expect(info.nearby.map(d)).toEqual([...info.nearby.map(d)].sort((a, b) => a - b));
    expect(await r.closedProperty("tiradentes", "nao-existe")).toBeNull();

    // Desfazer a versão desfaz os redirects e o 410 junto.
    const [dest] = await db.select().from(schema.destination).where(eq(schema.destination.slug, "tiradentes"));
    const [prev] = await db.select({ id: schema.publication.id }).from(schema.publication).where(eq(schema.publication.id, publicationId - 1));
    await db.update(schema.destination).set({ currentPublicationId: prev!.id }).where(eq(schema.destination.id, dest!.id));
    expect(await r.routing("tiradentes")).toEqual({ redirects: {}, closed: [] });
    await db.update(schema.destination).set({ currentPublicationId: publicationId }).where(eq(schema.destination.id, dest!.id));
  });

  it("em produção, versão fictícia no ar é erro em qualquer leitura (ADR-0026)", async () => {
    await ensureDestination(db, "sao-miguel-dos-milagres", "São Miguel dos Milagres");
    const milagres = loadDemoCatalog("sao-miguel-dos-milagres");
    await publishDemoCatalog(db, milagres, "São Miguel dos Milagres");
    const linkId = milagres.properties.find((p) => p.status === "published")!.links[0]!.id;
    const slug = milagres.properties.find((p) => p.status === "published")!.slug;

    const prod = new DbCatalogReader(db, { allowDemo: false });
    await expect(prod.destination("sao-miguel-dos-milagres")).rejects.toThrow(DemoInProductionError);
    await expect(prod.listProperties("sao-miguel-dos-milagres")).rejects.toThrow(DemoInProductionError);
    await expect(prod.getProperty("sao-miguel-dos-milagres", slug)).rejects.toThrow(DemoInProductionError);
    await expect(prod.findLink("sao-miguel-dos-milagres", linkId)).rejects.toThrow(DemoInProductionError);
    // Versão real continua legível em produção.
    expect(await prod.destination("tiradentes")).not.toBeNull();

    // Sem a opção explícita, o padrão segue o ambiente.
    const prev = process.env.QE_ENV;
    process.env.QE_ENV = "production";
    try {
      await expect(new DbCatalogReader(db).listProperties("sao-miguel-dos-milagres")).rejects.toThrow(DemoInProductionError);
    } finally {
      if (prev === undefined) delete process.env.QE_ENV;
      else process.env.QE_ENV = prev;
    }
    expect(await new DbCatalogReader(db).listProperties("sao-miguel-dos-milagres")).not.toEqual([]);
  });
});
