/** media.ingest em banco efêmero (PGlite), como `qe_worker`, com R2 em memória e fontes simuladas. */
import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureDestination, schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { Meter, type MediaReader, type PhotoRef } from "@qe/sources";
import { dHash, hammingDistance, inspectImage, NEAR_DUPLICATE_BITS } from "./image";
import { altFor, ingestMedia, MAX_PHOTOS_PER_PROPERTY, MEDIA_TOP_UP_RECHECK_DAYS, mediaCoverage, readLimited, TooLargeError, type MediaIngestInput } from "./ingest";
import { memoryStore } from "./store";

let db: AnyDatabase;
let client: Awaited<ReturnType<typeof createTestDb>>["client"];

/** Foto sintética: manchas suaves que dependem da semente (cada semente é outra "foto"). */
async function photo(seed: number, w = 1200, h = 800, quality = 85): Promise<Uint8Array> {
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = Math.sin((x / w) * (3 + seed) + seed) + Math.cos((y / h) * (2 + (seed % 5)) * 2 + seed * 1.7) + Math.sin(((x + y) / w) * (seed % 7));
      const g = Math.round(((v + 3) / 6) * 255);
      const i = (y * w + x) * 3;
      px[i] = g;
      px[i + 1] = (g + seed * 40) % 256;
      px[i + 2] = 255 - g;
    }
  return new Uint8Array(await sharp(px, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality }).toBuffer());
}

/** Fonte simulada: páginas por id externo e arquivos por URL. */
function fakeSource(pages: Record<string, PhotoRef[] | Error>) {
  const reads: string[] = [];
  let closed = 0;
  const open = async (): Promise<MediaReader> => ({
    meter: new Meter("fake"),
    async photos(id) {
      reads.push(id);
      const p = pages[id];
      if (!p) throw new Error(`no page ${id}`);
      if (p instanceof Error) throw p;
      return p;
    },
    async close() {
      closed++;
    },
  });
  return { open, reads, closed: () => closed };
}

const files = new Map<string, Uint8Array>();
const download = async (url: string) => {
  const f = files.get(url);
  if (!f) throw new Error(`404 ${url}`);
  return f;
};

let destinationId: string;
const sources: Record<string, string> = {};

async function property(slug: string, name: string, refs: [string, string][]) {
  const [p] = await db.insert(schema.property).values({ destinationId, slug, name, kind: "pousada" }).returning();
  for (const [key, externalId] of refs) await db.insert(schema.externalRef).values({ sourceId: sources[key]!, externalId, propertyId: p!.id });
  return p!;
}

// Na mesma transação o created_at é o mesmo: desempata pela posição e pela origem.
const assets = (propertyId: string) =>
  db
    .select()
    .from(schema.mediaAsset)
    .where(eq(schema.mediaAsset.propertyId, propertyId))
    .orderBy(schema.mediaAsset.createdAt, sql`${schema.mediaAsset.position} nulls last`, schema.mediaAsset.originUrl);

beforeAll(async () => {
  ({ db, client } = await createTestDb());
  await ensureDestination(db, "tiradentes", "Tiradentes");
  destinationId = (await db.select().from(schema.destination))[0]!.id;
  for (const [key, name] of [
    ["booking_coleta", "Booking (coleta)"],
    ["airbnb_coleta", "Airbnb (coleta)"],
  ] as const)
    sources[key] = (await db.insert(schema.source).values({ key, name }).returning())[0]!.id;
  await client.exec("SET ROLE qe_worker");
}, 60_000);
afterAll(async () => {
  await client.close();
});

// Codificar AVIF e JPEG com o sharp leva vários segundos no runner da CI (2 núcleos).
const ENCODE_TIMEOUT = 30_000;

describe("inspectImage", () => {
  it("mede, calcula os hashes e recusa o que não é foto ou é pequeno demais", async () => {
    const ok = await inspectImage(await photo(1));
    expect(ok).toMatchObject({ ok: true, info: { ext: "jpg", mime: "image/jpeg", width: 1200, height: 800 } });
    expect(await inspectImage(new TextEncoder().encode("<html>bloqueado</html>"))).toMatchObject({ ok: false, reason: "not_an_image" });
    expect(await inspectImage(await photo(1, 300, 200))).toMatchObject({ ok: false, reason: "too_small" });
    const avif = new Uint8Array(await sharp(await photo(2)).avif({ quality: 50 }).toBuffer());
    expect(await inspectImage(avif)).toMatchObject({ ok: true, info: { ext: "avif", mime: "image/avif" } });
  }, ENCODE_TIMEOUT);

  it("a mesma foto recomprimida em outro tamanho fica perto; fotos diferentes ficam longe", async () => {
    const a = await photo(3);
    const recompressed = new Uint8Array(await sharp(a).resize(900).webp({ quality: 60 }).toBuffer());
    expect(hammingDistance(await dHash(a), await dHash(recompressed))).toBeLessThanOrEqual(NEAR_DUPLICATE_BITS);
    expect(hammingDistance(await dHash(a), await dHash(await photo(4)))).toBeGreaterThan(NEAR_DUPLICATE_BITS);
  }, ENCODE_TIMEOUT);
});

describe("altFor", () => {
  it("legenda da fonte; senão o cômodo; senão a posição", () => {
    expect(altFor({ url: "u", caption: "Uma área de estar em Pousada X" }, "Pousada do Largo", 1)).toBe("Uma área de estar em Pousada X");
    expect(altFor({ url: "u", area: "Sala de estar" }, "Pousada do Largo", 2)).toBe("Sala de estar em Pousada do Largo");
    expect(altFor({ url: "u" }, "Pousada do Largo", 3)).toBe("Foto 3 de Pousada do Largo");
  });
});

describe("ingestMedia", () => {
  it("Booking antes do Airbnb; aprova, envia ao R2 e registra origem, crédito e licença; deduplica entre as fontes", async () => {
    const p = await property("pousada-do-largo", "Pousada do Largo", [
      ["airbnb_coleta", "555"],
      ["booking_coleta", "pousada-do-largo"],
    ]);
    const shared = await photo(10);
    files.set("https://b/1.jpg?k=a", shared);
    files.set("https://b/2.jpg?k=a", await photo(11));
    files.set("https://b/3.jpg?k=a", new TextEncoder().encode("bloqueado"));
    files.set("https://a/1.jpg?im_w=1440", new Uint8Array(await sharp(shared).resize(1000).jpeg({ quality: 60 }).toBuffer())); // a mesma, recomprimida
    files.set("https://a/2.jpg?im_w=1440", await photo(12));
    files.set("https://a/3.jpg?im_w=1440", shared); // o mesmo arquivo
    const booking = fakeSource({
      "pousada-do-largo": [
        { url: "https://b/1.jpg", downloadUrl: "https://b/1.jpg?k=a", caption: "Uma varanda em Pousada do Largo" },
        { url: "https://b/2.jpg", downloadUrl: "https://b/2.jpg?k=a" },
        { url: "https://b/3.jpg", downloadUrl: "https://b/3.jpg?k=a" },
      ],
    });
    const airbnb = fakeSource({
      "555": [
        { url: "https://a/1.jpg", downloadUrl: "https://a/1.jpg?im_w=1440", area: "Sala de estar" },
        { url: "https://a/2.jpg", downloadUrl: "https://a/2.jpg?im_w=1440", area: "Quarto 1" },
        { url: "https://a/3.jpg", downloadUrl: "https://a/3.jpg?im_w=1440" },
      ],
    });
    const store = memoryStore();
    const r = await ingestMedia(db, { destination: "tiradentes", minimum: 3, readers: { booking_coleta: booking.open, airbnb_coleta: airbnb.open }, store, download });

    expect(r.properties).toEqual([
      expect.objectContaining({ name: "Pousada do Largo", before: 0, approved: 3, after: 3, hidden: { duplicate: 2 } }),
    ]);
    expect(r.properties[0]!.failures).toEqual([expect.stringMatching(/^not_an_image https:\/\/b\/3\.jpg/)]);
    expect(booking.closed()).toBe(1);
    const rows = await assets(p.id);
    const ok = rows.filter((a) => a.status === "approved");
    expect(ok.map((a) => [a.originUrl, a.position, a.alt, a.credit, a.license])).toEqual([
      ["https://b/1.jpg", 0, "Uma varanda em Pousada do Largo", "Foto: Booking.com", "ota_listing"],
      ["https://b/2.jpg", 1, "Foto 2 de Pousada do Largo", "Foto: Booking.com", "ota_listing"],
      ["https://a/2.jpg", 2, "Quarto 1 em Pousada do Largo", "Foto: Airbnb", "ota_listing"],
    ]);
    expect(ok.every((a) => a.storageKey === `media/${a.contentHash}.jpg` && store.objects.has(a.storageKey!))).toBe(true);
    // Cada foto guarda o anúncio de onde veio (desfazer a junção a leva junto).
    const refOf = Object.fromEntries((await db.select().from(schema.externalRef).where(eq(schema.externalRef.propertyId, p.id))).map((r) => [r.externalId, r.id]));
    expect(rows.map((a) => a.externalRefId)).toEqual([refOf["pousada-do-largo"], refOf["pousada-do-largo"], refOf["555"], refOf["555"], refOf["555"]]);
    expect(store.objects.size).toBe(3);
    // A repetida fica oculta com o hash, sem arquivo no R2.
    expect(rows.filter((a) => a.status === "hidden").map((a) => [a.originUrl, a.statusReason, a.storageKey, !!a.contentHash])).toEqual([
      ["https://a/1.jpg", "duplicate", null, true],
      ["https://a/3.jpg", "duplicate", null, true],
    ]);
    expect(await mediaCoverage(db, "tiradentes", 3)).toEqual({ linked: 1, ready: 1 });
  });

  it("quem já tem o mínimo só volta em 30 dias; abaixo do mínimo, espera 7 dias e não baixa de novo a foto já registrada", async () => {
    const p = await property("chale-serra", "Chalé da Serra", [["booking_coleta", "chale-serra"]]);
    files.set("https://c/1.jpg?k=a", await photo(20));
    const pages: Record<string, PhotoRef[]> = { "chale-serra": [{ url: "https://c/1.jpg", downloadUrl: "https://c/1.jpg?k=a" }] };
    const booking = fakeSource(pages);
    const first = await ingestMedia(db, { destination: "tiradentes", minimum: 3, readers: { booking_coleta: booking.open }, store: memoryStore(), download });
    expect(first.properties.map((x) => x.name)).toEqual(["Chalé da Serra"]); // a Pousada do Largo já tem 3 e foi lida agora
    expect(first.topUp).toEqual({ due: 0, selected: 0, waiting: 1 });
    expect(booking.reads).toEqual(["chale-serra"]);

    // Anúncio lido e ainda abaixo do mínimo: a rodada seguinte (outro disparo no mesmo dia) não o relê.
    const soon = await ingestMedia(db, { destination: "tiradentes", minimum: 3, readers: { booking_coleta: booking.open }, store: memoryStore(), download });
    expect(soon).toMatchObject({ candidates: 0, waiting: 1, properties: [] });
    expect(booking.reads).toEqual(["chale-serra"]);

    const fetched: string[] = [];
    files.set("https://c/2.jpg?k=a", await photo(21));
    pages["chale-serra"]!.push({ url: "https://c/2.jpg", downloadUrl: "https://c/2.jpg?k=a" });
    const second = await ingestMedia(db, {
      destination: "tiradentes",
      minimum: 3,
      readers: { booking_coleta: booking.open },
      store: memoryStore(),
      download: (u) => (fetched.push(u), download(u)),
      now: () => new Date(Date.now() + 7 * 86_400_000),
    });
    expect(fetched).toEqual(["https://c/2.jpg?k=a"]);
    expect(second.properties[0]).toMatchObject({ before: 1, after: 2 });
    expect((await assets(p.id)).map((a) => a.position)).toEqual([0, 1]);
  });

  it("página que não abre ou download que falha não grava nada; prévia não envia nem grava", async () => {
    const p = await property("hotel-centro", "Hotel Centro", [["booking_coleta", "hotel-centro"], ["airbnb_coleta", "777"]]);
    files.set("https://h/1.jpg?im_w=1440", await photo(30));
    const booking = fakeSource({ "hotel-centro": new Error("redirected to the city page (blocked)") });
    const airbnb = fakeSource({ "777": [{ url: "https://h/1.jpg", downloadUrl: "https://h/1.jpg?im_w=1440" }, { url: "https://h/sumiu.jpg" }] });
    const store = memoryStore();
    const dry = await ingestMedia(db, { destination: "tiradentes", minimum: 3, limit: 1, dryRun: true, readers: { booking_coleta: booking.open, airbnb_coleta: airbnb.open }, store, download });
    // Com limite, entra primeiro quem tem as duas fontes.
    expect(dry.properties.map((x) => x.name)).toEqual(["Hotel Centro"]);
    expect(dry.properties[0]).toMatchObject({ approved: 1, after: 1 });
    expect(dry.properties[0]!.failures).toHaveLength(2);
    expect(store.objects.size).toBe(0);
    expect(await assets(p.id)).toEqual([]);

    const checkedAt = async () => (await db.select({ at: schema.property.mediaCheckedAt }).from(schema.property).where(eq(schema.property.id, p.id)))[0]!.at;
    expect(await checkedAt()).toBeNull();

    const real = await ingestMedia(db, { destination: "tiradentes", minimum: 3, limit: 1, readers: { booking_coleta: booking.open, airbnb_coleta: airbnb.open }, store, download });
    expect(real.properties[0]).toMatchObject({ approved: 1 });
    expect((await assets(p.id)).map((a) => [a.originUrl, a.status])).toEqual([["https://h/1.jpg", "approved"]]);
    // O Airbnb foi lido: a hospedagem espera os 7 dias.
    expect(await checkedAt()).not.toBeNull();
  });

  it("nenhum anúncio lido (bloqueio): a hospedagem volta na próxima rodada", async () => {
    await db.update(schema.property).set({ status: "closed", closedAt: new Date() }).where(eq(schema.property.destinationId, destinationId));
    await property("pousada-bloqueada", "Pousada Bloqueada", [["booking_coleta", "pousada-bloqueada"]]);
    const booking = fakeSource({ "pousada-bloqueada": new Error("redirected to the city page (blocked)") });
    const run = () => ingestMedia(db, { destination: "tiradentes", minimum: 3, readers: { booking_coleta: booking.open }, store: memoryStore(), download });
    expect((await run()).properties.map((x) => x.name)).toEqual(["Pousada Bloqueada"]);
    expect((await run()).properties.map((x) => x.name)).toEqual(["Pousada Bloqueada"]);
    expect(booking.reads).toEqual(["pousada-bloqueada", "pousada-bloqueada"]);
  });

  it(`para em ${MAX_PHOTOS_PER_PROPERTY} fotos aprovadas por hospedagem`, async () => {
    await db.update(schema.property).set({ status: "closed", closedAt: new Date() }).where(eq(schema.property.destinationId, destinationId));
    const p = await property("casa-grande", "Casa Grande", [["airbnb_coleta", "999"]]);
    const refs: PhotoRef[] = [];
    for (let i = 0; i < MAX_PHOTOS_PER_PROPERTY + 3; i++) {
      files.set(`https://g/${i}.jpg`, await photo(100 + i * 7));
      refs.push({ url: `https://g/${i}.jpg` });
    }
    const r = await ingestMedia(db, { destination: "tiradentes", minimum: 3, readers: { airbnb_coleta: fakeSource({ "999": refs }).open }, store: memoryStore(), download });
    expect(r.properties[0]).toMatchObject({ approved: MAX_PHOTOS_PER_PROPERTY });
    expect((await assets(p.id)).filter((a) => a.status === "approved")).toHaveLength(MAX_PHOTOS_PER_PROPERTY);
  });

  it("quem já tem o mínimo e não tem o teto completa as fotos: depois das abaixo do mínimo, até topUpLimit por rodada (ADR-0039)", async () => {
    await db.update(schema.property).set({ status: "closed", closedAt: new Date() }).where(eq(schema.property.destinationId, destinationId));
    const DAY = 86_400_000;
    let seed = 700;
    const pages: Record<string, PhotoRef[]> = {};
    const addPhotos = async (id: string, n: number) => {
      for (let i = 0; i < n; i++) {
        const url = `https://t/${id}/${seed}.jpg`;
        files.set(url, await photo((seed += 17)));
        (pages[id] ??= []).push({ url });
      }
    };
    await property("casa-completa", "Casa Completa", [["airbnb_coleta", "3100"]]);
    await property("casa-tambem", "Casa Também", [["airbnb_coleta", "3200"]]);
    await addPhotos("3100", 4);
    await addPhotos("3200", 4);
    const airbnb = fakeSource(pages);
    const run = (o: Partial<MediaIngestInput> = {}) => ingestMedia(db, { destination: "tiradentes", minimum: 3, readers: { airbnb_coleta: airbnb.open }, store: memoryStore(), download, ...o });
    // Abaixo do mínimo: as duas, com todas as fotos do anúncio.
    expect((await run()).properties.map((x) => x.after)).toEqual([4, 4]);

    // Os anúncios ganharam fotos. Com o mínimo, antes dos 30 dias, ninguém é relido.
    await addPhotos("3100", 2);
    await addPhotos("3200", 2);
    const at = (days: number) => () => new Date(Date.now() + days * DAY);
    expect(await run({ now: at(MEDIA_TOP_UP_RECHECK_DAYS - 1) })).toMatchObject({ properties: [], topUp: { due: 0, selected: 0, waiting: 2 } });

    // Depois: uma por rodada com topUpLimit 1, e quem foi completada volta a esperar.
    const first = await run({ now: at(MEDIA_TOP_UP_RECHECK_DAYS + 1), topUpLimit: 1 });
    expect(first.topUp).toEqual({ due: 2, selected: 1, waiting: 0 });
    expect(first.properties.map((x) => [x.name, x.before, x.after])).toEqual([["Casa Completa", 4, 6]]);
    const second = await run({ now: at(MEDIA_TOP_UP_RECHECK_DAYS + 1), topUpLimit: 1 });
    expect(second.topUp).toEqual({ due: 1, selected: 1, waiting: 1 });
    expect(second.properties.map((x) => [x.name, x.before, x.after])).toEqual([["Casa Também", 4, 6]]);

    // Quem está abaixo do mínimo vem antes de quem completa o teto.
    await property("chale-novo", "Chalé Novo", [["airbnb_coleta", "3300"]]);
    await addPhotos("3300", 1);
    const third = await run({ now: at(3 * MEDIA_TOP_UP_RECHECK_DAYS), limit: 1 });
    expect(third.properties.map((x) => x.name)).toEqual(["Chalé Novo"]);
    expect(third.topUp).toMatchObject({ due: 2 });
  }, 4 * ENCODE_TIMEOUT);

  it("JPEG truncado e arquivo acima do teto não derrubam a galeria: o truncado é tentado de novo, o grande fica oculto", async () => {
    await db.update(schema.property).set({ status: "closed", closedAt: new Date() }).where(eq(schema.property.destinationId, destinationId));
    const p = await property("pousada-truncada", "Pousada Truncada", [["booking_coleta", "pousada-truncada"]]);
    const whole = await photo(40);
    files.set("https://t/1.jpg", whole.slice(0, Math.floor(whole.byteLength / 2)));
    files.set("https://t/3.jpg", await photo(41));
    const big = async (url: string) => {
      if (url === "https://t/2.jpg") throw new TooLargeError("more than 20971520 bytes");
      return download(url);
    };
    const pages = { "pousada-truncada": [{ url: "https://t/1.jpg" }, { url: "https://t/2.jpg" }, { url: "https://t/3.jpg" }] };
    const r = await ingestMedia(db, { destination: "tiradentes", minimum: 3, readers: { booking_coleta: fakeSource(pages).open }, store: memoryStore(), download: big });
    expect(r.properties[0]).toMatchObject({ approved: 1, hidden: { too_large: 1 } });
    expect(r.properties[0]!.failures).toEqual([expect.stringMatching(/^corrupt https:\/\/t\/1\.jpg/)]);
    expect((await assets(p.id)).map((a) => [a.originUrl, a.status, a.statusReason]).sort()).toEqual([
      ["https://t/2.jpg", "hidden", "too_large"],
      ["https://t/3.jpg", "approved", null],
    ]);
  });

  it("duas rodadas ao mesmo tempo não disputam a mesma hospedagem: sem erro, sem foto repetida, posições em sequência", async () => {
    await db.update(schema.property).set({ status: "closed", closedAt: new Date() }).where(eq(schema.property.destinationId, destinationId));
    const p = await property("pousada-disputada", "Pousada Disputada", [["airbnb_coleta", "4242"]]);
    const refs: PhotoRef[] = [];
    for (let i = 0; i < 5; i++) {
      files.set(`https://d/${i}.jpg`, await photo(300 + i * 11));
      refs.push({ url: `https://d/${i}.jpg` });
    }
    const go = () => ingestMedia(db, { destination: "tiradentes", minimum: 3, readers: { airbnb_coleta: fakeSource({ "4242": refs }).open }, store: memoryStore(), download });
    const [a, b] = await Promise.all([go(), go()]);
    expect([...a.properties, ...b.properties].flatMap((x) => x.failures)).toEqual([]);
    const rows = await assets(p.id);
    expect(rows.map((x) => x.originUrl)).toEqual(refs.map((r) => r.url));
    expect(rows.map((x) => x.position)).toEqual([0, 1, 2, 3, 4]);
    // Uma das duas fez o trabalho; a outra esperou e viu que já estava feito (ou pulou por estar travada).
    expect([a.properties[0]!.approved, b.properties[0]!.approved].sort()).toEqual([0, 5]);
  });
});

describe("readLimited", () => {
  const stream = (sizes: number[]) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          for (const n of sizes) c.enqueue(new Uint8Array(n));
          c.close();
        },
      }),
    );
  it("lê até o teto e para no primeiro pedaço que passa dele", async () => {
    expect((await readLimited(stream([10, 10]), 20)).byteLength).toBe(20);
    await expect(readLimited(stream([10, 10, 1]), 20)).rejects.toBeInstanceOf(TooLargeError);
    await expect(readLimited(new Response("x".repeat(30), { headers: { "content-length": "30" } }), 20)).rejects.toBeInstanceOf(TooLargeError);
  });
});
