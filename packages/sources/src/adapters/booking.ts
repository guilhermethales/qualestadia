import { chromium, type Browser, type Page } from "playwright";
import { stripAccents } from "@qe/domain";
import { destinationArea, inArea } from "../area";
import { contentHash, htmlToText, isFresh, isoDay, kindFrom, readCache, writeCache } from "../common";
import type { ExternalRecord, ListingContext, ListingRatingRead, ListingRead, ListingReader, MediaReader, NormalizedFields, PhotoRef, SourceAdapter } from "../contract";
import { Meter, politePause } from "../http";
import { POLICIES } from "../policies";

/**
 * Booking por coleta própria com Chrome headless (ADR-0017). A busca por data bloqueia em silêncio;
 * as páginas temáticas da cidade e as páginas de hotel abrem (piloto de Tiradentes). Descoberta pelas
 * páginas temáticas, unida às rodadas anteriores (elas variam entre execuções); verificação pela
 * página do hotel. O id externo é o slug do hotel (`/hotel/br/<slug>.html`).
 */

const BASE = "https://www.booking.com";

/** Páginas temáticas da cidade: cada uma lista até ~30 hospedagens. */
const LANDING_TYPES = [
  "city", "guest-house", "bed-and-breakfast", "apartments", "villas", "holiday-homes", "chalet",
  "hostels", "inn", "resorts", "country-houses", "lodges", "hotels", "farm-stays", "motels",
];

/** Detalhe lido da página do hotel. Mesmo formato do cache do piloto (`booking.details.json`). */
export interface HotelDetail {
  /** Dia em que a página foi lida. */
  fetchedAt?: string;
  name: string;
  hotelId?: string;
  lat?: number;
  lng?: number;
  address?: string;
  kind?: string;
  photoCount: number;
  parkingText?: string;
  facilities: string[];
  /** Nota de 0 a 10 (ausente: o hotel ainda não tem nota, ou a leitura é anterior a esta extração). */
  rating?: ListingRatingRead;
  /** Texto "Sobre esta acomodação", só como entrada da descrição por IA (ADR-0015, ADR-0017). */
  description?: string;
}

async function launch(): Promise<Browser> {
  return chromium.launch({ channel: "chrome", headless: true, args: ["--disable-blink-features=AutomationControlled"] });
}

async function newPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo", viewport: { width: 1366, height: 900 } });
  return ctx.newPage();
}

async function discover(page: Page, meter: Meter, citySlug: string): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>(); // slug do hotel → páginas temáticas em que apareceu
  for (const type of LANDING_TYPES) {
    const path = type === "city" ? `city/br/${citySlug}` : `${type}/city/br/${citySlug}`;
    const url = `${BASE}/${path}.pt-br.html`;
    try {
      const res = await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(2500);
      // Página temática que não existe para a cidade não é falha da coleta.
      if (res?.status() === 404) {
        meter.ok(0);
        continue;
      }
      if (!res || res.status() >= 400) {
        meter.fail(`${res?.status()} ${url}`);
        continue;
      }
      if (!page.url().includes(`/${path}.`)) {
        meter.fail(`landing redirected: ${url} → ${page.url().slice(0, 80)}`, true);
        continue;
      }
      const html = await page.content();
      meter.ok(html.length);
      for (const m of html.matchAll(/\/hotel\/br\/([a-z0-9-]+)\.(?:pt-br\.)?html/g)) {
        const slug = m[1]!;
        found.set(slug, [...(found.get(slug) ?? []), type]);
      }
    } catch (e) {
      meter.fail(`${url}: ${(e as Error).message}`);
    }
    await politePause(1500);
  }
  return found;
}

/** Texto do bloco "Estacionamento" do Booking (pt-BR) → estacionamento. */
export function parkingFrom(text: string | undefined): NormalizedFields["parking"] {
  if (!text) return undefined;
  const t = text.toLowerCase();
  if (/sem estacionamento|não há estacionamento|não disponível/.test(t)) return "none";
  // "público disponível no local" é vaga pública na porta, não da hospedagem: testar antes de "no local".
  if (/público|localização próxima|nas proximidades|na rua/.test(t)) return "street_or_nearby";
  if (/no local|na acomoda|no próprio/.test(t)) return "on_site";
  return undefined;
}

/** Blocos `<script type="application/ld+json">` da página que se deixam ler. */
function jsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g))
    try {
      const v = JSON.parse(m[1]!) as unknown;
      for (const item of Array.isArray(v) ? v : [v]) if (item && typeof item === "object") out.push(item as Record<string, unknown>);
    } catch {
      // Bloco quebrado não impede ler os outros.
    }
  return out;
}

/** Vetor JSON que começa em `start` (no `[`), respeitando aspas: o fim é o `]` que fecha. */
function jsonArrayAt(text: string, start: number): unknown[] | undefined {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      if (--depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1)) as unknown[];
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;

/**
 * Nota da página do hotel: a geral vem do JSON-LD (`aggregateRating`, de 0 a 10) e as notas por
 * tema, do resultado de avaliações embutido na página (`ratingScores`). Sem nota geral = sem nota:
 * hotel novo ou que ainda não tem avaliações suficientes.
 */
export function bookingRating(html: string): ListingRatingRead | undefined {
  const agg = jsonLd(html)
    .map((x) => x.aggregateRating as Record<string, unknown> | undefined)
    .find((x) => x && typeof x === "object");
  if (!agg) return undefined;
  const score = Number(agg.ratingValue);
  const reviewCount = Number(agg.reviewCount);
  if (Number(agg.bestRating ?? 10) !== 10 || !(score > 0 && score <= 10) || !(reviewCount > 0)) return undefined;
  const at = html.indexOf('"ratingScores":[');
  const scores = at >= 0 ? (jsonArrayAt(html, at + '"ratingScores":'.length) ?? []) : [];
  const subscores = scores
    .map((x) => x as Record<string, unknown>)
    .filter((x) => typeof x.name === "string" && typeof x.translation === "string" && Number(x.value) > 0)
    .map((x) => ({ key: String(x.name), label: String(x.translation), score: round(Number(x.value), 1) }));
  return { score: round(score, 2), scale: 10, reviewCount: Math.round(reviewCount), ...(subscores.length ? { subscores } : {}) };
}

/** Texto "Sobre esta acomodação" (`property-description`), sem a frase de nota que o Booking põe ao lado. */
export function bookingDescription(html: string): string | undefined {
  const m = html.match(/<p[^>]*data-testid="property-description"[^>]*>([\s\S]*?)<\/p>/);
  const text = m ? htmlToText(m[1]!) : "";
  return text || undefined;
}

/** Bloco "Comodidades" da página do hotel. */
const FACILITIES = '[data-testid="property-facilities-block-container"]';

/** A página do hotel não existe mais (404/410): resultado sobre o anúncio, não falha da coleta. */
class HotelGone extends Error {}

async function hotelDetail(page: Page, slug: string, meter: Meter): Promise<HotelDetail> {
  const res = await page.goto(`${BASE}/hotel/br/${slug}.pt-br.html`, { waitUntil: "domcontentloaded" });
  if (res && (res.status() === 404 || res.status() === 410)) throw new HotelGone(`HTTP ${res.status()}`);
  if (!res || res.status() >= 400) throw new Error(`HTTP ${res?.status()}`);
  // 202 = desafio do AWS WAF (página de 3 KB): o script dele resolve e carrega a página do hotel
  // sozinho em alguns segundos. Espera o id do hotel aparecer; se não aparecer, a conferência abaixo
  // recusa a página.
  await page.waitForFunction("/b_hotel_id/.test(document.documentElement.innerHTML)", undefined, { timeout: 20_000, polling: 500 }).catch(() => {});
  await page.waitForTimeout(1500);
  // O bloco de comodidades só é montado quando o lugar dele entra na tela, e a página o redesenha
  // enquanto carrega (rolar demais de uma vez passa por cima): desce a página aos poucos, volta até
  // o bloco e espera ter texto.
  for (let i = 0; i < 10; i++) {
    await page.mouse.wheel(0, 800);
    await page.waitForTimeout(200);
  }
  const filled = page.locator(FACILITIES).filter({ hasText: /\S/ }).first();
  for (let i = 0; i < 3; i++) {
    await page.locator(FACILITIES).first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    if (await filled.waitFor({ state: "attached", timeout: 4000 }).then(() => true, () => false)) break;
    await page.mouse.wheel(0, 600);
  }
  if (/\/city\/br\//.test(page.url())) throw new Error("redirected to the city page (blocked)");
  // Redirecionado para outro hotel: os dados não são deste anúncio (o leitor de fotos confere igual).
  const landed = bookingSlugOf(page.url());
  if (landed !== slug) throw new Error(`page belongs to hotel ${landed ?? page.url().slice(0, 80)}`);
  const html = await page.content();
  meter.ok(html.length);
  const [lat, lng] = (html.match(/data-atlas-latlng="([^"]+)"/)?.[1] ?? "").split(",").map(Number);
  const facilitiesText = (await page.locator(FACILITIES).first().innerText().catch(() => "")) ?? "";
  const iParking = facilitiesText.search(/Estacionamento\n/);
  const name =
    (await page.locator("h2.pp-header__title, #hp_hotel_name h2").first().textContent({ timeout: 2000 }).catch(() => null))?.trim() ??
    (await page.title()).split(",")[0]!;
  const address = (
    await page
      .locator('[data-testid="PropertyHeaderAddressDesktop-wrapper"]')
      .first()
      .textContent({ timeout: 2000 })
      .catch(() => null)
  )?.trim();
  const detail: HotelDetail = {
    fetchedAt: isoDay(),
    name,
    hotelId: html.match(/b_hotel_id[^0-9]{1,6}(\d+)/)?.[1],
    lat: Number.isFinite(lat) ? lat : undefined,
    lng: Number.isFinite(lng) ? lng : undefined,
    address: address?.split("\n")[0],
    kind: html.match(/"accommodationTypeName":"([^"]+)"/)?.[1],
    photoCount: new Set((html.match(/xdata\/images\/hotel\/[a-z0-9_]+\/(\d+)\.jpg/g) ?? []).map((x) => x.split("/").pop())).size,
    parkingText: iParking >= 0 ? facilitiesText.slice(iParking + 15, iParking + 200).split("\n")[0] : undefined,
    facilities: [...new Set(facilitiesText.split("\n").map((s) => s.trim()).filter((s) => s.length > 2 && s.length < 80))],
    rating: bookingRating(html),
    description: bookingDescription(html),
  };
  const missing = missingHotelData(detail);
  if (missing.length) throw new Error(`hotel data missing (blocked or page changed): ${missing.join(", ")}`);
  return detail;
}

/**
 * O que falta para a página contar como leitura do hotel. Página 200 na URL certa sem os dados
 * (desafio anti-robô, como "Just a moment", ou layout novo) não pode renovar o link nem trocar o
 * nome e as comodidades: id do hotel, coordenada e o bloco de comodidades aparecem em toda página
 * real (181 de 181 no cache de Tiradentes, com 8 comodidades ou mais).
 */
export function missingHotelData(d: Pick<HotelDetail, "hotelId" | "lat" | "lng" | "facilities">): string[] {
  const out: string[] = [];
  if (!d.hotelId) out.push("hotel id");
  if (d.lat === undefined || d.lng === undefined) out.push("coordinates");
  if (!d.facilities.length) out.push("facilities");
  return out;
}

/**
 * Registro de um hotel a partir do detalhe guardado. Sem detalhe lido dentro da validade, o
 * registro é parcial: só o que já se sabia, e o que faltar não encerra nada (ADR-0017).
 */
export function bookingRecord(slug: string, detail: HotelDetail | undefined, extra: { landings: string[]; inArea: boolean | null }, asOf: Date): ExternalRecord {
  const d = detail;
  const fields: NormalizedFields = d
    ? {
        name: d.name,
        kind: kindFrom(d.kind),
        kindLabel: d.kind,
        address: d.address,
        location: d.lat !== undefined && d.lng !== undefined ? { lat: d.lat, lng: d.lng, precision: "exact" } : undefined,
        inArea: extra.inArea,
        amenities: d.facilities,
        parking: parkingFrom(d.parkingText),
        photoCount: d.photoCount,
        listing: { verifiedAt: d.fetchedAt },
        rating: d.rating,
      }
    : {};
  return {
    externalId: slug,
    url: `${BASE}/hotel/br/${slug}.html`,
    fetchedAt: (d?.fetchedAt ? new Date(`${d.fetchedAt}T12:00:00Z`) : asOf).toISOString(),
    contentHash: contentHash(fields),
    fields,
    partial: !isFresh(d?.fetchedAt, asOf),
    // O texto da descrição fica só no bruto, como entrada da descrição por IA (ADR-0017).
    raw: { slug, landings: extra.landings, hotelId: d?.hotelId, parkingText: d?.parkingText, description: d?.description },
  };
}

/** Slug do hotel numa URL do Booking (`/hotel/br/<slug>.pt-br.html`); outra página = undefined. */
export function bookingSlugOf(url: string): string | undefined {
  try {
    return new URL(url).pathname.match(/^\/hotel\/[a-z]{2}\/([a-z0-9-]+)\.(?:[a-z-]+\.)?html$/)?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Fotos da página do hotel, na ordem da galeria. A página traz a lista em `hotelPhotos` (script
 * embutido), com o texto alternativo do Booking e a versão de 1280×900. A origem guardada é o
 * endereço sem a assinatura (`?k=…`), que pode mudar; o download usa o endereço completo.
 */
export function bookingPhotos(html: string): PhotoRef[] {
  const start = html.indexOf("hotelPhotos:");
  if (start < 0) throw new Error("hotelPhotos missing (page changed or blocked)");
  // O vetor termina no primeiro `}` seguido de `]` (os vetores internos, como `associated_rooms`, terminam em `'`).
  const end = html.slice(start).search(/\}\s*\]/);
  const block = html.slice(start, end > 0 ? start + end + 1 : undefined);
  const out: PhotoRef[] = [];
  const seen = new Set<string>();
  for (const m of block.matchAll(/\{\s*id: '(\d+)'[\s\S]*?(?:alt: "((?:[^"\\]|\\.)*)")?\s*,highres_url: '([^']+)'/g)) {
    const download = m[3]!;
    const url = download.split("?")[0]!;
    if (seen.has(url)) continue;
    seen.add(url);
    let caption: string | undefined;
    try {
      caption = m[2] ? (JSON.parse(`"${m[2]}"`) as string).trim() || undefined : undefined;
    } catch {
      caption = undefined;
    }
    out.push({ url, downloadUrl: download, caption });
  }
  return out;
}

/** Leitor de fotos: abre a página do hotel no mesmo Chrome da coleta, uma por vez, com pausa. */
async function bookingMedia(ctx: { log?: (line: string) => void }): Promise<MediaReader> {
  const meter = new Meter("booking");
  const browser = await launch();
  const page = await newPage(browser);
  let first = true;

  /** HTML da página do hotel, já assentada (às vezes ela ainda navega: idioma, consentimento). */
  const read = async (slug: string): Promise<string> => {
    const res = await page.goto(`${BASE}/hotel/br/${slug}.pt-br.html`, { waitUntil: "domcontentloaded" }).catch((e: Error) => {
      meter.fail(`hotel ${slug}: ${e.message}`);
      throw e;
    });
    if (!res || res.status() >= 400) {
      meter.fail(`hotel ${slug}: HTTP ${res?.status()}`, res?.status() === 403 || res?.status() === 429);
      throw new Error(`HTTP ${res?.status()}`);
    }
    await page.waitForTimeout(1500);
    let html = "";
    for (let attempt = 0; !html; attempt++)
      try {
        html = await page.content();
      } catch (e) {
        if (attempt >= 2) {
          meter.fail(`hotel ${slug}: ${(e as Error).message}`);
          throw e;
        }
        await page.waitForLoadState("load").catch(() => {});
        await page.waitForTimeout(1000);
      }
    if (/\/city\/br\//.test(page.url())) {
      meter.fail(`hotel ${slug}: redirected to the city page (blocked)`, true);
      throw new Error("redirected to the city page (blocked)");
    }
    meter.ok(html.length);
    // Redirecionado para outro hotel: a galeria não é deste anúncio (como o Airbnb confere o id).
    const landed = bookingSlugOf(page.url());
    if (landed !== slug) {
      meter.extractionFailed(`hotel ${slug}`, new Error(`page belongs to hotel ${landed ?? page.url()}`));
      throw new Error(`hotel ${slug}: page belongs to hotel ${landed ?? "unknown"}`);
    }
    return html;
  };

  return {
    meter,
    async photos(slug) {
      if (!first) await politePause(2000);
      first = false;
      // A primeira página de um navegador novo pode ser intermediária (sem a galeria): lê de novo uma vez.
      for (let attempt = 0; ; attempt++) {
        const html = await read(slug);
        try {
          return bookingPhotos(html);
        } catch (e) {
          if (attempt === 0 && /hotelPhotos missing/.test((e as Error).message)) {
            await politePause(2000);
            continue;
          }
          meter.extractionFailed(`hotel ${slug}`, e);
          ctx.log?.(`  booking ${slug}: ${(e as Error).message}`);
          throw e;
        }
      }
    },
    close: () => browser.close(),
  };
}

/**
 * Releitura de hotéis já vinculados (`ota.verify`): a mesma leitura da coleta, um hotel por vez, no
 * mesmo Chrome. A leitura nova entra no cache de detalhes, e a próxima descoberta não lê de novo.
 */
async function bookingListings(destination: string, ctx: ListingContext): Promise<ListingReader> {
  const meter = new Meter("booking");
  const area = await destinationArea(destination, ctx.cacheDir);
  const fresh: Record<string, HotelDetail> = {};
  const flush = () => {
    if (!Object.keys(fresh).length) return;
    writeCache(ctx.cacheDir, "booking.details.json", { ...(readCache<Record<string, HotelDetail>>(ctx.cacheDir, "booking.details.json") ?? {}), ...fresh });
  };
  const browser = await launch();
  const page = await newPage(browser);
  let first = true;
  return {
    meter,
    async read(slug): Promise<ListingRead> {
      if (!first) await politePause(2000);
      first = false;
      try {
        const d = await hotelDetail(page, slug, meter);
        fresh[slug] = d;
        if (Object.keys(fresh).length % 10 === 0) flush();
        const point = d.lat !== undefined && d.lng !== undefined ? { lat: d.lat, lng: d.lng } : undefined;
        return { status: "ok", record: bookingRecord(slug, d, { landings: [], inArea: point ? inArea(area, point) : null }, new Date()) };
      } catch (e) {
        const msg = (e as Error).message;
        if (e instanceof HotelGone) {
          meter.targetGone(`hotel ${slug}: ${msg}`);
          return { status: "gone", reason: msg };
        }
        const blocked = /blocked/.test(msg);
        meter.fail(`hotel ${slug}: ${msg}`, blocked);
        return { status: "unavailable", reason: msg, blocked };
      }
    },
    async close() {
      flush();
      await browser.close();
    },
  };
}

export const booking: SourceAdapter = {
  key: "booking_coleta",
  policy: POLICIES.booking_coleta,
  mode: "discovery",
  media: bookingMedia,
  listings: bookingListings,
  async collect(destination, ctx) {
    const meter = new Meter("booking");
    const asOf = ctx.asOf ?? new Date();
    const area = await destinationArea(destination, ctx.cacheDir);
    const notes: string[] = [];
    const details = readCache<Record<string, HotelDetail>>(ctx.cacheDir, "booking.details.json") ?? {};
    const browser = await launch();
    let complete = true;
    let slugs: Map<string, string[]>;
    try {
      const page = await newPage(browser);
      slugs = new Map();
      for (const city of area.municipalities) {
        const citySlug = stripAccents(city.name.toLowerCase()).replace(/\s+/g, "-");
        for (const [slug, landings] of await discover(page, meter, citySlug)) slugs.set(slug, landings);
      }
      notes.push(`Discovery: ${slugs.size} properties across ${LANDING_TYPES.length} landing pages per municipality.`);
      // Descoberta vazia é bloqueio ou página nova, nunca "a cidade ficou sem hotéis".
      if (slugs.size === 0) complete = false;
      // Universo = união das rodadas: quem veio antes continua sendo verificado.
      const before = slugs.size;
      for (const slug of Object.keys(details)) if (!slugs.has(slug)) slugs.set(slug, ["previous_run"]);
      if (slugs.size > before) notes.push(`${slugs.size - before} properties seen only in previous runs (kept: union of runs).`);

      let done = 0;
      for (const slug of slugs.keys()) {
        if (isFresh(details[slug]?.fetchedAt, asOf)) continue;
        if (ctx.detailLimit !== undefined && done >= ctx.detailLimit) {
          complete = false;
          break;
        }
        try {
          details[slug] = await hotelDetail(page, slug, meter);
        } catch (e) {
          const msg = (e as Error).message;
          if (e instanceof HotelGone) meter.targetGone(`hotel ${slug}: ${msg}`);
          else meter.fail(`hotel ${slug}: ${msg}`, /blocked/.test(msg));
        }
        done++;
        if (done % 10 === 0) {
          writeCache(ctx.cacheDir, "booking.details.json", details);
          ctx.log?.(`  booking: ${Object.keys(details).length}/${slugs.size} hotels detailed`);
        }
        await politePause(2000);
      }
      writeCache(ctx.cacheDir, "booking.details.json", details);
    } finally {
      await browser.close();
    }

    const records = [...slugs.entries()]
      .map(([slug, landings]) => {
        const d = details[slug];
        const point = d?.lat !== undefined && d.lng !== undefined ? { lat: d.lat, lng: d.lng } : undefined;
        return bookingRecord(slug, d, { landings, inArea: point ? inArea(area, point) : null }, asOf);
      })
      // Fora do município não é do destino. Sem coordenada fica (o portão decide).
      .filter((r) => r.fields.inArea !== false);
    notes.push(`Details: ${records.filter((r) => !r.partial).length}/${records.length} hotel pages read within the validity window.`);

    return {
      source: "booking_coleta",
      destination,
      revision: asOf.toISOString(),
      mode: "discovery",
      collectedAt: asOf.toISOString(),
      complete,
      meter: meter.summary(),
      records,
      notes,
    };
  },
};
