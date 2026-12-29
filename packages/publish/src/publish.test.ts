/**
 * `publish.destination` em banco efêmero (PGlite), como `qe_worker`. O cenário segue o caminho real:
 * a curadoria grava regiões, lugares e uma hospedagem curada; o importador traz anúncios do Booking;
 * as fotos aprovadas entram direto em `media_asset` (o `media.ingest` tem os próprios testes).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  curationFileSchema,
  loadAmenityMap,
  loadAttributeDefinitions,
  loadDemoCatalog,
  loadDestinationConfig,
  loadDestinationGeography,
  repoRoot,
  toCurationRecord,
  type CurationFile,
} from "@qe/content";
import { publishDemoCatalog, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { syncCuration } from "@qe/curation";
import { importBatch, retireSources } from "@qe/ingest";
import { contentHash, type ExternalRecord, type NormalizedFields, type SourceBatch } from "@qe/sources";
import { priceSampleValidUntil, type Property } from "@qe/domain";
import { applyGuideScores, assembleDestination } from "./assemble";
import { publishDestination, type PublishDestinationInput } from "./publish";
import { listPublications, undoPublication, withdrawPublication } from "./undo";
import { sendPendingRevalidations } from "./revalidate";
import { lostPublishRequests, requestPublication } from "./requests";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];

const config = loadDestinationConfig("tiradentes");
const MEDIA = "https://midia.exemplo.test";
const CURATED = "pousada-exemplo-das-forras";
const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 11, day, hour));

const LARGO = { lat: -21.1105, lng: -44.177 };
const east = (m: number) => ({ lat: LARGO.lat, lng: LARGO.lng + m / (111_320 * Math.cos((LARGO.lat * Math.PI) / 180)) });

function booking(slug: string, name: string, m: number): ExternalRecord {
  const fields: NormalizedFields = {
    name,
    kind: "pousada",
    location: { ...east(m), precision: "exact" },
    amenities: ["Piscina ao ar livre"],
    parking: "on_site",
    listing: { verifiedAt: "2026-12-21" },
  };
  return { externalId: slug, fetchedAt: "2026-12-21T09:00:00.000Z", contentHash: contentHash(fields), fields, raw: {}, url: `https://www.booking.com/hotel/br/${slug}.html` };
}

function batch(records: ExternalRecord[]): SourceBatch {
  return {
    source: "booking_coleta",
    destination: "tiradentes",
    revision: "2026-12-21T09:00:00.000Z",
    mode: "discovery",
    collectedAt: "2026-12-21T09:00:00.000Z",
    complete: true,
    meter: { source: "booking_coleta", requests: 3, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] },
    records,
    notes: [],
  };
}

const run = (over: Partial<PublishDestinationInput> = {}) =>
  publishDestination(db, { destination: "tiradentes", config, mediaBaseUrl: MEDIA, reason: "coleta", now: at(21), ...over });

async function prop(slug: string) {
  const [p] = await db.select().from(schema.property).where(eq(schema.property.slug, slug));
  return p!;
}

async function current() {
  const [d] = await db.select({ id: schema.destination.currentPublicationId }).from(schema.destination).where(eq(schema.destination.slug, "tiradentes"));
  return d!.id!;
}

async function docs(publicationId?: number) {
  const id = publicationId ?? (await current());
  const rows = await db.select({ data: schema.pubProperty.data }).from(schema.pubProperty).where(eq(schema.pubProperty.publicationId, id));
  return new Map(rows.map((r) => [r.data.slug, r.data as Property]));
}

async function redirects() {
  const rows = await db.select().from(schema.pubRedirect).where(eq(schema.pubRedirect.publicationId, await current()));
  return Object.fromEntries(rows.map((r) => [r.fromPath, r.toPath]));
}

/** dHash fictício: 64 bits derivados do nome, longe (em bits) de qualquer outro. */
const look = (seed: string) => createHash("sha256").update(seed).digest("hex").slice(0, 16);
/** O mesmo dHash com um bit trocado: a mesma foto recomprimida por outra fonte. */
const flipBit = (hex: string) => (BigInt(`0x${hex}`) ^ 1n).toString(16).padStart(16, "0");

async function sourceId(key: schema.SourceKey) {
  await db.insert(schema.source).values({ key, name: key }).onConflictDoNothing();
  const [s] = await db.select({ id: schema.source.id }).from(schema.source).where(eq(schema.source.key, key));
  return s!.id;
}

async function addPhotos(slug: string, n: number, opts: { source?: schema.SourceKey; from?: number } = {}) {
  const p = await prop(slug);
  const src = await sourceId(opts.source ?? "booking_coleta");
  const from = opts.from ?? 0;
  await db.insert(schema.mediaAsset).values(
    Array.from({ length: n }, (_, k) => {
      const i = from + k;
      return {
        propertyId: p.id,
        sourceId: src,
        storageKey: `tiradentes/${slug}/${i}.jpg`,
        contentHash: `${slug}-${i}`,
        perceptualHash: look(`${slug}-${i}`),
        width: 1200,
        height: 800,
        alt: `Foto ${i + 1}`,
        license: "ota_listing" as const,
        status: "approved" as const,
        position: i,
      };
    }),
  );
}

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await client.exec("SET ROLE qe_worker");
  // Curadoria: regiões e lugares de Tiradentes, uma hospedagem curada e uma seleção.
  const template = curationFileSchema.parse(parse(readFileSync(path.join(repoRoot(), "templates/curadoria.yaml"), "utf8")) as CurationFile);
  await syncCuration(db, {
    destination: "tiradentes",
    destinationName: "Tiradentes",
    sha: "sha-1",
    records: [toCurationRecord("tiradentes", template)],
    attributes: loadAttributeDefinitions(),
    selections: [{ slug: "hidro", criteria: { roomAttribute: "banheira_hidromassagem" }, minResults: 3 }],
    geography: { geography: loadDestinationGeography("tiradentes")!, config },
    now: at(20),
  });
  // Antes da coleta, o guia estava no ar com a versão fictícia (como no staging).
  await publishDemoCatalog(db, loadDemoCatalog("tiradentes"), "Tiradentes");
  const r = await importBatch(db, {
    batch: batch([booking("pousada-do-largo", "Pousada do Largo", 150), booking("hotel-serra-azul", "Hotel Serra Azul", 350), booking("pousada-ouro-velho", "Pousada Ouro Velho", 550)]),
    destinationName: "Tiradentes",
    amenities: loadAmenityMap(),
    now: at(21, 9),
  });
  expect(r.status).toBe("promoted");
}, 120_000);

afterAll(async () => {
  await client.close();
});

describe("publishDestination", () => {
  it("sem fotos ninguém passa no portão: guia vazio não vai ao ar", async () => {
    const demo = await current();
    const r = await run();
    expect(r.status).toBe("empty");
    expect(r.publicationId).toBeNull();
    expect(r.counts.published).toBe(0);
    expect(r.drafts.map((d) => d.slug)).toEqual(["hotel-serra-azul", "pousada-do-largo", CURATED, "pousada-ouro-velho"]);
    expect(r.counts.drafts.few_photos).toBe(4);
    expect(await current()).toBe(demo);
  });

  it("prévia (--dry-run) relata e não grava nada", async () => {
    await addPhotos(CURATED, 3);
    await addPhotos("pousada-do-largo", 3);
    await addPhotos("hotel-serra-azul", 3);
    await addPhotos("pousada-ouro-velho", 2);
    const before = (await listPublications(db, "tiradentes")).length;
    const r = await run({ dryRun: true });
    expect(r).toMatchObject({ status: "published", dryRun: true, publicationId: null });
    expect(r.counts.published).toBe(3);
    expect((await listPublications(db, "tiradentes")).length).toBe(before);
    expect((await prop(CURATED)).status).toBe("draft");
  });

  it("publica sobre a fictícia: documentos montados, status de volta na hospedagem e revalidação pendente", async () => {
    const r = await run();
    expect(r.status).toBe("published");
    expect(r.counts.published).toBe(3);
    expect(r.drafts).toEqual([{ slug: "pousada-ouro-velho", reasons: ["few_photos"] }]);
    // A versão no ar era fictícia: tudo entra como novo.
    expect(r.counts.diff.added.sort()).toEqual(["hotel-serra-azul", "pousada-do-largo", CURATED]);
    expect(await current()).toBe(r.publicationId);

    const d = await docs();
    const curated = d.get(CURATED)!;
    expect(curated).toMatchObject({ status: "published", isDemo: false, locationPrecision: "entrance", updatedAt: "2026-12-21" });
    expect(curated.summary).toMatch(/Largo das Forras/);
    expect(curated.region).not.toBe("");
    // Evidência em texto público; nada do resumo privado ("Proprietária confirmou…").
    expect(curated.attributes.estacionamento).toMatchObject({ state: "yes", value: "na_propriedade", evidence: "confirmado pela hospedagem" });
    expect(JSON.stringify(curated)).not.toMatch(/Proprietária/);
    // Site oficial fica guardado, mas o canal está desligado (ADR-0028).
    expect(curated.links.map((l) => l.channel)).toEqual(["booking"]);
    expect(curated.rooms.map((x) => x.name)).toEqual(["Luxo", "Standard", "Superior"]);
    expect(curated.media[0]!.src).toBe(`${MEDIA}/tiradentes/${CURATED}/0.jpg`);

    const largo = d.get("pousada-do-largo")!;
    expect(largo.summary).toBeUndefined();
    expect(largo.attributes.piscina).toMatchObject({ state: "yes", evidence: "informado no anúncio do Booking", verifiedAt: "2026-12-21" });

    expect((await prop(CURATED)).status).toBe("published");
    expect((await prop(CURATED)).publishedAt).toEqual(at(21));
    expect((await prop("pousada-ouro-velho")).status).toBe("draft");

    const [pending] = await db.select().from(schema.pendingRevalidation).where(eq(schema.pendingRevalidation.publicationId, r.publicationId!));
    expect(pending).toMatchObject({ tags: ["destination:tiradentes"], attempts: 0, confirmedAt: null });

    // Portão por lista: a seleção e a faceta da piscina ficam abaixo do mínimo; âncora sem medição também.
    expect(r.counts.belowMinimum).toContainEqual({ list: "selecao:hidro", count: 1, min: 3 });
    expect(r.counts.belowMinimum).toContainEqual({ list: "faceta:com-piscina", count: 2, min: 3 });
    expect(r.counts.belowMinimum).toContainEqual({ list: "ancora:largo-das-forras", count: 0, min: 3 });
    expect(r.counts.belowMinimum.some((b) => b.list === "faceta:com-estacionamento")).toBe(false);
  });

  it("nada mudou: não cria versão e mantém a data da ficha", async () => {
    const live = await current();
    const r = await run({ now: at(22) });
    expect(r.status).toBe("unchanged");
    expect(r.counts.diff.unchanged).toBe(3);
    expect(await current()).toBe(live);
  });

  it("fotos: ordem da precedência, sem a mesma foto de outra fonte e no máximo 30", async () => {
    await addPhotos("hotel-serra-azul", 29, { from: 3 });
    const serra = await prop("hotel-serra-azul");
    const site = await sourceId("site_oficial");
    const airbnb = await sourceId("airbnb_coleta");
    await db.insert(schema.mediaAsset).values([
      // Do site oficial (vem antes do Booking na precedência de mídia).
      { propertyId: serra.id, sourceId: site, storageKey: "tiradentes/hotel-serra-azul/site.jpg", contentHash: "site-1", perceptualHash: look("site-1"), width: 1600, height: 900, alt: "Fachada", license: "owner_granted", credit: "Hotel Serra Azul", status: "approved" },
      // A foto 0 do Booking, recomprimida no Airbnb: some.
      { propertyId: serra.id, sourceId: airbnb, storageKey: "tiradentes/hotel-serra-azul/airbnb.jpg", contentHash: "airbnb-1", perceptualHash: flipBit(look("hotel-serra-azul-0")), width: 1000, height: 666, alt: "Quarto", license: "ota_listing", status: "approved" },
    ]);
    const r = await run({ now: at(22) });
    expect(r.status).toBe("published");
    expect(r.counts.diff).toMatchObject({ added: [], removed: [], addedTotal: 0, removedTotal: 0, changed: 1, unchanged: 2 });
    const d = await docs();
    const media = d.get("hotel-serra-azul")!.media;
    expect(media).toHaveLength(30);
    expect(media[0]).toMatchObject({ src: `${MEDIA}/tiradentes/hotel-serra-azul/site.jpg`, credit: "Hotel Serra Azul", license: "owner_granted" });
    expect(media.some((m) => m.src.endsWith("airbnb.jpg"))).toBe(false);
    expect(d.get("hotel-serra-azul")!.updatedAt).toBe("2026-12-22");
    expect(d.get(CURATED)!.updatedAt).toBe("2026-12-21");
  });

  it("nome mudou: slug segue o nome, o antigo vira 301; a curadoria mantém o slug do arquivo", async () => {
    await db.update(schema.property).set({ name: "Pousada Largo Velho" }).where(eq(schema.property.slug, "pousada-do-largo"));
    await db.update(schema.property).set({ name: "Pousada das Forras" }).where(eq(schema.property.slug, CURATED));
    const r = await run({ now: at(23) });
    expect(r.status).toBe("published");
    expect(r.counts.renamed).toEqual([{ from: "pousada-do-largo", to: "pousada-largo-velho", public: true }]);
    expect((await prop(CURATED)).slug).toBe(CURATED);
    expect(await redirects()).toEqual({ "/hospedagem/pousada-do-largo": "/hospedagem/pousada-largo-velho" });
    const d = await docs();
    expect(d.get("pousada-largo-velho")!.updatedAt).toBe("2026-12-23");
  });

  it("outra hospedagem não pega um slug que já esteve no ar", async () => {
    const ouro = await prop("pousada-ouro-velho");
    await db.update(schema.property).set({ name: "Pousada do Largo" }).where(eq(schema.property.id, ouro.id));
    const r = await run({ now: at(23, 13) });
    expect(r.counts.renamed).toEqual([{ from: "pousada-ouro-velho", to: "pousada-do-largo-2", public: false }]);
    // Continua rascunho (duas fotos): o slug antigo nunca foi público, então não há redirect para ele.
    expect(r.status).toBe("unchanged");
  });

  it("junção: a absorvida redireciona para a sobrevivente", async () => {
    const survivor = await prop("pousada-largo-velho");
    await db.update(schema.property).set({ status: "merged", mergedIntoId: survivor.id }).where(eq(schema.property.slug, "hotel-serra-azul"));
    const r = await run({ now: at(24) });
    expect(r.status).toBe("published");
    expect(r.counts.diff.removed).toEqual(["hotel-serra-azul"]);
    expect(await redirects()).toEqual({
      "/hospedagem/hotel-serra-azul": "/hospedagem/pousada-largo-velho",
      "/hospedagem/pousada-do-largo": "/hospedagem/pousada-largo-velho",
    });
  });

  it("encerrada: sai das listas, fica em pub.closed_property (410) e continua alvo dos redirects", async () => {
    await db.update(schema.property).set({ status: "closed", closedAt: at(24, 15) }).where(eq(schema.property.slug, "pousada-largo-velho"));
    const r = await run({ now: at(25) });
    expect(r.status).toBe("published");
    expect(r.counts).toMatchObject({ published: 1, closed: 1 });
    const closed = await db.select().from(schema.pubClosedProperty).where(eq(schema.pubClosedProperty.publicationId, await current()));
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ slug: "pousada-largo-velho", name: "Pousada Largo Velho", closedAt: at(24, 15) });
    expect(closed[0]!.regionSlug).toBeTruthy();
    expect(closed[0]!.location).toEqual(expect.objectContaining({ lat: expect.any(Number) }));
    expect(await redirects()).toEqual({
      "/hospedagem/hotel-serra-azul": "/hospedagem/pousada-largo-velho",
      "/hospedagem/pousada-do-largo": "/hospedagem/pousada-largo-velho",
    });
  });

  it("publicada que perde o link continua no ar, sem botão (ADR-0020)", async () => {
    await db.update(schema.bookingLink).set({ status: "broken" }).where(eq(schema.bookingLink.propertyId, (await prop(CURATED)).id));
    const r = await run({ now: at(26) });
    expect(r.status).toBe("published");
    expect(r.drafts.find((d) => d.slug === CURATED)).toBeUndefined();
    expect((await docs()).get(CURATED)!.links).toEqual([]);
  });

  it("rascunho oculto pela revisão não entra no ar; liberado, passa pelo portão (ADR-0045)", async () => {
    const slug = "pousada-do-largo-2";
    const set = async (status: "hidden" | "draft") => db.update(schema.property).set({ status }).where(eq(schema.property.id, (await prop(slug)).id));
    await addPhotos(slug, 1, { from: 2 });
    await set("hidden");
    const r = await run({ now: at(26, 13) });
    expect((await docs()).has(slug)).toBe(false);
    // Fora do ar, mas ainda montada: a régua do nível de preço não muda com a revisão.
    const { id, destinationId } = await prop(slug);
    const asm = await db.transaction((tx) => assembleDestination(tx, { destinationId, config, now: at(26, 13), mediaBaseUrl: MEDIA }));
    expect(asm.docs.has(id)).toBe(true);
    expect(r.drafts.map((d) => d.slug)).not.toContain(slug);
    await set("draft");
    expect((await run({ now: at(26, 14) })).counts.diff.added).toEqual([slug]);
  });
});

describe("desfazer", () => {
  it("lista as versões guardadas com a atual marcada", async () => {
    const list = await listPublications(db, "tiradentes");
    expect(list[0]!.isCurrent).toBe(true);
    expect(list.at(-1)!.isDemo).toBe(true);
    expect(list.filter((v) => v.isCurrent)).toHaveLength(1);
  });

  it("volta para a anterior, registra revalidação e segura a publicação automática até `force`", async () => {
    const [latest, previous] = await listPublications(db, "tiradentes");
    const moved = await undoPublication(db, "tiradentes");
    expect(moved).toEqual({ from: latest!.id, to: previous!.id });
    expect(await current()).toBe(previous!.id);
    const [pending] = await db.select().from(schema.pendingRevalidation).where(eq(schema.pendingRevalidation.publicationId, previous!.id));
    expect(pending).toMatchObject({ attempts: 0, confirmedAt: null });

    expect((await run({ now: at(27) })).status).toBe("held_after_undo");
    expect(await current()).toBe(previous!.id);
    const forced = await run({ now: at(27), force: true });
    expect(forced.status).toBe("published");
    expect(await current()).toBe(forced.publicationId);
  });

  it("versão real nunca volta para a fictícia", async () => {
    const demo = (await listPublications(db, "tiradentes")).find((v) => v.isDemo);
    expect(demo).toBeDefined();
    await expect(undoPublication(db, "tiradentes", { to: demo!.id })).rejects.toThrow(/fictícia/);
  });

  it("intervalo mínimo entre publicações", async () => {
    expect((await run({ now: at(27, 12), minIntervalMs: 15 * 60_000 })).status).toBe("too_soon");
  });
});

describe("pedido de publicação durável", () => {
  const lost = async (now: Date) => (await lostPublishRequests(db, { now, olderThanMs: 30 * 60_000 })).map((r) => r.destination);

  it("pedido não atendido aparece depois da janela; prévia e publicação recente demais não o atendem", async () => {
    await requestPublication(db, "tiradentes", at(27, 13));
    expect(await lost(new Date(at(27, 13).getTime() + 60_000))).toEqual([]);
    expect(await lost(at(27, 14))).toEqual(["tiradentes"]);
    await run({ now: at(27, 14), dryRun: true });
    expect((await run({ now: at(27, 14), minIntervalMs: 2 * 86_400_000 })).status).toBe("too_soon");
    expect(await lost(at(27, 15))).toEqual(["tiradentes"]);
    await run({ now: at(27, 15) });
    expect(await lost(at(27, 16))).toEqual([]);
    // Um pedido gravado com relógio atrasado não volta o pedido para trás.
    await requestPublication(db, "tiradentes", at(27, 10));
    expect(await lost(at(27, 16))).toEqual([]);
  });

  it("publicação segura depois de um desfazer também atende o pedido", async () => {
    await undoPublication(db, "tiradentes");
    await requestPublication(db, "tiradentes", at(27, 17));
    expect((await run({ now: at(27, 18) })).status).toBe("held_after_undo");
    expect(await lost(at(27, 19))).toEqual([]);
    expect((await run({ now: at(27, 18), force: true })).status).toBe("published");
  });
});

describe("sendPendingRevalidations", () => {
  it("uma chamada por conjunto de tags; falha soma tentativa e espera; sucesso confirma o grupo", async () => {
    const calls: { url: string; auth: string | null; body: unknown }[] = [];
    let ok = false;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) });
      return new Response(null, { status: ok ? 200 : 503 });
    }) as unknown as typeof fetch;
    const opts = { endpoint: "https://app.test/api/revalidate", secret: "s3cr3t", fetch: fakeFetch };
    const pending = () => db.select().from(schema.pendingRevalidation).where(isNull(schema.pendingRevalidation.confirmedAt));
    const before = await pending();
    expect(before.length).toBeGreaterThan(1);

    const first = await sendPendingRevalidations(db, { ...opts, now: at(28, 10) });
    expect(first.attempted).toBe(1);
    expect(calls).toEqual([{ url: opts.endpoint, auth: "Bearer s3cr3t", body: { tags: ["destination:tiradentes"] } }]);
    expect(first.failed[0]!.error).toBe("HTTP 503");
    expect((await pending()).every((p) => p.attempts >= 1)).toBe(true);

    // Dentro da espera (1 min depois da primeira falha), nada é enviado.
    const waiting = await sendPendingRevalidations(db, { ...opts, now: new Date(at(28, 10).getTime() + 30_000) });
    expect(waiting).toMatchObject({ attempted: 0, waiting: before.length });

    ok = true;
    const done = await sendPendingRevalidations(db, { ...opts, now: at(28, 11) });
    expect(done.confirmed.sort()).toEqual(before.map((p) => p.publicationId).sort());
    expect(await pending()).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it("revalidação confirmada não é reenviada", async () => {
    const fakeFetch = (async () => {
      throw new Error("não devia chamar");
    }) as unknown as typeof fetch;
    const r = await sendPendingRevalidations(db, { endpoint: "https://app.test/api/revalidate", secret: "x", fetch: fakeFetch, now: at(28, 12) });
    expect(r).toEqual({ attempted: 0, confirmed: [], failed: [], waiting: 0 });
    const all = await db.select().from(schema.pendingRevalidation).where(and(isNull(schema.pendingRevalidation.confirmedAt)));
    expect(all).toEqual([]);
  });
});

describe("dados dos anúncios e descrição (ADR-0015, ADR-0017, ADR-0027, ADR-0036)", () => {
  it("nota, amostras de preço e descrição gerada: só do anúncio publicado, dentro da validade; a curadoria vence a descrição", async () => {
    const p = await prop("pousada-do-largo-2");
    const [link] = await db
      .select({ id: schema.bookingLink.id, externalRefId: schema.bookingLink.externalRefId })
      .from(schema.bookingLink)
      .where(and(eq(schema.bookingLink.propertyId, p.id), eq(schema.bookingLink.status, "ok")));
    const ref = link!.externalRefId!;
    await db.insert(schema.listingRating).values({
      externalRefId: ref,
      score: "9.2",
      scale: 10,
      reviewCount: 312,
      subscores: [{ key: "limpeza", label: "Limpeza", score: 9.5 }],
      observedAt: at(27),
    });
    const quote = (collectedAt: Date, checkin: string, checkout: string, amountMin: number) => ({
      externalRefId: ref,
      checkin,
      checkout,
      adults: 2,
      amountMin,
      per: "total" as const,
      taxesIncluded: "yes" as const,
      collectedAt,
      validUntil: priceSampleValidUntil(collectedAt, checkin),
    });
    await db.insert(schema.priceQuote).values([
      quote(at(27, 6), "2027-01-15", "2027-01-17", 100_000),
      // Mesma estadia, coleta mais nova: vence a anterior.
      quote(at(28, 6), "2027-01-15", "2027-01-17", 98_000),
      // Vencida (o check-in já passou): não vai ao ar.
      quote(at(25, 6), "2026-12-27", "2026-12-29", 90_000),
    ]);
    const generated = { status: "approved" as const, text: "Casa térrea com quintal.", model: "m", guideHash: "g", inputHash: "i", generatedAt: at(27) };
    await db.insert(schema.propertyDescription).values([
      { propertyId: p.id, ...generated },
      { propertyId: (await prop(CURATED)).id, ...generated },
    ]);

    // Destino com `descricao.publicar: false` (o padrão do modelo): a descrição aprovada fica fora do site.
    await run({ now: at(28, 11), config: { ...config, description: { publish: false } } });
    expect((await docs()).get("pousada-do-largo-2")!.description).toBeUndefined();

    const calibrated = { ...config, description: { publish: true } };
    const r = await run({ now: at(28, 12), config: calibrated });
    expect(r.status).toBe("published");
    const d = await docs();
    const doc = d.get("pousada-do-largo-2")!;
    expect(doc.ratings).toEqual([
      { linkId: link!.id, channel: "booking", score: 9.2, scale: 10, reviewCount: 312, subscores: [{ key: "limpeza", label: "Limpeza", score: 9.5 }], observedAt: "2026-12-27" },
    ]);
    expect(doc.priceSamples).toEqual([
      {
        linkId: link!.id,
        channel: "booking",
        checkin: "2027-01-15",
        checkout: "2027-01-17",
        adults: 2,
        total: 98_000,
        taxesIncluded: "yes",
        collectedAt: at(28, 6).toISOString(),
        // 14 dias depois da coleta (antes do check-in).
        validUntil: new Date(at(28, 6).getTime() + 14 * 86_400_000).toISOString(),
      },
    ]);
    // Menos de 20 anúncios com faixa na fonte: sem nível de preço.
    expect(doc.priceLevels).toBeUndefined();
    expect(doc.description).toEqual({ text: "Casa térrea com quintal.", generatedAt: "2026-12-27" });
    // Hospedagem com resumo da curadoria: a descrição gerada não entra.
    expect(d.get(CURATED)!.description).toBeUndefined();
    expect(d.get(CURATED)!.summary).toMatch(/Largo das Forras/);

    // Menos de 5 avaliações: a nota sai; descrição reprovada: a hospedagem fica sem descrição.
    await db.update(schema.listingRating).set({ reviewCount: 4 }).where(eq(schema.listingRating.externalRefId, ref));
    await db.update(schema.propertyDescription).set({ status: "rejected", text: null }).where(eq(schema.propertyDescription.propertyId, p.id));
    await run({ now: at(28, 13), config: calibrated });
    const after = (await docs()).get("pousada-do-largo-2")!;
    expect(after.ratings).toBeUndefined();
    expect(after.description).toBeUndefined();
    expect(after.priceSamples).toHaveLength(1);
  });

  it("lista de comodidades do anúncio: publicada com o link; nova leitura igual não muda a ficha; leitura vencida sai", async () => {
    const p = await prop("pousada-do-largo-2");
    const [link] = await db
      .select({ id: schema.bookingLink.id, externalRefId: schema.bookingLink.externalRefId })
      .from(schema.bookingLink)
      .where(and(eq(schema.bookingLink.propertyId, p.id), eq(schema.bookingLink.status, "ok")));
    const ref = link!.externalRefId!;
    const groups = [{ name: "Banheiro", items: ["Secador de cabelo", "Chuveiro"] }, { items: ["Wi-Fi"] }];
    // O importador já gravou a lista do anúncio na semente; aqui, uma leitura nova.
    await db
      .insert(schema.listingAmenities)
      .values({ externalRefId: ref, groups, observedAt: at(28) })
      .onConflictDoUpdate({ target: schema.listingAmenities.externalRefId, set: { groups, observedAt: at(28) } });
    await run({ now: at(28, 14) });
    expect((await docs()).get("pousada-do-largo-2")!.listingAmenities).toEqual([{ linkId: link!.id, channel: "booking", groups, observedAt: "2026-12-28" }]);

    // Releitura sem mudança: só a data muda, e a ficha conta como igual.
    await db.update(schema.listingAmenities).set({ observedAt: at(29) }).where(eq(schema.listingAmenities.externalRefId, ref));
    const same = await run({ now: at(29, 14), force: true });
    expect(same.counts.diff.changed).toBe(0);

    // Leitura com mais de 14 dias: a lista sai da ficha.
    await db.update(schema.listingAmenities).set({ observedAt: at(10) }).where(eq(schema.listingAmenities.externalRefId, ref));
    await run({ now: at(29, 15), force: true });
    expect((await docs()).get("pousada-do-largo-2")!.listingAmenities).toBeUndefined();
  });

  it("regras da casa e atributo numérico: publicados com o link, com a validade da lista; releitura igual não muda a ficha (ADR-0039)", async () => {
    const p = await prop("pousada-do-largo-2");
    const [link] = await db
      .select({ id: schema.bookingLink.id, externalRefId: schema.bookingLink.externalRefId })
      .from(schema.bookingLink)
      .where(and(eq(schema.bookingLink.propertyId, p.id), eq(schema.bookingLink.status, "ok")));
    const ref = link!.externalRefId!;
    const houseRules = { checkIn: { from: "14:00", until: "18:00" }, checkOut: { from: "08:00", until: "10:00" }, pets: { policy: "not_allowed" as const }, checkInMinAge: 0 };
    await db.update(schema.listingAmenities).set({ houseRules, observedAt: at(28) }).where(eq(schema.listingAmenities.externalRefId, ref));
    // Número do anúncio ("3 quartos"): o resolvido sai como número na ficha.
    const [piscina] = await db
      .select({ claimId: schema.attributeValue.claimId })
      .from(schema.attributeValue)
      .innerJoin(schema.attributeDefinition, eq(schema.attributeDefinition.id, schema.attributeValue.attributeId))
      .where(and(eq(schema.attributeValue.propertyId, p.id), eq(schema.attributeDefinition.key, "piscina")));
    const [quartos] = await db.select({ id: schema.attributeDefinition.id }).from(schema.attributeDefinition).where(eq(schema.attributeDefinition.key, "quartos"));
    await db.insert(schema.attributeValue).values({ attributeId: quartos!.id, propertyId: p.id, state: "yes", valueNum: "3", claimId: piscina!.claimId, updatedAt: at(28) });
    await run({ now: at(28, 16), force: true });
    const doc = (await docs()).get("pousada-do-largo-2")!;
    expect(doc.listingRules).toEqual([{ linkId: link!.id, channel: "booking", ...houseRules, observedAt: "2026-12-28" }]);
    expect(doc.attributes.quartos).toMatchObject({ state: "yes", value: 3 });

    await db.update(schema.listingAmenities).set({ observedAt: at(29) }).where(eq(schema.listingAmenities.externalRefId, ref));
    expect((await run({ now: at(29, 16), force: true })).counts.diff.changed).toBe(0);

    await db.update(schema.listingAmenities).set({ observedAt: at(10) }).where(eq(schema.listingAmenities.externalRefId, ref));
    await run({ now: at(29, 17), force: true });
    expect((await docs()).get("pousada-do-largo-2")!.listingRules).toBeUndefined();
  });

  it("Google Maps: nota com qualquer resumo, texto só do aprovado, validade de 35 dias; nova leitura igual não muda a ficha (ADR-0033)", async () => {
    const p = await prop("pousada-do-largo-2");
    const [ref] = await db
      .insert(schema.externalRef)
      .values({ sourceId: await sourceId("google_coleta"), externalId: "ChIJ-largo", propertyId: p.id })
      .returning();
    await db.insert(schema.listingRating).values({ externalRefId: ref!.id, score: "4.7", scale: 5, reviewCount: 312, observedAt: at(28) });
    const summary = {
      externalRefId: ref!.id,
      status: "approved" as const,
      text: "Os hóspedes elogiam o café da manhã.",
      praises: [{ theme: "Café da manhã variado", reviews: 9 }],
      concerns: [{ theme: "Barulho da rua", reviews: 4 }],
      sentiment: 0.8,
      reviewsRead: 40,
      reviewIds: ["r1"],
      ratingAt: "4.7",
      generatedAt: at(28),
    };
    await db.insert(schema.reviewSummary).values(summary);
    await run({ now: at(29, 16), force: true });
    const doc = (await docs()).get("pousada-do-largo-2")!;
    expect(doc.google).toEqual({
      score: 4.7,
      reviewCount: 312,
      observedAt: "2026-12-28",
      summary: { text: summary.text, praises: ["Café da manhã variado"], concerns: ["Barulho da rua"], reviewsRead: 40, generatedAt: "2026-12-28" },
    });
    // O Google não é anúncio: não entra nas notas das plataformas nem vira link.
    expect(doc.ratings?.some((r) => r.reviewCount === 312) ?? false).toBe(false);

    await db.update(schema.listingRating).set({ observedAt: at(29) }).where(eq(schema.listingRating.externalRefId, ref!.id));
    expect((await run({ now: at(29, 17), force: true })).counts.diff.changed).toBe(0);

    await db.update(schema.reviewSummary).set({ status: "rejected" }).where(eq(schema.reviewSummary.externalRefId, ref!.id));
    await run({ now: at(29, 18), force: true });
    expect((await docs()).get("pousada-do-largo-2")!.google).toEqual({ score: 4.7, reviewCount: 312, observedAt: "2026-12-29" });

    // Destino sem a chave no destino.yaml: nada do Google na ficha.
    await run({ now: at(29, 19), force: true, config: { ...config, googleReviews: undefined } });
    expect((await docs()).get("pousada-do-largo-2")!.google).toBeUndefined();

    await db.update(schema.listingRating).set({ observedAt: new Date(Date.UTC(2026, 10, 20)) }).where(eq(schema.listingRating.externalRefId, ref!.id));
    await run({ now: at(29, 20), force: true });
    expect((await docs()).get("pousada-do-largo-2")!.google).toBeUndefined();
  });

  it("região de município vizinho: o tempo a pé até as âncoras não é publicado (ADR-0003)", async () => {
    const p = await prop("pousada-do-largo-2");
    const [region] = await db.select().from(schema.region).where(eq(schema.region.id, p.regionId!));
    const [anchor] = await db.select().from(schema.place).where(eq(schema.place.slug, "largo-das-forras"));
    await db.insert(schema.measurement).values({
      propertyId: p.id, targetPlaceId: anchor!.id, mode: "walk", method: "route_osm", state: "yes",
      fromLocation: p.location!, toLocation: anchor!.location, distanceM: 8600, durationS: 6880, computedAt: at(29),
    });
    const walks = async () => (await docs()).get("pousada-do-largo-2")!.measurements.filter((m) => m.mode === "walk");
    await run({ now: at(29, 21), force: true });
    expect(await walks()).toHaveLength(1);

    const municipalities = [...config.municipalities, { uf: "MG", name: "Vizinho", region: region!.slug }];
    await run({ now: at(29, 22), force: true, config: { ...config, municipalities } });
    expect(await walks()).toEqual([]);
  });

  it("nota do guia: a régua é a cidade inteira, mas no piloto só quem foi procurada no Google a mostra (ADR-0034)", () => {
    const stays = () =>
      Array.from({ length: 30 }, (_, i) => ({
        id: `p${i}`,
        kind: "pousada",
        links: [{ id: "l" }],
        attributes: {},
        rooms: [],
        ratings: [{ linkId: "l", channel: "booking", score: 8 + i / 20, scale: 10, reviewCount: 100, observedAt: "2026-12-20" }],
        google: { score: 4 + i / 40, reviewCount: 100, observedAt: "2026-12-20" },
        listingAmenities: [{ linkId: "l", channel: "booking", observedAt: "2026-12-20", groups: [{ items: i % 2 ? ["Wi-Fi", "TV"] : ["Wi-Fi"] }] }],
      })) as unknown as Property[];
    const pilot = stays();
    const reviews = { sentiment: new Map<string, number>(), enrolled: new Set(["p3"]) };
    applyGuideScores(pilot, { ...config, guideScore: { ...config.guideScore!, scope: "reviews" } }, reviews);
    expect(pilot.filter((p) => p.guideScore).map((p) => p.id)).toEqual(["p3"]);
    expect(pilot[3]!.guideScore).toMatchObject({ comparedWith: 30, group: "inns" });
    const all = stays();
    applyGuideScores(all, { ...config, guideScore: { ...config.guideScore!, scope: "all" } }, reviews);
    expect(all.every((p) => p.guideScore)).toBe(true);
    expect(all[3]!.guideScore).toEqual(pilot[3]!.guideScore);

    // Região de município vizinho: sem nota, e a régua da cidade não muda.
    const vila = stays().map((p) => ({ ...p, id: `v-${p.id}`, region: "vila" }));
    const mixed = [...stays(), ...vila];
    const municipalities = [...config.municipalities, { uf: "MG", name: "Vizinho", region: "vila" }];
    applyGuideScores(mixed, { ...config, municipalities, guideScore: { ...config.guideScore!, scope: "all" } }, reviews);
    expect(mixed.filter((p) => p.region === "vila").some((p) => p.guideScore)).toBe(false);
    expect(mixed[3]!.guideScore).toEqual(all[3]!.guideScore);
  });
});

describe("slug com sufixo de colisão (ADR-0029)", () => {
  const ABSORBED = "pousada-do-beco";
  const SURVIVOR = "pousada-do-beco-2";

  it("a mesma pousada por duas fontes: o `-2` fica enquanto a duplicata é rascunho", async () => {
    const [dest] = await db.select({ id: schema.destination.id }).from(schema.destination).where(eq(schema.destination.slug, "tiradentes"));
    // Registro do Cadastur, sem anúncio, que chegou antes com o nome da pousada.
    const [old] = await db.insert(schema.property).values({ destinationId: dest!.id, slug: ABSORBED, name: "Pousada do Beco", kind: "pousada" }).returning();
    await db.insert(schema.externalRef).values({ sourceId: await sourceId("cadastur"), externalId: "cad-beco", propertyId: old!.id, signals: { name: "Pousada do Beco" } });
    const r = await importBatch(db, {
      batch: {
        ...batch([
          booking("pousada-do-largo", "Pousada do Largo", 150),
          booking("hotel-serra-azul", "Hotel Serra Azul", 350),
          booking("pousada-ouro-velho", "Pousada Ouro Velho", 550),
          booking("pousada-do-beco", "Pousada do Beco", 250),
        ]),
        revision: "2026-12-30T09:00:00.000Z",
        collectedAt: "2026-12-30T09:00:00.000Z",
      },
      destinationName: "Tiradentes",
      amenities: loadAmenityMap(),
      now: at(30, 9),
    });
    expect(r.status).toBe("promoted");
    await addPhotos(SURVIVOR, 3);
    const pub = await run({ now: at(30, 10) });
    expect(pub.status).toBe("published");
    expect(pub.counts.diff.added).toContain(SURVIVOR);
    expect(pub.counts.renamed.map((x) => x.from)).not.toContain(SURVIVOR);
    expect((await prop(ABSORBED)).status).toBe("draft");
  });

  it("a limpeza das fontes desligadas não muda endereço nem ficha no ar (ADR-0045)", async () => {
    const before = await docs();
    const { plan } = await retireSources(db, { destination: "tiradentes", now: at(30, 11) });
    expect(plan.drafts.map((d) => d.slug)).toContain(ABSORBED);
    expect((await prop(ABSORBED)).status).toBe("hidden");
    const pub = await run({ now: at(30, 12) });
    expect(pub.counts.renamed).toEqual([]);
    expect(pub.counts.diff.added).toEqual([]);
    expect(pub.counts.diff.removed).toEqual([]);
    expect(await docs()).toEqual(before);
    expect(before.has(SURVIVOR)).toBe(true);
  });

  it("depois da junção, a sobrevivente volta ao slug sem número e o `-2` vira 301", async () => {
    const survivor = await prop(SURVIVOR);
    const absorbed = await prop(ABSORBED);
    await db.update(schema.property).set({ status: "merged", mergedIntoId: survivor.id }).where(eq(schema.property.id, absorbed.id));
    const r = await run({ now: at(30, 11) });
    expect(r.status).toBe("published");
    expect(r.counts.renamed).toContainEqual({ from: SURVIVOR, to: ABSORBED, public: true });
    const [released] = await db.select({ slug: schema.property.slug }).from(schema.property).where(eq(schema.property.id, absorbed.id));
    expect(released!.slug).toBe(`merged-${absorbed.id}`);
    expect((await prop(ABSORBED)).id).toBe(survivor.id);
    expect((await docs()).has(ABSORBED)).toBe(true);
    expect(await redirects()).toMatchObject({ [`/hospedagem/${SURVIVOR}`]: `/hospedagem/${ABSORBED}` });
  });

  it("desfazer a junção: a absorvida volta a rascunho e ganha um slug do nome, sem tirar o da sobrevivente", async () => {
    const survivor = await prop(ABSORBED);
    const [absorbed] = await db.select().from(schema.property).where(eq(schema.property.mergedIntoId, survivor.id));
    await db.update(schema.property).set({ status: "draft", mergedIntoId: null }).where(eq(schema.property.id, absorbed!.id));
    const r = await run({ now: at(30, 12) });
    // O `-2` já foi público da sobrevivente: a absorvida fica com o próximo número livre.
    expect(r.counts.renamed).toContainEqual({ from: `merged-${absorbed!.id}`, to: "pousada-do-beco-3", public: false });
    expect((await prop(ABSORBED)).id).toBe(survivor.id);
  });
});

describe("várias casas numa ficha (ADR-0029)", () => {
  it("cada anúncio leva o rótulo da casa; um que sai do ar não muda o dos outros", async () => {
    const p = await prop(CURATED);
    const src = await sourceId("airbnb_coleta");
    const add = async (id: string, name: string) => {
      const [ref] = await db.insert(schema.externalRef).values({ sourceId: src, externalId: id, propertyId: p.id, signals: { name } }).returning();
      const [link] = await db
        .insert(schema.bookingLink)
        .values({ propertyId: p.id, channel: "airbnb", url: `https://www.airbnb.com.br/rooms/${id}`, externalRefId: ref!.id, status: "ok", verifiedAt: at(28), checkedAt: at(28) })
        .returning();
      return link!.id;
    };
    const units = async () => ((await docs()).get(CURATED)!.links.filter((l) => l.channel === "airbnb").map((l) => [l.id, l.unit]));
    const one = await add("9001", `${p.name} - Casa 1`);
    await run({ now: at(28, 20) });
    expect(await units()).toEqual([[one, undefined]]);
    const two = await add("9002", `${p.name} - casa 2`);
    await run({ now: at(28, 21) });
    expect(new Map(await units() as [string, string][])).toEqual(new Map([[one, "Casa 1"], [two, "Casa 2"]]));
    await db.update(schema.bookingLink).set({ status: "broken" }).where(eq(schema.bookingLink.id, two));
    await run({ now: at(28, 22) });
    expect(await units()).toEqual([[one, "Casa 1"]]);
  });
});

describe("retirar do ar e primeira publicação (ADR-0046)", () => {
  const live = async () => (await db.select({ id: schema.destination.currentPublicationId }).from(schema.destination).where(eq(schema.destination.slug, "tiradentes")))[0]!.id;
  const published = () => db.select({ id: schema.property.id }).from(schema.property).where(eq(schema.property.status, "published"));

  it("retirada: sem versão no ar, hospedagens em rascunho, versões guardadas e revalidação pendente", async () => {
    const from = (await run({ now: at(30), reason: "manual", force: true })).publicationId!;
    const versions = (await listPublications(db, "tiradentes")).length;
    await sendPendingRevalidations(db, { endpoint: "https://x/api/revalidate", secret: "s", ignoreBackoff: true, fetch: async () => new Response("{}") });
    expect(await withdrawPublication(db, "tiradentes")).toEqual({ from });
    expect(await live()).toBeNull();
    expect(await published()).toEqual([]);
    const list = await listPublications(db, "tiradentes");
    expect(list).toHaveLength(versions);
    expect(list.some((v) => v.isCurrent)).toBe(false);
    const [pending] = await db.select().from(schema.pendingRevalidation).where(eq(schema.pendingRevalidation.publicationId, from));
    expect(pending).toMatchObject({ tags: ["destination:tiradentes"], attempts: 0, confirmedAt: null });
    await expect(withdrawPublication(db, "tiradentes")).rejects.toThrow(/nenhuma versão no ar/);
  });

  it("retirada durante um envio: o envio antigo não confirma o pedido novo", async () => {
    const from = (await run({ now: at(30, 12), reason: "manual" })).publicationId!;
    const send = (doFetch: () => Promise<Response>, hour: number) =>
      sendPendingRevalidations(db, { endpoint: "https://x/api/revalidate", secret: "s", ignoreBackoff: true, now: at(30, hour), fetch: doFetch });
    const during = await send(async () => (await withdrawPublication(db, "tiradentes"), new Response("{}")), 12);
    expect(during.attempted).toBe(1);
    expect(during.confirmed).not.toContain(from);
    expect((await send(async () => new Response("{}"), 13)).confirmed).toEqual([from]);
  });

  it("dois envios no mesmo milissegundo: o sucesso atrasado não confirma o pedido que o outro não entregou", async () => {
    const from = (await run({ now: at(30, 12), reason: "manual" })).publicationId!;
    const now = at(30, 14);
    const send = (doFetch: () => Promise<Response>) => sendPendingRevalidations(db, { endpoint: "https://x/api/revalidate", secret: "s", ignoreBackoff: true, now, fetch: doFetch });
    const late = await send(async () => {
      await withdrawPublication(db, "tiradentes");
      expect((await send(async () => new Response("", { status: 503 }))).failed[0]!.publicationIds).toContain(from);
      return new Response("{}");
    });
    expect(late.confirmed).not.toContain(from);
    const [row] = await db.select().from(schema.pendingRevalidation).where(eq(schema.pendingRevalidation.publicationId, from));
    expect(row).toMatchObject({ attempts: 1, confirmedAt: null });
    expect((await send(async () => new Response("{}"))).confirmed).toContain(from);
  });

  it("sem motivo, recusa e não publica", async () => {
    await expect(run({ now: at(30, 14), reason: undefined })).rejects.toThrow(/sem motivo/);
    expect(await live()).toBeNull();
  });

  it("sem versão no ar, nenhum motivo automático publica, nem com `force`; o pedido fica atendido", async () => {
    await requestPublication(db, "tiradentes", at(30, 13));
    for (const reason of ["coleta", "curadoria", "links", "fotos", "medicoes", "precos", "rotina", "descricoes", "avaliacoes"] as const) {
      const r = await run({ now: at(30, 14), reason });
      expect([reason, r.status, r.publicationId]).toEqual([reason, "awaiting_first", null]);
    }
    expect((await run({ now: at(30, 14), reason: "rotina", force: true })).status).toBe("awaiting_first");
    expect(await live()).toBeNull();
    expect(await published()).toEqual([]);
    expect(await lostPublishRequests(db, { now: at(31), olderThanMs: 60_000 })).toEqual([]);
  });

  it("a manual publica sem `force`; depois dela, a automática volta a valer", async () => {
    const preview = await run({ now: at(30, 15), reason: "manual", dryRun: true });
    expect(preview.status).toBe("published");
    expect(await live()).toBeNull();
    const first = await run({ now: at(30, 15), reason: "manual" });
    expect(first.status).toBe("published");
    expect(await live()).toBe(first.publicationId);
    expect(await published()).toHaveLength(first.counts.published);
    expect((await run({ now: at(30, 16), reason: "rotina" })).status).toBe("unchanged");
  });

  it("retirar e publicar de novo: quem estava no ar sem link válido fica de fora, e o relatório diz quantas", async () => {
    const slug = [...(await docs()).keys()][0]!;
    const p = await prop(slug);
    const links = await db.select().from(schema.bookingLink).where(eq(schema.bookingLink.propertyId, p.id));
    await db.update(schema.bookingLink).set({ status: "broken" }).where(eq(schema.bookingLink.propertyId, p.id));
    // No ar, perder o link não tira a ficha (ADR-0020).
    const kept = await run({ now: at(30, 17), reason: "manual" });
    expect((await docs()).has(slug)).toBe(true);
    expect(kept.lostWithoutLink).toEqual([]);

    await withdrawPublication(db, "tiradentes");
    const back = await run({ now: at(30, 18), reason: "manual" });
    expect(back.status).toBe("published");
    expect(back.lostWithoutLink).toEqual([slug]);
    expect((await docs()).has(slug)).toBe(false);
    for (const l of links) await db.update(schema.bookingLink).set({ status: l.status }).where(eq(schema.bookingLink.id, l.id));
  });
});
