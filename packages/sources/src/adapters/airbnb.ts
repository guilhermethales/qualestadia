import { destinationArea, inArea, type DestinationArea } from "../area";
import { contentHash, htmlToText, isFresh, isoDay, kindFrom, readCache, writeCache } from "../common";
import type {
  AmenityGroup,
  ExternalRecord,
  ListingContext,
  ListingRatingRead,
  ListingRead,
  ListingReader,
  MediaReader,
  NormalizedFields,
  PhotoRef,
  PriceRead,
  PriceReader,
  SourceAdapter,
} from "../contract";
import { GoneError, Meter, fetchText, politePause } from "../http";
import { POLICIES } from "../policies";

/**
 * Airbnb por coleta própria (ADR-0017): a busca e a página do anúncio trazem os dados em JSON
 * embutido (`data-deferred-state-0`). Sem login e sem API paga. A coordenada é aproximada (o
 * Airbnb desloca o pino de propósito) e nunca conta como distância no casamento (ADR-0029).
 */

const BASE = "https://www.airbnb.com.br";
const PAGE_SIZE = 18;
const MAX_PAGES = 15; // a busca para em ~270 resultados; acima disso, divide o mapa em 4

type Bbox = DestinationArea["bbox"];
type Json = Record<string, unknown>;

function embeddedState(html: string): Json {
  const m = html.match(/<script id="data-deferred-state-0"[^>]*>([\s\S]*?)<\/script>/);
  if (!m?.[1]) throw new Error("embedded JSON missing (page changed or blocked)");
  return JSON.parse(m[1]) as Json;
}

const dig = (o: unknown, ...keys: (string | number)[]): unknown =>
  keys.reduce<unknown>((acc, k) => (acc == null ? undefined : (acc as Record<string | number, unknown>)[k]), o);

/** "RGVtYW5kU3RheUxpc3Rpbmc6MTIz" → "123". */
const listingIdFrom = (base64: string) => Buffer.from(base64, "base64").toString("utf8").split(":").pop() ?? base64;

export interface SearchHit {
  id: string;
  name: string;
  title: string;
  lat: number;
  lng: number;
  /** Só na busca com datas: o preço da estadia (ADR-0027). */
  price?: Omit<PriceRead, "externalId">;
}

/** "R$ 1.034,00", "R$\u00a0706,32", "R$ 883" → centavos. Sem valor reconhecível = undefined. */
export function brlToCents(text: unknown): number | undefined {
  if (typeof text !== "string") return undefined;
  // Desconto ("-R$ 176,58") não é preço.
  const m = text.replace(/\s|\u00a0/g, "").match(/^R\$([\d.]+)(?:,(\d{1,2}))?/);
  if (!m) return undefined;
  const cents = Number(m[1]!.replace(/\./g, "")) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
  return Number.isFinite(cents) && cents > 0 ? cents : undefined;
}

/**
 * Total da estadia num resultado da busca com datas (`structuredDisplayPrice`). O detalhe do preço é
 * mais exato que a linha principal (arredondada): vale a linha "Total" quando há desconto em linha à
 * parte ("Oferta especial"); com uma linha só ("2 noites x R$ 517,00"), o valor dela; sem detalhe, o
 * preço com desconto da linha principal, ou o preço dela.
 */
export function airbnbStayPrice(display: unknown): Omit<PriceRead, "externalId"> | undefined {
  const d = display as Json | undefined;
  if (!d) return undefined;
  const lines = ((dig(d, "explanationData", "priceDetails") as Json[] | undefined) ?? []).flatMap((g) => (g.items as Json[] | undefined) ?? []);
  const totalLine = lines.find((l) => /^total$/i.test(String(l.description ?? "").trim()));
  const primary = dig(d, "primaryLine") as Json | undefined;
  const total =
    brlToCents(totalLine?.priceString) ??
    (lines.length === 1 ? brlToCents(lines[0]!.priceString) : undefined) ??
    brlToCents(primary?.discountedPrice) ??
    brlToCents(primary?.price);
  if (!total) return undefined;
  // Até a coleta comparar o total da busca com o do anúncio aberto, as taxas ficam a confirmar (ADR-0027).
  return {
    total,
    taxesIncluded: "unknown",
    raw: { style: d.displayPriceStyle, lines: lines.map((l) => [l.description, l.priceString]) },
  };
}

async function searchPage(b: Bbox, cursor: string | undefined, meter: Meter, extra: Record<string, string> = {}) {
  const q = new URLSearchParams({
    search_type: "user_map_move",
    search_by_map: "true",
    ne_lat: String(b.maxLat),
    ne_lng: String(b.maxLng),
    sw_lat: String(b.minLat),
    sw_lng: String(b.minLng),
    zoom_level: "14",
    ...extra,
  });
  if (cursor) q.set("cursor", cursor);
  const html = await fetchText(`${BASE}/s/homes?${q}`, meter);
  const results = dig(embeddedState(html), "niobeClientData", 0, 1, "data", "presentation", "staysSearch", "results");
  const list = (dig(results, "searchResults") as Json[] | undefined) ?? [];
  const cursors = (dig(results, "paginationInfo", "pageCursors") as string[] | undefined) ?? [];
  const hits = list
    .map((r): SearchHit | null => {
      const l = dig(r, "demandStayListing") as Json | undefined;
      if (!l) return null;
      return {
        id: listingIdFrom(String(l.id)),
        name: String(dig(l, "description", "name", "localizedStringWithTranslationPreference") ?? dig(r, "subtitle") ?? ""),
        title: String(dig(r, "title") ?? ""),
        lat: Number(dig(l, "location", "coordinate", "latitude")),
        lng: Number(dig(l, "location", "coordinate", "longitude")),
        ...(extra.checkin ? { price: airbnbStayPrice(dig(r, "structuredDisplayPrice")) } : {}),
      };
    })
    .filter((x): x is SearchHit => x !== null);
  return { hits, cursors };
}

/** Todas as páginas de um retângulo; se bater no teto da busca, divide em 4 (até a profundidade 3). */
async function searchBbox(b: Bbox, meter: Meter, found: Map<string, SearchHit>, depth = 0, extra: Record<string, string> = {}): Promise<boolean> {
  let cursors: string[] = [];
  let total = 0;
  let ok = true;
  for (let page = 0; page < MAX_PAGES; page++) {
    const cursor = page === 0 ? undefined : cursors[page];
    if (page > 0 && !cursor) break;
    try {
      const r = await searchPage(b, cursor, meter, extra);
      if (page === 0) cursors = r.cursors;
      for (const hit of r.hits) found.set(hit.id, hit);
      total += r.hits.length;
      if (r.hits.length < PAGE_SIZE) break;
    } catch (e) {
      meter.extractionFailed("search", e);
      ok = false;
      break;
    }
    await politePause(1200);
  }
  const hitCeiling = cursors.length >= MAX_PAGES && total >= PAGE_SIZE * (MAX_PAGES - 1);
  if (hitCeiling && depth < 3) {
    const midLat = (b.minLat + b.maxLat) / 2;
    const midLng = (b.minLng + b.maxLng) / 2;
    for (const q of [
      { minLat: b.minLat, maxLat: midLat, minLng: b.minLng, maxLng: midLng },
      { minLat: b.minLat, maxLat: midLat, minLng: midLng, maxLng: b.maxLng },
      { minLat: midLat, maxLat: b.maxLat, minLng: b.minLng, maxLng: midLng },
      { minLat: midLat, maxLat: b.maxLat, minLng: midLng, maxLng: b.maxLng },
    ])
      ok = (await searchBbox(q, meter, found, depth + 1, extra)) && ok;
  }
  return ok;
}

/**
 * Estacionamento pelas comodidades (disponíveis e explicitamente "não oferecidas"). Textos do site em
 * pt-BR: "no local", "na propriedade", "na entrada da propriedade" e garagem são da hospedagem; "na
 * rua" e "fora da propriedade" (inclusive garagem paga), não.
 */
export function parkingFrom(available: string[], notOffered: string[]): NormalizedFields["parking"] {
  const has = (list: string[], re: RegExp) => list.some((t) => re.test(t.toLowerCase()));
  const outside = /fora da propriedade/;
  if (available.some((t) => !outside.test(t.toLowerCase()) && /estacionamento.*(no local|na propriedade|na entrada da propriedade)|garagem/.test(t.toLowerCase())))
    return "on_site";
  if (has(available, /estacionamento.*na rua|(estacionamento|garagem).*fora da propriedade/)) return "street_or_nearby";
  if (has(notOffered, /estacionamento/)) return "none";
  return undefined;
}

/** Detalhe lido da página do anúncio. Mesmo formato do cache do piloto (`airbnb.details.json`). */
export interface ListingDetail {
  fetchedAt?: string;
  available: string[];
  /** As comodidades disponíveis nos grupos da página (ausente: leitura anterior aos grupos). */
  availableGroups?: AmenityGroup[];
  notOffered: string[];
  photoCount: number;
  spaceType: string;
  propertyType: string;
  propertyTypeLabel: string;
  host?: { name: string; id: string };
  exactLocation: boolean;
  capacity?: number;
  /** Quartos, camas e banheiros do resumo da página ("2 quartos · 4 camas · 2 banheiros"). Ausente: a página não diz, ou leitura anterior. */
  bedrooms?: number;
  beds?: number;
  bathrooms?: number;
  /** Nota de 0 a 5 (ausente: anúncio sem nota, ou leitura anterior a esta extração). */
  rating?: ListingRatingRead;
  /** Texto da descrição do anúncio, só como entrada da descrição por IA (ADR-0017, ADR-0036). */
  description?: string;
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;

/**
 * Nota do anúncio (de 0 a 5) e notas por tema, na ordem da página. O Airbnb só mostra a média a
 * partir de 3 avaliações: antes disso (e em anúncio novo) ela vem 0, e a leitura é "sem nota".
 */
export function airbnbRating(node: Json): ListingRatingRead | undefined {
  const quality = dig(node, "pdpPresentation", "quality") as Json | undefined;
  const overall = (dig(quality, "listingRatingStats", "overallRatingStats") ?? dig(node, "listingRatingStats", "overallRatingStats")) as Json | undefined;
  const score = Number(overall?.ratingAverage);
  const reviewCount = Number(overall?.ratingCount);
  if (!(score > 0 && score <= 5) || !(reviewCount > 0)) return undefined;
  // Média com duas casas por tema em `categoryRatingStats`; o rótulo, em `categoryRatings`.
  const precise = new Map(
    ((dig(node, "listingRatingStats", "categoryRatingStats") as Json[] | undefined) ?? []).map((c) => [String(c.categoryTypeA), Number(dig(c, "value", "ratingAverage"))]),
  );
  const subscores = ((dig(quality, "categoryRatings") as Json[] | undefined) ?? [])
    .map((c) => {
      const key = String(c.categoryType ?? "");
      const value = precise.get(key) ?? Number(String(c.localizedRating ?? "").replace(",", "."));
      return { key, label: String(c.label ?? ""), score: round(value, 1) };
    })
    .filter((c) => c.key && c.label && c.score > 0 && c.score <= 5);
  return { score: round(score, 2), scale: 5, reviewCount: Math.round(reviewCount), ...(subscores.length ? { subscores } : {}) };
}

/** Texto da descrição do anúncio, com os títulos das seções ("O espaço", "Acesso do hóspede") em linhas próprias. */
export function airbnbDescription(node: Json): string | undefined {
  const d = dig(node, "pdpPresentation", "descriptions", "longDescriptionHtml") as Json | undefined;
  const html = d?.localizedStringWithTranslationPreference ?? d?.localizedString;
  const text = typeof html === "string" ? htmlToText(html) : "";
  return text || undefined;
}

/**
 * Resumo da página (`overview.items`: "6 hóspedes", "2 quartos", "4 camas", "2 banheiros") → quartos,
 * camas e banheiros. "Estúdio" e "Banheiro privativo no quarto" não dizem quantos; "1,5 banheiro" é
 * um banheiro e um lavabo.
 */
export function airbnbSize(node: Json): Pick<ListingDetail, "bedrooms" | "beds" | "bathrooms"> {
  const items = ((dig(node, "pdpPresentation", "overview", "items") as unknown[] | undefined) ?? []).filter((x): x is string => typeof x === "string");
  const out: Pick<ListingDetail, "bedrooms" | "beds" | "bathrooms"> = {};
  for (const item of items) {
    const m = /^(\d+(?:,\d+)?) (quartos?|camas?|banheiros?)$/i.exec(item.trim());
    if (!m) continue;
    const n = Number(m[1]!.replace(",", "."));
    if (/^quarto/i.test(m[2]!)) out.bedrooms = n;
    else if (/^cama/i.test(m[2]!)) out.beds = n;
    else out.bathrooms = n;
  }
  return out;
}

/** Detalhe que conta como leitura: tem o tipo de espaço, que toda página de anúncio traz. */
const isComplete = (d: ListingDetail | undefined): d is ListingDetail => !!d?.spaceType;

/** Lê o detalhe do HTML da página do anúncio `id`; lança erro se a página não for dele ou vier sem dados. */
export function parseListingDetail(id: string, html: string): ListingDetail {
  const node = dig(embeddedState(html), "niobeClientData", 0, 1, "data", "node") as Json | undefined;
  // Página 200 sem os dados (anúncio removido, bloqueio, layout novo) ou de outro anúncio
  // (redirecionamento) é falha de leitura: nunca renova a verificação.
  if (!node) throw new Error(`listing ${id}: page without listing data`);
  const pageId = typeof node.id === "string" ? listingIdFrom(node.id) : undefined;
  if (pageId !== id) throw new Error(`listing ${id}: page belongs to listing ${pageId ?? "unknown"}`);
  const pdp = dig(node, "pdpPresentation") as Json | undefined;
  if (!pdp || !dig(node, "spaceType")) throw new Error(`listing ${id}: listing data incomplete`);
  const groups = (dig(pdp, "amenities", "seeAllAmenitiesGroups") as Json[] | undefined) ?? [];
  const available: string[] = [];
  const availableGroups: AmenityGroup[] = [];
  const notOffered: string[] = [];
  for (const g of groups) {
    const title = typeof g.title === "string" && g.title.trim() ? g.title.trim() : undefined;
    const items: string[] = [];
    for (const a of (g.amenities as Json[]) ?? []) (a.available ? items : notOffered).push(String(a.title));
    available.push(...items);
    // O grupo "Não incluído" só tem o que não é oferecido: fica sem itens e não entra.
    if (items.length) availableGroups.push({ ...(title ? { name: title } : {}), items });
  }
  const stops = (dig(pdp, "mediaTour", "stops") as Json[] | undefined) ?? [];
  const host = dig(pdp, "hostInfo", "passportData") as Json | undefined;
  return {
    fetchedAt: isoDay(),
    available,
    availableGroups,
    notOffered,
    photoCount: stops.reduce((n, s) => n + ((s.items as unknown[]) ?? []).length, 0),
    spaceType: String(dig(node, "spaceType") ?? ""),
    propertyType: String(dig(node, "propertyType") ?? ""),
    propertyTypeLabel: String(dig(pdp, "sharingConfig", "propertyType") ?? ""),
    host: host ? { name: String(host.name ?? ""), id: String(host.userId ?? "") } : undefined,
    exactLocation: Boolean(dig(pdp, "location", "isExactLocation")),
    capacity: Number(dig(node, "personCapacity")) || undefined,
    ...airbnbSize(node),
    rating: airbnbRating(node),
    description: airbnbDescription(node),
  };
}

/**
 * O que a busca traria do anúncio `id`, lido da página dele: o nome e a coordenada estão no mesmo
 * nó (`description.name`, `location.coordinate`, já arredondada como na busca). Assim a releitura gera
 * o mesmo registro da descoberta. O título do resultado da busca não existe na página; a busca
 * atual também o traz vazio.
 */
export function listingHit(id: string, html: string): SearchHit {
  const node = dig(embeddedState(html), "niobeClientData", 0, 1, "data", "node") as Json | undefined;
  if (!node) throw new Error(`listing ${id}: page without listing data`);
  const pageId = typeof node.id === "string" ? listingIdFrom(node.id) : undefined;
  if (pageId !== id) throw new Error(`listing ${id}: page belongs to listing ${pageId ?? "unknown"}`);
  const name = dig(node, "description", "name", "localizedStringWithTranslationPreference");
  const lat = Number(dig(node, "location", "coordinate", "latitude"));
  const lng = Number(dig(node, "location", "coordinate", "longitude"));
  if (typeof name !== "string" || !name.trim()) throw new Error(`listing ${id}: name missing`);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error(`listing ${id}: coordinate missing`);
  return { id, name, title: "", lat, lng };
}

/**
 * Fotos da página do anúncio `id`, na ordem do tour (agrupadas por cômodo). O download pede a versão
 * de 1440 px de largura; a origem guardada é o endereço sem parâmetros.
 */
export function airbnbPhotos(id: string, html: string): PhotoRef[] {
  const node = dig(embeddedState(html), "niobeClientData", 0, 1, "data", "node") as Json | undefined;
  if (!node) throw new Error(`listing ${id}: page without listing data`);
  const pageId = typeof node.id === "string" ? listingIdFrom(node.id) : undefined;
  if (pageId !== id) throw new Error(`listing ${id}: page belongs to listing ${pageId ?? "unknown"}`);
  const stops = dig(node, "pdpPresentation", "mediaTour", "stops") as Json[] | undefined;
  if (!stops) throw new Error(`listing ${id}: photo tour missing`);
  const out: PhotoRef[] = [];
  const seen = new Set<string>();
  for (const stop of stops)
    for (const item of (stop.items as Json[] | undefined) ?? []) {
      const uri = dig(item, "image", "uri");
      if (typeof uri !== "string" || !uri.startsWith("https://")) continue;
      const url = uri.split("?")[0]!;
      if (seen.has(url)) continue;
      seen.add(url);
      const text = (k: string) => {
        const v = dig(item, "image", k);
        return typeof v === "string" && v.trim() ? v.trim() : undefined;
      };
      out.push({
        url,
        downloadUrl: `${url}?im_w=1440`,
        caption: text("altText") ?? text("caption"),
        area: typeof stop.name === "string" && stop.name.trim() ? stop.name.trim() : undefined,
      });
    }
  return out;
}

async function airbnbMedia(): Promise<MediaReader> {
  const meter = new Meter("airbnb");
  let first = true;
  return {
    meter,
    async photos(id) {
      if (!first) await politePause(1500);
      first = false;
      const html = await fetchText(`${BASE}/rooms/${id}`, meter);
      try {
        return airbnbPhotos(id, html);
      } catch (e) {
        meter.extractionFailed(`listing ${id}`, e);
        throw e;
      }
    },
    close: async () => {},
  };
}

const ROOM_SPACE = /PRIVATE_ROOM|SHARED_ROOM|HOTEL_ROOM/i;

/** Registro de um anúncio. Sem detalhe lido dentro da validade, é parcial (ADR-0017). */
export function airbnbRecord(hit: SearchHit, detail: ListingDetail | undefined, inside: boolean, asOf: Date): ExternalRecord {
  const d = isComplete(detail) ? detail : undefined;
  const roomListing = d ? ROOM_SPACE.test(d.spaceType) : /^quarto/i.test(hit.title);
  const fields: NormalizedFields = {
    name: hit.name || hit.title,
    kind: kindFrom(d?.propertyTypeLabel || hit.title),
    kindLabel: d?.propertyTypeLabel || hit.title || undefined,
    location: { lat: hit.lat, lng: hit.lng, precision: "approx" },
    inArea: inside,
    ...(d
      ? {
          ...(d.available.length ? { amenities: d.available, amenityGroups: d.availableGroups?.length ? d.availableGroups : [{ items: d.available }] } : {}),
          ...(d.notOffered.length ? { amenitiesNotOffered: d.notOffered } : {}),
          parking: parkingFrom(d.available, d.notOffered),
          photoCount: d.photoCount,
          listing: {
            verifiedAt: d.fetchedAt,
            roomListing,
            hostId: d.host?.id || undefined,
            title: hit.title || undefined,
            capacity: d.capacity,
            // Quartos e banheiros só valem para a hospedagem no anúncio do espaço inteiro.
            ...(roomListing ? {} : { wholeUnit: true }),
            ...(!roomListing && d.bedrooms !== undefined ? { bedrooms: d.bedrooms } : {}),
            ...(!roomListing && d.bathrooms !== undefined ? { bathrooms: d.bathrooms } : {}),
          },
          rating: d.rating,
        }
      : { listing: { roomListing, title: hit.title || undefined } }),
  };
  return {
    externalId: hit.id,
    url: `${BASE}/rooms/${hit.id}`,
    fetchedAt: (d?.fetchedAt ? new Date(`${d.fetchedAt}T12:00:00Z`) : asOf).toISOString(),
    contentHash: contentHash(fields),
    fields,
    partial: !d || !isFresh(d.fetchedAt, asOf),
    // O texto da descrição fica só no bruto, como entrada da descrição por IA (ADR-0017).
    raw: { hit, spaceType: d?.spaceType, propertyType: d?.propertyType, exactLocation: d?.exactLocation, description: d?.description },
  };
}

/**
 * Releitura de anúncios já vinculados (`ota.verify`): a página do anúncio, um por vez. 404/410 = o
 * anúncio saiu do ar; página sem os dados ou de outro anúncio não diz nada (pode ser bloqueio).
 */
async function airbnbListings(destination: string, ctx: ListingContext): Promise<ListingReader> {
  const meter = new Meter("airbnb");
  const area = await destinationArea(destination, ctx.cacheDir);
  const fresh: Record<string, ListingDetail> = {};
  const flush = () => {
    if (!Object.keys(fresh).length) return;
    writeCache(ctx.cacheDir, "airbnb.details.json", { ...(readCache<Record<string, ListingDetail>>(ctx.cacheDir, "airbnb.details.json") ?? {}), ...fresh });
  };
  let first = true;
  return {
    meter,
    async read(id): Promise<ListingRead> {
      if (!first) await politePause(1500);
      first = false;
      let html: string;
      try {
        html = await fetchText(`${BASE}/rooms/${id}`, meter, {}, { goneOnNotFound: true });
      } catch (e) {
        if (e instanceof GoneError) return { status: "gone", reason: e.message };
        const msg = (e as Error).message;
        return { status: "unavailable", reason: msg, blocked: /HTTP (202|403|429)/.test(msg) };
      }
      try {
        const detail = parseListingDetail(id, html);
        const hit = listingHit(id, html);
        fresh[id] = detail;
        if (Object.keys(fresh).length % 20 === 0) flush();
        return { status: "ok", record: airbnbRecord(hit, detail, inArea(area, hit), new Date()) };
      } catch (e) {
        meter.extractionFailed(`listing ${id}`, e);
        return { status: "unavailable", reason: (e as Error).message };
      }
    },
    async close() {
      flush();
    },
  };
}

/**
 * Busca com datas (`price.collect`, ADR-0027): a mesma busca do mapa da descoberta, com estadia e
 * ocupação. O Airbnb só lista o que está livre nas datas; cada resultado traz o total da estadia.
 */
async function airbnbPrices(destination: string, ctx: ListingContext): Promise<PriceReader> {
  const meter = new Meter("airbnb");
  const area = await destinationArea(destination, ctx.cacheDir);
  let first = true;
  return {
    meter,
    async search(q) {
      if (!first) await politePause(3000);
      first = false;
      const found = new Map<string, SearchHit>();
      const complete = await searchBbox(area.bbox, meter, found, 0, {
        checkin: q.checkin,
        checkout: q.checkout,
        adults: String(q.adults),
        ...(q.children ? { children: String(q.children) } : {}),
        currency: "BRL",
      });
      const reads: PriceRead[] = [];
      for (const hit of found.values()) if (hit.price && inArea(area, hit)) reads.push({ externalId: hit.id, ...hit.price });
      ctx.log?.(`  airbnb ${q.checkin}→${q.checkout}, ${q.adults} adultos: ${reads.length} anúncios com preço (${found.size} na busca)`);
      return { reads, complete };
    },
    close: async () => {},
  };
}

export const airbnb: SourceAdapter = {
  key: "airbnb_coleta",
  policy: POLICIES.airbnb_coleta,
  mode: "discovery",
  media: airbnbMedia,
  listings: airbnbListings,
  prices: airbnbPrices,
  async collect(destination, ctx) {
    const meter = new Meter("airbnb");
    const asOf = ctx.asOf ?? new Date();
    const area = await destinationArea(destination, ctx.cacheDir);
    const found = new Map<string, SearchHit>();
    let complete = await searchBbox(area.bbox, meter, found);
    if (found.size === 0) complete = false;
    const searchRequests = meter.requests;

    // Retoma de onde parou; detalhe fora da janela de validade é lido de novo.
    const details = readCache<Record<string, ListingDetail>>(ctx.cacheDir, "airbnb.details.json") ?? {};
    const inside = [...found.values()].filter((h) => inArea(area, h));
    let done = 0;
    for (const hit of inside) {
      if (isComplete(details[hit.id]) && isFresh(details[hit.id]!.fetchedAt, asOf)) continue;
      if (ctx.detailLimit !== undefined && done >= ctx.detailLimit) {
        complete = false;
        break;
      }
      try {
        details[hit.id] = parseListingDetail(hit.id, await fetchText(`${BASE}/rooms/${hit.id}`, meter));
      } catch (e) {
        meter.extractionFailed(`listing ${hit.id}`, e);
      }
      done++;
      if (done % 20 === 0) {
        writeCache(ctx.cacheDir, "airbnb.details.json", details);
        // O cache guarda também anúncios de coletas antigas: conta só os desta busca.
        const ready = inside.filter((h) => isComplete(details[h.id]) && isFresh(details[h.id]!.fetchedAt, asOf)).length;
        ctx.log?.(`  airbnb: ${ready}/${inside.length} listings detailed`);
      }
      await politePause(1500);
    }
    writeCache(ctx.cacheDir, "airbnb.details.json", details);

    const records = inside.map((hit) => airbnbRecord(hit, details[hit.id], true, asOf));
    return {
      source: "airbnb_coleta",
      destination,
      revision: asOf.toISOString(),
      mode: "discovery",
      collectedAt: asOf.toISOString(),
      complete,
      meter: meter.summary(),
      records,
      notes: [
        `Search: ${searchRequests} pages; ${found.size} unique listings in the bounding box, ${inside.length} inside the destination polygon.`,
        `Details: ${records.filter((r) => !r.partial).length}/${inside.length} listing pages read within the validity window (embedded JSON).`,
      ],
    };
  },
};
