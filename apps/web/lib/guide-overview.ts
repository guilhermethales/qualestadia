import {
  applyCriteria,
  filterChoices,
  isAttributeFilter,
  lodgingType,
  defaultSort,
  effectiveMeasurement,
  hasExactLocation,
  mainAnchor,
  minutes,
  tokenToCriterion,
  type Criterion,
  type DestinationConfig,
  type LodgingType,
  type MediaAsset,
  type Property,
  type Region,
  type SlopeClass,
} from "@qe/domain";

/**
 * Números, gráficos, mapa e destaques da home do guia, calculados dos dados publicados. Funções puras,
 * iguais para todos os destinos. Só entra em conta de caminhada quem tem medição válida: hospedagem
 * sem localização exata nunca vira "longe" nem aparece como ponto no mapa (ADR-0013, ADR-0019).
 */

export interface Bar {
  label: string;
  value: number;
}

export interface RegionOverview {
  slug: string;
  name: string;
  total: number;
  measured: number;
  /** Mediana em minutos; ausente com menos de `MIN_SAMPLE` medidas. */
  medianMin?: number;
  slope?: SlopeClass;
}

export interface MapPoint {
  slug: string;
  name: string;
  lat: number;
  lng: number;
  walkMin?: number;
  /** Comparações: 0 ou 1 = o lado; 2 = nos dois. */
  group?: number;
}

export interface Pick {
  label: string;
  reason: string;
  criteria?: Criterion;
}

export interface BestPick {
  label: string;
  reason: string;
  property: Property;
}

const MIN_SAMPLE = 3;
const MIN_PICKS = 3;
export const MAX_PICKS = 4;

export function walkSeconds(p: Property, anchor: string): number | undefined {
  return effectiveMeasurement(p, { place: anchor }, "walk")?.durationS;
}

export function median(xs: number[]): number | undefined {
  if (xs.length === 0) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const BANDS = [
  { label: "Até 5 min", max: 5 },
  { label: "6 a 10 min", max: 10 },
  { label: "11 a 15 min", max: 15 },
  { label: "16 a 30 min", max: 30 },
  { label: "Mais de 30 min", max: Infinity },
];

/** Hospedagens por faixa de caminhada, com os mesmos minutos arredondados que a ficha mostra. */
export function walkBands(durations: number[]): Bar[] {
  const bars = BANDS.map((b) => ({ label: b.label, value: 0 }));
  for (const d of durations) bars[BANDS.findIndex((b) => minutes(d) <= b.max)]!.value++;
  return bars;
}

const KIND_PLURAL: Record<LodgingType, string> = {
  pousada: "Pousadas",
  hotel: "Hotéis",
  chale: "Chalés",
  hostel: "Hostels",
  casa: "Casas inteiras",
  quarto_privativo: "Quartos privativos",
};

/** Mesma regra do filtro de tipo (`lodgingType`): os números da home e da lista precisam bater. */
export function kindBars(props: Property[]): Bar[] {
  return (Object.keys(KIND_PLURAL) as LodgingType[])
    .map((k) => ({ label: KIND_PLURAL[k], value: props.filter((p) => lodgingType(p) === k).length }))
    .filter((b) => b.value > 0)
    .sort((a, b) => b.value - a.value);
}

/** Opções dos filtros de atributo (o de tipo de hospedagem tem gráfico próprio, `kindBars`). */
function filterOptions(config: DestinationConfig): { label: string; slug: string }[] {
  return config.filters.filter(isAttributeFilter).flatMap(filterChoices);
}

/** Estrutura confirmada nos dados, pelos filtros do destino. Zero some: é falta de dado, não "nenhuma tem". */
export function amenityBars(props: Property[], config: DestinationConfig): Bar[] {
  return filterOptions(config)
    .map((t) => ({ label: t.label, value: applyCriteria(props, tokenToCriterion(config, t.slug)).length }))
    .filter((b) => b.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);
}

export function regionOverview(props: Property[], regions: Region[], anchor: string | undefined): RegionOverview[] {
  return regions
    .map((r): RegionOverview => {
      const inRegion = props.filter((p) => p.region === r.slug);
      const walks = anchor
        ? inRegion.flatMap((p) => {
            const m = effectiveMeasurement(p, { place: anchor }, "walk");
            return m?.durationS === undefined ? [] : [{ durationS: m.durationS, slope: m.slopeClass }];
          })
        : [];
      const base = { slug: r.slug, name: r.name, total: inRegion.length, measured: walks.length };
      if (walks.length < MIN_SAMPLE) return base;
      return { ...base, medianMin: minutes(median(walks.map((w) => w.durationS))!), slope: mostCommon(walks.flatMap((w) => w.slope ?? [])) };
    })
    .filter((r) => r.total > 0)
    .sort((a, b) => (a.medianMin ?? Infinity) - (b.medianMin ?? Infinity));
}

function mostCommon<T>(xs: T[]): T | undefined {
  const n = new Map<T, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function mapPoints(props: Property[], anchor: string | undefined): MapPoint[] {
  return props.filter(hasExactLocation).map((p) => {
    const s = anchor ? walkSeconds(p, anchor) : undefined;
    return { slug: p.slug, name: p.name.trim(), lat: p.lat, lng: p.lng, ...(s === undefined ? {} : { walkMin: minutes(s) }) };
  });
}

/**
 * Destaques padrão, para destino sem `destaques` no home.mdx (sem âncora, a de ficha mais completa): a mais perto, a mais perto de cada landing
 * e, para completar a linha, a mais perto de cada filtro que não tem landing.
 */
export function defaultPicks(config: DestinationConfig, anchorName: string | undefined): Pick[] {
  const reason = anchorName ? "Entre as que atendem ao critério, a de menor tempo a pé medido." : "Entre as que atendem ao critério, a de ficha mais completa.";
  const used = new Set(config.landings.map((l) => l.filter));
  const tokens = [
    ...config.landings.map((l) => ({ label: l.title.replace(` em ${config.name}`, ""), slug: l.filter })),
    ...filterOptions(config).filter((o) => !used.has(o.slug)),
  ];
  const byToken = tokens.flatMap(({ label, slug }): Pick[] => {
    const criteria = tokenToCriterion(config, slug);
    return criteria ? [{ label, reason, criteria }] : [];
  });
  const nearest: Pick[] = anchorName ? [{ label: `Mais perto: ${anchorName}`, reason: "O menor tempo a pé medido pelo trajeto nas ruas." }] : [];
  return [...nearest, ...byToken];
}

/**
 * Uma hospedagem por destaque: a primeira que atende ao critério na ordem padrão do destino (tempo a
 * pé), sem repetir. Patrocínio não entra na conta. Destaque sem resultado some; com menos de 3, a seção some.
 */
export function bestPicks(props: Property[], config: DestinationConfig, picks: Pick[]): BestPick[] {
  const used = new Set<string>();
  const anchor = mainAnchor(config);
  const eligible = props.filter((p) => p.media.length > 0 && (!anchor || walkSeconds(p, anchor) !== undefined));
  const found = picks.flatMap((pick) => {
    if (used.size === MAX_PICKS) return [];
    const property = applyCriteria(eligible, pick.criteria, defaultSort(config)).find((p) => !used.has(p.id));
    if (!property) return [];
    used.add(property.id);
    return [{ label: pick.label, reason: pick.reason, property }];
  });
  return found.length >= MIN_PICKS ? found : [];
}

const POOR_COVER = /planta|certificado|logotipo|comida|banheiro|\bTV\b|mapa/i;

/** Capa do cartão: a primeira foto que mostra o lugar, de preferência na horizontal; senão, a primeira. */
export function coverPhoto(p: Property): MediaAsset | undefined {
  const good = p.media.filter((m) => !POOR_COVER.test(m.alt));
  return good.find((m) => m.width > m.height) ?? good[0] ?? p.media[0];
}
