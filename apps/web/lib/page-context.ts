/**
 * Contexto de página dos eventos do PostHog (§5.5, ADR-0042). Sai do endereço público, num lugar só:
 * o `$pageview` automático leva os mesmos `page_type` e `page_slug` dos eventos das páginas.
 */

export type PageContext = { page_type: string; page_slug?: string };

/** Página própria da seção (`/ranking`) e, quando existe, a de cada item dela (`/guia/<slug>`). */
const SECTIONS: Record<string, { index?: string; item?: string }> = {
  hospedagens: { index: "catalog", item: "facet" },
  hospedagem: { item: "property" },
  "perto-de": { item: "poi" },
  regioes: { item: "region" },
  selecoes: { index: "collections", item: "collection" },
  comparacoes: { index: "comparisons", item: "comparison" },
  ranking: { index: "ranking" },
  "o-que-fazer": { index: "tours", item: "tour" },
  "quando-ir": { index: "season" },
  "como-chegar": { index: "arrival" },
  guia: { item: "article" },
  noticias: { index: "news", item: "news_article" },
  quiz: { index: "quiz", item: "quiz_trip" },
  destinos: { item: "destination" },
  "outros-destinos": { index: "destinations" },
  busca: { index: "search" },
  "como-medimos": { index: "methodology" },
  sobre: { index: "about" },
};

/** Listas dentro de "O que fazer": não são um passeio. */
const TOUR_LISTS = new Set(["passeios", "trilhas", "eventos"]);

export function pageContext(pathname: string): PageContext {
  const [section, slug, child, ...rest] = pathname.split("/").filter(Boolean);
  if (!section) return { page_type: "home" };
  if (section === "o-que-fazer" && slug === "roteiros" && !rest.length)
    return child ? { page_type: "itinerary", page_slug: child } : { page_type: "itineraries" };
  const types = Object.hasOwn(SECTIONS, section) ? SECTIONS[section]! : {};
  if (child) return { page_type: "other" };
  if (!slug) return { page_type: types.index ?? "other" };
  if (section === "o-que-fazer" && TOUR_LISTS.has(slug)) return { page_type: "tours", page_slug: slug };
  return types.item ? { page_type: types.item, page_slug: slug } : { page_type: "other" };
}

type Properties = Record<string, unknown>;

/**
 * Completa cada evento com o contexto da página (o que o evento já traz vale mais) e guarda o caminho
 * anterior, para a ficha dizer de que página a pessoa veio (`from_list_*`). `referrer` cobre a ficha
 * aberta em outra aba: só conta se for do próprio site.
 */
export function createPageEnricher(origin: string, referrer: string) {
  let current: string | undefined;
  let previous = sameSitePath(origin, referrer);
  return function enrich(event: string, pathname: string, props: Properties): Properties {
    if (current !== undefined && current !== pathname) previous = current;
    current = pathname;
    const out: Properties = { ...pageContext(pathname), ...props };
    if (event === "property_viewed" && previous !== undefined) {
      const from = pageContext(previous);
      out.from_list_type = from.page_type;
      out.from_list_slug = from.page_slug ?? null;
    }
    return out;
  };
}

function sameSitePath(origin: string, referrer: string): string | undefined {
  try {
    const url = new URL(referrer);
    return url.origin === origin ? url.pathname : undefined;
  } catch {
    return undefined;
  }
}
