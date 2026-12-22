/**
 * Formato PUBLICADO do catálogo (o que o site lê).
 * É o mesmo formato que o JSON fictício usa hoje (F0) e que as views `pub.*` vão expor na F1.
 * Ver docs/arquitetura.md §3 e ADR-0026.
 */

/** Estados explícitos de qualquer atributo. Ausência equivale a `unknown`. */
export type TriState = "yes" | "no" | "unknown" | "not_applicable";

export type AttributeScope = "property" | "room_type" | "location" | "service" | "place";
export type ValueType = "boolean" | "enum" | "number";

export interface AttributeDefinition {
  key: string;
  scope: AttributeScope;
  valueType: ValueType;
  label: string;
  unit?: "m" | "s" | "pct" | "count";
  enumValues?: { value: string; label: string }[];
  /** Fato sem evidência não entra (validado na curadoria; no demo é informativo). */
  evidenceRequired: boolean;
  reverifyMonths: number;
}

export interface AttributeValue {
  state: TriState;
  /** Para `enum` e `number` quando `state = yes`. */
  value?: string | number;
  /** Descrição curta e pública da evidência ("confirmado pela pousada em 04/12"). */
  evidence?: string;
  verifiedAt?: string; // ISO date
}

export type AttributeMap = Record<string, AttributeValue>;

export type PlaceKind =
  | "praca"
  | "igreja"
  | "estacao"
  | "chafariz"
  | "cais"
  | "praia"
  | "embarque"
  | "supermercado"
  | "mirante"
  | "outro";

export interface Place {
  slug: string;
  name: string;
  kind: PlaceKind;
  lat: number;
  lng: number;
  /** `approx` = coordenada a confirmar; nunca usar para medir rota exibida. */
  precision: "exact" | "approx";
  osmRef?: string;
  isAnchor: boolean;
  /** Artigo do nome, para escrever "do Largo", "da Matriz", "até a Estação". Ausente = sem artigo ("de Tiradentes"). */
  article?: "o" | "a" | "os" | "as";
  description?: string;
  attributes: AttributeMap;
  /** Valor típico por mês — exibido como "costuma". */
  seasonality?: { attribute: string; months: number[]; value: string; note?: string }[];
  /** Observação datada — exibida só dentro da validade, sempre com a data. */
  observations?: {
    attribute: string;
    value: string;
    observedAt: string;
    validUntil: string;
    source: string;
  }[];
}

export interface Region {
  slug: string;
  name: string;
  kind: "centro_historico" | "bairro" | "arredores" | "praia" | "municipio";
  description?: string;
}

export type MeasurementMode = "walk" | "drive" | "boat";
export type MeasurementMethod = "straight_line" | "route_osm" | "manual";
export type SlopeClass = "flat" | "gentle" | "steep";
/** Sem medição = sem registro. "Desconhecido" nunca é gravado como medição (ADR-0013). */
export type MeasurementState = "yes" | "not_applicable";

export interface Measurement {
  /** Ponto fixo (âncora) OU regra "mais próximo elegível" resolvida para um lugar. */
  target: { place: string; rule?: string };
  mode: MeasurementMode;
  method: MeasurementMethod;
  state: MeasurementState;
  distanceM?: number;
  durationS?: number;
  ascentM?: number;
  descentM?: number;
  maxGradePct?: number;
  slopeClass?: SlopeClass;
  computedAt: string;
  note?: string;
}

export interface RoomType {
  slug: string;
  name: string;
  /** Ausente quando a fonte não informa (anúncio sem ocupação). */
  capacityAdults?: number;
  beds?: string;
  access?: string;
  attributes: AttributeMap;
}

export type BookingChannel =
  | "booking"
  | "airbnb"
  | "official_site"
  | "booking_engine";

/**
 * Página de onde saiu o clique de reserva (`page_type` do `/ir/`, §5.5). `closed`: página 410 de uma
 * hospedagem encerrada, com as publicadas mais próximas. `unknown`: o `/ir/` foi aberto sem `?p=`
 * válido (link copiado, por exemplo); o clique vale do mesmo jeito.
 */
export const PAGE_TYPES = ["property", "catalog", "facet", "poi", "collection", "region", "closed", "unknown"] as const;
export type PageType = (typeof PAGE_TYPES)[number];

export interface BookingLink {
  /** ID interno imutável (uuid, ADR-0029), usado em /ir/{id}. */
  id: string;
  channel: BookingChannel;
  url: string;
  /** Link específico de uma categoria (ex.: anúncio do Airbnb por quarto). */
  roomType?: string;
  /** Data da última verificação bem-sucedida (ISO). */
  verifiedAt: string;
  /** `expired` é calculado na leitura: `ok` com verificação fora da validade (ver withCurrentListingData). */
  status: "ok" | "broken" | "unknown" | "expired";
  /** Acrescentar utm_* ao sair (só sites oficiais que aceitam). */
  utm?: boolean;
}

export interface MediaAsset {
  src: string;
  alt: string;
  width: number;
  height: number;
  /**
   * `licensed_ota`: licença da OTA por contrato (Demand API). `ota_listing`: foto do anúncio lida pela
   * coleta, sem licença; risco aceito no ADR-0017, retirável por origem (ADR-0009).
   */
  license: "demo" | "owner_granted" | "own" | "licensed_ota" | "ota_listing" | "cc";
  credit?: string;
  roomType?: string;
}

export interface ServiceOffering {
  service: string; // attribute key com scope = service
  providedBy: "property" | "third_party";
  providerName?: string;
  place?: string;
  included: TriState;
}

/** Canais de onde vêm notas e cotações: só os anúncios lidos pela coleta (ADR-0017, ADR-0027). */
export type ListingChannel = Extract<BookingChannel, "booking" | "airbnb">;

/**
 * Nota de um anúncio publicado (ADR-0017), na escala da fonte: Booking de 0 a 10, Airbnb de 0 a 5.
 * Cada anúncio tem a sua; as notas nunca se juntam numa só. Só é publicada com `reviewCount` no
 * mínimo e com leitura do anúncio dentro da validade dos links (ver `isRatingShown`).
 */
export interface ListingRating {
  /** Link publicado do anúncio (`BookingLink.id`): a nota sai do site junto com ele. */
  linkId: string;
  channel: ListingChannel;
  score: number;
  scale: 5 | 10;
  reviewCount: number;
  /** Notas por tema, quando a fonte informa (Booking: limpeza, localização…). */
  subscores?: { key: string; label: string; score: number }[];
  /** Data da leitura do anúncio que trouxe a nota (AAAA-MM-DD). */
  observedAt: string;
}

/**
 * Cotação de preço para datas e ocupação definidas, lida na busca com datas da coleta (ADR-0027).
 * Nunca é "o preço da hospedagem": sempre aparece com as datas, a ocupação, a fonte e a hora da coleta.
 */
export interface PriceQuote {
  /** Link publicado do anúncio cotado (`BookingLink.id`). */
  linkId: string;
  channel: ListingChannel;
  /** Datas da estadia (AAAA-MM-DD). */
  checkin: string;
  checkout: string;
  adults: number;
  children?: number;
  /** Categoria de quarto cotada; ausente = unidade inteira ou a mais barata do anúncio. */
  roomType?: string;
  /** Em centavos. `amountMax` só quando a fonte dá uma faixa. */
  amountMin: number;
  amountMax?: number;
  per: "total" | "night";
  currency: "BRL";
  taxesIncluded: "yes" | "no" | "unknown";
  /** Instantes ISO com fuso: a ficha mostra a hora da coleta; a cotação some depois de `validUntil`. */
  collectedAt: string;
  validUntil: string;
}

/**
 * Descrição da ficha escrita por IA no guia de escrita do projeto e aprovada na conferência
 * automática (ADR-0015). Só é publicada quando a hospedagem não tem `summary` da curadoria.
 */
export interface GeneratedDescription {
  /** Parágrafos separados por linha em branco. Sem preço, nota, tempo a pé nem comodidade não confirmada. */
  text: string;
  generatedAt: string;
}

export type PropertyKind = "pousada" | "hotel" | "chale" | "hostel" | "casa";

export type LocationPrecision = "entrance" | "rooftop" | "listing" | "approx" | "unknown";

export interface Property {
  /** ID interno imutável (uuid, ADR-0029). Analytics, `/ir/` e vínculos usam o id; o slug é só URL. */
  id: string;
  slug: string;
  name: string;
  kind: PropertyKind;
  region: string;
  status: "draft" | "published" | "hidden";
  isDemo: boolean;
  lat: number;
  lng: number;
  /**
   * ADR-0019: `entrance`/`rooftop` = curadoria; `listing` = pino do anúncio do Booking;
   * `approx` = só coordenada aproximada, em geral porque só há anúncio no Airbnb (publica com a região,
   * sem tempo a pé; a ficha só diz "só está no Airbnb" quando os links confirmam, ver `isAirbnbOnly`);
   * `unknown` = não publica.
   */
  locationPrecision: LocationPrecision;
  /** Texto editorial da curadoria (`resumo` no YAML). Quando existe, vence a descrição gerada. */
  summary?: string;
  /** Descrição escrita por IA e conferida (ADR-0015); ausente quando há `summary` ou quando reprovou. */
  description?: GeneratedDescription;
  editorialNote?: string;
  highlights: { label: string; detail?: string }[];
  attributes: AttributeMap;
  rooms: RoomType[];
  services: ServiceOffering[];
  measurements: Measurement[];
  links: BookingLink[];
  media: MediaAsset[];
  /** Notas dos anúncios publicados, uma por anúncio (ADR-0017). Ausente = nenhuma nota publicável. */
  ratings?: ListingRating[];
  /** Cotações válidas dos anúncios publicados (ADR-0027). Ausente = sem preço: só o CTA. */
  priceQuotes?: PriceQuote[];
  /** Slot pago — sempre sinalizado; nunca muda a ordem de uma seleção editorial. */
  sponsored?: boolean;
  updatedAt: string;
}

export interface DestinationCatalog {
  destination: string;
  isDemo: boolean;
  generatedAt: string;
  regions: Region[];
  places: Place[];
  properties: Property[];
}
