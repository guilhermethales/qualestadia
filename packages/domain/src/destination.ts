import type { SortSpec } from "./criteria";
import type { MeasurementMode, PlaceKind, TriState } from "./types";

/** Filtro habilitado num destino (vem de data/destinos/<slug>/destino.yaml). */
export interface DestinationFilter {
  /** Chave do atributo global. */
  key: string;
  /** Token usado na URL (?f=hidro,vaga-no-local). */
  slug: string;
  label: string;
  group: string;
  /** Onde o atributo é avaliado. */
  scope: "property" | "room_type" | "location";
  kind: "toggle" | "enum_multi";
  /** Para toggle sobre atributo enum: valor exigido. */
  value?: string;
  options?: { value: string; label: string; slug: string }[];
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
   * Descrição por IA (ADR-0015): só vai ao site com `publish`, ligado depois da calibração do destino.
   * Ausente = desligada.
   */
  description?: { publish: boolean };
}

/** Âncora principal do destino: a do primeiro filtro de tempo a pé, senão a primeira âncora. */
export function mainAnchor(config: Pick<DestinationConfig, "walkFilters" | "anchors">): string | undefined {
  return config.walkFilters[0]?.anchor ?? config.anchors[0];
}

/**
 * Ordem padrão de qualquer lista (catálogo, região, landing, seleção sem `sort`): tempo a pé até a
 * âncora principal; o nome só desempata. "Por nome" só quando declarado. Patrocínio nunca muda a ordem.
 */
export function defaultSort(config: Pick<DestinationConfig, "walkFilters" | "anchors">): SortSpec {
  const anchor = mainAnchor(config);
  return anchor ? { walkTime: anchor } : "name";
}
