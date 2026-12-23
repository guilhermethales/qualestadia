import { CONTACT_EMAIL, portal, type GuideSite, type Site } from "@qe/sites";
import { absoluteUrl, originOf } from "./site";

/** Entidades do schema.org repetidas entre páginas. O mesmo `@id` em todas diz ao robô que é a mesma coisa. */

export interface CityPlace {
  lat: number;
  lng: number;
}

/** Quem publica: um só para o portal e todos os guias. A página do método é a do site atual. */
export function publisherEntity(site: Site) {
  return {
    "@type": "Organization",
    "@id": `${originOf(portal) ?? ""}/#organizacao`,
    name: portal.name,
    url: absoluteUrl(portal, "/"),
    email: CONTACT_EMAIL,
    publishingPrinciples: absoluteUrl(site, site.kind === "guide" ? "/como-medimos" : "/sobre"),
  };
}

export function websiteEntity(site: Site) {
  return {
    "@type": "WebSite",
    "@id": absoluteUrl(site, "/#site"),
    name: site.name,
    url: absoluteUrl(site, "/"),
    inLanguage: "pt-BR",
    publisher: { "@id": publisherEntity(site)["@id"] },
  };
}

/** A cidade do guia. `sameAs` (Wikidata, Wikipédia) vem do `mesmo_que` do `home.mdx`. */
export function cityEntity(site: GuideSite, name: string, sameAs: string[] = [], at?: CityPlace) {
  return {
    "@type": "TouristDestination",
    "@id": absoluteUrl(site, "/#destino"),
    name,
    url: absoluteUrl(site, "/"),
    ...(sameAs.length > 0 ? { sameAs } : {}),
    ...(at ? { geo: { "@type": "GeoCoordinates", latitude: at.lat, longitude: at.lng } } : {}),
  };
}

/** `entrada` da ficha começa com Gratuita, Paga ou Em parte paga. "Em parte" não é uma resposta: fica de fora. */
export function freeAccess(entrada: string): boolean | undefined {
  if (entrada.startsWith("Gratuita")) return true;
  return entrada.startsWith("Paga") ? false : undefined;
}
