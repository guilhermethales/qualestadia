import type { ListingChannel, PriceLevel, PriceSample, Property } from "./types";

/**
 * Preço como faixa por noite a partir de estadias coletadas (ADR-0027). Regras puras: a coleta
 * escolhe as datas com `pickPriceStays`, a publicação calcula o nível com `priceLevels`, e a ficha
 * calcula a faixa na leitura com `priceRanges`, depois de `withCurrentListingData` tirar as amostras
 * vencidas.
 */

/** Uma amostra vale 14 dias depois da coleta e nunca depois do check-in. */
export const PRICE_SAMPLE_VALIDITY_DAYS = 14;
/** Linha de um tipo de dia só aparece com pelo menos este número de amostras válidas. */
export const PRICE_RANGE_MIN_SAMPLES = 3;
/** Nível de preço só existe com pelo menos este número de anúncios com faixa de fim de semana na fonte. */
export const PRICE_LEVEL_MIN_LISTINGS = 20;
/** Estadias coletadas: sempre 2 noites, nos próximos 60 dias, com check-in a partir de depois de amanhã. */
export const PRICE_STAY_NIGHTS = 2;
export const PRICE_HORIZON_DAYS = 60;
export const PRICE_MIN_LEAD_DAYS = 2;

/** Fuso das datas de estadia: o check-in começa à meia-noite de Brasília (sem horário de verão). */
const STAY_TZ_OFFSET = "-03:00";
const DAY_MS = 86_400_000;

export type StayKind = "weekend" | "weekday";

export interface Occupancy {
  adults: number;
  children: number;
}

export interface PriceStay {
  checkin: string;
  checkout: string;
  kind: StayKind;
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
const dayString = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** Dia de hoje em Brasília (AAAA-MM-DD). */
export function stayToday(now: Date): string {
  return new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Fim de semana: 2 noites de sexta a domingo. Dia de semana: 2 noites com check-in de domingo a
 * quarta. O resto (quinta a sábado, sábado a segunda, outras durações) mistura os dois: não conta.
 */
export function stayKind(checkin: string, checkout: string): StayKind | undefined {
  if (dayNumber(checkout) - dayNumber(checkin) !== PRICE_STAY_NIGHTS) return undefined;
  const d = weekday(checkin);
  if (d === 5) return "weekend";
  if (d >= 0 && d <= 3) return "weekday";
  return undefined;
}

/** Fim da validade de uma amostra coletada em `collectedAt` para o check-in `checkin`. */
export function priceSampleValidUntil(collectedAt: Date, checkin: string): Date {
  const byAge = collectedAt.getTime() + PRICE_SAMPLE_VALIDITY_DAYS * DAY_MS;
  const byCheckin = Date.parse(`${checkin}T00:00:00${STAY_TZ_OFFSET}`);
  return new Date(Number.isNaN(byCheckin) ? byAge : Math.min(byAge, byCheckin));
}

export function isPriceSampleCurrent(sample: Pick<PriceSample, "validUntil">, asOf: Date): boolean {
  const until = Date.parse(sample.validUntil);
  return !Number.isNaN(until) && asOf.getTime() < until;
}

/** Preço por noite em reais inteiros: total da estadia ÷ noites. */
export function nightlyPrice(sample: Pick<PriceSample, "total" | "checkin" | "checkout">): number {
  const nights = dayNumber(sample.checkout) - dayNumber(sample.checkin);
  return Math.round(sample.total / 100 / nights);
}

/** Estadias candidatas dos próximos 60 dias, a partir de `today` (AAAA-MM-DD, Brasília), em ordem de data. */
export function priceStayCandidates(today: string): PriceStay[] {
  const out: PriceStay[] = [];
  const start = dayNumber(today);
  for (let n = start + PRICE_MIN_LEAD_DAYS; n <= start + PRICE_HORIZON_DAYS - PRICE_STAY_NIGHTS; n++) {
    const checkin = dayString(n);
    const checkout = dayString(n + PRICE_STAY_NIGHTS);
    const kind = stayKind(checkin, checkout);
    if (kind) out.push({ checkin, checkout, kind });
  }
  return out;
}

export const PRICE_STAYS_PER_DAY: Record<StayKind, number> = { weekend: 1, weekday: 2 };

/**
 * Rodízio: as estadias com menos amostras válidas primeiro (`counts` por `checkin/checkout`), a mais
 * próxima desempata. Começando do zero, cobre a janela em ordem de data; depois, volta às mais antigas.
 */
export function pickPriceStays(candidates: PriceStay[], counts: ReadonlyMap<string, number>, perKind = PRICE_STAYS_PER_DAY): PriceStay[] {
  const key = (s: PriceStay) => `${s.checkin}/${s.checkout}`;
  const out: PriceStay[] = [];
  for (const kind of ["weekend", "weekday"] as const) {
    const ranked = candidates
      .filter((s) => s.kind === kind)
      .map((s, i) => ({ s, i, n: counts.get(key(s)) ?? 0 }))
      .sort((a, b) => a.n - b.n || a.i - b.i);
    out.push(...ranked.slice(0, perKind[kind]).map((x) => x.s));
  }
  return out.sort((a, b) => a.checkin.localeCompare(b.checkin));
}

export interface PriceBand {
  /** Reais por noite. */
  min: number;
  max: number;
  samples: number;
}

/** Faixa de um anúncio para uma ocupação: o que a ficha mostra. */
export interface PriceRange extends Occupancy {
  linkId: string;
  channel: ListingChannel;
  roomType?: string;
  weekend?: PriceBand;
  weekday?: PriceBand;
  /** Amostras que entraram nas faixas. */
  samples: number;
  /** Primeiro check-in e último checkout das amostras. */
  stays: { from: string; to: string };
  /** Primeira e última coleta (instantes ISO). */
  collected: { from: string; to: string };
  /** `yes`/`no` só se todas as amostras concordam. */
  taxesIncluded: PriceSample["taxesIncluded"];
}

const occupancyOf = (s: Pick<PriceSample, "adults" | "children">): Occupancy => ({ adults: s.adults, children: s.children ?? 0 });
const sameOccupancy = (a: Occupancy, b: Occupancy) => a.adults === b.adults && a.children === b.children;

function band(nightly: number[]): PriceBand | undefined {
  if (nightly.length < PRICE_RANGE_MIN_SAMPLES) return undefined;
  return { min: Math.min(...nightly), max: Math.max(...nightly), samples: nightly.length };
}

/**
 * Faixas por anúncio e ocupação, a partir das amostras da hospedagem (já filtradas pela validade).
 * Por estadia e ocupação vale a amostra coletada por último. Anúncio sem nenhuma linha com amostras
 * suficientes não aparece. Ordem: a dos links da hospedagem, depois a ocupação.
 */
export function priceRanges(property: Pick<Property, "links" | "priceSamples">): PriceRange[] {
  const latest = new Map<string, PriceSample>();
  for (const s of property.priceSamples ?? []) {
    if (!stayKind(s.checkin, s.checkout)) continue;
    const k = `${s.linkId}|${s.adults}|${s.children ?? 0}|${s.checkin}|${s.checkout}`;
    const cur = latest.get(k);
    if (!cur || s.collectedAt > cur.collectedAt) latest.set(k, s);
  }
  const groups = new Map<string, PriceSample[]>();
  for (const s of latest.values()) {
    const k = `${s.linkId}|${s.adults}|${s.children ?? 0}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const linkOrder = new Map(property.links.map((l, i) => [l.id, i]));
  const out: PriceRange[] = [];
  for (const samples of groups.values()) {
    const kinds = (kind: StayKind) => samples.filter((s) => stayKind(s.checkin, s.checkout) === kind).map(nightlyPrice);
    const weekend = band(kinds("weekend"));
    const weekday = band(kinds("weekday"));
    if (!weekend && !weekday) continue;
    const used = samples.filter((s) => (weekend && stayKind(s.checkin, s.checkout) === "weekend") || (weekday && stayKind(s.checkin, s.checkout) === "weekday"));
    const first = used[0]!;
    const taxes = new Set(used.map((s) => s.taxesIncluded));
    out.push({
      linkId: first.linkId,
      channel: first.channel,
      ...(first.roomType ? { roomType: first.roomType } : {}),
      ...occupancyOf(first),
      ...(weekend ? { weekend } : {}),
      ...(weekday ? { weekday } : {}),
      samples: used.length,
      stays: { from: used.map((s) => s.checkin).sort()[0]!, to: used.map((s) => s.checkout).sort().at(-1)! },
      collected: { from: used.map((s) => s.collectedAt).sort()[0]!, to: used.map((s) => s.collectedAt).sort().at(-1)! },
      taxesIncluded: taxes.size === 1 ? first.taxesIncluded : "unknown",
    });
  }
  return out.sort(
    (a, b) => (linkOrder.get(a.linkId) ?? 0) - (linkOrder.get(b.linkId) ?? 0) || a.adults - b.adults || a.children - b.children,
  );
}

/** Preço por noite de uma estadia coletada. */
export interface StayPrice extends PriceStay {
  nightly: number;
}

/**
 * As estadias por trás de uma faixa, em ordem de data: a amostra coletada por último de cada data,
 * só dos tipos de dia que têm faixa.
 */
export function rangeStays(property: Pick<Property, "priceSamples">, range: PriceRange): StayPrice[] {
  const latest = new Map<string, PriceSample>();
  for (const s of property.priceSamples ?? []) {
    if (s.linkId !== range.linkId || !sameOccupancy(occupancyOf(s), range)) continue;
    const k = `${s.checkin}|${s.checkout}`;
    const cur = latest.get(k);
    if (!cur || s.collectedAt > cur.collectedAt) latest.set(k, s);
  }
  return [...latest.values()]
    .flatMap((s) => {
      const kind = stayKind(s.checkin, s.checkout);
      return kind && range[kind] ? [{ checkin: s.checkin, checkout: s.checkout, kind, nightly: nightlyPrice(s) }] : [];
    })
    .sort((a, b) => a.checkin.localeCompare(b.checkin));
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Quartil pelo método do vizinho mais próximo (posição `q·(n−1)` arredondada). */
function quantile(sorted: number[], q: number): number {
  return sorted[Math.round(q * (sorted.length - 1))]!;
}

/**
 * Nível de preço ($ a $$$$) de cada anúncio, por fonte, para a ocupação do destino (a primeira de
 * `precos.ocupacoes`): a mediana do preço de fim de semana por noite do anúncio, comparada com a dos
 * outros anúncios do destino na mesma fonte. Até o 1º quartil é 1, até a mediana 2, até o 3º
 * quartil 3, acima 4. Fonte com menos de 20 anúncios com faixa de fim de semana não tem nível.
 * `ruler`: hospedagens que formam os quartis, quando não são todas (as da cidade, sem a região vizinha).
 */
export function priceLevels<T extends Pick<Property, "links" | "priceSamples">>(properties: T[], occupancy: Occupancy, ruler: T[] = properties): PriceLevel[] {
  const inRuler = new Set(ruler);
  const byChannel = new Map<ListingChannel, { linkId: string; median: number; ruler: boolean }[]>();
  for (const p of properties) {
    const latest = new Map<string, PriceSample>();
    for (const s of p.priceSamples ?? []) {
      if (stayKind(s.checkin, s.checkout) !== "weekend" || !sameOccupancy(occupancyOf(s), occupancy)) continue;
      const k = `${s.linkId}|${s.checkin}`;
      const cur = latest.get(k);
      if (!cur || s.collectedAt > cur.collectedAt) latest.set(k, s);
    }
    const perLink = new Map<string, { channel: ListingChannel; nightly: number[] }>();
    for (const s of latest.values()) {
      const cur = perLink.get(s.linkId) ?? { channel: s.channel, nightly: [] };
      cur.nightly.push(nightlyPrice(s));
      perLink.set(s.linkId, cur);
    }
    for (const [linkId, { channel, nightly }] of perLink)
      if (nightly.length >= PRICE_RANGE_MIN_SAMPLES) byChannel.set(channel, [...(byChannel.get(channel) ?? []), { linkId, median: median(nightly), ruler: inRuler.has(p) }]);
  }
  const out: PriceLevel[] = [];
  for (const listings of byChannel.values()) {
    const sorted = listings.filter((l) => l.ruler).map((l) => l.median).sort((a, b) => a - b);
    if (sorted.length < PRICE_LEVEL_MIN_LISTINGS) continue;
    const [q1, q2, q3] = [quantile(sorted, 0.25), quantile(sorted, 0.5), quantile(sorted, 0.75)];
    for (const l of listings) {
      const level = l.median <= q1 ? 1 : l.median <= q2 ? 2 : l.median <= q3 ? 3 : 4;
      out.push({ linkId: l.linkId, level, ...occupancy });
    }
  }
  return out;
}
