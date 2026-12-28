/**
 * Regras que o banco garante sozinho (docs/arquitetura.md §3): CHECKs, índices únicos parciais,
 * a view `measurement_effective` e as permissões dos papéis (ADR-0005).
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDb } from "./testing";
import * as s from "./schema";

let db: Awaited<ReturnType<typeof createTestDb>>["db"];
let client: PGlite;

beforeAll(async () => {
  ({ db, client } = await createTestDb());
}, 60_000);
afterAll(async () => {
  await client.close();
});

// Largo das Forras e um ponto ~70 m a leste.
const LARGO = { lat: -21.1105, lng: -44.177 };
const POUSADA = { lat: -21.1105, lng: -44.1763 };

/** Desloca um ponto para o leste, em metros. */
function east(p: { lat: number; lng: number }, meters: number) {
  return { lat: p.lat, lng: p.lng + meters / (111_320 * Math.cos((p.lat * Math.PI) / 180)) };
}

let seq = 0;
async function fixture() {
  seq += 1;
  const [dest] = await db.insert(s.destination).values({ slug: `dest-${seq}`, name: "Tiradentes" }).returning();
  const [largo] = await db
    .insert(s.place)
    .values({ destinationId: dest!.id, slug: "largo-das-forras", name: "Largo das Forras", kind: "praca", location: LARGO, precision: "exact", isAnchor: true })
    .returning();
  const [prop] = await db
    .insert(s.property)
    .values({ destinationId: dest!.id, slug: "pousada-teste", name: "Pousada Teste", kind: "pousada", location: POUSADA, locationPrecision: "listing" })
    .returning();
  // `source.key` é único e tipado: a mesma fonte serve a todos os testes.
  const [src] = await db
    .insert(s.source)
    .values({ key: "curadoria", name: "Curadoria" })
    .onConflictDoUpdate({ target: s.source.key, set: { name: "Curadoria" } })
    .returning();
  return { dest: dest!, largo: largo!, prop: prop!, src: src! };
}

async function newClaim(src: string, subjectId: string, fieldKey: string, revision = "sha-1") {
  const [c] = await db
    .insert(s.claim)
    .values({
      subjectType: "property",
      subjectId,
      fieldKey,
      value: { state: "yes" },
      valueHash: "h",
      sourceId: src,
      sourceRevision: revision,
      observedAt: new Date(),
      decision: "accepted",
      validFrom: new Date(),
    })
    .returning();
  return c!;
}

/** Roda e devolve a mensagem do erro do Postgres (ou null se passou). */
async function pgError(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (e) {
    const err = e as { cause?: { message?: string }; message?: string };
    return err.cause?.message ?? err.message ?? String(e);
  }
}

describe("hospedagem", () => {
  it("coordenada vai e volta como lat/lng", async () => {
    const { prop } = await fixture();
    const [row] = await db.select().from(s.property).where(eq(s.property.id, prop.id));
    expect(row!.location!.lat).toBeCloseTo(POUSADA.lat, 9);
    expect(row!.location!.lng).toBeCloseTo(POUSADA.lng, 9);
  });

  it("precisão 'unknown' se e somente se não há coordenada", async () => {
    const { dest } = await fixture();
    const semCoordenada = () =>
      db.insert(s.property).values({ destinationId: dest.id, slug: "x", name: "X", kind: "casa", locationPrecision: "listing" });
    expect(await pgError(semCoordenada)).toMatch(/property_location_precision/);
    const comCoordenadaDesconhecida = () =>
      db.insert(s.property).values({ destinationId: dest.id, slug: "y", name: "Y", kind: "casa", location: POUSADA });
    expect(await pgError(comCoordenadaDesconhecida)).toMatch(/property_location_precision/);
  });

  it("absorvida numa junção exige apontar para a sobrevivente", async () => {
    const { dest, prop } = await fixture();
    const semDestino = () =>
      db.insert(s.property).values({ destinationId: dest.id, slug: "z", name: "Z", kind: "casa", status: "merged" });
    expect(await pgError(semDestino)).toMatch(/property_merged/);
    await db
      .insert(s.property)
      .values({ destinationId: dest.id, slug: "z", name: "Z", kind: "casa", status: "merged", mergedIntoId: prop.id });
  });

  it("slug é único por destino", async () => {
    const { dest } = await fixture();
    const dup = () =>
      db.insert(s.property).values({ destinationId: dest.id, slug: "pousada-teste", name: "Outra", kind: "casa" });
    expect(await pgError(dup)).toMatch(/duplicate key/);
  });

  it("link 'ok' precisa de data de verificação", async () => {
    const { prop } = await fixture();
    const semData = () =>
      db.insert(s.bookingLink).values({ propertyId: prop.id, channel: "booking", url: "https://booking.com/x", status: "ok" });
    expect(await pgError(semData)).toMatch(/booking_link_ok_verified/);
  });
});

describe("atributos", () => {
  let attrId: string;
  beforeEach(async () => {
    const [a] = await db
      .insert(s.attributeDefinition)
      .values({ key: `estacionamento_${++seq}`, scope: "property", valueType: "enum", label: "Estacionamento" })
      .returning();
    attrId = a!.id;
    await db.insert(s.attributeEnumValue).values({ attributeId: attrId, value: "na_propriedade", label: "Na propriedade" });
  });

  it("valor de enum precisa existir na definição", async () => {
    const { prop, src } = await fixture();
    const c = await newClaim(src.id, prop.id, "attr:estacionamento");
    const invalido = () =>
      db.insert(s.attributeValue).values({ attributeId: attrId, propertyId: prop.id, state: "yes", valueEnum: "na_rua", claimId: c.id });
    expect(await pgError(invalido)).toMatch(/attribute_value_enum_fk/);
    await db
      .insert(s.attributeValue)
      .values({ attributeId: attrId, propertyId: prop.id, state: "yes", valueEnum: "na_propriedade", claimId: c.id });
  });

  it("'no' e 'unknown' não carregam valor; um valor por sujeito", async () => {
    const { prop, src } = await fixture();
    const c = await newClaim(src.id, prop.id, "attr:estacionamento");
    const noComValor = () =>
      db.insert(s.attributeValue).values({ attributeId: attrId, propertyId: prop.id, state: "no", valueEnum: "na_propriedade", claimId: c.id });
    expect(await pgError(noComValor)).toMatch(/attribute_value_payload/);
    await db.insert(s.attributeValue).values({ attributeId: attrId, propertyId: prop.id, state: "no", claimId: c.id });
    const segundo = () =>
      db.insert(s.attributeValue).values({ attributeId: attrId, propertyId: prop.id, state: "yes", valueEnum: "na_propriedade", claimId: c.id });
    expect(await pgError(segundo)).toMatch(/av_prop/);
  });

  it("um valor pertence a exatamente um sujeito", async () => {
    const { prop, largo, src } = await fixture();
    const c = await newClaim(src.id, prop.id, "attr:estacionamento");
    const dois = () =>
      db.insert(s.attributeValue).values({ attributeId: attrId, propertyId: prop.id, placeId: largo.id, state: "unknown", claimId: c.id });
    expect(await pgError(dois)).toMatch(/attribute_value_one_subject/);
  });
});

describe("afirmações (ADR-0015)", () => {
  it("mesma fonte, campo e revisão não entra duas vezes", async () => {
    const { prop, src } = await fixture();
    const c = await newClaim(src.id, prop.id, "core:name", "sha-a");
    await db.update(s.claim).set({ validTo: new Date() }).where(eq(s.claim.id, c.id));
    expect(await pgError(() => newClaim(src.id, prop.id, "core:name", "sha-a"))).toMatch(/claim_revision/);
  });

  it("só uma observação vigente por fonte e campo", async () => {
    const { prop, src } = await fixture();
    await newClaim(src.id, prop.id, "core:name", "sha-a");
    expect(await pgError(() => newClaim(src.id, prop.id, "core:name", "sha-b"))).toMatch(/claim_current/);
  });
});

describe("measurement_effective (ADR-0013)", () => {
  async function measure(
    f: Awaited<ReturnType<typeof fixture>>,
    v: Partial<typeof s.measurement.$inferInsert> & Pick<typeof s.measurement.$inferInsert, "method">,
  ) {
    let claimId = v.claimId;
    if (v.method === "manual" && !claimId) claimId = (await newClaim(f.src.id, f.prop.id, "measure:largo", `m-${++seq}`)).id;
    await db.insert(s.measurement).values({
      propertyId: f.prop.id,
      targetPlaceId: f.largo.id,
      mode: "walk",
      state: "yes",
      fromLocation: POUSADA,
      toLocation: LARGO,
      distanceM: 80,
      durationS: 70,
      computedAt: new Date(),
      ...v,
      claimId,
    });
  }
  async function effective(propertyId: string) {
    const r = await client.query<{ method: string; state: string; duration_s: number }>(
      "SELECT method, state, duration_s FROM measurement_effective WHERE property_id = $1",
      [propertyId],
    );
    return r.rows;
  }

  it("linha reta nunca é efetiva", async () => {
    const f = await fixture();
    await measure(f, { method: "straight_line" });
    expect(await effective(f.prop.id)).toEqual([]);
  });

  it("manual vence a rota", async () => {
    const f = await fixture();
    await measure(f, { method: "route_osm", durationS: 70 });
    await measure(f, { method: "manual", durationS: 120 });
    expect(await effective(f.prop.id)).toEqual([{ method: "manual", state: "yes", duration_s: 120 }]);
  });

  it("manual 'não se aplica' não cai para a rota", async () => {
    const f = await fixture();
    await measure(f, { method: "route_osm" });
    await measure(f, { method: "manual", state: "not_applicable", distanceM: null, durationS: null });
    expect(await effective(f.prop.id)).toEqual([{ method: "manual", state: "not_applicable", duration_s: null }]);
  });

  it("coordenada que muda mais de 25 m invalida a medição, sem fallback", async () => {
    const f = await fixture();
    await measure(f, { method: "route_osm" });
    await db.update(s.property).set({ location: east(POUSADA, 20) }).where(eq(s.property.id, f.prop.id));
    expect(await effective(f.prop.id)).toHaveLength(1);
    await db.update(s.property).set({ location: east(POUSADA, 30) }).where(eq(s.property.id, f.prop.id));
    expect(await effective(f.prop.id)).toEqual([]);
  });

  it("sem localização exata nenhuma medição vale, nem a manual", async () => {
    const f = await fixture();
    await measure(f, { method: "route_osm", durationS: 300 });
    expect(await effective(f.prop.id)).toHaveLength(1);
    await db.update(s.property).set({ locationPrecision: "approx" }).where(eq(s.property.id, f.prop.id));
    expect(await effective(f.prop.id)).toEqual([]);
    await measure(f, { method: "manual", durationS: 120 });
    expect(await effective(f.prop.id)).toEqual([]);
  });

  it("só uma medição atual por alvo e método", async () => {
    const f = await fixture();
    await measure(f, { method: "route_osm" });
    expect(await pgError(() => measure(f, { method: "route_osm" }))).toMatch(/measurement_anchor_current/);
  });
});

describe("publicação e papéis (ADR-0005)", () => {
  async function publish(f: Awaited<ReturnType<typeof fixture>>) {
    const [pubRow] = await db
      .insert(s.publication)
      .values({ destinationId: f.dest.id, reason: "curadoria", counts: {} })
      .returning();
    await db.insert(s.pubProperty).values({
      publicationId: pubRow!.id,
      id: f.prop.id,
      slug: f.prop.slug,
      name: f.prop.name,
      regionSlug: "centro-historico",
      location: POUSADA,
      data: { slug: f.prop.slug } as never,
    });
    await db.update(s.destination).set({ currentPublicationId: pubRow!.id }).where(eq(s.destination.id, f.dest.id));
    return pubRow!;
  }

  async function asRole<T>(role: string, run: () => Promise<T>): Promise<T> {
    await client.exec(`SET ROLE ${role}`);
    try {
      return await run();
    } finally {
      await client.exec("RESET ROLE");
    }
  }

  it("o destino só aponta para uma versão dele mesmo", async () => {
    const a = await fixture();
    const b = await fixture();
    const deB = await publish(b);
    const cruzado = () => db.update(s.destination).set({ currentPublicationId: deB.id }).where(eq(s.destination.id, a.dest.id));
    expect(await pgError(cruzado)).toMatch(/destination_current_publication_fk/);
  });

  it("o slug publicado precisa bater com o documento", async () => {
    const f = await fixture();
    const p = await publish(f);
    const errado = () =>
      db.insert(s.pubProperty).values({
        publicationId: p.id,
        id: crypto.randomUUID(),
        slug: "outra",
        name: "Outra",
        regionSlug: "centro-historico",
        data: { slug: "diferente" } as never,
      });
    expect(await pgError(errado)).toMatch(/pub_property_data_slug/);
  });

  it("qe_web lê só o publicado e o ponteiro da versão atual", async () => {
    const f = await fixture();
    await publish(f);
    const rows = await asRole("qe_web", () =>
      client.query(
        `SELECT p.slug FROM destination d JOIN pub.property p ON p.publication_id = d.current_publication_id WHERE d.slug = $1`,
        [f.dest.slug],
      ),
    );
    expect(rows.rows).toEqual([{ slug: "pousada-teste" }]);
    expect(await pgError(() => asRole("qe_web", () => client.query("SELECT id FROM property")))).toMatch(/permission denied/);
    expect(await pgError(() => asRole("qe_web", () => client.query("SELECT name FROM destination")))).toMatch(
      /permission denied/,
    );
    expect(await pgError(() => asRole("qe_web", () => client.query("SELECT 1 FROM claim")))).toMatch(/permission denied/);
  });

  it("qe_web grava clique e não lê cliques", async () => {
    const f = await fixture();
    const [link] = await db
      .insert(s.bookingLink)
      .values({ propertyId: f.prop.id, channel: "booking", url: "https://booking.com/y", status: "ok", verifiedAt: new Date() })
      .returning();
    await asRole("qe_web", () =>
      client.query(
        `INSERT INTO outbound_click (click_id, booking_link_id, property_id, destination_id, channel, page_type, is_bot, is_demo)
         VALUES (gen_random_uuid(), $1, $2, $3, 'booking', 'property', false, false)`,
        [link!.id, f.prop.id, f.dest.id],
      ),
    );
    expect(await pgError(() => asRole("qe_web", () => client.query("SELECT * FROM outbound_click")))).toMatch(
      /permission denied/,
    );
  });

  it("o clique é gravado mesmo se o link não existir mais", async () => {
    const f = await fixture();
    await asRole("qe_web", () =>
      client.query(
        `INSERT INTO outbound_click (click_id, booking_link_id, property_id, destination_id, channel, page_type, is_bot, is_demo)
         VALUES (gen_random_uuid(), gen_random_uuid(), $1, $2, 'booking', 'property', false, false)`,
        [f.prop.id, f.dest.id],
      ),
    );
  });

  it("desfazer uma publicação desfaz os redirects que ela criou", async () => {
    const f = await fixture();
    const v1 = await publish(f);
    const v2 = await publish(f);
    await db.insert(s.pubRedirect).values({ publicationId: v2.id, fromPath: "/hospedagens/antigo", toPath: "/hospedagens/pousada-teste" });
    const live = () =>
      asRole("qe_web", () =>
        client.query(
          `SELECT r.to_path FROM destination d JOIN pub.redirect r ON r.publication_id = d.current_publication_id
           WHERE d.slug = $1 AND r.from_path = $2`,
          [f.dest.slug, "/hospedagens/antigo"],
        ),
      );
    expect((await live()).rows).toEqual([{ to_path: "/hospedagens/pousada-teste" }]);
    await db.update(s.destination).set({ currentPublicationId: v1.id }).where(eq(s.destination.id, f.dest.id));
    expect((await live()).rows).toEqual([]);
    const self = () => db.insert(s.pubRedirect).values({ publicationId: v2.id, fromPath: "/x", toPath: "/x" });
    expect(await pgError(self)).toMatch(/pub_redirect_not_self/);
  });

  it("qe_readonly não lê o bruto das fontes", async () => {
    expect(await pgError(() => asRole("qe_readonly", () => client.query("SELECT 1 FROM raw.record")))).toMatch(
      /permission denied/,
    );
    await asRole("qe_readonly", () => client.query("SELECT 1 FROM property"));
  });

  it("apagar uma publicação antiga leva junto as linhas de pub.*", async () => {
    const f = await fixture();
    const p = await publish(f);
    await db.update(s.destination).set({ currentPublicationId: null }).where(eq(s.destination.id, f.dest.id));
    await db.delete(s.publication).where(eq(s.publication.id, p.id));
    const left = await db.select().from(s.pubProperty).where(eq(s.pubProperty.publicationId, p.id));
    expect(left).toEqual([]);
  });
});

describe("ops_outbound_valid: saídas humanas válidas (§5.5)", () => {
  it("fora robô, fictício e repetição do mesmo visitante no mesmo link em até 30 minutos", async () => {
    const { dest, prop } = await fixture();
    const linkA = crypto.randomUUID();
    const linkB = crypto.randomUUID();
    const at = (time: string) => new Date(`2026-12-28T${time}:00Z`);
    const base = { bookingLinkId: linkA, propertyId: prop.id, destinationId: dest.id, channel: "booking", pageType: "property", uaHash: "ua", isBot: false, isDemo: false } as const;
    const clicks = {
      first: { ...base, distinctId: "a", createdAt: at("12:00") },
      repeated: { ...base, distinctId: "a", createdAt: at("12:20") },
      later: { ...base, distinctId: "a", createdAt: at("13:00") },
      otherLink: { ...base, bookingLinkId: linkB, distinctId: "a", createdAt: at("12:01") },
      otherVisitor: { ...base, distinctId: "b", createdAt: at("12:02") },
      noId: { ...base, distinctId: null, createdAt: at("12:03") },
      noIdRepeated: { ...base, distinctId: null, createdAt: at("12:04") },
      noIdOtherBrowser: { ...base, distinctId: null, uaHash: "ua-2", createdAt: at("12:05") },
      bot: { ...base, distinctId: "c", isBot: true, createdAt: at("12:06") },
      demo: { ...base, distinctId: "d", isDemo: true, createdAt: at("12:07") },
    };
    const ids = Object.fromEntries(Object.keys(clicks).map((name) => [name, crypto.randomUUID()]));
    await db.insert(s.outboundClick).values(Object.entries(clicks).map(([name, c]) => ({ ...c, clickId: ids[name]! })));

    await client.exec("SET ROLE qe_readonly");
    try {
      const { rows } = await client.query<{ click_id: string }>("SELECT click_id FROM ops_outbound_valid WHERE destination_id = $1", [dest.id]);
      const valid = Object.keys(ids).filter((name) => rows.some((r) => r.click_id === ids[name]));
      expect(valid).toEqual(["first", "later", "otherLink", "otherVisitor", "noId", "noIdOtherBrowser"]);
    } finally {
      await client.exec("RESET ROLE");
    }
  });
});
