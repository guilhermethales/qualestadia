import type { MeterSummary, Point } from "./common";

export type SourceKey = "booking" | "airbnb" | "cadastur" | "overture" | "site";

/** Estacionamento como o portão de Tiradentes precisa (atributo obrigatório). */
export type Parking = "on_site" | "street_or_nearby" | "none" | "unknown";

/**
 * Registro normalizado de uma fonte. É o que o casamento e o relatório consomem.
 * Campo ausente = a fonte não informou (nunca "não").
 */
export interface SourceRecord {
  source: SourceKey;
  /** Id na fonte: CNPJ, id Overture, id do Booking, id do anúncio do Airbnb. */
  id: string;
  name: string;
  url?: string;
  website?: string;
  cnpj?: string;
  phone?: string;
  address?: string;
  kind?: string;
  location?: Point & { precision: "exact" | "approximate" };
  /** Dentro do polígono do município (null = sem coordenada). */
  inMunicipality?: boolean | null;
  photoCount?: number;
  parking?: Parking;
  amenities?: string[];
  /**
   * Booking e Airbnb: dia (AAAA-MM-DD) da última leitura bem-sucedida da página do anúncio.
   * Ausente = só descoberto (busca ou página temática), sem detalhe lido.
   */
  verifiedAt?: string;
  /** Airbnb: anúncio de um quarto (privativo, compartilhado, de hotel), não da hospedagem inteira. */
  isRoomListing?: boolean;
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
