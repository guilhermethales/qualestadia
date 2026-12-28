import type { HouseRules, PropertyKind } from "@qe/domain";
import type { MeterSummary } from "./http";

/**
 * Contrato de fontes (docs/arquitetura.md §4.3, ADR-0018). Cada adaptador coleta um destino e
 * devolve um lote de registros normalizados; quem grava no banco é o importador (`@qe/ingest`).
 */

/** Fontes com adaptador. Mesmas chaves de `source.key` no banco. */
export type AdapterKey = "booking_coleta" | "airbnb_coleta" | "cadastur" | "overture" | "site_oficial";

export type Access = "oficial" | "licenciado" | "dado_aberto" | "curadoria" | "coleta_terceiro" | "coleta_propria";
export type Use = "descobrir" | "verificar" | "sugerir" | "publicar_fato" | "publicar_midia" | "publicar_preco";

export interface SourcePolicy {
  access: Access;
  uses: Use[];
  /** O bruto (`raw.record`) é apagado depois do prazo (`raw.purge`). */
  rawTtlDays: number;
  enabled: boolean;
  license?: string;
  /** Texto exibido no site quando um campo publicado vem da fonte. */
  attribution?: string;
  storage: { content: "allowed" | "ids_only" | "ttl"; ttlDays?: number };
  /** ADR que registra a decisão (obrigatório para `coleta_*`). */
  decisionAdr?: string;
}

/**
 * Como a fonte vê o universo do destino:
 * - `full_list`: arquivo completo (Cadastur, Overture). Quem não veio conta como ausente na revisão.
 * - `discovery`: busca que varia entre execuções (Booking, Airbnb, site). Ausência não diz nada.
 * - `verify`: releitura dos anúncios já vinculados (`ota.verify`); a lista vem do banco, não da
 *   fonte. Ausência não diz nada, e o lote só tem as páginas lidas.
 */
export type ListMode = "full_list" | "discovery" | "verify";

/** Revisão de um lote do `ota.verify`: separa a linha de base dos portões da dos lotes de descoberta. */
export const VERIFY_REVISION_PREFIX = "verify:";

/** Campos normalizados de um registro. Ausente = a fonte não informou (nunca "não"). */
export interface NormalizedFields {
  name?: string;
  kind?: PropertyKind;
  /** Rótulo original do tipo na fonte ("Pousada", "Quarto inteiro em pousada"). */
  kindLabel?: string;
  /** `exact`: pino do anúncio do Booking ou ponto do Overture. `approx`: Airbnb (deslocado de propósito). */
  location?: { lat: number; lng: number; precision: "exact" | "approx" };
  /** Dentro do polígono do destino (null = sem coordenada). */
  inArea?: boolean | null;
  cnpj?: string;
  address?: string;
  phone?: string;
  website?: string;
  /** Comodidades como a plataforma escreve (viram atributos pelo mapa de `data/fontes/comodidades.yaml`). */
  amenities?: string[];
  /**
   * As mesmas comodidades, nos grupos da página ("Banheiro", "Cozinha"…), para a lista do anúncio na
   * ficha. Grupo sem título: a página não separou (ou a leitura é anterior aos grupos).
   */
  amenityGroups?: AmenityGroup[];
  /**
   * O que o anúncio diz que **não** oferece (só o Airbnb lista à parte). Em anúncio da hospedagem
   * inteira, vira `no` pelo mesmo mapa (ADR-0017); o Booking nunca informa.
   */
  amenitiesNotOffered?: string[];
  /**
   * Estacionamento lido da plataforma. `private_nearby`: vaga da hospedagem fora dela ("privativo
   * disponível em localização próxima", Booking). `none` não vira "não": a coleta não afirma ausência (ADR-0017).
   */
  parking?: "on_site" | "private_nearby" | "street_or_nearby" | "none";
  photoCount?: number;
  /** Anúncio do Booking ou do Airbnb. */
  listing?: {
    /** Dia (AAAA-MM-DD) da última leitura bem-sucedida da página do anúncio. */
    verifiedAt?: string;
    /** Anúncio de um quarto (privativo, compartilhado, de hotel), não da hospedagem inteira. */
    roomListing?: boolean;
    hostId?: string;
    title?: string;
    /** Hóspedes, no máximo. Em anúncio de quarto, a do quarto; na unidade inteira, a da hospedagem. */
    capacity?: number;
    /** A página diz que a acomodação inteira é do hóspede (Booking: "A acomodação inteira para você"; Airbnb: espaço inteiro). */
    wholeUnit?: boolean;
    /** Tamanho da unidade inteira, como a página informa (ADR-0039). */
    bedrooms?: number;
    bathrooms?: number;
    areaM2?: number;
    /**
     * Categorias da tabela de quartos (Booking), na ordem da página: nome, hóspedes e camas, uma
     * entrada por quarto da unidade ("Quarto 1: 2 camas de solteiro") ou as opções de cama da categoria.
     */
    units?: { name: string; capacity?: number; beds: string[] }[];
  };
  /** Regras da casa (Booking), em campos (ADR-0039). Ausente = a página não mostrou o bloco. */
  houseRules?: HouseRules;
  /** Anúncios para os quais o registro aponta, como `fonte:id` (site oficial → anúncio). */
  linksTo?: string[];
  /** Situação na fonte (Cadastur: cadastro e atividade). */
  active?: boolean;
  /**
   * Nota do anúncio na escala da fonte (Booking 0–10, Airbnb 0–5), como a página mostra (ADR-0017).
   * Ausente = a página não mostrou nota (anúncio novo, poucas avaliações). Vai para `listing_rating`,
   * não para `claim`: nota não é fato da hospedagem e nunca se junta com a de outra fonte.
   */
  rating?: ListingRatingRead;
}

/** Grupo de comodidades como a página do anúncio mostra. */
export interface AmenityGroup {
  name?: string;
  items: string[];
}

/** Nota lida de uma página de anúncio. */
export interface ListingRatingRead {
  score: number;
  scale: 5 | 10;
  reviewCount: number;
  /** Notas por tema, na ordem da página. `key` é o código da fonte (`hotel_clean`, `CLEANLINESS`). */
  subscores?: { key: string; label: string; score: number }[];
}

export interface ExternalRecord {
  /** Identidade estável na fonte: CNPJ, id Overture, slug do Booking, id do anúncio do Airbnb, domínio. */
  externalId: string;
  url?: string;
  /** ISO 8601. */
  fetchedAt: string;
  /** Hash dos campos normalizados: detecta mudança entre revisões. */
  contentHash: string;
  fields: NormalizedFields;
  /**
   * A página de detalhe não foi lida nesta coleta (erro, bloqueio, limite): só os campos presentes
   * valem, e o que faltar não encerra a observação anterior. Falha da coleta não muda nada (ADR-0017).
   */
  partial?: boolean;
  /** Bruto, para reprocessar sem buscar de novo (`raw.record`, com TTL). */
  raw: unknown;
}

export interface SourceBatch {
  source: AdapterKey;
  destination: string;
  /** Revisão da fonte: competência do Cadastur, release do Overture, instante da coleta. */
  revision: string;
  mode: ListMode;
  collectedAt: string;
  /** A coleta foi até o fim (descoberta inteira). Lote incompleto fica retido (§4.7). */
  complete: boolean;
  meter: MeterSummary;
  records: ExternalRecord[];
  notes: string[];
}

export interface CollectContext {
  /** Pasta de cache local (área do destino, arquivos baixados, detalhes já lidos). */
  cacheDir: string;
  /** Detalha só n anúncios (teste rápido). Lote com limite é incompleto. */
  detailLimit?: number;
  /** Referência para a validade das leituras guardadas (padrão: agora). */
  asOf?: Date;
  log?: (line: string) => void;
}

export interface SourceAdapter<Input = void> {
  key: AdapterKey;
  policy: SourcePolicy;
  mode: ListMode;
  collect(destination: string, ctx: CollectContext, input: Input): Promise<SourceBatch>;
  /**
   * Revisão mais recente publicada pela fonte, sem baixar a lista (só fontes de lista completa:
   * competência do Cadastur, release do Overture). O worker confere antes de coletar e não baixa de
   * novo uma revisão já importada.
   */
  latestRevision?(): Promise<string>;
  /** Fotos de um registro (capacidade `media` da §4.3), lidas da página dele na hora. */
  media?(ctx: { log?: (line: string) => void }): Promise<MediaReader>;
  /** Releitura de anúncios já conhecidos, um por vez (`ota.verify`, ADR-0017). */
  listings?(destination: string, ctx: ListingContext): Promise<ListingReader>;
  /** Busca com datas: o total de cada anúncio para uma estadia e ocupação (`price.collect`, ADR-0027). */
  prices?(destination: string, ctx: ListingContext): Promise<PriceReader>;
}

/** Estadia e ocupação de uma busca de preço. Datas AAAA-MM-DD. */
export interface PriceQuery {
  checkin: string;
  checkout: string;
  adults: number;
  children: number;
}

/** Preço de um anúncio na busca com datas. */
export interface PriceRead {
  externalId: string;
  /** Total da estadia em centavos, já com desconto. */
  total: number;
  taxesIncluded: "yes" | "no" | "unknown";
  /** Como a fonte mostrou o preço (para conferir depois). */
  raw?: unknown;
}

/** Leitor de preços de uma fonte. Uma instância serve a várias buscas, com pausa entre as páginas. */
export interface PriceReader {
  /** `complete = false`: a busca parou no meio (erro, bloqueio). O que veio vale, mas falta o resto. */
  search(query: PriceQuery): Promise<{ reads: PriceRead[]; complete: boolean }>;
  meter: { summary(): MeterSummary };
  close(): Promise<void>;
}

export interface ListingContext {
  /** Mesma pasta da coleta: a leitura nova atualiza o cache de detalhes. */
  cacheDir: string;
  log?: (line: string) => void;
}

/**
 * Resultado da releitura de um anúncio (ADR-0017):
 * - `ok`: página lida e do mesmo anúncio. O registro é completo e renova a verificação.
 * - `gone`: o anúncio não existe mais (404/410). O link fica `broken`.
 * - `unavailable`: erro, bloqueio, página de outro anúncio ou que não deu para ler. Nada muda.
 */
export type ListingRead =
  | { status: "ok"; record: ExternalRecord }
  | { status: "gone"; reason: string }
  | { status: "unavailable"; reason: string; blocked?: boolean };

/** Leitor de anúncios de uma fonte. Uma instância serve a vários anúncios, com pausa entre eles. */
export interface ListingReader {
  read(externalId: string): Promise<ListingRead>;
  meter: { summary(): MeterSummary };
  close(): Promise<void>;
}

/** Foto citada por uma página da fonte, na ordem em que a página mostra (a primeira é a capa). */
export interface PhotoRef {
  /** Endereço estável da foto na fonte (origem registrada no `media_asset`). */
  url: string;
  /** Endereço para baixar, já no tamanho usado pelo site (padrão: `url`). */
  downloadUrl?: string;
  /** Texto alternativo ou legenda da própria fonte. */
  caption?: string;
  /** Cômodo ou área ("Sala de estar"), quando a fonte agrupa as fotos. */
  area?: string;
}

/** Leitor de fotos de uma fonte. Uma instância serve a vários registros (o Booking reusa o navegador). */
export interface MediaReader {
  /** Lança erro se a página não pôde ser lida: falha de leitura não diz que as fotos sumiram. */
  photos(externalId: string): Promise<PhotoRef[]>;
  meter: { summary(): MeterSummary };
  close(): Promise<void>;
}
