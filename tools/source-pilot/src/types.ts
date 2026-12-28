import type { MeterSummary } from "@qe/sources";

export type SourceKey = "booking" | "airbnb" | "cadastur" | "overture" | "site";

/** Estacionamento como o portão de Tiradentes precisa (atributo obrigatório). */
export type Parking = "on_site" | "private_nearby" | "street_or_nearby" | "none" | "unknown";

/**
 * Registro de uma fonte no formato do relatório do piloto. Vem do lote do adaptador
 * (`@qe/sources`, ver `collect.ts`). Campo ausente = a fonte não informou (nunca "não").
 */
export interface SourceRecord {
  source: SourceKey;
  /** Id na fonte: CNPJ, id Overture, slug do Booking, id do anúncio do Airbnb, domínio do site. */
  id: string;
  name: string;
  url?: string;
  website?: string;
  cnpj?: string;
  phone?: string;
  address?: string;
  kind?: string;
  location?: { lat: number; lng: number; precision: "exact" | "approximate" };
  /** Dentro do polígono do município (null = sem coordenada). */
  inMunicipality?: boolean | null;
  photoCount?: number;
  parking?: Parking;
  amenities?: string[];
  /** Booking e Airbnb: dia (AAAA-MM-DD) da última leitura bem-sucedida da página do anúncio. */
  verifiedAt?: string;
  /** Airbnb: anúncio de um quarto, não da hospedagem inteira. */
  isRoomListing?: boolean;
  hostId?: string;
  /** Anúncios para os quais o registro aponta (`fonte:id`, site oficial). */
  linksTo?: string[];
  extra?: Record<string, unknown>;
}

export interface SourceOutput {
  source: SourceKey;
  collectedAt: string;
  /** Revisão da fonte (competência do Cadastur, release do Overture). */
  revision?: string;
  meter: MeterSummary;
  records: SourceRecord[];
  notes?: string[];
}
