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
  /** `writing`: como a opção chega à descrição por IA, quando o rótulo não serve ("No texto: …"). */
  enumValues?: { value: string; label: string; writing?: string }[];
  /** Fato sem evidência não entra (validado na curadoria; no demo é informativo). */
  evidenceRequired: boolean;
  reverifyMonths: number;
  /**
   * Como o atributo chega à descrição por IA, quando o rótulo (feito para o filtro e a ficha) não
   * serve de frase: nome curto e o que cada valor quer dizer ("Ar-condicionado" · `yes`: "Não se sabe
   * em quais quartos." · `no`: "Nenhum quarto tem."). `singleRoom`: o mesmo para a hospedagem de um
   * quarto só, no singular ("O quarto não tem.").
   */
  writing?: { name?: string; yes?: string; no?: string; singleRoom?: { yes?: string; no?: string } };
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
  /** Camas, como o anúncio informa. Unidade com mais de um quarto: um quarto por trecho, separados por "; " ("Quarto 1: 2 camas de solteiro; Quarto 2: 1 cama de casal"). */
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
  /** Qual casa é ("Casa 1"), quando a hospedagem tem vários anúncios de casa inteira no canal (`unitLabels`, ADR-0029). */
  unit?: string;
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
 * Lista de comodidades de um anúncio publicado, como a página do anúncio mostra (ADR-0017). Não é fato
 * conferido: os atributos saem dela pelo mapa (`data/fontes/comodidades.yaml`), cada um com a sua
 * evidência. Só é publicada com leitura do anúncio dentro da validade dos links.
 */
export interface ListingAmenities {
  /** Link publicado do anúncio (`BookingLink.id`): a lista sai do site junto com ele. */
  linkId: string;
  channel: ListingChannel;
  /** Grupos da página ("Banheiro", "Cozinha"…); grupo sem nome quando a página não separa. */
  groups: { name?: string; items: string[] }[];
  /** Data da leitura do anúncio que trouxe a lista (AAAA-MM-DD). Só para a validade; não é exibida. */
  observedAt: string;
}

/**
 * Regras da casa como a página do anúncio informa (hoje só o Booking), em campos: a ficha escreve o
 * texto dela, sem copiar o do anúncio (ADR-0017). Campo ausente = o anúncio não informa (nunca "não").
 * Horários em "HH:MM".
 */
export interface HouseRules {
  checkIn?: { from?: string; until?: string };
  checkOut?: { from?: string; until?: string };
  /** `all`: crianças de qualquer idade; `older_than`: maiores de `olderThan` anos; `none`: não aceita crianças. */
  children?: { welcome: "all" | "older_than" | "none"; olderThan?: number; chargedAsAdultsFrom?: number };
  cribs?: "available" | "on_request" | "unavailable";
  extraBeds?: "available" | "on_request" | "unavailable";
  pets?: { policy: "allowed" | "on_request" | "not_allowed"; fee?: "free" | "may_apply" };
  parties?: "allowed" | "not_allowed";
  smoking?: "allowed" | "not_allowed";
  /** Idade mínima para fazer o check-in; 0 = sem exigência. */
  checkInMinAge?: number;
  quietHours?: { from: string; until: string };
}

/**
 * Regras da casa de um anúncio publicado (ADR-0039). Como a lista de comodidades: só é publicada com
 * o link no ar e a leitura do anúncio dentro da validade dos links.
 */
export interface ListingRules extends HouseRules {
  /** Link publicado do anúncio (`BookingLink.id`): as regras saem do site junto com ele. */
  linkId: string;
  channel: ListingChannel;
  /** Data da leitura do anúncio que trouxe as regras (AAAA-MM-DD). */
  observedAt: string;
}

/**
 * Amostra de preço: o total de uma estadia de 2 noites, para uma ocupação, lido na busca com datas
 * da coleta (ADR-0027). Nunca aparece sozinha: a ficha mostra a faixa por noite calculada das amostras
 * (`priceRanges`), com a fonte, a ocupação, a quantidade de datas e o período da coleta.
 */
export interface PriceSample {
  /** Link publicado do anúncio (`BookingLink.id`): a amostra sai do site junto com ele. */
  linkId: string;
  channel: ListingChannel;
  /** Datas da estadia (AAAA-MM-DD). */
  checkin: string;
  checkout: string;
  adults: number;
  children?: number;
  /** Quarto do anúncio por quarto; ausente = unidade inteira ou a opção mais barata do anúncio. */
  roomType?: string;
  /** Total da estadia em centavos, já com desconto. */
  total: number;
  taxesIncluded: "yes" | "no" | "unknown";
  /** Instantes ISO com fuso. A amostra sai da faixa depois de `validUntil` (14 dias, nunca depois do check-in). */
  collectedAt: string;
  validUntil: string;
}

/** Nível de preço de um anúncio no destino, de 1 ($) a 4 ($$$$), por fonte e para uma ocupação (ADR-0027). */
export interface PriceLevel {
  linkId: string;
  level: 1 | 2 | 3 | 4;
  adults: number;
  children: number;
}

/**
 * Descrição da ficha escrita por IA no guia de escrita do projeto e aprovada na conferência
 * automática (ADR-0036). Só é publicada quando a hospedagem não tem `summary` da curadoria.
 */
export interface GeneratedDescription {
  /**
   * Parágrafos separados por linha em branco. Sem preço nem nota; tempo a pé só o da medição; o que
   * entra segue o guia `data/ia/descricao/guia.md`.
   */
  text: string;
  generatedAt: string;
}

/**
 * Google Maps (ADR-0033): nota, total de avaliações e resumo dos comentários escrito por IA. Não é canal
 * de reserva: não tem link. Tudo sai do site quando a leitura passa da validade (`isGoogleShown`).
 */
export interface GoogleReviews {
  /** De 1 a 5. */
  score: number;
  reviewCount: number;
  /** Dia da última leitura (AAAA-MM-DD). */
  observedAt: string;
  summary?: {
    text: string;
    /** Temas citados por vários hóspedes, do mais citado para o menos. */
    praises: string[];
    concerns: string[];
    /** Comentários com texto que a IA leu. */
    reviewsRead: number;
    generatedAt: string;
  };
}

/**
 * Partes da nota do guia: nota do Booking (ou do Airbnb), nota do Google Maps, conteúdo dos comentários,
 * comodidades, custo-benefício e preço.
 */
export type GuideScorePartKey = "platform" | "google" | "reviews" | "amenities" | "value" | "price";

export interface GuideScorePart {
  key: GuideScorePartKey;
  /** Na escala da nota (5 a 10): a posição entre as comparadas. */
  score: number;
  /** Peso usado nesta nota, em % (já sem as partes que faltam). */
  weight: number;
  /** De onde veio a parte `platform`. */
  channel?: ListingChannel;
}

/** Nota do guia (ADR-0034), calculada na publicação com o destino inteiro. */
export interface GuideScore {
  /** De 5 a 10, com uma casa; 7,5 é o meio da cidade. */
  score: number;
  parts: GuideScorePart[];
  /** Quantas hospedagens formam a régua, contando esta. */
  comparedWith: number;
  /** Com quem se compara: pousadas e hotéis, casas e chalés, ou todas (grupo pequeno). */
  group: "inns" | "homes" | "all";
  /** Colocação no ranking do grupo (1 = maior nota) e quantas do grupo têm nota. */
  position: number;
  ranked: number;
  /** Comodidades que a maioria tem e o anúncio desta não informa. */
  missing?: string[];
  /** Comodidades que poucas têm e esta tem. */
  uncommon?: string[];
}

export type PropertyKind = "pousada" | "hotel" | "chale" | "hostel" | "casa";

/**
 * Tipo de estadia, o que o hóspede reserva: o tipo da hospedagem, exceto casa ou chalé com todos os
 * anúncios presos a um quarto (no Airbnb, "Quarto privativo em casa"), que é `quarto_privativo`.
 */
export type LodgingType = PropertyKind | "quarto_privativo";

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
  /** Descrição escrita por IA e conferida (ADR-0036); ausente quando há `summary` ou quando reprovou. */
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
  /** Comodidades de cada anúncio publicado, como a página mostra (ADR-0017). Ausente = nenhuma lista publicável. */
  listingAmenities?: ListingAmenities[];
  /** Regras da casa de cada anúncio publicado que as informa (ADR-0039). Ausente = nenhuma publicável. */
  listingRules?: ListingRules[];
  /** Amostras de preço válidas dos anúncios publicados (ADR-0027). Ausente = sem preço: só o CTA. */
  priceSamples?: PriceSample[];
  /** Nível de preço por anúncio, calculado na publicação com o destino inteiro (ADR-0027). */
  priceLevels?: PriceLevel[];
  /** Google Maps: nota, contagem e resumo dos comentários (ADR-0033). */
  google?: GoogleReviews;
  /** Nota do guia, com a régua da cidade (ADR-0034). */
  guideScore?: GuideScore;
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
