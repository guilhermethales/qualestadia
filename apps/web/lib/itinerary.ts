import type { Place } from "@qe/domain";
import type { GuideSite } from "@qe/sites";
import { plural } from "./format";
import { absoluteUrl } from "./site";

export interface ItineraryDay {
  titulo: string;
  como_andar?: string;
  periodos: { quando: "manha" | "tarde" | "noite"; texto: string; passeios: string[] }[];
  plano_b?: { se: string; texto: string };
}

/** Passeio, no que o roteiro precisa: nome, link e o ponto no mapa. */
export interface ItineraryTour {
  slug: string;
  nome: string;
  lugar?: string;
}

export const daysLabel = (n: number) => plural(n, "dia", "dias");

/** Lugares do roteiro no mapa, na ordem em que aparecem. Lugar repetido fica no primeiro dia. */
export function itinerarySpots(days: ItineraryDay[], tours: ItineraryTour[], places: Place[]) {
  const seen = new Set<string>();
  return days.flatMap((d, i) =>
    d.periodos.flatMap((p) => p.passeios).flatMap((slug) => {
      const tour = tours.find((t) => t.slug === slug);
      const place = places.find((x) => x.slug === tour?.lugar);
      if (!tour || !place || seen.has(place.slug)) return [];
      seen.add(place.slug);
      return [{ name: days.length > 1 ? `Dia ${i + 1}: ${tour.nome}` : tour.nome, kind: place.kind, lat: place.lat, lng: place.lng, href: `/o-que-fazer/${tour.slug}` }];
    }),
  );
}

/** Roteiro para os robôs: viagem (TouristTrip) com os passeios na ordem dos dias. */
export function tripEntity(site: GuideSite, path: string, it: { title: string; description: string; para_quem: string; roteiro: ItineraryDay[] }, tours: ItineraryTour[]) {
  const slugs = [...new Set(it.roteiro.flatMap((d) => d.periodos.flatMap((p) => p.passeios)))];
  const stops = slugs.flatMap((s) => tours.find((t) => t.slug === s) ?? []);
  return {
    "@type": "TouristTrip",
    name: it.title,
    description: it.description,
    url: absoluteUrl(site, path),
    touristType: it.para_quem,
    itinerary: {
      "@type": "ItemList",
      numberOfItems: stops.length,
      itemListElement: stops.map((t, i) => ({ "@type": "ListItem", position: i + 1, item: { "@type": "TouristAttraction", name: t.nome, url: absoluteUrl(site, `/o-que-fazer/${t.slug}`) } })),
    },
  };
}
