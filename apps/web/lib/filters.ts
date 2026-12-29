import {
  evaluate,
  filterChoices,
  filterStateToCriteria,
  filterStateToQuery,
  type DestinationConfig,
  type DestinationFilter,
  type FilterState,
  type Property,
} from "@qe/domain";

/**
 * Filtros rápidos das listas: cada um com quantas hospedagens ficam se for marcado, contadas no servidor
 * sobre a lista inteira com os filtros já ligados (praia: só a dela, sem as outras praias). Funções puras.
 */

export interface QuickFilter {
  key: string;
  label: string;
  href: string;
  on: boolean;
  /**
   * Quantas ficam com este filtro somado aos ligados (sem sentido para um já ligado). Praia é diferente:
   * marcadas juntas, elas somam (OU), e a contagem é só a da própria praia, com os outros filtros ligados.
   */
  count?: number;
}

export interface ActiveFilter {
  key: string;
  label: string;
  /** A lista sem este filtro. */
  href: string;
}

export const filtersHref = (state: FilterState) =>
  `/hospedagens${filterStateToQuery({ tokens: [...state.tokens].sort(), walkMax: state.walkMax })}`;

function countWith(all: Property[], config: DestinationConfig, state: FilterState): number {
  const c = filterStateToCriteria(config, state);
  return c ? all.filter((p) => evaluate(p, c)).length : all.length;
}

const tokenLabel = (config: DestinationConfig, token: string) =>
  config.filters.flatMap(filterChoices).find((o) => o.slug === token)?.label ?? token;

/**
 * Tempo a pé, região (a praia mais próxima), tipo de hospedagem e os filtros das landings, nessa ordem.
 * Opção que zera a lista some (a menos que já esteja ligada).
 */
export function quickFilters(all: Property[], config: DestinationConfig, state: FilterState): QuickFilter[] {
  const walk = config.walkFilters[0];
  const walkChips: QuickFilter[] = (walk?.optionsMin ?? []).map((m) => {
    const on = state.walkMax === m;
    const next = { tokens: state.tokens, walkMax: on ? undefined : m };
    return { key: `ate-${m}`, label: `Até ${m} min a pé`, href: filtersHref(next), on, ...(on ? {} : { count: countWith(all, config, next) }) };
  });
  const choices = (kind: DestinationFilter["kind"]) => config.filters.filter((f) => f.kind === kind).flatMap(filterChoices).map((o) => o.slug);
  const regions = choices("region");
  const tokenChips: QuickFilter[] = [...new Set([...regions, ...choices("property_kind"), ...config.landings.map((l) => l.filter)])].map((t) => {
    const on = state.tokens.includes(t);
    const next = { tokens: on ? state.tokens.filter((x) => x !== t) : [...state.tokens, t], walkMax: state.walkMax };
    // Sem isto, praia sem hospedagem mostraria a contagem das outras ligadas.
    const counted = regions.includes(t) ? { ...next, tokens: [...state.tokens.filter((x) => !regions.includes(x)), t] } : next;
    return { key: t, label: tokenLabel(config, t), href: filtersHref(next), on, ...(on ? {} : { count: countWith(all, config, counted) }) };
  });
  return [...walkChips, ...tokenChips].filter((c) => c.on || (c.count ?? 0) > 0);
}

/** Filtros ligados, cada um com o link da lista sem ele. */
export function activeFilters(config: DestinationConfig, state: FilterState, walkLabel: (m: number) => string): ActiveFilter[] {
  return [
    ...(state.walkMax ? [{ key: "ate", label: walkLabel(state.walkMax), href: filtersHref({ tokens: state.tokens }) }] : []),
    ...state.tokens.map((t) => ({
      key: t,
      label: tokenLabel(config, t),
      href: filtersHref({ tokens: state.tokens.filter((x) => x !== t), walkMax: state.walkMax }),
    })),
  ];
}
