import type { DestinationConfig } from "./destination";
import { isPriceSampleCurrent, priceRanges } from "./prices";
import type { AttributeValue, BookingChannel, BookingLink, GoogleReviews, HouseRules, ListingAmenities, ListingRating, ListingRules, Property } from "./types";

/* ------------------------------------------------------------------ */
/* Portão de publicação por hospedagem (ADR-0019)                      */
/* ------------------------------------------------------------------ */

export type GateFailure =
  | { reason: "location_unknown" }
  | { reason: "few_channels"; have: number; need: number }
  | { reason: "few_photos"; have: number; need: number }
  | { reason: "required_attribute_unknown"; attribute: string };

export function publishGate(property: Property, config: DestinationConfig): GateFailure[] {
  const out: GateFailure[] = [];
  // `approx` (só no Airbnb) publica, sem tempo a pé; conflito de localização fica no pipeline (ADR-0019).
  if (property.locationPrecision === "unknown") out.push({ reason: "location_unknown" });
  const channels = property.links.filter((l) => isOutboundAllowed(l, property.isDemo)).length;
  if (channels < config.publishMinimum.channels)
    out.push({ reason: "few_channels", have: channels, need: config.publishMinimum.channels });
  const photos = property.media.length;
  if (photos < config.publishMinimum.photos)
    out.push({ reason: "few_photos", have: photos, need: config.publishMinimum.photos });
  for (const key of config.publishMinimum.requiredAttributes) {
    const v = property.attributes[key];
    if (!v || v.state === "unknown") out.push({ reason: "required_attribute_unknown", attribute: key });
  }
  return out;
}

/**
 * Portão por lista (§4.7): seleção, faceta, ponto-âncora ou região com menos resultados que o
 * mínimo sai como `noindex`, fica fora do sitemap e é registrada na publicação. Seleções e facetas
 * declaram o próprio mínimo; pontos-âncora e regiões usam este.
 */
export const DEFAULT_MIN_RESULTS = 3;

/* ------------------------------------------------------------------ */
/* Exibição de atributo de quarto: "só no quarto Luxo" exige que todas  */
/* as outras categorias tenham estado conhecido `no`.                  */
/* ------------------------------------------------------------------ */

export interface RoomAttributeSummary {
  roomsWith: string[];
  /** Todas as demais categorias são `no` (estado conhecido). */
  exclusive: boolean;
  /** Alguma categoria tem estado desconhecido. */
  hasUnknown: boolean;
}

export function summarizeRoomAttribute(property: Property, key: string): RoomAttributeSummary {
  const roomsWith = property.rooms.filter((r) => r.attributes[key]?.state === "yes").map((r) => r.name);
  const others = property.rooms.filter((r) => r.attributes[key]?.state !== "yes");
  const hasUnknown = others.some((r) => {
    const s = r.attributes[key]?.state;
    return s === undefined || s === "unknown";
  });
  return { roomsWith, exclusive: roomsWith.length > 0 && !hasUnknown, hasUnknown };
}

export function describeRoomAttribute(property: Property, key: string, label: string): string | undefined {
  const s = summarizeRoomAttribute(property, key);
  if (s.roomsWith.length === 0) return undefined;
  if (s.roomsWith.length === property.rooms.length) return `${label} em todos os quartos`;
  const list = joinPt(s.roomsWith);
  const noun = s.roomsWith.length === 1 ? "no quarto" : "nos quartos";
  return s.exclusive ? `${label} só ${noun} ${list}` : `${label} ${noun} ${list}`;
}

export function joinPt(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`;
}

/* ------------------------------------------------------------------ */
/* Canais de saída (ADR-0017, ADR-0028)                                */
/* ------------------------------------------------------------------ */

/**
 * Canais exibidos e aceitos em /ir/. No lançamento: só Booking e Airbnb.
 * Site oficial e motor de reservas podem ser cadastrados (ficam guardados), mas só aparecem
 * quando entrarem aqui — mudança registrada em ADR.
 */
export const ENABLED_CHANNELS: ReadonlySet<BookingChannel> = new Set<BookingChannel>(["booking", "airbnb"]);

/**
 * Domínios aceitos por canal (ADR-0028): um link rotulado como Booking ou Airbnb só pode levar
 * ao Booking ou ao Airbnb. Vale o domínio e os subdomínios dele. Site oficial e motor de reservas
 * aceitam qualquer domínio (estão desligados). Domínio novo do Airbnb entra nesta lista.
 */
export const CHANNEL_DOMAINS: Partial<Record<BookingChannel, readonly string[]>> = {
  booking: ["booking.com"],
  airbnb: [
    "airbnb.com",
    "airbnb.com.br",
    "airbnb.pt",
    "airbnb.com.ar",
    "airbnb.cl",
    "airbnb.mx",
    "airbnb.co.uk",
    "airbnb.es",
    "airbnb.fr",
    "airbnb.de",
    "airbnb.it",
    "airbnb.ca",
    "airbnb.com.au",
  ],
};

/** Domínio reservado (RFC 2606) dos links fictícios do demo; nunca vale para dado real. */
const DEMO_DOMAIN = "example.com";

const inDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/**
 * Por que a URL não serve para o canal, ou `null` se serve: precisa ser HTTPS e, em Booking e
 * Airbnb, de um domínio do canal. `demo`: aceita também `example.com` (só dados fictícios).
 */
export function channelUrlProblem(channel: BookingChannel, url: string, opts: { demo?: boolean } = {}): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "URL inválida";
  }
  if (u.protocol !== "https:") return "a URL precisa ser https";
  const host = u.hostname.toLowerCase();
  if (opts.demo && inDomain(host, DEMO_DOMAIN)) return null;
  const domains = CHANNEL_DOMAINS[channel];
  if (domains && !domains.some((d) => inDomain(host, d)))
    return `${host} não é domínio do canal ${channel} (aceitos: ${domains.join(", ")})`;
  return null;
}

const CHANNEL_ORDER: BookingChannel[] = ["booking", "airbnb", "booking_engine", "official_site"];

export const CHANNEL_LABEL: Record<BookingChannel, string> = {
  booking: "Ver no Booking",
  airbnb: "Ver no Airbnb",
  booking_engine: "Reservar direto com a pousada",
  official_site: "Site oficial da pousada",
};

/**
 * Um link só vale se a última verificação bem-sucedida tiver até 14 dias (ADR-0017).
 * A verificação é automática e semanal; a folga cobre uma rodada perdida.
 */
export const LINK_MAX_AGE_DAYS = 14;

const DAY_MS = 86_400_000;

/** Verificação dentro da janela de validade, na data `asOf`. */
export function isLinkCurrent(link: BookingLink, asOf: Date): boolean {
  return isVerificationCurrent(link.verifiedAt, asOf);
}

/**
 * Data de verificação (`AAAA-MM-DD`) dentro da janela de LINK_MAX_AGE_DAYS, na data `asOf`.
 * Também usada pela coleta para decidir se um anúncio conta como ativo.
 */
export function isVerificationCurrent(verifiedAt: string | undefined, asOf: Date, maxAgeDays = LINK_MAX_AGE_DAYS): boolean {
  const verified = Date.parse(`${verifiedAt}T00:00:00Z`);
  if (Number.isNaN(verified)) return false;
  // Conta em dias de calendário (UTC): verificado dia 4 vale até o fim do dia 18.
  const today = Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
  return today - verified <= maxAgeDays * DAY_MS;
}

/** Nota só aparece com pelo menos este número de avaliações (ADR-0017). */
export const RATING_MIN_REVIEWS = 5;

/** Nota exibível: avaliações suficientes e leitura do anúncio dentro da validade dos links. */
export function isRatingShown(rating: ListingRating, asOf: Date): boolean {
  return rating.reviewCount >= RATING_MIN_REVIEWS && isVerificationCurrent(rating.observedAt, asOf);
}

/** O Google Maps é relido a cada 15 dias; a folga cobre uma rodada perdida (ADR-0033). */
export const GOOGLE_MAX_AGE_DAYS = 35;

/** Dados do Google exibíveis: avaliações suficientes e leitura dentro da validade própria. */
export function isGoogleShown(google: Pick<GoogleReviews, "reviewCount" | "observedAt">, asOf: Date): boolean {
  return google.reviewCount >= RATING_MIN_REVIEWS && isVerificationCurrent(google.observedAt, asOf, GOOGLE_MAX_AGE_DAYS);
}

/** Lista de comodidades exibível: tem itens e a leitura do anúncio está dentro da validade dos links. */
export function isListingAmenitiesShown(list: ListingAmenities, asOf: Date): boolean {
  return list.groups.some((g) => g.items.length > 0) && isVerificationCurrent(list.observedAt, asOf);
}

/** Campos de regra da casa (sem o link, o canal e a data). */
const HOUSE_RULE_KEYS: (keyof HouseRules)[] = ["checkIn", "checkOut", "children", "cribs", "extraBeds", "pets", "parties", "smoking", "checkInMinAge", "quietHours"];

/** O anúncio informa ao menos uma regra da casa. */
export function hasHouseRules(rules: HouseRules | null | undefined): boolean {
  return !!rules && HOUSE_RULE_KEYS.some((k) => rules[k] !== undefined);
}

/** Regras da casa exibíveis: ao menos uma regra e a leitura do anúncio dentro da validade dos links. */
export function isListingRulesShown(rules: ListingRules, asOf: Date): boolean {
  return hasHouseRules(rules) && isVerificationCurrent(rules.observedAt, asOf);
}

/**
 * Aplica as validades do que vem dos anúncios, na data `asOf`:
 * - links `ok` fora da janela de validade viram `expired`;
 * - notas, listas de comodidades, regras da casa e amostras de preço só ficam se o link delas continua `ok` e se elas
 *   mesmas estão na validade;
 * - os dados do Google só ficam dentro da validade deles;
 * - o nível de preço só fica se o anúncio ainda tem faixa de fim de semana na ocupação dele.
 * Aplicado pelo leitor do catálogo ao montar o formato publicado; o resto do sistema só olha `status`.
 * Sem nada vencido, devolve o mesmo objeto.
 */
export function withCurrentListingData(property: Property, asOf: Date): Property {
  const linksStale = property.links.some((l) => l.status === "ok" && !isLinkCurrent(l, asOf));
  const links = linksStale
    ? property.links.map((l) => (l.status === "ok" && !isLinkCurrent(l, asOf) ? { ...l, status: "expired" as const } : l))
    : property.links;
  const live = new Set(links.filter((l) => l.status === "ok").map((l) => l.id));
  const ratings = property.ratings?.filter((r) => live.has(r.linkId) && isRatingShown(r, asOf));
  const amenityLists = property.listingAmenities?.filter((a) => live.has(a.linkId) && isListingAmenitiesShown(a, asOf));
  const ruleLists = property.listingRules?.filter((r) => live.has(r.linkId) && isListingRulesShown(r, asOf));
  const samples = property.priceSamples?.filter((s) => live.has(s.linkId) && isPriceSampleCurrent(s, asOf));
  const ratingsStale = ratings !== undefined && ratings.length !== property.ratings!.length;
  const amenitiesStale = amenityLists !== undefined && amenityLists.length !== property.listingAmenities!.length;
  const rulesStale = ruleLists !== undefined && ruleLists.length !== property.listingRules!.length;
  const samplesStale = samples !== undefined && samples.length !== property.priceSamples!.length;
  let levels = property.priceLevels;
  if (levels && (samplesStale || linksStale)) {
    const withWeekend = priceRanges({ links, priceSamples: samples }).filter((r) => r.weekend);
    levels = levels.filter((l) => withWeekend.some((r) => r.linkId === l.linkId && r.adults === l.adults && r.children === l.children));
  }
  const levelsStale = levels !== property.priceLevels && levels!.length !== property.priceLevels!.length;
  const googleStale = property.google !== undefined && !isGoogleShown(property.google, asOf);
  if (!linksStale && !ratingsStale && !amenitiesStale && !rulesStale && !samplesStale && !levelsStale && !googleStale) return property;
  const out: Property = { ...property, links };
  if (googleStale) delete out.google;
  if (ratingsStale) {
    if (ratings!.length) out.ratings = ratings;
    else delete out.ratings;
  }
  if (amenitiesStale) {
    if (amenityLists!.length) out.listingAmenities = amenityLists;
    else delete out.listingAmenities;
  }
  if (rulesStale) {
    if (ruleLists!.length) out.listingRules = ruleLists;
    else delete out.listingRules;
  }
  if (samplesStale) {
    if (samples!.length) out.priceSamples = samples;
    else delete out.priceSamples;
  }
  if (levelsStale) {
    if (levels!.length) out.priceLevels = levels;
    else delete out.priceLevels;
  }
  return out;
}

/**
 * Data de referência para avaliar validades num catálogo.
 * Dados fictícios são uma foto fixa: usam a data em que foram gerados, para o demo não "vencer" sozinho.
 * Dados reais usam o relógio atual.
 */
export function catalogAsOf(catalog: { isDemo: boolean; generatedAt: string }, now: Date = new Date()): Date {
  return catalog.isDemo ? new Date(`${catalog.generatedAt}T12:00:00Z`) : now;
}

/**
 * Link que pode ser exibido e seguido: verificado, dentro da validade, de canal habilitado e com
 * URL do domínio do canal. `isDemo` vem da hospedagem: só o demo aceita `example.com`.
 */
export function isOutboundAllowed(link: BookingLink, isDemo = false): boolean {
  return (
    link.status === "ok" && ENABLED_CHANNELS.has(link.channel) && channelUrlProblem(link.channel, link.url, { demo: isDemo }) === null
  );
}

/**
 * Hospedagem publicada com ao menos um link que pode ser seguido agora (geral ou de quarto).
 * Sem nenhum (coleta falhou, anúncio pausado, link vencido): a ficha continua no ar, sem botão e com
 * `noindex`, e sai das listas até o link voltar (ADR-0020).
 */
export function isBookable(property: Property): boolean {
  return property.links.some((l) => isOutboundAllowed(l, property.isDemo));
}

/**
 * Todos os links que podem ser seguidos são do Airbnb (e há pelo menos um).
 * É o que sustenta dizer na ficha que a hospedagem "só está no Airbnb": a precisão `approx`
 * sozinha não basta, porque um anúncio do Booking sem pino também pode deixá-la aproximada.
 */
export function isAirbnbOnly(property: Property): boolean {
  const channels = property.links.filter((l) => isOutboundAllowed(l, property.isDemo)).map((l) => l.channel);
  return channels.length > 0 && channels.every((c) => c === "airbnb");
}

/** Botões principais: anúncios da hospedagem toda; os de um quarto ou de uma casa ficam fora (ver roomChannels). */
export function orderedChannels(property: Property): BookingLink[] {
  return property.links
    .filter((l) => isOutboundAllowed(l, property.isDemo) && !isPartialListing(l))
    .sort((a, b) => CHANNEL_ORDER.indexOf(a.channel) - CHANNEL_ORDER.indexOf(b.channel));
}

/** Anúncio de uma parte da hospedagem (um quarto, ou uma casa entre várias): o que ele diz não vale para as outras. */
export function isPartialListing(link: Pick<BookingLink, "roomType" | "unit">): boolean {
  return !!link.roomType || !!link.unit;
}

/** Links de uma parte da hospedagem: as casas pela ordem do rótulo ("Casa 2" antes de "Casa 10"), depois os quartos. */
export function roomChannels(property: Property): BookingLink[] {
  return property.links
    .filter((l) => isOutboundAllowed(l, property.isDemo) && isPartialListing(l))
    .sort((a, b) => Number(!a.unit) - Number(!b.unit) || (a.unit ?? "").localeCompare(b.unit ?? "", "pt-BR", { numeric: true }));
}

export function isKnown(v: AttributeValue | undefined): boolean {
  return !!v && v.state !== "unknown";
}
