import { chromium, type Browser, type Page } from "playwright";
import { stripAccents } from "@qe/domain";
import { destinationArea, inArea } from "../area";
import { contentHash, isFresh, isoDay, kindFrom, readCache, writeCache } from "../common";
import type { ExternalRecord, ListingContext, ListingRead, ListingReader, MediaReader, NormalizedFields, PhotoRef, SourceAdapter } from "../contract";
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

/** A página do hotel não existe mais (404/410): resultado sobre o anúncio, não falha da coleta. */
class HotelGone extends Error {}

async function hotelDetail(page: Page, slug: string, meter: Meter): Promise<HotelDetail> {
  const res = await page.goto(`${BASE}/hotel/br/${slug}.pt-br.html`, { waitUntil: "domcontentloaded" });
  if (res && (res.status() === 404 || res.status() === 410)) throw new HotelGone(`HTTP ${res.status()}`);
  if (!res || res.status() >= 400) throw new Error(`HTTP ${res?.status()}`);
  await page.waitForTimeout(2000);
  // O bloco de comodidades só é preenchido quando entra na tela.
  await page.locator('[data-testid="property-facilities-block-container"]').scrollIntoViewIfNeeded().catch(() => {});
  await page.mouse.wheel(0, 4000);
  await page.waitForTimeout(2500);
  if (/\/city\/br\//.test(page.url())) throw new Error("redirected to the city page (blocked)");
  // Redirecionado para outro hotel: os dados não são deste anúncio (o leitor de fotos confere igual).
  const landed = bookingSlugOf(page.url());
  if (landed !== slug) throw new Error(`page belongs to hotel ${landed ?? page.url().slice(0, 80)}`);
  const html = await page.content();
  meter.ok(html.length);
  const [lat, lng] = (html.match(/data-atlas-latlng="([^"]+)"/)?.[1] ?? "").split(",").map(Number);
  const facilitiesText = (await page.locator('[data-testid="property-facilities-block-container"]').innerText().catch(() => "")) ?? "";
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
  return {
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
  };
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
      }
    : {};
  return {
    externalId: slug,
    url: `${BASE}/hotel/br/${slug}.html`,
    fetchedAt: (d?.fetchedAt ? new Date(`${d.fetchedAt}T12:00:00Z`) : asOf).toISOString(),
    contentHash: contentHash(fields),
    fields,
    partial: !isFresh(d?.fetchedAt, asOf),
    raw: { slug, landings: extra.landings, hotelId: d?.hotelId, parkingText: d?.parkingText },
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
