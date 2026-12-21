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
  /** `expired` é calculado na leitura: `ok` com verificação fora da validade (ver withCurrentLinks). */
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
  /** Texto editorial da curadoria. Ausente na maioria das hospedagens que vêm só das fontes. */
  summary?: string;
  editorialNote?: string;
  highlights: { label: string; detail?: string }[];
  attributes: AttributeMap;
  rooms: RoomType[];
  services: ServiceOffering[];
  measurements: Measurement[];
  links: BookingLink[];
  media: MediaAsset[];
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
