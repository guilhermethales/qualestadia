/** curation.sync em banco efêmero (PGlite), como `qe_worker`, o usuário do worker. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  curationFileSchema,
  geographyFileSchema,
  loadAttributeDefinitions,
  loadDestinationConfig,
  loadDestinationGeography,
  repoRoot,
  toCurationRecord,
  toGeography,
  type CurationFile,
  type RegionAreasFile,
} from "@qe/content";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { syncCuration, type CurationSyncInput } from "./sync";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
const attributes = loadAttributeDefinitions();
const template = () => parse(readFileSync(path.join(repoRoot(), "templates/curadoria.yaml"), "utf8")) as CurationFile;
const SLUG = "pousada-exemplo-das-forras";
let n = 0;

function input(files: CurationFile[], over: Partial<CurationSyncInput> = {}): CurationSyncInput {
  return {
    destination: "tiradentes",
    destinationName: "Tiradentes",
    sha: `sha-${++n}`,
    records: files.map((f) => toCurationRecord("tiradentes", curationFileSchema.parse(f))),
    attributes,
    selections: [{ slug: "hidro", criteria: { roomAttribute: "banheira_hidromassagem" }, minResults: 3 }],
    // Relógio avança a cada execução, como na vida real.
    now: new Date(Date.UTC(2026, 11, 20, 15, n)),
    ...over,
  };
}

async function property() {
  const [p] = await db.select().from(schema.property).where(eq(schema.property.slug, SLUG));
  return p!;
}
async function values() {
  const p = await property();
  const rows = await db
    .select({ key: schema.attributeDefinition.key, state: schema.attributeValue.state, valueEnum: schema.attributeValue.valueEnum, room: schema.roomType.slug })
    .from(schema.attributeValue)
    .innerJoin(schema.attributeDefinition, eq(schema.attributeDefinition.id, schema.attributeValue.attributeId))
    .leftJoin(schema.roomType, eq(schema.roomType.id, schema.attributeValue.roomTypeId))
    .where(eq(schema.attributeValue.propertyId, p.id));
  const roomRows = await db
    .select({ key: schema.attributeDefinition.key, state: schema.attributeValue.state, valueEnum: schema.attributeValue.valueEnum, room: schema.roomType.slug })
    .from(schema.attributeValue)
    .innerJoin(schema.attributeDefinition, eq(schema.attributeDefinition.id, schema.attributeValue.attributeId))
    .innerJoin(schema.roomType, eq(schema.roomType.id, schema.attributeValue.roomTypeId))
    .where(eq(schema.roomType.propertyId, p.id));
  return Object.fromEntries(
    [...rows, ...roomRows].map((r) => [r.room ? `${r.room}/${r.key}` : r.key, r.valueEnum ?? r.state]),
  );
}
const currentClaims = async () => db.select().from(schema.claim).where(isNull(schema.claim.validTo));

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await client.exec("SET ROLE qe_worker");
}, 60_000);
afterAll(() => client.close());

describe("curation.sync", () => {
  it("primeira sincronização: hospedagem em rascunho, quartos, atributos, coordenada, links e evidências", async () => {
    const r = await syncCuration(db, input([template()]));
    expect(r.skipped).toBe(false);
    expect(r.changes).toContain(`+ hospedagem ${SLUG} (rascunho)`);
    expect(r.changes).toContain("+ seleção hidro");

    const p = await property();
    expect(p).toMatchObject({ status: "draft", name: "Pousada Exemplo das Forras", kind: "pousada", locationPrecision: "entrance", isDemo: false });
    expect(p.location).toEqual({ lat: -21.1105, lng: -44.177 });
    expect(p.summary).toMatch(/^Casarão de dois andares/);
    expect(await values()).toEqual({
      casarao_colonial_original: "yes",
      estacionamento: "na_propriedade",
      "standard/banheira_hidromassagem": "no",
      "superior/banheira_hidromassagem": "no",
      "luxo/banheira_hidromassagem": "yes",
    });
    const links = await db.select().from(schema.bookingLink).where(eq(schema.bookingLink.propertyId, p.id));
    expect(links.map((l) => [l.channel, l.status, l.utm]).sort()).toEqual([
      ["booking", "ok", false],
      ["official_site", "ok", true],
    ]);

    // Hidro do Luxo cita site e proprietária: duas evidências na mesma afirmação.
    const [luxo] = await db.select().from(schema.roomType).where(eq(schema.roomType.slug, "luxo"));
    const [hidro] = await db
      .select()
      .from(schema.claim)
      .where(and(eq(schema.claim.subjectId, luxo!.id), eq(schema.claim.fieldKey, "attr:banheira_hidromassagem")));
    expect(hidro).toMatchObject({ decision: "accepted", sourceRevision: "sha-1", value: { state: "yes" } });
    expect(hidro!.observedAt.toISOString()).toBe("2026-12-10T12:00:00.000Z");
    const ev = await db.select().from(schema.claimEvidence).where(eq(schema.claimEvidence.claimId, hidro!.id));
    expect(ev).toHaveLength(2);
    expect((await db.select().from(schema.collectionDef))[0]).toMatchObject({ slug: "hidro", sourceSha: "sha-1" });
  });

  it("o mesmo SHA de novo não faz nada", async () => {
    const before = (await db.select().from(schema.claim)).length;
    const r = await syncCuration(db, { ...input([template()]), sha: "sha-1" });
    expect(r).toEqual({ skipped: true, changes: [], counts: {} });
    expect(await db.select().from(schema.claim)).toHaveLength(before);
  });

  it("SHA novo sem mudança no arquivo não cria observação", async () => {
    const before = (await db.select().from(schema.claim)).length;
    const r = await syncCuration(db, input([template()]));
    expect(r.changes).toEqual([]);
    expect(await db.select().from(schema.claim)).toHaveLength(before);
  });

  it("fato alterado, apagado e reconfirmado; apagar devolve a 'a confirmar', nunca a 'não'", async () => {
    const f = template();
    delete f.atributos.casarao_colonial_original;
    f.atributos.piscina = { estado: "no", evidencia: "ev-owner-0412" };
    f.quartos.superior!.atributos.banheira_hidromassagem = { estado: "yes", evidencia: "ev-owner-1912" };
    f.evidencias["ev-owner-1912"] = { tipo: "owner_message", resumo: "Superior ganhou hidro na reforma", em: "2026-12-19" };
    const r = await syncCuration(db, input([f]));
    expect(r.changes).toEqual(
      expect.arrayContaining([
        `+ ${SLUG} › atributos › piscina: no`,
        `~ ${SLUG} › quartos › superior › banheira_hidromassagem: yes`,
        `- ${SLUG} › attr:casarao_colonial_original`,
      ]),
    );
    const v = await values();
    expect(v.casarao_colonial_original).toBeUndefined();
    expect(v.piscina).toBe("no");
    expect(v["superior/banheira_hidromassagem"]).toBe("yes");
    const closed = await db
      .select()
      .from(schema.claim)
      .where(eq(schema.claim.fieldKey, "attr:casarao_colonial_original"));
    expect(closed[0]!.validTo).not.toBeNull();
  });

  it("voltar atrás (A → B → A) registra de novo", async () => {
    const r = await syncCuration(db, input([template()]));
    expect(r.changes).toContain(`+ ${SLUG} › atributos › casarao_colonial_original: yes`);
    expect((await values()).casarao_colonial_original).toBe("yes");
    expect((await values()).piscina).toBeUndefined();
  });

  it("quarto apagado sai (removed_at) com seus atributos; link mantém o id quando a URL muda", async () => {
    const p = await property();
    const [before] = await db.select().from(schema.bookingLink).where(and(eq(schema.bookingLink.propertyId, p.id), eq(schema.bookingLink.channel, "booking")));
    const f = template();
    delete f.quartos.standard;
    f.links[0]!.url = "https://www.booking.com/hotel/br/exemplo-novo.html";
    await syncCuration(db, input([f]));
    const [standard] = await db.select().from(schema.roomType).where(eq(schema.roomType.slug, "standard"));
    expect(standard!.removedAt).not.toBeNull();
    expect((await values())["standard/banheira_hidromassagem"]).toBeUndefined();
    const [after] = await db.select().from(schema.bookingLink).where(eq(schema.bookingLink.id, before!.id));
    expect(after!.url).toBe("https://www.booking.com/hotel/br/exemplo-novo.html");

    await syncCuration(db, input([template()]));
    const [back] = await db.select().from(schema.roomType).where(eq(schema.roomType.slug, "standard"));
    expect(back!.removedAt).toBeNull();
  });

  it("evidência atualizada conta mesmo sem mudar a data mais recente da lista (ADR-0015)", async () => {
    // Hidro do Luxo cita ev-site-luxo (10/12) e ev-owner-0412 (04/12); a proprietária reconfirma em 08/12.
    const f = template();
    f.evidencias["ev-owner-0412"]!.em = "2026-12-08";
    const r = await syncCuration(db, input([f]));
    expect(r.changes).toContain(`~ ${SLUG} › quartos › luxo › banheira_hidromassagem: yes`);
    await syncCuration(db, input([template()]));
  });

  it("link: a curadoria não apaga uma checagem mais recente da mesma URL (ADR-0017)", async () => {
    const p = await property();
    const bl = schema.bookingLink;
    const where = and(eq(bl.propertyId, p.id), eq(bl.channel, "booking"));
    const checked = new Date("2026-12-18T09:00:00Z");
    await db.update(bl).set({ status: "broken", checkedAt: checked }).where(where);
    const f = template();
    f.links[0]!.utm = false; // muda o fato do link sem mudar URL nem data
    f.links[0]!.verificado_em = "2026-12-11";
    await syncCuration(db, input([f]));
    const [kept] = await db.select().from(bl).where(where);
    expect(kept).toMatchObject({ status: "broken", checkedAt: checked });

    // Curadoria verificou depois da última checagem: vale a curadoria.
    f.links[0]!.verificado_em = "2026-12-19";
    await syncCuration(db, input([f]));
    const [fresh] = await db.select().from(bl).where(where);
    expect(fresh).toMatchObject({ status: "ok", checkedAt: new Date("2026-12-19T12:00:00Z"), verifiedAt: new Date("2026-12-19T12:00:00Z") });
    await syncCuration(db, input([template()]));
  });

  it("enum: trocar e apagar um valor no mesmo commit funciona; valor ainda usado fica com aviso", async () => {
    const parking = attributes.find((a) => a.key === "estacionamento")!;
    const without = attributes.map((a) =>
      a.key === "estacionamento" ? { ...a, enumValues: parking.enumValues!.filter((v) => v.value !== "na_propriedade") } : a,
    );
    // Ainda usado: fica, com aviso.
    const kept = await syncCuration(db, input([template()], { attributes: without, selections: [] }));
    expect(kept.changes).toContain("! valor estacionamento=na_propriedade saiu do YAML, mas ainda é usado; fica até os fatos mudarem");
    // Troca do fato no mesmo commit: o valor antigo sai depois da resolução.
    const f = template();
    f.atributos.estacionamento = { valor: "rua_facil", evidencia: "ev-owner-0412" };
    const swapped = await syncCuration(db, input([f], { attributes: without }));
    expect(swapped.changes).toContain("- valor estacionamento=na_propriedade");
    expect((await values()).estacionamento).toBe("rua_facil");
    await syncCuration(db, input([template()]));
    expect((await values()).estacionamento).toBe("na_propriedade");
  });

  it("revisão que não sucede a última é recusada sem gravar nada", async () => {
    const seen: string[] = [];
    const before = (await db.select().from(schema.importRun)).length;
    await expect(
      syncCuration(db, {
        ...input([template()]),
        assertAfter: (last) => {
          seen.push(last);
          throw new Error("não descende");
        },
      }),
    ).rejects.toThrow("não descende");
    expect(seen).toEqual([`sha-${n - 1}`]);
    expect(await db.select().from(schema.importRun)).toHaveLength(before);
  });

  it("precedência: curadoria vence a coleta; apagada da curadoria, vale a coleta (ADR-0015)", async () => {
    const p = await property();
    await db.insert(schema.source).values({ key: "booking_coleta", name: "Booking (coleta)" }).onConflictDoNothing();
    const [booking] = await db.select().from(schema.source).where(eq(schema.source.key, "booking_coleta"));
    const piscina = (state: string) => ({
      subjectType: "property" as const,
      subjectId: p.id,
      fieldKey: "attr:piscina",
      value: { state },
      valueHash: state,
      sourceId: booking!.id,
      sourceRevision: "coleta-1",
      observedAt: new Date("2026-12-15T00:00:00Z"),
      decision: "accepted" as const,
      validFrom: new Date("2026-12-15T00:00:00Z"),
    });
    await db.insert(schema.claim).values(piscina("yes"));

    const f = template();
    f.atributos.piscina = { estado: "no", evidencia: "ev-owner-0412" };
    await syncCuration(db, input([f]));
    expect((await values()).piscina).toBe("no");

    await syncCuration(db, input([template()]));
    expect((await values()).piscina).toBe("yes");
  });

  it("arquivo apagado: observações encerradas, hospedagem sem coordenada nem links", async () => {
    const r = await syncCuration(db, input([]));
    expect(r.counts.claims_closed).toBeGreaterThan(5);
    const p = await property();
    expect(p).toMatchObject({ location: null, locationPrecision: "unknown", summary: null });
    expect(await db.select().from(schema.bookingLink).where(eq(schema.bookingLink.propertyId, p.id))).toEqual([]);
    expect((await values()).piscina).toBe("yes"); // a coleta continua valendo
    expect((await currentClaims()).every((c) => c.sourceRevision === "coleta-1")).toBe(true);
  });

  it("dry-run mostra a prévia e não grava nada", async () => {
    const before = (await db.select().from(schema.claim)).length;
    const runs = (await db.select().from(schema.importRun)).length;
    const r = await syncCuration(db, input([template()], { dryRun: true }));
    expect(r.changes.length).toBeGreaterThan(5);
    expect(await db.select().from(schema.claim)).toHaveLength(before);
    expect(await db.select().from(schema.importRun)).toHaveLength(runs);
  });

  it("seleção apagada do conteúdo sai da collection_def", async () => {
    const r = await syncCuration(db, input([template()], { selections: [] }));
    expect(r.changes).toContain("- seleção hidro");
    expect(await db.select().from(schema.collectionDef)).toEqual([]);
  });
});

describe("curation.sync › geografia (geografia.yaml + regioes.geojson)", () => {
  const config = loadDestinationConfig("tiradentes");
  const regionSlug = async () => {
    const [row] = await db
      .select({ slug: schema.region.slug })
      .from(schema.property)
      .leftJoin(schema.region, eq(schema.region.id, schema.property.regionId))
      .where(eq(schema.property.slug, SLUG));
    return row?.slug ?? null;
  };
  // A pousada do modelo fica em −21.1105, −44.177.
  const sq = (x0: number, y0: number, x1: number, y1: number) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]];
  const synthetic = (pertoBox: number[], longeBox: number[], regions = ["perto", "longe"]) => {
    const raw = geographyFileSchema.parse({
      regioes: regions.map((slug) =>
        slug === "longe"
          ? { slug, nome: "Longe", tipo: "arredores", resto: true }
          : { slug, nome: "Perto", tipo: "centro_historico", bairros_osm: ["Centro"] },
      ),
      lugares: loadDestinationGeography("tiradentes")!.places.map((p) => ({
        slug: p.slug, nome: p.name, tipo: p.kind, lat: p.lat, lng: p.lng, precisao: p.precision, ancora: p.isAnchor,
      })),
    });
    const boxes: Record<string, number[]> = { perto: pertoBox, longe: longeBox };
    const areas: RegionAreasFile = {
      type: "FeatureCollection",
      metadata: { destination: "tiradentes", generatedAt: "", osmBase: "", bufferM: 600, seeds: [] },
      features: regions.map((slug) => ({
        type: "Feature" as const,
        properties: { slug },
        geometry: { type: "MultiPolygon" as const, coordinates: sq(...(boxes[slug] as [number, number, number, number])) },
      })),
    };
    return { geography: toGeography("tiradentes", raw, areas), config };
  };

  it("grava regiões, lugares e municípios do repositório e põe a hospedagem na região da coordenada", async () => {
    const r = await syncCuration(db, input([template()], { geography: { geography: loadDestinationGeography("tiradentes")!, config } }));
    expect(r.changes).toEqual(
      expect.arrayContaining(["+ região centro-historico", "+ região arredores", "+ lugar largo-das-forras", "+ município Tiradentes/MG", "~ 1 hospedagem(ns) com região nova"]),
    );
    expect(await regionSlug()).toBe("centro-historico");
    const places = await db.select().from(schema.place);
    expect(places.find((p) => p.slug === "largo-das-forras")).toMatchObject({ isAnchor: true, article: "o", location: { lat: -21.1103631, lng: -44.1738917 } });
    expect(places.find((p) => p.slug === "chafariz-de-sao-jose")!.isAnchor).toBe(false);
  });

  it("o mesmo conteúdo num SHA novo não registra mudança de geografia", async () => {
    const r = await syncCuration(db, input([template()], { geography: { geography: loadDestinationGeography("tiradentes")!, config } }));
    expect(r.changes.filter((c) => /região|lugar|município|inclinação|regra/.test(c))).toEqual([]);
  });

  it("contorno muda: a hospedagem passa para a região que agora contém a coordenada; região apagada sai", async () => {
    await syncCuration(db, input([template()], { geography: synthetic([-44.18, -21.12, -44.17, -21.10], [-44.30, -21.30, -44.20, -21.20]) }));
    expect(await regionSlug()).toBe("perto");

    const moved = await syncCuration(db, input([template()], { geography: synthetic([-44.30, -21.30, -44.20, -21.20], [-44.18, -21.12, -44.17, -21.10]) }));
    expect(moved.changes).toEqual(expect.arrayContaining(["~ região perto", "~ região longe", "~ 1 hospedagem(ns) com região nova"]));
    expect(await regionSlug()).toBe("longe");

    const gone = await syncCuration(db, input([template()], { geography: synthetic([0, 0, 0, 0], [-44.30, -21.30, -44.20, -21.20], ["longe"]) }));
    expect(gone.changes).toContain("- região perto");
    expect(await regionSlug()).toBeNull(); // fora de todas: sem região (não publica)
  });

  it("coordenada nova pela curadoria troca a região na resolução, sem mexer nos contornos", async () => {
    await syncCuration(db, input([template()], { geography: synthetic([-44.18, -21.12, -44.17, -21.10], [-44.30, -21.30, -44.20, -21.20]) }));
    expect(await regionSlug()).toBe("perto");
    const t = template() as CurationFile & { identidade: { coordenada: { lat: number; lng: number } } };
    t.identidade.coordenada.lat = -21.25;
    t.identidade.coordenada.lng = -44.25;
    await syncCuration(db, input([t], { geography: synthetic([-44.18, -21.12, -44.17, -21.10], [-44.30, -21.30, -44.20, -21.20]) }));
    expect(await regionSlug()).toBe("longe");
  });

  it("lugar com medição não sai do banco: o sync para sem gravar nada", async () => {
    const [p] = await db.select().from(schema.property).where(eq(schema.property.slug, SLUG));
    const [chafariz] = await db.select().from(schema.place).where(eq(schema.place.slug, "chafariz-de-sao-jose"));
    await db.insert(schema.measurement).values({
      propertyId: p!.id,
      targetPlaceId: chafariz!.id,
      mode: "walk",
      method: "route_osm",
      state: "yes",
      fromLocation: { lat: -21.25, lng: -44.25 },
      toLocation: { lat: chafariz!.location.lat, lng: chafariz!.location.lng },
      distanceM: 900,
      computedAt: new Date(),
    });
    const geo = synthetic([-44.18, -21.12, -44.17, -21.10], [-44.30, -21.30, -44.20, -21.20]);
    geo.geography.places = geo.geography.places.filter((x) => x.slug !== "chafariz-de-sao-jose");
    await expect(syncCuration(db, input([template()], { geography: geo }))).rejects.toThrow(/chafariz-de-sao-jose.*1 medição/);
    expect(await db.select().from(schema.place).where(eq(schema.place.slug, "chafariz-de-sao-jose"))).toHaveLength(1);
  });
});

