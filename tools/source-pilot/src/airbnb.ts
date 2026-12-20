import { Meter, fetchText, isDetailFresh, politePause, readOutput, today, writeOutput } from "./common";
import { destinationArea, inArea, type DestinationArea } from "./area";
import type { Parking, SourceOutput, SourceRecord } from "./types";

/**
 * Airbnb por coleta própria (ADR-0017): a busca e a página do anúncio trazem os dados em JSON
 * embutido (`data-deferred-state-0`). Sem login e sem API paga.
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

interface SearchHit {
  id: string;
  name: string;
  title: string;
  lat: number;
  lng: number;
}

async function searchPage(b: Bbox, cursor: string | undefined, meter: Meter) {
  const q = new URLSearchParams({
    search_type: "user_map_move",
    search_by_map: "true",
    ne_lat: String(b.maxLat),
    ne_lng: String(b.maxLng),
    sw_lat: String(b.minLat),
    sw_lng: String(b.minLng),
    zoom_level: "14",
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
      };
    })
    .filter((x): x is SearchHit => x !== null);
  return { hits, cursors };
}

/** Todas as páginas de um retângulo; se bater no teto da busca, divide em 4 (até a profundidade 3). */
async function searchBbox(b: Bbox, meter: Meter, found: Map<string, SearchHit>, depth = 0): Promise<void> {
  let cursors: string[] = [];
  let total = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const cursor = page === 0 ? undefined : cursors[page];
    if (page > 0 && !cursor) break;
    try {
      const r = await searchPage(b, cursor, meter);
      if (page === 0) cursors = r.cursors;
      for (const hit of r.hits) found.set(hit.id, hit);
      total += r.hits.length;
      if (r.hits.length < PAGE_SIZE) break;
    } catch (e) {
      meter.extractionFailed("search", e);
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
      await searchBbox(q, meter, found, depth + 1);
  }
}

/** Estacionamento pelas comodidades (disponíveis e explicitamente "não oferecidas"). Textos do site em pt-BR. */
function parkingFrom(available: string[], notOffered: string[]): Parking {
  const has = (list: string[], re: RegExp) => list.some((t) => re.test(t.toLowerCase()));
  if (has(available, /estacionamento.*(no local|na propriedade)|garagem/)) return "on_site";
  if (has(available, /estacionamento.*na rua/)) return "street_or_nearby";
  if (has(notOffered, /estacionamento/)) return "none";
  return "unknown";
}

interface ListingDetail {
  /** Dia em que a página foi lida (ausente em caches antigos = não verificado). */
  fetchedAt?: string;
  available: string[];
  notOffered: string[];
  photoCount: number;
  spaceType: string;
  propertyType: string;
  propertyTypeLabel: string;
  host?: { name: string; id: string };
  exactLocation: boolean;
  capacity?: number;
}

/**
 * Detalhe que conta como leitura: tem o tipo de espaço, que toda página de anúncio traz. Um
 * detalhe sem ele (página vazia guardada por uma versão anterior do piloto) não verifica nada e
 * é lido de novo.
 */
const isComplete = (d: ListingDetail | undefined): d is ListingDetail => !!d?.spaceType;

async function listingDetail(id: string, meter: Meter): Promise<ListingDetail> {
  return parseListingDetail(id, await fetchText(`${BASE}/rooms/${id}`, meter));
}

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
  const notOffered: string[] = [];
  for (const g of groups)
    for (const a of (g.amenities as Json[]) ?? []) (a.available ? available : notOffered).push(String(a.title));
  const stops = (dig(pdp, "mediaTour", "stops") as Json[] | undefined) ?? [];
  const host = dig(pdp, "hostInfo", "passportData") as Json | undefined;
  return {
    fetchedAt: today(),
    available,
    notOffered,
    photoCount: stops.reduce((n, s) => n + ((s.items as unknown[]) ?? []).length, 0),
    spaceType: String(dig(node, "spaceType") ?? ""),
    propertyType: String(dig(node, "propertyType") ?? ""),
    propertyTypeLabel: String(dig(pdp, "sharingConfig", "propertyType") ?? ""),
    host: host ? { name: String(host.name ?? ""), id: String(host.userId ?? "") } : undefined,
    exactLocation: Boolean(dig(pdp, "location", "isExactLocation")),
    capacity: Number(dig(node, "personCapacity")) || undefined,
  };
}

export async function collectAirbnb(destination: string, opts: { detailLimit?: number } = {}): Promise<SourceOutput> {
  const meter = new Meter("airbnb");
  const area = await destinationArea(destination);
  const found = new Map<string, SearchHit>();
  await searchBbox(area.bbox, meter, found);
  const searchRequests = meter.requests;

  // Detalhes: retoma de onde parou se a etapa for interrompida; detalhe fora da janela de validade é lido de novo.
  const details = readOutput<Record<string, ListingDetail>>(destination, "airbnb.details.json") ?? {};
  const inside = [...found.values()].filter((h) => inArea(area, h));
  let done = 0;
  for (const hit of inside) {
    if (isComplete(details[hit.id]) && isDetailFresh(details[hit.id])) continue;
    if (opts.detailLimit !== undefined && done >= opts.detailLimit) break;
    try {
      details[hit.id] = await listingDetail(hit.id, meter);
    } catch (e) {
      meter.extractionFailed(`listing ${hit.id}`, e);
    }
    done++;
    if (done % 20 === 0) {
      writeOutput(destination, "airbnb.details.json", details);
      console.log(`  airbnb: ${Object.keys(details).length}/${inside.length} listings detailed`);
    }
    await politePause(1500);
  }
  writeOutput(destination, "airbnb.details.json", details);

  const records: SourceRecord[] = [...found.values()].map((hit) => {
    const cached = details[hit.id];
    const d = isComplete(cached) ? cached : undefined;
    const point = { lat: hit.lat, lng: hit.lng };
    return {
      source: "airbnb",
      id: hit.id,
      name: hit.name,
      url: `${BASE}/rooms/${hit.id}`,
      verifiedAt: d?.fetchedAt,
      kind: d?.propertyTypeLabel || hit.title,
      // A coordenada do Airbnb é aproximada e não conta para localização (ADR-0019).
      location: { ...point, precision: "approximate" },
      inMunicipality: inArea(area, point),
      photoCount: d?.photoCount,
      parking: d ? parkingFrom(d.available, d.notOffered) : undefined,
      amenities: d?.available,
      isRoomListing: d ? /PRIVATE_ROOM|SHARED_ROOM|HOTEL_ROOM/i.test(d.spaceType) : /^quarto/i.test(hit.title),
      extra: d
        ? { title: hit.title, spaceType: d.spaceType, propertyType: d.propertyType, host: d.host, capacity: d.capacity }
        : { title: hit.title },
    };
  });

  const output: SourceOutput = {
    source: "airbnb",
    collectedAt: new Date().toISOString(),
    meter: meter.summary(),
    records,
    notes: [
      `Search: ${searchRequests} pages; ${found.size} unique listings in the bounding box, ${inside.length} inside the municipality polygon.`,
      `Details: ${inside.filter((h) => isComplete(details[h.id]) && isDetailFresh(details[h.id])).length}/${inside.length} listing pages inside the municipality read within the validity window (embedded JSON).`,
    ],
  };
  writeOutput(destination, "airbnb.json", output);
  return output;
}
