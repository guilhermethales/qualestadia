import { criteriaReferences, type Criterion, type SortSpec } from "./criteria";
import type { GuideScoreConfig } from "./guide-score";
import type { MeasurementMode, PlaceKind, Region, TriState } from "./types";

/** Filtro habilitado num destino (vem de data/destinos/<slug>/destino.yaml). */
export interface DestinationFilter {
  /** Chave do atributo global; `property_kind` no filtro por tipo de hospedagem e `region` no filtro por região. */
  key: string;
  /** Token usado na URL (?f=hidro,vaga-no-local). */
  slug: string;
  label: string;
  group: string;
  /** Onde o atributo é avaliado. */
  scope: "property" | "room_type" | "location";
  /**
   * `property_kind`: tipo de estadia (pousada, hotel, casa inteira, quarto privativo…), não um atributo;
   * as opções são valores de `LodgingType` (ver `lodgingType`).
   * `region`: a região da hospedagem; as opções são slugs do `geografia.yaml`.
   */
  kind: "toggle" | "enum_multi" | "property_kind" | "region";
  /** Para toggle sobre atributo enum: valor exigido. */
  value?: string;
  options?: FilterOption[];
}

export interface FilterOption {
  value: string;
  label: string;
  slug: string;
  /** Filtro por região: como o site diz onde a hospedagem fica ("Perto da vila de X"), quando não é a frase padrão. */
  text?: string;
  /** O mesmo para quem está longe, antes da distância ("Vila mais próxima: X"). Vem sempre com `text`. */
  farText?: string;
}

/** Chave do filtro por tipo de hospedagem (não é atributo do catálogo). */
export const PROPERTY_KIND_FILTER_KEY = "property_kind";

/** Chave do filtro por região (não é atributo do catálogo). */
export const REGION_FILTER_KEY = "region";

/** Filtro sobre atributo (os de tipo de hospedagem e de região não são). */
export function isAttributeFilter(f: DestinationFilter): boolean {
  return f.kind !== "property_kind" && f.kind !== "region";
}

/** Opções marcáveis de um filtro: as do enum e do tipo; o toggle é uma só. */
export function filterChoices(f: DestinationFilter): { slug: string; label: string }[] {
  return f.kind === "toggle" ? [{ slug: f.slug, label: f.label }] : (f.options ?? []).map((o) => ({ slug: o.slug, label: o.label }));
}

export interface WalkFilter {
  anchor: string;
  optionsMin: number[];
}

export interface Landing {
  slug: string;
  title: string;
  description: string;
  /** Token de filtro (um só): facetas únicas são as indexáveis. */
  filter: string;
  minResults: number;
}

export interface PlaceRule {
  key: string;
  label: string;
  placeKind: PlaceKind;
  conditions: { attribute: string; state?: TriState; value?: string }[];
  mode: MeasurementMode;
}

export interface DestinationMunicipality {
  uf: string;
  name: string;
  ibge?: number;
  /** Só o que fica a até `radiusM` do ponto entra no destino (vila de um município vizinho). */
  clip?: { lat: number; lng: number; radiusM: number };
  /**
   * Município vizinho que entra como uma região só (ADR-0003). As hospedagens dela têm a página da
   * região e a ficha, mas ficam fora das listas, dos números e da nota "em <cidade>".
   */
  region?: string;
  /** Páginas de cidade no Booking (`/city/br/<slug>`), quando não são o nome do município. */
  bookingCities?: string[];
}

export interface DestinationConfig {
  slug: string;
  name: string;
  /**
   * Coleta desligada nesta cidade (`coleta: desligada`, ADR-0046): o worker só mantém a publicação.
   * Ausente = ligada.
   */
  collectionOff?: boolean;
  /** UF + nome, como na malha municipal do IBGE. */
  municipalities: DestinationMunicipality[];
  slope: { flatMaxPct: number; gentleMaxPct: number };
  anchors: string[];
  filters: DestinationFilter[];
  walkFilters: WalkFilter[];
  landings: Landing[];
  rules: PlaceRule[];
  publishMinimum: { photos: number; channels: number; requiredAttributes: string[] };
  /**
   * Ocupações cotadas pela coleta de preço (ADR-0027), na ordem de exibição. A primeira é a do nível
   * de preço. Padrão: 2 adultos.
   */
  prices: { occupancies: { adults: number; children: number }[] };
  /**
   * Descrição por IA (ADR-0036): só vai ao site com `publish`, ligado depois da calibração do destino.
   * Ausente = desligada.
   */
  description?: { publish: boolean };
  /** Notas e comentários do Google Maps (ADR-0033); ausente = desligado. `limit`: no máximo n hospedagens. */
  googleReviews?: { limit?: number };
  /** Notícias do dia (ADR-0038); ausente = desligadas. `queries`: buscas feitas no dia de notícia; `everyDays`: distância mínima entre duas notícias, em dias. */
  news?: { queries: string[]; everyDays: number };
  /** Nota do guia (ADR-0034); ausente = desligada. */
  guideScore?: GuideScoreConfig;
}

/** Município vizinho dono da região, ou `undefined` se a região é da própria cidade. */
export function neighborMunicipality(config: Pick<DestinationConfig, "municipalities">, region: string | undefined): DestinationMunicipality | undefined {
  return region ? config.municipalities.find((m) => m.region === region) : undefined;
}

/**
 * Hospedagens que uma lista "em <cidade>" pode mostrar: todas, menos as das regiões vizinhas. Critério
 * que cita uma região vizinha pelo nome vale como escrito.
 */
export function cityStays<T extends { region: string }>(properties: T[], config: Pick<DestinationConfig, "municipalities">, criteria?: Criterion): T[] {
  const cited = criteria ? criteriaReferences(criteria).regions : [];
  if (cited.some((r) => neighborMunicipality(config, r))) return properties;
  return properties.filter((p) => !neighborMunicipality(config, p.region));
}

/** Âncora principal do destino: a do primeiro filtro de tempo a pé, senão a primeira âncora. */
export function mainAnchor(config: Pick<DestinationConfig, "walkFilters" | "anchors">): string | undefined {
  return config.walkFilters[0]?.anchor ?? config.anchors[0];
}

const REGION_KIND_ORDER: Record<Region["kind"], number> = { centro_historico: 0, bairro: 1, praia: 2, municipio: 3, arredores: 4 };

/** Ordem das regiões na versão publicada: por tipo e, dentro dele, por nome. A ordem da costa é do site (`beachLine`). */
export function comparePublishedRegions(a: Region, b: Region): number {
  return REGION_KIND_ORDER[a.kind] - REGION_KIND_ORDER[b.kind] || a.name.localeCompare(b.name, "pt-BR");
}

/**
 * Filtro por praia do destino "praia primeiro": sem ponto de referência a pé, a região de cada hospedagem é
 * a praia mais próxima, e é ela que o site mostra no lugar da caminhada. `undefined` = o destino tem
 * âncora (Tiradentes) ou não filtra por região.
 */
export function beachFilter(config: Pick<DestinationConfig, "walkFilters" | "anchors" | "filters">): DestinationFilter | undefined {
  return mainAnchor(config) ? undefined : config.filters.find((f) => f.kind === "region");
}

/**
 * Ordem padrão de qualquer lista (catálogo, região, landing, seleção sem `sort`): a do guia
 * (`{ guide }`, ver `guideOrder`): primeiro as medidas, pelo tempo a pé até a âncora principal; depois
 * as sem medição, da região mais perto para a mais longe e, dentro dela, a ficha mais completa. "Por
 * nome" só quando declarado. Destino sem âncora: a ficha mais completa primeiro (`complete`). Nota, preço e patrocínio nunca mudam a ordem (ADR-0017, ADR-0027).
 * `regions`: ordem publicada das regiões (desempate das regiões sem nenhuma hospedagem medida).
 */
export function defaultSort(
  config: Pick<DestinationConfig, "walkFilters" | "anchors">,
  regions?: readonly { slug: string }[],
): SortSpec {
  const anchor = mainAnchor(config);
  if (!anchor) return "complete";
  return regions?.length ? { guide: anchor, regions: regions.map((r) => r.slug) } : { guide: anchor };
}
