/**
 * Vocabulários guardados como `text` no banco e tipados só no código (`$type<…>()`). Ficam fora
 * de `pgEnum` porque crescem com o código (fonte nova, regra de junção nova, tipo de proposta
 * novo) e um enum do Postgres exigiria migração a cada acréscimo. O compilador barra valores
 * fora da lista nas escritas feitas pelo código.
 */

/** Fontes registradas em `source.key` (§4.3, prioridades em §4.4). */
export type SourceKey =
  | "curadoria"
  | "proprietario"
  | "propria"
  | "cadastur"
  | "overture"
  | "booking_coleta"
  | "airbnb_coleta"
  | "booking_demand"
  | "site_oficial"
  | "google_places"
  | "osm"
  | "ors";

/** Regra que ligou um registro externo a uma hospedagem ou juntou duas (ADR-0029). */
export type MatchRule =
  | "name_distance"
  | "domain_distance"
  | "cnpj_address"
  | "airbnb_same_host_rooms+name"
  | "manual";

/** Tipo de proposta para a curadoria (§4.1). */
export type ProposalKind =
  | "merge"
  | "link"
  | "location_conflict"
  | "value_conflict"
  | "suggestion"
  | "broken_link"
  | "closure";

/** O que motivou uma publicação. `demo` = carga dos dados fictícios (só banco local e testes). */
export type PublicationReason = "coleta" | "curadoria" | "links" | "fotos" | "desfazer" | "demo";
