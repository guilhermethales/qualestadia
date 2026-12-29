import { mainAnchor, type DestinationConfig, type Place } from "@qe/domain";
import { CONTACT_EMAIL, portal, team, type GuideSite, type Site, type TeamMember } from "@qe/sites";
import { photoUrl, sharedPhoto } from "./photos";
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

/** Quem faz os guias. O `@id` é o mesmo em todos os sites; o LinkedIn diz qual pessoa é. */
export function personEntity(person: TeamMember, destination?: string) {
  const experience = destination && person.experience?.[destination];
  return {
    "@type": "Person",
    "@id": `${originOf(portal) ?? ""}/#${person.slug}`,
    name: person.name,
    jobTitle: person.role,
    url: absoluteUrl(portal, `/sobre#${person.slug}`),
    sameAs: [person.linkedin],
    ...(person.photo ? { image: absoluteUrl(portal, photoUrl(person.photo)) } : {}),
    ...(experience ? { description: experience } : {}),
  };
}

/** Para a página Sobre: quem publica, com as pessoas. */
export function publisherWithTeam(site: Site) {
  return { ...publisherEntity(site), member: team.map((p) => personEntity(p)) };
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

/** Lugar que situa a cidade: a âncora principal ou, em destino sem âncora a pé, o `lugar` do `home.mdx`. */
export function cityPlace(places: Place[], config: DestinationConfig, home: { frontmatter: { lugar?: string } } | null): Place | undefined {
  const slug = mainAnchor(config) ?? home?.frontmatter.lugar;
  return places.find((p) => p.slug === slug);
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

/** Foto com crédito, como em `cityPhoto` (`@qe/content`). */
export interface CreditedPhoto {
  arquivo: string;
  legenda?: string;
  largura: number;
  altura: number;
  credito: string;
  licenca: string;
  licenca_url?: string;
  fonte: string;
}

const PUBLIC_DOMAIN_MARK = "https://creativecommons.org/publicdomain/mark/1.0/";

/**
 * Metadados de imagem que o Google lê (autor, aviso de direitos, licença e onde licenciar), todos do crédito da foto.
 * Domínio público e CC0 não têm dono: o aviso diz a licença em vez de um nome.
 */
export function imageEntity(site: Site, photo: CreditedPhoto) {
  const publicDomain = /dom[ií]nio p[uú]blico/i.test(photo.licenca);
  const noOwner = publicDomain || /^cc0\b/i.test(photo.licenca);
  const license = photo.licenca_url ?? (publicDomain ? PUBLIC_DOMAIN_MARK : undefined);
  const { url, width, height } = sharedPhoto(photo);
  return {
    "@type": "ImageObject",
    contentUrl: absoluteUrl(site, url),
    width,
    height,
    ...(photo.legenda ? { caption: photo.legenda } : {}),
    creator: { "@type": "Person", name: photo.credito },
    creditText: photo.credito,
    copyrightNotice: noOwner ? photo.licenca : photo.credito,
    ...(license ? { license } : {}),
    acquireLicensePage: photo.fonte,
  };
}

/** `entrada` da ficha começa com Gratuita, Paga ou Em parte paga. "Em parte" não é uma resposta: fica de fora. */
export function freeAccess(entrada: string): boolean | undefined {
  if (entrada.startsWith("Gratuita")) return true;
  return entrada.startsWith("Paga") ? false : undefined;
}
