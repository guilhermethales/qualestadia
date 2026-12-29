/**
 * Vocabulários guardados como `text` no banco e tipados só no código (`$type<…>()`). Ficam fora
 * de `pgEnum` porque crescem com o código (fonte nova, regra de junção nova, tipo de proposta
 * novo) e um enum do Postgres exigiria migração a cada acréscimo. O compilador barra valores
 * fora da lista nas escritas feitas pelo código.
 */

/**
 * Fontes registradas em `source.key` (§4.3, prioridades em §4.4). `cadastur`, `overture` e
 * `site_oficial` saíram de uso (ADR-0045): só o histórico delas continua no banco.
 */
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
  | "google_coleta"
  | "osm"
  | "ors";

/** Regra que ligou um registro externo a uma hospedagem ou juntou duas (ADR-0029): ver `@qe/domain`. */
export type { MatchRule } from "@qe/domain";

/** Tipo de proposta para a curadoria (§4.1). */
export type ProposalKind =
  | "merge"
  | "link"
  | "value_conflict"
  | "suggestion"
  | "broken_link"
  | "closure";

/**
 * O que motivou uma publicação. `manual` = `pnpm qe publish`; `rotina` = publicação diária de
 * conferência do worker; `demo` = carga dos dados fictícios (só banco local e testes). Desfazer não
 * cria publicação: só volta o ponteiro (`publish:undo`).
 */
export type PublicationReason =
  | "coleta"
  | "curadoria"
  | "links"
  | "fotos"
  | "medicoes"
  | "precos"
  | "avaliacoes"
  | "descricoes"
  | "manual"
  | "rotina"
  | "demo";
