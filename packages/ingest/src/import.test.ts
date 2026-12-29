/** Importador em banco efêmero (PGlite), como `qe_worker`, o usuário do worker. */
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAmenityMap } from "@qe/content";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { contentHash, type AdapterKey, type ExternalRecord, type NormalizedFields, type SourceBatch } from "@qe/sources";
import { syncAttributeCatalog } from "@qe/curation";
import { loadAttributeDefinitions } from "@qe/content";
import { importBatch } from "./import";
import { undoMerge } from "./merge";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];
const amenities = loadAmenityMap();

const LARGO = { lat: -21.1105, lng: -44.177 };
const east = (m: number) => ({ lat: LARGO.lat, lng: LARGO.lng + m / (111_320 * Math.cos((LARGO.lat * Math.PI) / 180)) });

let clock = 0;
const tick = () => new Date(Date.UTC(2026, 11, 21, 10, clock++));
const DAY = "2026-12-21";

function rec(externalId: string, fields: NormalizedFields, over: Partial<ExternalRecord> = {}): ExternalRecord {
  return { externalId, fetchedAt: `${DAY}T09:00:00.000Z`, contentHash: contentHash(fields), fields, raw: {}, ...over };
}

function batch(source: AdapterKey, records: ExternalRecord[], over: Partial<SourceBatch> = {}): SourceBatch {
  const t = tick();
  return {
    source,
    destination: "tiradentes",
    revision: t.toISOString(),
    mode: source === "cadastur" || source === "overture" ? "full_list" : "discovery",
    collectedAt: t.toISOString(),
    complete: true,
    meter: { source, requests: 10, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] },
    records,
    notes: [],
    ...over,
  };
}

const run = (b: SourceBatch, over: { force?: boolean } = {}) => importBatch(db, { batch: b, destinationName: "Tiradentes", amenities, now: tick(), ...over });

const booking = (slug: string, name: string, m: number, extra: Partial<NormalizedFields> = {}) =>
  rec(
    slug,
    { name, kind: "pousada", location: { ...east(m), precision: "exact" }, amenities: ["Piscina ao ar livre", "Jardim"], parking: "on_site", listing: { verifiedAt: DAY }, ...extra },
    { url: `https://www.booking.com/hotel/br/${slug}.html` },
  );

const room = (id: string, title: string, m: number) =>
  rec(
    id,
    { name: title, kind: "pousada", location: { ...east(3000 + m), precision: "approx" }, listing: { verifiedAt: DAY, roomListing: true, hostId: "h1", title, capacity: 2 } },
    { url: `https://www.airbnb.com.br/rooms/${id}` },
  );
const ROOMS = () => [room("111", "Pousada Vila Rica, Quarto 1", 0), room("222", "Suíte 2 - Pousada Vila Rica", 400)];

async function propertyOf(source: schema.SourceKey, externalId: string) {
  const [r] = await db
    .select({ property: schema.property })
    .from(schema.externalRef)
    .innerJoin(schema.source, eq(schema.source.id, schema.externalRef.sourceId))
    .innerJoin(schema.property, eq(schema.property.id, schema.externalRef.propertyId))
    .where(and(eq(schema.source.key, source), eq(schema.externalRef.externalId, externalId)));
  return r?.property;
}

async function attrs(propertyId: string) {
  const rows = await db
    .select({ key: schema.attributeDefinition.key, state: schema.attributeValue.state, value: schema.attributeValue.valueEnum })
    .from(schema.attributeValue)
    .innerJoin(schema.attributeDefinition, eq(schema.attributeDefinition.id, schema.attributeValue.attributeId))
    .where(eq(schema.attributeValue.propertyId, propertyId));
  return Object.fromEntries(rows.map((r) => [r.key, r.value ?? r.state]));
}

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  // O catálogo de atributos chega pelo curation.sync; aqui, direto.
  await db.transaction((tx) => syncAttributeCatalog(tx, loadAttributeDefinitions(), () => {}).then(() => undefined));
  await client.exec("SET ROLE qe_worker");
}, 60_000);
afterAll(async () => {
  await client.close();
});

describe("importBatch", () => {
  it("anúncio do Booking vira hospedagem em rascunho, com pino, link e comodidades; a mesma revisão de novo não faz nada", async () => {
    const b = batch("booking_coleta", [booking("pousada-do-largo", "Pousada do Largo", 0), booking("hotel-serra", "Hotel Serra Azul", 900)]);
    const r = await run(b);
    expect(r.status).toBe("promoted");
    expect(r.counts.properties_created).toBe(2);
    const p = (await propertyOf("booking_coleta", "pousada-do-largo"))!;
    expect(p).toMatchObject({ name: "Pousada do Largo", status: "draft", locationPrecision: "listing" });
    expect(await attrs(p.id)).toEqual({ piscina: "yes", jardim: "yes", estacionamento: "na_propriedade" });
    const [link] = await db.select().from(schema.bookingLink).where(eq(schema.bookingLink.propertyId, p.id));
    expect(link).toMatchObject({ channel: "booking", status: "ok", url: "https://www.booking.com/hotel/br/pousada-do-largo.html" });
    expect(link!.externalRefId).not.toBeNull();
    expect((await run(b)).skipped).toBe(true);
  });

  it("ponto do Overture de mesmo nome a ≤ 150 m junta com desfazer; não muda a coordenada publicada", async () => {
    const r = await run(batch("overture", [rec("ov-1", { name: "Pousada do Largo", location: { ...east(80), precision: "exact" }, website: "pousadadolargo.com.br" })]));
    expect(r.counts.merges).toBe(1);
    const viaOverture = (await propertyOf("overture", "ov-1"))!;
    const viaBooking = (await propertyOf("booking_coleta", "pousada-do-largo"))!;
    expect(viaOverture.id).toBe(viaBooking.id);
    expect(viaBooking.location).toEqual(expect.objectContaining({ lat: LARGO.lat }));
    expect(viaBooking.locationPrecision).toBe("listing");
    const merges = await db.select().from(schema.propertyMerge).where(eq(schema.propertyMerge.survivorId, viaBooking.id));
    expect(merges).toHaveLength(1);
    expect(merges[0]!.rule).toBe("name_distance");
    // A busca por cidade marca a descoberta; a lista completa (Overture) não.
    const refs = await db.select().from(schema.externalRef).where(eq(schema.externalRef.propertyId, viaBooking.id));
    expect(Object.fromEntries(refs.map((x) => [x.externalId, x.lastDiscoveredAt?.toISOString() ?? null]))).toEqual({
      "pousada-do-largo": `${DAY}T09:00:00.000Z`,
      "ov-1": null,
    });
  });

  it("site oficial liga-se à hospedagem do mesmo domínio e não cria ficha", async () => {
    const r = await run(batch("site_oficial", [rec("pousadadolargo.com.br", { website: "pousadadolargo.com.br", linksTo: ["booking_coleta:pousada-do-largo"] })]));
    expect(r.counts.properties_created ?? 0).toBe(0);
    expect((await propertyOf("site_oficial", "pousadadolargo.com.br"))!.slug).toBe("pousada-do-largo");
  });

  it("quartos do mesmo anfitrião no Airbnb viram uma hospedagem com um link por quarto", async () => {
    const r = await run(batch("airbnb_coleta", ROOMS()));
    expect(r.counts.merges).toBe(1);
    const p = (await propertyOf("airbnb_coleta", "111"))!;
    expect((await propertyOf("airbnb_coleta", "222"))!.id).toBe(p.id);
    expect(p.locationPrecision).toBe("approx");
    const rooms = await db.select().from(schema.roomType).where(eq(schema.roomType.propertyId, p.id));
    expect(rooms.map((x) => x.slug).sort()).toEqual(["airbnb-111", "airbnb-222"]);
    const links = await db.select().from(schema.bookingLink).where(eq(schema.bookingLink.propertyId, p.id));
    expect(links).toHaveLength(2);
    expect(links.every((l) => l.roomTypeId !== null && l.channel === "airbnb")).toBe(true);
  });

  it("anúncio inteiro do Airbnb com o mesmo nome perto do Booking vira proposta, não junção", async () => {
    const r = await run(
      batch("airbnb_coleta", [
        ...ROOMS(),
        rec("333", { name: "Hotel Serra Azul", location: { ...east(950), precision: "approx" }, listing: { verifiedAt: DAY } }, { url: "https://www.airbnb.com.br/rooms/333" }),
      ]),
    );
    expect(r.status).toBe("promoted");
    expect(r.counts.merges ?? 0).toBe(0);
    expect(r.counts.proposals_opened).toBe(1);
    const [prop] = await db.select().from(schema.proposal).where(eq(schema.proposal.status, "open"));
    expect(prop!.payload).toMatchObject({ rule: "name_approx_distance" });
  });

  it("registro parcial não apaga nada; comodidade que some de uma leitura completa volta a 'a confirmar'", async () => {
    const partial = rec("pousada-do-largo", {}, { partial: true, url: "https://www.booking.com/hotel/br/pousada-do-largo.html" });
    await run(batch("booking_coleta", [partial, booking("hotel-serra", "Hotel Serra Azul", 900)]));
    const p = (await propertyOf("booking_coleta", "pousada-do-largo"))!;
    expect(await attrs(p.id)).toMatchObject({ piscina: "yes", jardim: "yes" });
    expect(await db.select().from(schema.bookingLink).where(eq(schema.bookingLink.propertyId, p.id))).toHaveLength(1);

    await run(batch("booking_coleta", [booking("pousada-do-largo", "Pousada do Largo", 0, { amenities: ["Jardim"] }), booking("hotel-serra", "Hotel Serra Azul", 900)]));
    expect(await attrs(p.id)).toEqual({ jardim: "yes", estacionamento: "na_propriedade" });
  });

  it("lote com queda de mais de 10% fica retido e não muda nada; promovido com force", async () => {
    const few = batch("booking_coleta", [booking("pousada-do-largo", "Pousada do Largo Nova", 0)]);
    const held = await run(few);
    expect(held.status).toBe("held");
    expect(held.gateFailures.join()).toMatch(/count_drop/);
    expect((await propertyOf("booking_coleta", "pousada-do-largo"))!.name).toBe("Pousada do Largo");
    const [ev] = await db.select().from(schema.jobEvent).where(eq(schema.jobEvent.runId, held.runId!));
    expect(ev!.level).toBe("warn");

    expect((await run(few)).skipped).toBe(true);
    const forced = await run(few, { force: true });
    expect(forced.status).toBe("promoted");
    expect((await propertyOf("booking_coleta", "pousada-do-largo"))!.name).toBe("Pousada do Largo Nova");
  });

  it("lista completa conta ausência uma vez por revisão distinta", async () => {
    const cad = (id: string, name: string) => rec(id, { name, cnpj: id, address: "Rua Direita, 10", phone: "(32) 3355-0000" });
    await run(batch("cadastur", [cad("11111111000111", "Pousada Um"), cad("22222222000122", "Pousada Dois")], { revision: "2026-T3" }));
    await run(batch("cadastur", [cad("11111111000111", "Pousada Um"), cad("33333333000133", "Pousada Tres")], { revision: "2026-T4" }));
    const missing = async () =>
      (await db.select().from(schema.externalRef).where(eq(schema.externalRef.externalId, "22222222000122")))[0]!.missingRevisions;
    expect(await missing()).toBe(1);
    // Mesma revisão de novo: no-op.
    expect((await run(batch("cadastur", [cad("11111111000111", "Pousada Um")], { revision: "2026-T4" }))).skipped).toBe(true);
    expect(await missing()).toBe(1);
  });

  it("desfazer a junção devolve cada lado e o par não volta a juntar sozinho", async () => {
    const survivor = (await propertyOf("booking_coleta", "pousada-do-largo"))!;
    const [m] = await db.select().from(schema.propertyMerge).where(and(eq(schema.propertyMerge.survivorId, survivor.id), isNull(schema.propertyMerge.undoneAt)));
    await undoMerge(db, m!.id, { now: tick() });
    const back = (await propertyOf("overture", "ov-1"))!;
    expect(back.id).not.toBe(survivor.id);
    expect(back.status).toBe("draft");
    expect((await propertyOf("booking_coleta", "pousada-do-largo"))!.status).toBe("draft");
    // Os fatos do Overture voltaram com ele.
    const claims = await db.select().from(schema.claim).where(and(eq(schema.claim.subjectId, back.id), isNull(schema.claim.validTo)));
    expect(claims.map((c) => c.fieldKey).sort()).toEqual(["core:name"]);

    // O anúncio volta ao nome que casa com o ponto do Overture: a regra pediria junção, mas o par foi desfeito.
    const again = await run(batch("booking_coleta", [booking("pousada-do-largo", "Pousada do Largo", 0), booking("hotel-serra", "Hotel Serra Azul", 900)]));
    expect(again.status).toBe("promoted");
    expect(again.counts.merges ?? 0).toBe(0);
    expect(again.counts.merges_blocked_undone).toBeGreaterThan(0);
    expect((await propertyOf("overture", "ov-1"))!.id).toBe(back.id);
  });

  it("dry-run faz tudo e desfaz no fim", async () => {
    const before = await db.select().from(schema.property);
    const r = await importBatch(db, {
      batch: batch("booking_coleta", [booking("pousada-do-largo", "Pousada do Largo", 0), booking("hotel-serra", "Hotel Serra Azul", 900), booking("nova", "Pousada Nova", 2000)]),
      destinationName: "Tiradentes",
      amenities,
      now: tick(),
      dryRun: true,
    });
    expect(r.changes.join("\n")).toMatch(/\+ hospedagem pousada-nova/);
    expect(await db.select().from(schema.property)).toHaveLength(before.length);
  });

  it("'não oferecido' do Airbnb vira 'não' na casa inteira e volta a 'a confirmar' quando sai da lista", async () => {
    const casa = (notOffered: string[]) =>
      rec(
        "444",
        { name: "Casa da Serra", kind: "casa", location: { ...east(6000), precision: "approx" }, listing: { verifiedAt: DAY }, amenities: ["Permitido animais"], amenitiesNotOffered: notOffered },
        { url: "https://www.airbnb.com.br/rooms/444" },
      );
    // Lote menor que o anterior da fonte: o portão de contagem reteria; aqui só interessa o fato.
    await run(batch("airbnb_coleta", [casa(["Ar-condicionado", "Secadora"])]), { force: true });
    const p = (await propertyOf("airbnb_coleta", "444"))!;
    expect(await attrs(p.id)).toEqual({ aceita_pets: "yes", ar_condicionado: "no" });
    await run(batch("airbnb_coleta", [casa(["Secadora"])]), { force: true });
    expect(await attrs(p.id)).toEqual({ aceita_pets: "yes" });
  });

  it("unidade inteira do Booking: vaga privativa perto, tamanho em números, camas por quarto e o 'não' dos pets nas regras", async () => {
    const houseRules = { checkIn: { from: "14:00", until: "18:00" }, checkOut: { from: "08:00", until: "10:00" }, pets: { policy: "not_allowed" as const }, parties: "not_allowed" as const };
    const casa = (extra: Partial<NormalizedFields> = {}) =>
      booking("casa-da-praca-43", "Casa da Praça 43", 21000, {
        kind: "casa",
        amenities: ["Banheiro privativo"],
        parking: "private_nearby",
        listing: {
          verifiedAt: DAY,
          wholeUnit: true,
          bedrooms: 3,
          bathrooms: 4,
          areaM2: 134,
          capacity: 6,
          units: [{ name: "Casa de 3 Quartos", capacity: 6, beds: ["Quarto 1: 2 camas de solteiro", "Quarto 2: 1 cama de casal", "Quarto 3: 1 cama de casal"] }],
        },
        houseRules,
        ...extra,
      });
    await run(batch("booking_coleta", [casa()]), { force: true });
    const p = (await propertyOf("booking_coleta", "casa-da-praca-43"))!;
    expect(await attrs(p.id)).toEqual({ estacionamento: "privativo_proximo", aceita_pets: "no", hospedes_max: "yes", quartos: "yes", banheiros: "yes", area_m2: "yes" });
    const nums = await db
      .select({ key: schema.attributeDefinition.key, value: schema.attributeValue.valueNum })
      .from(schema.attributeValue)
      .innerJoin(schema.attributeDefinition, eq(schema.attributeDefinition.id, schema.attributeValue.attributeId))
      .where(eq(schema.attributeValue.propertyId, p.id));
    expect(Object.fromEntries(nums.filter((n) => n.value !== null).map((n) => [n.key, Number(n.value)]))).toEqual({ hospedes_max: 6, quartos: 3, banheiros: 4, area_m2: 134 });
    // A unidade vira categoria com as camas; o anúncio continua sendo da hospedagem (link sem quarto).
    const rooms = await db.select().from(schema.roomType).where(eq(schema.roomType.propertyId, p.id));
    expect(rooms).toEqual([
      expect.objectContaining({ slug: "booking-casa-da-praca-43", name: "Casa de 3 Quartos", capacityAdults: 6, beds: "Quarto 1: 2 camas de solteiro; Quarto 2: 1 cama de casal; Quarto 3: 1 cama de casal", removedAt: null }),
    ]);
    const [ref] = await db.select().from(schema.externalRef).where(eq(schema.externalRef.externalId, "casa-da-praca-43"));
    expect(ref!.roomTypeId).toBeNull();
    const [link] = await db.select().from(schema.bookingLink).where(eq(schema.bookingLink.propertyId, p.id));
    expect(link!.roomTypeId).toBeNull();
    const [list] = await db.select().from(schema.listingAmenities).where(eq(schema.listingAmenities.externalRefId, ref!.id));
    expect(list!.houseRules).toEqual(houseRules);

    // Comodidade "Pets permitidos" listada vence a regra; sem regras e sem tamanho, tudo volta a "a confirmar".
    await run(batch("booking_coleta", [casa({ amenities: ["Pets permitidos. Sem custos adicionais."] })]), { force: true });
    expect((await attrs(p.id)).aceita_pets).toBe("yes");
    await run(batch("booking_coleta", [casa({ houseRules: undefined, listing: { verifiedAt: DAY } })]), { force: true });
    expect(await attrs(p.id)).toEqual({ estacionamento: "privativo_proximo" });
    const [gone] = await db.select().from(schema.roomType).where(eq(schema.roomType.propertyId, p.id));
    expect(gone!.removedAt).not.toBeNull();
    const [after] = await db.select().from(schema.listingAmenities).where(eq(schema.listingAmenities.externalRefId, ref!.id));
    expect(after!.houseRules).toBeNull();
  });

  it("tipo: o nome publicado vence as fontes; quando a fonte diz casa, o nome só leva a chalé", async () => {
    const airbnb = (id: string, name: string, kind: NormalizedFields["kind"], m: number, roomListing = false) =>
      rec(id, { name, kind, location: { ...east(m), precision: "approx" }, listing: { verifiedAt: DAY, roomListing, hostId: `host-${id}`, title: name } }, { url: `https://www.airbnb.com.br/rooms/${id}` });
    // Booking sem tipo (o "Hotel" genérico não informa): o nome diz chalé.
    await run(batch("booking_coleta", [booking("chales-do-vale", "Chalés do Vale", 9000, { kind: undefined })]), { force: true });
    expect((await propertyOf("booking_coleta", "chales-do-vale"))!.kind).toBe("chale");
    // Palavra que é propriedade de objeto ("constructor") não derruba o lote.
    expect((await run(batch("booking_coleta", [booking("constructor-hotel", "Constructor Hotel", 19000, { kind: undefined })]), { force: true })).status).toBe("promoted");
    expect((await propertyOf("booking_coleta", "constructor-hotel"))!.kind).toBe("hotel");
    await run(
      batch("airbnb_coleta", [
        airbnb("901", "Pouso Elohim / Casa para 6 pessoas", "casa", 11000),
        airbnb("902", "Chalé 1, Vila das Ânforas", "casa", 13000),
        airbnb("903", "Pouso Bela Vista (Quarto 03)", "casa", 15000, true),
      ]),
      { force: true },
    );
    expect((await propertyOf("airbnb_coleta", "901"))!.kind).toBe("casa");
    expect((await propertyOf("airbnb_coleta", "902"))!.kind).toBe("chale");
    // Anúncio de quarto ("Quarto privativo em casa"): continua casa, exibida como quarto privativo.
    expect((await propertyOf("airbnb_coleta", "903"))!.kind).toBe("casa");
  });
});
