import { chromium, type Browser, type Page } from "playwright";
import { Meter, isDetailFresh, politePause, readOutput, stripAccents, today, writeOutput } from "./common";
import { destinationArea, inArea } from "./area";
import type { Parking, SourceOutput, SourceRecord } from "./types";

/**
 * Booking por coleta própria com Chrome headless (ADR-0017).
 * A busca por data bloqueia em silêncio depois da primeira consulta (redireciona para a página da
 * cidade); as páginas temáticas da cidade e as páginas de hotel abrem. O piloto mede as duas coisas.
 */

const BASE = "https://www.booking.com";

/** Páginas temáticas da cidade: cada uma lista até ~30 hospedagens. */
const LANDING_TYPES = [
  "city", "guest-house", "bed-and-breakfast", "apartments", "villas", "holiday-homes", "chalet",
  "hostels", "inn", "resorts", "country-houses", "lodges", "hotels", "farm-stays", "motels",
];

async function launch(): Promise<Browser> {
  return chromium.launch({ channel: "chrome", headless: true, args: ["--disable-blink-features=AutomationControlled"] });
}

async function newPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo", viewport: { width: 1366, height: 900 } });
  return ctx.newPage();
}

const isoDay = (daysAhead: number) => new Date(Date.now() + daysAhead * 86400000).toISOString().slice(0, 10);

/** Uma tentativa de busca por data, só para medir o bloqueio. */
async function trySearch(page: Page, meter: Meter, query: string) {
  await page.goto(
    `${BASE}/searchresults.pt-br.html?ss=${encodeURIComponent(query)}&dest_type=city&checkin=${isoDay(30)}&checkout=${isoDay(31)}&group_adults=2&no_rooms=1`,
    { waitUntil: "domcontentloaded" },
  );
  await page.waitForTimeout(7000);
  const cards = await page.locator('[data-testid="property-card"]').count();
  const heading = ((await page.locator("h1").first().textContent().catch(() => "")) ?? "").trim();
  if (cards === 0) meter.fail(`search blocked: "${heading}" (${page.url().slice(0, 80)})`, true);
  else meter.ok(0);
  return { blocked: cards === 0, cards, heading };
}

async function discover(page: Page, meter: Meter, citySlug: string): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>(); // slug do hotel → páginas temáticas em que apareceu
  for (const type of LANDING_TYPES) {
    const path = type === "city" ? `city/br/${citySlug}` : `${type}/city/br/${citySlug}`;
    const url = `${BASE}/${path}.pt-br.html`;
    try {
      const res = await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(2500);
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

/** Texto do bloco "Estacionamento" do Booking (pt-BR) → valor do atributo. */
function parkingFrom(text: string | undefined): Parking {
  if (!text) return "unknown";
  const t = text.toLowerCase();
  if (/sem estacionamento|não há estacionamento|não disponível/.test(t)) return "none";
  // "público disponível no local" é vaga pública na porta, não da hospedagem: testar antes de "no local".
  if (/público|localização próxima|nas proximidades|na rua/.test(t)) return "street_or_nearby";
  if (/no local|na acomoda|no próprio/.test(t)) return "on_site";
  return "unknown";
}

interface HotelDetail {
  /** Dia em que a página foi lida (ausente em caches antigos = não verificado). */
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

async function hotelDetail(page: Page, slug: string, meter: Meter): Promise<HotelDetail> {
  const res = await page.goto(`${BASE}/hotel/br/${slug}.pt-br.html`, { waitUntil: "domcontentloaded" });
  if (!res || res.status() >= 400) throw new Error(`HTTP ${res?.status()}`);
  await page.waitForTimeout(2000);
  // O bloco de comodidades só é preenchido quando entra na tela.
  await page.locator('[data-testid="property-facilities-block-container"]').scrollIntoViewIfNeeded().catch(() => {});
  await page.mouse.wheel(0, 4000);
  await page.waitForTimeout(2500);
  if (/\/city\/br\//.test(page.url())) throw new Error("redirected to the city page (blocked)");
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
    fetchedAt: today(),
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

export async function collectBooking(destination: string, opts: { detailLimit?: number } = {}): Promise<SourceOutput> {
  const meter = new Meter("booking");
  const area = await destinationArea(destination);
  const city = area.municipalities[0]!;
  const citySlug = stripAccents(city.name.toLowerCase()).replace(/\s+/g, "-");
  const browser = await launch();
  const page = await newPage(browser);
  const notes: string[] = [];
  try {
    // Descoberta antes da busca: a busca por data "queima" a sessão e as páginas seguintes redirecionam.
    const slugs = await discover(page, meter, citySlug);
    notes.push(`Discovery: ${slugs.size} properties across ${LANDING_TYPES.length} city landing pages.`);

    const details = readOutput<Record<string, HotelDetail>>(destination, "booking.details.json") ?? {};
    // As páginas temáticas variam entre execuções: o universo é a união das rodadas (como na meta da F2).
    // Quem veio de rodada anterior só conta como ativo se a página do hotel for lida de novo dentro da
    // janela de validade: detalhe vencido é lido outra vez abaixo; se falhar, fica sem verificação.
    const before = slugs.size;
    for (const slug of Object.keys(details)) if (!slugs.has(slug)) slugs.set(slug, ["previous_run"]);
    if (slugs.size > before) notes.push(`${slugs.size - before} properties seen only in previous runs (kept: union of runs).`);
    let done = 0;
    for (const slug of slugs.keys()) {
      if (isDetailFresh(details[slug])) continue;
      if (opts.detailLimit !== undefined && done >= opts.detailLimit) break;
      try {
        details[slug] = await hotelDetail(page, slug, meter);
      } catch (e) {
        const msg = (e as Error).message;
        meter.fail(`hotel ${slug}: ${msg}`, /blocked/.test(msg));
      }
      done++;
      if (done % 10 === 0) {
        writeOutput(destination, "booking.details.json", details);
        console.log(`  booking: ${Object.keys(details).length}/${slugs.size} hotels detailed`);
      }
      await politePause(2000);
    }
    writeOutput(destination, "booking.details.json", details);
    notes.push(`Details: ${[...slugs.keys()].filter((s) => isDetailFresh(details[s])).length}/${slugs.size} hotel pages read within the validity window.`);

    // Por último, uma busca por data em sessão nova, só para medir o bloqueio.
    const searchPage = await newPage(browser);
    const search = await trySearch(searchPage, meter, city.name);
    notes.push(
      search.blocked
        ? `Dated search silently blocked ("${search.heading}").`
        : `Dated search returned ${search.cards} cards on the first page.`,
    );

    const records: SourceRecord[] = [...slugs.entries()].map(([slug, landings]) => {
      const d = details[slug];
      const point = d?.lat !== undefined && d.lng !== undefined ? { lat: d.lat, lng: d.lng } : undefined;
      return {
        source: "booking",
        id: d?.hotelId ?? slug,
        verifiedAt: d?.fetchedAt,
        name: d?.name ?? slug,
        url: `${BASE}/hotel/br/${slug}.html`,
        address: d?.address,
        kind: d?.kind,
        location: point ? { ...point, precision: "exact" } : undefined,
        inMunicipality: point ? inArea(area, point) : null,
        photoCount: d?.photoCount,
        parking: d ? parkingFrom(d.parkingText) : undefined,
        amenities: d?.facilities,
        extra: { slug, landings, parkingText: d?.parkingText },
      };
    });

    const output: SourceOutput = {
      source: "booking",
      collectedAt: new Date().toISOString(),
      meter: meter.summary(),
      records,
      notes,
    };
    writeOutput(destination, "booking.json", output);
    return output;
  } finally {
    await browser.close();
  }
}
