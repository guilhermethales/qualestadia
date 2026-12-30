import { chromium, type Browser, type Page } from "playwright";
import { loadDestinationConfig } from "@qe/content";
import { stripAccents } from "@qe/domain";
import { destinationArea, inArea } from "../area";
import type { DestinationMunicipality, HouseRules, PropertyKind } from "@qe/domain";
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
import { displayEnv } from "../display";
import { Meter, politePause } from "../http";
import { brlToCents } from "./airbnb";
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
  /** Código do tipo no Booking (`accommodationTypeId`: 204 = Hotel, 218 = Pousada, 220 = Casa de temporada…). */
  kindId?: number;
  /** Nome do tipo no Booking, do código (`BOOKING_TYPES`). */
  kind?: string;
  photoCount: number;
  parkingText?: string;
  facilities: string[];
  /** Nota de 0 a 10 (ausente: o hotel ainda não tem nota, ou a leitura é anterior a esta extração). */
  rating?: ListingRatingRead;
  /** Texto "Sobre esta acomodação", só como entrada da descrição por IA (ADR-0017, ADR-0036). */
  description?: string;
  /** Linhas do bloco "Destaques da acomodação" (unidade inteira, tamanho). Ausente: leitura anterior a esta extração. */
  highlights?: string[];
  /** Linhas da tabela de quartos, uma por categoria (sem datas, a tabela não traz preço). */
  roomRows?: BookingRoomRow[];
  /** Linhas do bloco "Regras da casa". */
  houseRules?: string[];
}

/** Uma linha da tabela de quartos: o nome, o texto da primeira coluna (camas) e a ocupação ("6 adultos"). */
export interface BookingRoomRow {
  name: string;
  text: string;
  occupancy?: string;
}

/**
 * Tipos do Booking (`accommodationTypeId`), com o nome em português da própria página e o tipo do
 * guia. Sem tipo do guia = não informa: "Hotel" (204) vem também para pousada (das 14 páginas de
 * Tiradentes lidas em 23/12/2026, 7 vieram como Hotel, 5 delas pousadas); o nome publicado ou outra fonte decide (ADR-0015).
 */
export const BOOKING_TYPES: Record<number, { label: string; kind?: PropertyKind }> = {
  201: { label: "Apartamento", kind: "casa" },
  202: { label: "Acomodação" },
  203: { label: "Hostel", kind: "hostel" },
  204: { label: "Hotel" },
  205: { label: "Motel americano", kind: "hotel" },
  206: { label: "Resort", kind: "hotel" },
  207: { label: "Residência turística" },
  208: { label: "Cama e Café (B&B)", kind: "pousada" },
  210: { label: "Hotel-fazenda rural", kind: "hotel" },
  213: { label: "Villa", kind: "casa" },
  216: { label: "Casa de hóspedes", kind: "pousada" },
  218: { label: "Pousada", kind: "pousada" },
  219: { label: "Apart-hotel", kind: "hotel" },
  220: { label: "Casa de temporada", kind: "casa" },
  221: { label: "Chalé", kind: "chale" },
  222: { label: "Hospedagem domiciliar" },
  223: { label: "Hotel-fazenda", kind: "hotel" },
  226: { label: "Motel", kind: "hotel" },
  228: { label: "Chalé alpino", kind: "chale" },
  229: { label: "Acomodação em condomínio", kind: "casa" },
  230: { label: "Casa de campo", kind: "casa" },
  231: { label: "Hotel hipereconômico", kind: "hotel" },
};

const BY_LABEL = new Map(Object.values(BOOKING_TYPES).map((t) => [stripAccents(t.label.toLowerCase()), t]));

/**
 * Tipo do guia a partir do detalhe: pelo código; sem código (detalhe lido antes desta extração, com
 * o nome do tipo do `accommodationTypeName` antigo), pelo nome, com a mesma tabela. "Hotel" não
 * informa nos dois casos. Também refaz o tipo de uma afirmação antiga pelo rótulo do bruto.
 */
export function bookingKind(d: Pick<HotelDetail, "kindId" | "kind">): PropertyKind | undefined {
  if (d.kindId) return BOOKING_TYPES[d.kindId]?.kind;
  if (!d.kind) return undefined;
  const known = BY_LABEL.get(stripAccents(d.kind.toLowerCase()));
  return known ? known.kind : kindFrom(d.kind);
}

/** Código do tipo na página do hotel (o `accommodationTypeName` antigo não vem mais). */
export function bookingKindId(html: string): number | undefined {
  const id = Number(html.match(/"accommodationTypeId":(\d+)/)?.[1]);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

async function launch(): Promise<Browser> {
  return chromium.launch({ channel: "chrome", headless: true, args: ["--disable-blink-features=AutomationControlled"] });
}

async function newPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo", viewport: { width: 1366, height: 900 } });
  return ctx.newPage();
}

/** Páginas de cidade do Booking de cada município: as do `destino.yaml` ou, sem elas, o nome do município. */
export function bookingCities(municipalities: Pick<DestinationMunicipality, "name" | "bookingCities">[]): { name: string; slug: string }[] {
  return municipalities.flatMap((m) => (m.bookingCities ?? [stripAccents(m.name.toLowerCase()).replace(/\s+/g, "-")]).map((slug) => ({ name: m.name, slug })));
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
  // "privativo disponível em localização próxima": a vaga é da hospedagem, fora dela. Testar antes
  // de "localização próxima", que sozinho é vaga na rua ou pública.
  if (/privativ/.test(t) && /localização próxima|nas proximidades/.test(t)) return "private_nearby";
  // "público disponível no local" é vaga pública na porta, não da hospedagem: testar antes de "no local".
  if (/público|localização próxima|nas proximidades|na rua/.test(t)) return "street_or_nearby";
  if (/no local|na acomoda|no próprio/.test(t)) return "on_site";
  return undefined;
}

/**
 * Títulos de grupo do bloco de comodidades (pt-BR). O texto do bloco vem linha a linha, com o título
 * de cada grupo numa linha própria; título não é comodidade ("Cozinha" é o grupo, não a afirmação de
 * que há cozinha). Levantados do cache de Tiradentes com `pnpm qe amenities:survey`: título novo do
 * Booking aparece lá como item presente em quase todos os anúncios.
 */
const BOOKING_GROUP_TITLES = new Map<string, string>([
  ...[
    "Banheiro",
    "Quarto",
    "Vista",
    "Área ao ar livre",
    "Cozinha",
    "Comodidades do quarto",
    "Pets",
    "Atividades",
    "Área de estar",
    "Mídia / Tecnologia",
    "Alimentos e bebidas",
    "Internet",
    "Estacionamento",
    "Serviços",
    "Serviços de recepção",
    "Entretenimento e serviços para famílias",
    "Serviços de limpeza",
    "Instalações e Serviços para negócios",
    "Segurança",
    "Geral",
    "Diversos",
    "Características da propriedade",
    "Áreas comuns",
    "Bem-estar",
    "Idiomas falados",
  ].map((t): [string, string] => [t, t]),
  // Variações do mesmo grupo: juntam-se num só.
  ["Ao ar livre / Vista", "Vista"],
  ["Serviços de limpeza / Lavanderia", "Serviços de limpeza"],
  ["Acessibilidade para cadeirantes", "Acessibilidade"],
  ["Acessibilidade geral", "Acessibilidade"],
]);

/** Linhas que só qualificam a anterior e não dizem nada sozinhas. */
const BOOKING_QUALIFIERS = new Set(["Grátis!", "Custo adicional", "Horários de funcionamento", "Fora da acomodação"]);

/** Abertura do bloco da piscina: a linha é comodidade e também o começo do grupo "Piscina". */
const BOOKING_POOL_BLOCK = /^(\d+ piscinas|piscina|piscina (ao ar livre|coberta)|piscina \d+ - .+)$/i;

/**
 * Linhas do bloco de comodidades do Booking → grupos, sem os títulos e os qualificadores. Funciona
 * com a lista plana já guardada no cache de detalhes (`HotelDetail.facilities`).
 */
export function bookingAmenityGroups(lines: string[]): AmenityGroup[] {
  const groups: AmenityGroup[] = [];
  const open = (name: string | undefined) => {
    const existing = name ? groups.find((g) => g.name === name) : undefined;
    const g = existing ?? { ...(name ? { name } : {}), items: [] };
    if (!existing) groups.push(g);
    return g;
  };
  let current: AmenityGroup | undefined;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || BOOKING_QUALIFIERS.has(line)) continue;
    const title = BOOKING_GROUP_TITLES.get(line);
    if (title) {
      current = open(title);
      continue;
    }
    if (BOOKING_POOL_BLOCK.test(line) && current?.name !== "Piscina") current = open("Piscina");
    current ??= open(undefined);
    if (!current.items.includes(line)) current.items.push(line);
  }
  return groups.filter((g) => g.items.length);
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

/** Tamanho da unidade inteira, dos destaques da página. */
export interface BookingUnitSize {
  /** "A acomodação inteira para você": casa, chalé ou apartamento só do hóspede. */
  wholeUnit: boolean;
  bedrooms?: number;
  beds?: number;
  bathrooms?: number;
  areaM2?: number;
}

/** Cada pedaço da linha de tamanho: "3 quartos", "4 camas", "Cama" (sem número), "1 banheiro", "134 m²". */
const SIZE_PART = /^(?:(\d+) (quartos?|camas?|banheiros?)|(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))? m²|camas?|quartos?|banheiros?|estúdio)$/i;

/**
 * Destaques da página → unidade inteira e tamanho. A linha "3 quartos, 4 camas, 4 banheiros, 134 m²"
 * só aparece na unidade inteira; cada pedaço sem número ("Cama") não informa a quantidade.
 */
export function bookingUnitSize(lines: string[] | undefined): BookingUnitSize | undefined {
  if (!lines?.length) return undefined;
  const out: BookingUnitSize = { wholeUnit: lines.some((l) => /^a acomodação inteira para você$/i.test(l.trim())) };
  for (const line of lines) {
    const parts = line.split(/,\s*/).map((p) => p.trim());
    if (parts.length < 2 || !parts.every((p) => SIZE_PART.test(p))) continue;
    for (const p of parts) {
      const m = SIZE_PART.exec(p)!;
      if (m[3]) out.areaM2 = Number(`${m[3].replace(/\./g, "")}${m[4] ? `.${m[4]}` : ""}`);
      if (!m[1]) continue;
      const n = Number(m[1]);
      if (/^quarto/i.test(m[2]!)) out.bedrooms = n;
      else if (/^cama/i.test(m[2]!)) out.beds = n;
      else out.bathrooms = n;
    }
    break;
  }
  return out;
}

const BED = /\b(camas?|sofás?-camas?|beliches?|futons?|colchões|colchão)\b/i;

/**
 * Tabela de quartos → categorias: nome, hóspedes e camas. Na unidade com mais de um quarto, uma
 * entrada por quarto ("Quarto 1: 2 camas de solteiro"); na categoria de um quarto, as camas com o "e"
 * ou o "ou" da página ("1 cama de casal ou 2 camas de solteiro").
 */
export function bookingUnits(rows: BookingRoomRow[] | undefined): NonNullable<NonNullable<NormalizedFields["listing"]>["units"]> {
  return (rows ?? [])
    .map((r) => {
      const beds: string[] = [];
      let current: { label?: string; parts: string[] } | undefined;
      const close = () => {
        if (current?.parts.length) beds.push(`${current.label ? `${current.label}: ` : ""}${current.parts.join(" ").replace(/ (e|ou)$/, "")}`);
        current = undefined;
      };
      for (const raw of r.text.split("\n")) {
        const line = raw.trim();
        if (!line || line === r.name.trim()) continue;
        const label = /^(.{2,40}):$/.exec(line)?.[1];
        if (label) {
          close();
          current = { label, parts: [] };
        } else if (/^(e|ou)$/i.test(line) && current?.parts.length) current.parts.push(line.toLowerCase());
        else if (BED.test(line)) {
          current ??= { parts: [] };
          const last = current.parts.at(-1);
          if (last && last !== "e" && last !== "ou") current.parts.push("e");
          current.parts.push(line);
        }
      }
      close();
      const occ = r.occupancy?.match(/^(\d+) adultos?(?:,? (?:e )?(\d+) crianças?)?/i);
      const capacity = occ ? Number(occ[1]) + Number(occ[2] ?? 0) : undefined;
      return { name: r.name.trim(), ...(capacity ? { capacity } : {}), beds };
    })
    .filter((u) => u.name);
}

const hhmm = (t: string) => t.padStart(5, "0");

/** "Das 14:00 às 18:00", "A partir de 14:00", "Até 12:00" → janela de horário. */
function timeWindow(line: string | undefined): { from?: string; until?: string } | undefined {
  if (!line) return undefined;
  const between = /^das (\d{1,2}:\d{2}) às (\d{1,2}:\d{2})/i.exec(line);
  if (between) return { from: hhmm(between[1]!), until: hhmm(between[2]!) };
  const from = /^a partir d[ae]s? (\d{1,2}:\d{2})/i.exec(line);
  if (from) return { from: hhmm(from[1]!) };
  const until = /^até (?:as |às )?(\d{1,2}:\d{2})/i.exec(line);
  if (until) return { until: hhmm(until[1]!) };
  return undefined;
}

/**
 * Bloco "Regras da casa" (pt-BR) → regras em campos (ADR-0039). Só o que a página diz com todas as
 * letras; o resto fica ausente ("a confirmar"), nunca "não". Textos de 12/2026 (Tiradentes): "Das 14:00
 * às 18:00", "Crianças de qualquer idade são bem-vindas.", "Berços e camas extras não estão disponíveis
 * nesta acomodação.", "Pets não permitidos.", "Festas/eventos não são permitidos".
 */
export function bookingHouseRules(lines: string[] | undefined): HouseRules | undefined {
  if (!lines?.length) return undefined;
  const ls = lines.map((l) => l.trim()).filter(Boolean);
  const after = (title: string) => {
    const i = ls.findIndex((l) => l.toLowerCase() === title);
    return i >= 0 ? ls[i + 1] : undefined;
  };
  const has = (re: RegExp) => ls.some((l) => re.test(l));
  const out: HouseRules = {};
  const checkIn = timeWindow(after("entrada"));
  if (checkIn) out.checkIn = checkIn;
  const checkOut = timeWindow(after("saída"));
  if (checkOut) out.checkOut = checkOut;

  const olderThan = ls.map((l) => /crianças maiores de (\d+) anos? são bem-vindas/i.exec(l)?.[1]).find(Boolean);
  const charged = ls.map((l) => /crianças a partir de (\d+) anos? (?:serão|são) cobradas como adultos/i.exec(l)?.[1]).find(Boolean);
  const welcome = has(/crianças de qualquer idade são bem-vindas/i)
    ? "all"
    : olderThan
      ? "older_than"
      : has(/(não (são permitidas|aceita|permite) crianças|crianças não são (permitidas|aceitas))/i)
        ? "none"
        : undefined;
  if (welcome) out.children = { welcome, ...(olderThan && welcome === "older_than" ? { olderThan: Number(olderThan) } : {}), ...(charged ? { chargedAsAdultsFrom: Number(charged) } : {}) };

  if (has(/berços e camas extras não estão disponíveis/i)) {
    out.cribs = "unavailable";
    out.extraBeds = "unavailable";
  }
  if (has(/não há berços disponíveis/i)) out.cribs = "unavailable";
  if (has(/não há camas extras disponíveis/i)) out.extraBeds = "unavailable";
  if (has(/^berço mediante pedido/i)) out.cribs = "on_request";
  if (has(/^camas? extras? mediante pedido/i)) out.extraBeds = "on_request";

  if (has(/não há exigência de idade para o check-in/i)) out.checkInMinAge = 0;
  const minAge = ls.map((l) => /idade mínima para (?:fazer )?(?:o )?check-in é (?:de )?(\d+) anos/i.exec(l)?.[1]).find(Boolean);
  if (minAge) out.checkInMinAge = Number(minAge);

  if (has(/festas\/eventos não são permitid/i)) out.parties = "not_allowed";
  else if (has(/festas\/eventos são permitid/i)) out.parties = "allowed";

  const petsLine = ls.find((l) => /pets (não )?(são )?permitidos|não são permitidos pets|animais de estimação não são permitidos/i.test(l));
  if (petsLine) {
    const policy = /pets não (são )?permitidos|não são permitidos pets|animais de estimação não são permitidos/i.test(petsLine)
      ? "not_allowed"
      : /mediante pedido/i.test(petsLine)
        ? "on_request"
        : "allowed";
    const fee = policy === "not_allowed" ? undefined : /sem custos adicionais/i.test(petsLine) ? "free" : /custos adicionais/i.test(petsLine) ? "may_apply" : undefined;
    out.pets = { policy, ...(fee ? { fee } : {}) };
  }

  if (has(/não é permitido fumar/i)) out.smoking = "not_allowed";
  else if (has(/^é permitido fumar/i)) out.smoking = "allowed";

  const quiet = ls.map((l) => /silêncio entre (\d{1,2}:\d{2}) e (\d{1,2}:\d{2})/i.exec(l)).find(Boolean);
  if (quiet) out.quietHours = { from: hhmm(quiet[1]!), until: hhmm(quiet[2]!) };

  return Object.keys(out).length ? out : undefined;
}

/** Bloco "Comodidades" da página do hotel. */
const FACILITIES = '[data-testid="property-facilities-block-container"]';
/** Destaques ("A acomodação inteira para você", "3 quartos, 4 camas…") e regras da casa. */
const HIGHLIGHTS = '[data-testid="PropertyHighlightList-wrapper"]';
const HOUSE_RULES = '[data-testid="HouseRules-wrapper"]';
/** Tabela de quartos (sem datas, só nome, camas e ocupação). */
const ROOM_ROWS = ".roomstable tbody tr, #hprt-table tbody tr";

/** Linhas não vazias do texto de um bloco; bloco ausente = nenhuma linha. */
async function blockLines(page: Page, selector: string): Promise<string[]> {
  const text = (await page.locator(selector).first().innerText({ timeout: 2000 }).catch(() => "")) ?? "";
  return text.split("\n").map((l) => l.trim()).filter(Boolean);
}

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
  // As regras da casa ficam depois das comodidades e também só são montadas na tela.
  await page.locator(HOUSE_RULES).first().scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
  await page.locator(HOUSE_RULES).filter({ hasText: /\S/ }).first().waitFor({ state: "attached", timeout: 3000 }).catch(() => {});
  if (/\/city\/br\//.test(page.url())) throw new Error("redirected to the city page (blocked)");
  // Redirecionado para outro hotel: os dados não são deste anúncio (o leitor de fotos confere igual).
  const landed = bookingSlugOf(page.url());
  if (landed !== slug) throw new Error(`page belongs to hotel ${landed ?? page.url().slice(0, 80)}`);
  const html = await page.content();
  meter.ok(html.length);
  const [lat, lng] = (html.match(/data-atlas-latlng="([^"]+)"/)?.[1] ?? "").split(",").map(Number);
  const kindId = bookingKindId(html);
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
  // Um texto por linha, nó a nó: com a tabela fora da tela, o `innerText` cola "Quarto 1:" na cama
  // e "solteiro" no "e" seguinte.
  const roomRows = await page
    .locator(ROOM_ROWS)
    .evaluateAll((trs) =>
      trs.map((tr) => {
        const th = tr.querySelector("th");
        const lines: string[] = [];
        if (th) {
          const walker = document.createTreeWalker(th, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const t = n.textContent?.trim();
            if (t) lines.push(t);
          }
        }
        return {
          name: tr.querySelector('[data-testid="rt-name-link"]')?.textContent?.trim() ?? "",
          text: lines.join("\n"),
          occupancy: tr.querySelector('[role="img"][aria-label]')?.getAttribute("aria-label") ?? undefined,
        };
      }),
    )
    .catch(() => [] as BookingRoomRow[]);
  const detail: HotelDetail = {
    fetchedAt: isoDay(),
    name,
    hotelId: html.match(/b_hotel_id[^0-9]{1,6}(\d+)/)?.[1],
    lat: Number.isFinite(lat) ? lat : undefined,
    lng: Number.isFinite(lng) ? lng : undefined,
    address: address?.split("\n")[0],
    kindId,
    kind: kindId ? (BOOKING_TYPES[kindId]?.label ?? `tipo ${kindId}`) : undefined,
    photoCount: new Set((html.match(/xdata\/images\/hotel\/[a-z0-9_]+\/(\d+)\.jpg/g) ?? []).map((x) => x.split("/").pop())).size,
    parkingText: iParking >= 0 ? facilitiesText.slice(iParking + 15, iParking + 200).split("\n")[0] : undefined,
    facilities: [...new Set(facilitiesText.split("\n").map((s) => s.trim()).filter((s) => s.length > 2 && s.length < 80))],
    rating: bookingRating(html),
    description: bookingDescription(html),
    highlights: await blockLines(page, HIGHLIGHTS),
    roomRows: roomRows.filter((r) => r.name),
    houseRules: await blockLines(page, HOUSE_RULES),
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
  const size = bookingUnitSize(d?.highlights);
  const units = bookingUnits(d?.roomRows);
  // A unidade inteira tem uma linha só na tabela: a capacidade dela é a da hospedagem.
  const unit = size?.wholeUnit && units.length === 1 ? units[0] : undefined;
  const houseRules = bookingHouseRules(d?.houseRules);
  const fields: NormalizedFields = d
    ? {
        name: d.name,
        kind: bookingKind(d),
        kindLabel: d.kind,
        address: d.address,
        location: d.lat !== undefined && d.lng !== undefined ? { lat: d.lat, lng: d.lng, precision: "exact" } : undefined,
        inArea: extra.inArea,
        ...amenityFields(bookingAmenityGroups(d.facilities)),
        parking: parkingFrom(d.parkingText),
        photoCount: d.photoCount,
        listing: {
          verifiedAt: d.fetchedAt,
          ...(size?.wholeUnit ? { wholeUnit: true } : {}),
          ...(size?.wholeUnit && size.bedrooms !== undefined ? { bedrooms: size.bedrooms } : {}),
          ...(size?.wholeUnit && size.bathrooms !== undefined ? { bathrooms: size.bathrooms } : {}),
          ...(size?.wholeUnit && size.areaM2 !== undefined ? { areaM2: size.areaM2 } : {}),
          ...(unit?.capacity ? { capacity: unit.capacity } : {}),
          ...(units.length ? { units } : {}),
        },
        ...(houseRules ? { houseRules } : {}),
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

/** Comodidades planas (para o mapa) e agrupadas (para a ficha) a partir dos grupos lidos. */
function amenityFields(groups: AmenityGroup[]): Pick<NormalizedFields, "amenities" | "amenityGroups"> {
  const amenities = groups.flatMap((g) => g.items);
  return amenities.length ? { amenities, amenityGroups: groups } : {};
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

/* ------------------------------------------------------------------ */
/* Preços (ADR-0027, E2): busca da cidade com datas, Chrome com janela */
/* ------------------------------------------------------------------ */

/** Preço de um cartão da busca com datas, lido do texto do cartão. */
export interface BookingCardPrice {
  nights: number;
  adults: number;
  children: number;
  /** Total da estadia em centavos, já com desconto. */
  total: number;
  taxesIncluded: PriceRead["taxesIncluded"];
  /** Linhas do cartão de onde saiu o preço (vão para o bruto). */
  lines: string[];
}

/**
 * Texto de um cartão: "2 diárias, 2 adultos | R$ 1.200R$ 960 | Preço original: R$ 1.200. Preço atual:
 * R$ 960. | Impostos e taxas incluídos". Taxas: "incluídos" vira `yes`; "+ R$ 80 de impostos e taxas"
 * vira `no` (o total fica sem elas); sem nenhuma das duas, `unknown`.
 */
export function bookingCardPrice(text: string): BookingCardPrice | undefined {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const stayLine = lines.find((l) => /^\d+ diárias?, \d+ adultos?/.test(l));
  const stay = stayLine?.match(/^(\d+) diárias?, (\d+) adultos?(?:, (\d+) crianças?)?/);
  const priceLine = lines.find((l) => /^Preço atual: R\$/.test(l) || /Preço atual: R\$/.test(l)) ?? lines.find((l) => /^Preço: R\$/.test(l));
  const amount = priceLine?.match(/(?:Preço atual|Preço): (R\$\s?[\d.]+(?:,\d{2})?)/)?.[1];
  const total = amount ? brlToCents(amount) : undefined;
  if (!stay || total === undefined || total <= 0) return undefined;
  const taxLine = lines.find((l) => /impostos e taxas/i.test(l));
  const taxesIncluded = !taxLine ? "unknown" : /incluíd/i.test(taxLine) ? "yes" : /^\+\s?R\$/.test(taxLine) ? "no" : "unknown";
  return {
    nights: Number(stay[1]),
    adults: Number(stay[2]),
    children: Number(stay[3] ?? 0),
    total,
    taxesIncluded,
    lines: [stayLine!, priceLine!, ...(taxLine ? [taxLine] : [])],
  };
}

/** Chrome com janela: a busca com datas descarta as datas e marca robô quando o Chrome é headless. */
async function launchWithWindow(): Promise<Browser> {
  return chromium.launch({
    channel: "chrome",
    headless: false,
    args: ["--disable-blink-features=AutomationControlled", "--window-size=1366,900"],
    ignoreDefaultArgs: ["--enable-automation"],
    env: { ...process.env, ...(await displayEnv()) } as Record<string, string>,
  });
}

const CARD = '[data-testid="property-card"]';

/**
 * Fecha o que cobre a lista e impede a rolagem: o convite de login do Genius (só no fechar, sem
 * entrar) e o banner de cookies (recusando os opcionais).
 */
async function dismissOverlays(page: Page) {
  await page.getByRole("button", { name: /^(Recusar|Rejeitar)/ }).first().click({ timeout: 500 }).catch(() => {});
  const dialog = page.locator('[role="dialog"]');
  if (!(await dialog.count())) return;
  const close = dialog.locator('button[aria-label*="Fechar" i], button[aria-label*="Ignorar" i], button[aria-label*="Dismiss" i], button[aria-label*="Close" i]');
  if (await close.count()) await close.first().click({ timeout: 1000 }).catch(() => {});
  else await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(500);
}
/** Rolagens seguidas sem cartão novo e sem botão de mais resultados: a lista acabou. */
const IDLE_ROUNDS = 3;
const MAX_ROUNDS = 80;

/**
 * Leitor de preços do Booking: a busca da cidade com datas e ocupação, rolando a lista até o fim
 * ("Ver mais resultados"). Um Chrome com janela para a rodada inteira; a primeira página é a da
 * cidade (aquecimento e o `dest_id` da busca). Cada cartão traz o total da estadia para a ocupação.
 */
async function bookingPrices(destination: string, ctx: ListingContext): Promise<PriceReader> {
  const meter = new Meter("booking");
  const browser = await launchWithWindow();
  const page = await newPage(browser);
  const cities: { name: string; destId: string }[] = [];
  for (const city of bookingCities(loadDestinationConfig(destination).municipalities)) {
    const res = await page.goto(`${BASE}/city/br/${city.slug}.pt-br.html`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);
    const html = await page.content();
    const destId = html.match(/dest_id['"]?\s*[:=]\s*['"]?(-\d+)/)?.[1];
    if (!res || res.status() >= 400 || !destId) {
      meter.fail(`city ${city.slug}: HTTP ${res?.status()}${destId ? "" : ", no dest_id"}`);
      continue;
    }
    meter.ok(html.length);
    cities.push({ name: city.name, destId });
    await page.getByRole("button", { name: /^(Recusar|Rejeitar)/ }).first().click({ timeout: 2000 }).catch(() => {});
    await politePause(2000);
  }
  if (!cities.length) {
    await browser.close();
    throw new Error(`booking: no city search id for ${destination}`);
  }

  return {
    meter,
    async search(q) {
      const reads = new Map<string, PriceRead>();
      let complete = true;
      for (const city of cities) {
        const params = new URLSearchParams({
          ss: city.name,
          dest_id: city.destId,
          dest_type: "city",
          checkin: q.checkin,
          checkout: q.checkout,
          group_adults: String(q.adults),
          no_rooms: "1",
          group_children: String(q.children),
          selected_currency: "BRL",
          lang: "pt-br",
        });
        // Idade das crianças é obrigatória na busca do Booking: 10 anos, sem efeito no preço na maioria das hospedagens.
        for (let i = 0; i < q.children; i++) params.append("age", "10");
        const url = `${BASE}/searchresults.pt-br.html?${params}`;
        const res = await page.goto(url, { waitUntil: "domcontentloaded" }).catch((e: Error) => (meter.fail(`search: ${e.message}`), null));
        await page.waitForTimeout(5000);
        if (!res || res.status() >= 400) {
          if (res) meter.fail(`search: HTTP ${res.status()}`, res.status() === 403 || res.status() === 429);
          complete = false;
          continue;
        }
        const html = await page.content();
        const robot = /b_agent_is_robot['"]?\s*[:=]\s*['"]?(1|true)/.test(html);
        // Bloqueio silencioso: a busca vira a página da cidade, sem as datas.
        if (robot || !page.url().includes("searchresults") || !page.url().includes(`checkin=${q.checkin}`)) {
          meter.fail(`search ${q.checkin}: blocked (${robot ? "robot" : page.url().slice(0, 80)})`, true);
          complete = false;
          continue;
        }
        meter.ok(html.length);
        const announced = Number((await page.evaluate(() => document.body.innerText)).match(/: ([\d.]+) acomodaç\w+ encontrad/)?.[1]?.replace(/\./g, "") ?? NaN);
        let last = 0;
        let idle = 0;
        let rounds = 0;
        for (; rounds < MAX_ROUNDS && idle < IDLE_ROUNDS; rounds++) {
          await dismissOverlays(page);
          await page.mouse.wheel(0, 4000);
          await page.waitForTimeout(1200);
          const more = page.getByRole("button", { name: /(Ver|Carregar) mais resultados/i });
          const hasMore = (await more.count()) > 0;
          if (hasMore) {
            await more.first().click().catch(() => {});
            meter.ok(0);
            await page.waitForTimeout(2500);
          }
          const n = await page.locator(CARD).count();
          idle = n > last || hasMore ? 0 : idle + 1;
          last = n;
        }
        // A lista anunciada inclui as sem disponibilidade (poucas): bem menos cartões que isso é rolagem que parou.
        const short = Number.isFinite(announced) && last < announced * 0.8;
        if (rounds >= MAX_ROUNDS || short) {
          complete = false;
          meter.extractionFailed(`search ${q.checkin}`, new Error(`list stopped at ${last} of ${announced} cards`));
        }
        const cards = await page.locator(CARD).evaluateAll((els) =>
          els.map((el) => ({ href: (el.querySelector('a[data-testid="title-link"]') as HTMLAnchorElement | null)?.href ?? "", text: (el as HTMLElement).innerText })),
        );
        let priced = 0;
        for (const c of cards) {
          const slug = bookingSlugOf(c.href);
          const p = bookingCardPrice(c.text);
          if (!slug || !p) continue;
          // Cartão com outra estadia ou ocupação (a busca trocou algo): não é amostra desta busca.
          const nights = Math.round((Date.parse(q.checkout) - Date.parse(q.checkin)) / 86_400_000);
          if (p.nights !== nights || p.adults !== q.adults || p.children !== q.children) continue;
          priced++;
          if (!reads.has(slug)) reads.set(slug, { externalId: slug, total: p.total, taxesIncluded: p.taxesIncluded, raw: { lines: p.lines } });
        }
        ctx.log?.(
          `  booking ${city.name} ${q.checkin}→${q.checkout}, ${q.adults} adultos: ${priced} com preço em ${cards.length} cartões${Number.isFinite(announced) ? ` (${announced} anunciadas)` : ""}, ${rounds} rolagens`,
        );
        await politePause(3000);
      }
      return { reads: [...reads.values()], complete };
    },
    close: () => browser.close(),
  };
}

export const booking: SourceAdapter = {
  key: "booking_coleta",
  policy: POLICIES.booking_coleta,
  mode: "discovery",
  media: bookingMedia,
  listings: bookingListings,
  prices: bookingPrices,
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
      for (const city of bookingCities(loadDestinationConfig(destination).municipalities)) {
        for (const [slug, landings] of await discover(page, meter, city.slug)) slugs.set(slug, landings);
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
