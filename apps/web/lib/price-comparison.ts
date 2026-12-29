import { cityStays, median, PRICE_LEVEL_MIN_LISTINGS, rangeStays, type DestinationConfig, type PriceRange, type Property, type StayKind } from "@qe/domain";
import { rangesOf } from "./listing-facts";
import { kindLabel } from "./format";

/**
 * Comparação do preço de um anúncio com os da cidade (ADR-0027): sempre na mesma fonte, com a
 * mesma ocupação e o mesmo tipo de dia. O número de cada anúncio é a mediana das suas datas, a mesma
 * conta do nível de preço. Regras puras.
 */

/** Tipo ou região só vira barra com pelo menos este número de anúncios. */
export const PRICE_GROUP_MIN = 5;

export interface PriceGroup {
  median: number;
  count: number;
}

export interface PriceBenchmark {
  /** Mediana de cada anúncio da cidade, em ordem crescente (sem os de região vizinha, ADR-0003). */
  all: number[];
  byKind: Record<string, PriceGroup>;
  /** Todas as regiões, a vizinha também. */
  byRegion: Record<string, PriceGroup>;
}

const keyOf = (r: Pick<PriceRange, "channel" | "adults" | "children">, kind: StayKind) => `${r.channel}|${r.adults}|${r.children}|${kind}`;

/** Mediana do preço por noite de um anúncio num tipo de dia. */
export function typicalPrice(property: Property, range: PriceRange, kind: StayKind): number | undefined {
  const nights = rangeStays(property, range).filter((s) => s.kind === kind).map((s) => s.nightly);
  return nights.length > 0 ? Math.round(median(nights)) : undefined;
}

export function priceBenchmarks(properties: Property[], config: Pick<DestinationConfig, "municipalities">): Record<string, PriceBenchmark> {
  const city = new Set(cityStays(properties, config));
  const rows = new Map<string, { price: number; kind: string; region: string; city: boolean }[]>();
  for (const p of properties)
    for (const { range } of rangesOf(p))
      for (const kind of ["weekend", "weekday"] as const) {
        const price = range[kind] && typicalPrice(p, range, kind);
        if (price === undefined) continue;
        const key = keyOf(range, kind);
        rows.set(key, [...(rows.get(key) ?? []), { price, kind: kindLabel(p), region: p.region, city: city.has(p) }]);
      }
  const group = (items: { price: number; name: string }[]) => {
    const names = [...new Set(items.map((i) => i.name))];
    return Object.fromEntries(
      names.flatMap((name) => {
        const prices = items.filter((i) => i.name === name).map((i) => i.price);
        return prices.length >= PRICE_GROUP_MIN ? [[name, { median: Math.round(median(prices)), count: prices.length }]] : [];
      }),
    );
  };
  return Object.fromEntries(
    [...rows]
      .map(([key, items]) => ({ key, items, inCity: items.filter((i) => i.city) }))
      .filter(({ inCity }) => inCity.length >= PRICE_LEVEL_MIN_LISTINGS)
      .map(({ key, items, inCity }) => [
        key,
        {
          all: inCity.map((i) => i.price).sort((a, b) => a - b),
          byKind: group(inCity.map((i) => ({ price: i.price, name: i.kind }))),
          byRegion: group(items.map((i) => ({ price: i.price, name: i.region }))),
        },
      ]),
  );
}

export interface PriceBin {
  from: number;
  /** Sem fim na última: "R$ 1.400 ou mais". */
  to?: number;
  count: number;
  own: boolean;
}

const STEPS = [25, 50, 100, 200, 250, 500, 1000, 2000];
const BINS = 8;
/** Parte dos anúncios que as faixas fechadas cobrem; o resto fica na última, aberta. */
const BINS_COVER = 0.85;

/** Anúncios por faixa de preço. A última faixa é aberta, para um preço fora da curva não achatar as outras. */
export function priceBins(all: number[], own: number): PriceBin[] {
  // O próprio preço pode não estar em `all` (região vizinha): a primeira faixa ainda precisa contê-lo.
  const low = Math.min(all[0]!, own);
  const high = all[Math.round(BINS_COVER * (all.length - 1))]!;
  const step = STEPS.find((s) => (high - low) / s <= BINS - 1) ?? STEPS.at(-1)!;
  const start = Math.floor(low / step) * step;
  const n = Math.max(1, Math.min(BINS, Math.floor((high - start) / step) + 1));
  return Array.from({ length: n }, (_, i) => {
    const from = start + i * step;
    const to = i === n - 1 ? undefined : from + step;
    const inside = (x: number) => x >= from && (to === undefined || x < to);
    return { from, ...(to === undefined ? {} : { to }), count: all.filter(inside).length, own: inside(own) };
  });
}

export interface PriceComparison {
  kind: StayKind;
  own: number;
  city: PriceGroup;
  /** Outros anúncios da cidade, mais caros e mais baratos que este. */
  pricier: number;
  cheaper: number;
  others: number;
  sameKind?: PriceGroup;
  sameRegion?: PriceGroup;
  bins: PriceBin[];
}

export function comparePrice(property: Property, range: PriceRange, kind: StayKind, benchmarks: Record<string, PriceBenchmark>, neighbor = false): PriceComparison | undefined {
  const b = benchmarks[keyOf(range, kind)];
  const own = range[kind] && typicalPrice(property, range, kind);
  if (!b || own === undefined) return undefined;
  const sameKind = b.byKind[kindLabel(property)];
  const sameRegion = b.byRegion[property.region];
  return {
    kind,
    own,
    city: { median: Math.round(median(b.all)), count: b.all.length },
    pricier: b.all.filter((x) => x > own).length,
    cheaper: b.all.filter((x) => x < own).length,
    // O anúncio de região vizinha não está entre os da cidade.
    others: neighbor ? b.all.length : b.all.length - 1,
    ...(sameKind ? { sameKind } : {}),
    ...(sameRegion ? { sameRegion } : {}),
    bins: priceBins(b.all, own),
  };
}

/** "18% abaixo", "18% acima" ou "igual": a distância até a referência. */
export function gapText(own: number, reference: number): string {
  const pct = Math.round(((own - reference) / reference) * 100);
  return pct === 0 ? "igual" : `${Math.abs(pct)}% ${pct < 0 ? "abaixo" : "acima"}`;
}
