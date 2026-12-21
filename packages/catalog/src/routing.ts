import { distanceM, type Property } from "@qe/domain";

/** O que o proxy resolve antes da página: caminho antigo → caminho atual, e slugs encerrados. */
export interface CatalogRouting {
  redirects: Record<string, string>;
  closed: string[];
}

export interface ClosedProperty {
  slug: string;
  name: string;
  /** AAAA-MM-DD. */
  closedAt: string;
  /**
   * Até 5 reserváveis agora, das mais perto para as mais longe em linha reta (a distância só ordena;
   * nunca é exibida). Sem coordenada: as da mesma região.
   */
  nearby: Property[];
}

/** Vizinhas de uma encerrada: ordem por linha reta, ou mesma região quando não há coordenada. */
export function nearbyOf(bookable: Property[], from: { location?: { lat: number; lng: number } | null; regionSlug?: string | null }, n = 5): Property[] {
  if (from.location) {
    const here = from.location;
    return bookable
      .map((p) => ({ p, d: distanceM(here, { lat: p.lat, lng: p.lng }) }))
      .sort((a, b) => a.d - b.d || a.p.name.localeCompare(b.p.name, "pt-BR"))
      .slice(0, n)
      .map((x) => x.p);
  }
  const sameRegion = from.regionSlug ? bookable.filter((p) => p.region === from.regionSlug) : [];
  return (sameRegion.length ? sameRegion : bookable).slice(0, n);
}
