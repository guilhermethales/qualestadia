import type { SortSpec } from "./criteria";
import type { GuideScoreConfig } from "./guide-score";
import type { MeasurementMode, PlaceKind, TriState } from "./types";

/** Filtro habilitado num destino (vem de data/destinos/<slug>/destino.yaml). */
export interface DestinationFilter {
  /** Chave do atributo global; `property_kind` no filtro por tipo de hospedagem. */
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
   */
  kind: "toggle" | "enum_multi" | "property_kind";
  /** Para toggle sobre atributo enum: valor exigido. */
  value?: string;
  options?: { value: string; label: string; slug: string }[];
}

/** Chave do filtro por tipo de hospedagem (não é atributo do catálogo). */
export const PROPERTY_KIND_FILTER_KEY = "property_kind";

/** Filtro sobre atributo (os de tipo de hospedagem não são). */
export function isAttributeFilter(f: DestinationFilter): boolean {
  return f.kind !== "property_kind";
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

export interface DestinationConfig {
  slug: string;
  name: string;
  /** Filtro do Cadastur: UF + nome (o arquivo não traz código IBGE). */
  municipalities: { uf: string; name: string; ibge?: number }[];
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
  /** Notícias do dia (ADR-0038); ausente = desligadas. `queries`: buscas feitas todo dia. */
  news?: { queries: string[] };
  /** Nota do guia (ADR-0034); ausente = desligada. */
  guideScore?: GuideScoreConfig;
}

/** Âncora principal do destino: a do primeiro filtro de tempo a pé, senão a primeira âncora. */
export function mainAnchor(config: Pick<DestinationConfig, "walkFilters" | "anchors">): string | undefined {
  return config.walkFilters[0]?.anchor ?? config.anchors[0];
}

/**
 * Ordem padrão de qualquer lista (catálogo, região, landing, seleção sem `sort`): a do guia
 * (`{ guide }`, ver `guideOrder`): primeiro as medidas, pelo tempo a pé até a âncora principal; depois
 * as sem medição, da região mais perto para a mais longe e, dentro dela, a ficha mais completa. "Por
 * nome" só quando declarado. Nota, preço e patrocínio nunca mudam a ordem (ADR-0017, ADR-0027).
 * `regions`: ordem publicada das regiões (desempate das regiões sem nenhuma hospedagem medida).
 */
export function defaultSort(
  config: Pick<DestinationConfig, "walkFilters" | "anchors">,
  regions?: readonly { slug: string }[],
): SortSpec {
  const anchor = mainAnchor(config);
  if (!anchor) return "name";
  return regions?.length ? { guide: anchor, regions: regions.map((r) => r.slug) } : { guide: anchor };
}
