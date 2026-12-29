import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id } from "./columns";
import { claimDecision, claimSubject, evidenceKind, proposalStatus } from "./enums";
import { destination } from "./geography";
import { property, roomType } from "./property";
import { importRun } from "./ops";
import type { MatchRule, ProposalKind, SourceKey } from "./vocab";

/** `MatchSignals` de `@qe/domain` sem a chave e a fonte, que vêm da linha. */
export interface ExternalRefSignals {
  name?: string;
  location?: { lat: number; lng: number; precision: "exact" | "approx" };
  website?: string;
  phone?: string;
  cnpj?: string;
  address?: string;
  roomListing?: boolean;
  hostId?: string;
  linksTo?: string[];
}

/**
 * Fonte de dados. A política (acesso, usos, TTL do bruto) fica no código, em `packages/sources`
 * (§4.3); aqui só a identidade, para chaves estrangeiras e `purge-source`.
 */
export const source = pgTable("source", {
  id: id(),
  key: text("key").$type<SourceKey>().notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

/**
 * Como uma fonte identifica uma hospedagem (ADR-0029): anúncio do Booking/Airbnb, lugar do Google.
 * `property_id` null = registro sem hospedagem, fora do casamento e da publicação (ex.: os do Cadastur e
 * do Overture, soltos pelo `sources:retire`, ADR-0045).
 */
export const externalRef = pgTable(
  "external_ref",
  {
    id: id(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => source.id),
    externalId: text("external_id").notNull(),
    /** null enquanto é só candidata ou proposta de vínculo. */
    propertyId: uuid("property_id").references((): AnyPgColumn => property.id),
    /** Anúncio de um quarto (ex.: Airbnb por quarto). null = hospedagem inteira. */
    roomTypeId: uuid("room_type_id").references((): AnyPgColumn => roomType.id),
    url: text("url"),
    contentHash: text("content_hash"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    /**
     * Última vez que a busca por cidade (`ota.discover`, lote de descoberta) trouxe o anúncio. O
     * `last_seen_at` também anda com o `ota.verify`; este não. É o denominador da cobertura da F2
     * (§6.4: anúncios vistos nas últimas 4 rodadas da descoberta).
     */
    lastDiscoveredAt: timestamp("last_discovered_at", { withTimezone: true }),
    /** Ausências em listas completas (Cadastur, Overture): sem uso desde o ADR-0045. */
    missingRevisions: integer("missing_revisions").notNull().default(0),
    lastMissingRevision: text("last_missing_revision"),
    /** Regra que fez o vínculo (ADR-0029). */
    matchMethod: text("match_method").$type<MatchRule>(),
    matchScore: numeric("match_score", { precision: 4, scale: 3 }),
    /**
     * O que o registro informa para o casamento (nome, coordenada, anfitrião), da última coleta. Site,
     * telefone, CNPJ, endereço e anúncios citados só existem nos registros das fontes desligadas (ADR-0045). Não é fato publicado: os fatos são `claim`.
     */
    signals: jsonb("signals").$type<ExternalRefSignals>(),
  },
  (t) => [
    unique().on(t.sourceId, t.externalId),
    index("external_ref_property").on(t.propertyId),
    check("external_ref_room_needs_property", sql`${t.roomTypeId} IS NULL OR ${t.propertyId} IS NOT NULL`),
  ],
);

/** Evidência de um fato. O conteúdo privado (print, mensagem) fica no bucket `qe-evidence`. */
export const evidence = pgTable("evidence", {
  id: id(),
  kind: evidenceKind("kind").notNull(),
  url: text("url"),
  /** Descrição curta e pública ("confirmado pela pousada em 04/12"). */
  summary: text("summary"),
  /** Chave no bucket privado `qe-evidence`. */
  storageKey: text("storage_key"),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  /** Quem registrou (curadoria) ou id da coleta. */
  recordedBy: text("recorded_by"),
  createdAt: createdAt(),
});

/**
 * Afirmação datada de uma fonte sobre um campo (ADR-0015). Decisão e vigência são separadas.
 * Idempotência: mesma fonte + registro externo + sujeito + campo + revisão = no-op.
 *
 * Uma vigente por (sujeito, campo, fonte, registro externo): depois de uma junção, a mesma
 * hospedagem pode ter dois anúncios da mesma fonte (quartos do Airbnb), cada um com a sua
 * observação. Sem registro externo (curadoria), uma vigente por fonte.
 */
export const claim = pgTable(
  "claim",
  {
    id: id(),
    subjectType: claimSubject("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    /** core:name | core:location | attr:banheira_hidromassagem | link:booking | room:standard */
    fieldKey: text("field_key").notNull(),
    value: jsonb("value").notNull(),
    valueHash: text("value_hash").notNull(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => source.id),
    externalRefId: uuid("external_ref_id").references(() => externalRef.id),
    evidenceId: uuid("evidence_id").references(() => evidence.id),
    /** Id da coleta | SHA do YAML. */
    sourceRevision: text("source_revision").notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    decision: claimDecision("decision").notNull(),
    validFrom: timestamp("valid_from", { withTimezone: true }).notNull(),
    /** null = vigente; preenchido quando a fonte deixa de afirmar ou muda o valor. */
    validTo: timestamp("valid_to", { withTimezone: true }),
    verifiedBy: text("verified_by"),
    runId: uuid("run_id").references((): AnyPgColumn => importRun.id),
  },
  (t) => [
    unique("claim_revision")
      .on(t.subjectType, t.subjectId, t.fieldKey, t.sourceId, t.externalRefId, t.sourceRevision)
      .nullsNotDistinct(),
    // Valor atual de cada fonte (e registro externo) por campo: a observação vigente mais recente.
    uniqueIndex("claim_current")
      .on(t.subjectType, t.subjectId, t.fieldKey, t.sourceId, sql`coalesce(${t.externalRefId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.validTo} IS NULL`),
    index("claim_external_ref").on(t.externalRefId),
    index("claim_source").on(t.sourceId),
    index("claim_run").on(t.runId),
    check("claim_validity", sql`${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom}`),
  ],
);

/**
 * Todas as evidências de uma afirmação (a curadoria pode citar várias: site e proprietária).
 * `claim.evidence_id` guarda a principal, a primeira citada.
 */
export const claimEvidence = pgTable(
  "claim_evidence",
  {
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claim.id, { onDelete: "cascade" }),
    evidenceId: uuid("evidence_id")
      .notNull()
      .references(() => evidence.id),
  },
  (t) => [primaryKey({ columns: [t.claimId, t.evidenceId] }), index("claim_evidence_evidence").on(t.evidenceId)],
);

/** Histórico de junções com desfazer (ADR-0029). */
export const propertyMerge = pgTable(
  "property_merge",
  {
    id: id(),
    survivorId: uuid("survivor_id")
      .notNull()
      .references(() => property.id),
    absorbedId: uuid("absorbed_id")
      .notNull()
      .references(() => property.id),
    rule: text("rule").$type<MatchRule>().notNull(),
    score: numeric("score", { precision: 4, scale: 3 }),
    /** Ids de external_ref, claim, room_type, booking_link e media_asset movidos. */
    moved: jsonb("moved").$type<Record<string, string[]>>().notNull(),
    mergedAt: timestamp("merged_at", { withTimezone: true }).notNull().defaultNow(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
  },
  (t) => [
    check("merge_distinct", sql`${t.survivorId} <> ${t.absorbedId}`),
    index("merge_survivor").on(t.survivorId),
    index("merge_absorbed").on(t.absorbedId),
  ],
);

/**
 * Proposta para a curadoria (vira PR, §4.1): junção provável, vínculo do Airbnb, conflito de
 * localização ou de valores, sugestão do site oficial, link quebrado.
 */
export const proposal = pgTable(
  "proposal",
  {
    id: id(),
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    kind: text("kind").$type<ProposalKind>().notNull(),
    /** Chave estável para não abrir a mesma proposta duas vezes (ex.: `merge:<id>:<id>`). */
    dedupeKey: text("dedupe_key").notNull(),
    propertyId: uuid("property_id").references(() => property.id),
    payload: jsonb("payload").notNull(),
    status: proposalStatus("status").notNull().default("open"),
    prUrl: text("pr_url"),
    createdAt: createdAt(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("proposal_open").on(t.destinationId, t.dedupeKey).where(sql`${t.status} = 'open'`),
    index("proposal_status").on(t.destinationId, t.status),
  ],
);

/**
 * Decisões de junção da curadoria (`data/curadoria/<destino>/_juncoes.yaml`, ADR-0029), gravadas
 * pelo `curation:sync`. Cada lado é a fonte e o id na fonte, em ordem canônica (`a` < `b` por
 * `fonte:id`), para valer também para registros que ainda não foram importados. O casamento
 * (`matchDestination`) aplica: `merge` junta com a regra `manual`; `separate` impede a junção e a
 * proposta do par. Decisão que sai do arquivo sai da tabela.
 */
export const mergeDecision = pgTable(
  "merge_decision",
  {
    id: id(),
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    sourceA: text("source_a").$type<SourceKey>().notNull(),
    externalIdA: text("external_id_a").notNull(),
    sourceB: text("source_b").$type<SourceKey>().notNull(),
    externalIdB: text("external_id_b").notNull(),
    decision: text("decision").$type<"merge" | "separate">().notNull(),
    decidedBy: text("decided_by").notNull(),
    /** Dia da decisão (`em` no arquivo). */
    decidedOn: text("decided_on").notNull(),
    /** SHA do commit que gravou a decisão como está. */
    sourceRevision: text("source_revision").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("merge_decision_pair").on(t.destinationId, t.sourceA, t.externalIdA, t.sourceB, t.externalIdB),
    check("merge_decision_kind", sql`${t.decision} in ('merge', 'separate')`),
    // Ordem de bytes (C), a mesma da comparação de strings do código para ids ASCII.
    check("merge_decision_order", sql`(${t.sourceA} || ':' || ${t.externalIdA}) collate "C" < (${t.sourceB} || ':' || ${t.externalIdB}) collate "C"`),
  ],
);
