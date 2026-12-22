import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id } from "./columns";
import { bookingChannel, pageType, runStatus } from "./enums";
import { destination } from "./geography";
import { source } from "./provenance";

/**
 * Execução de uma fonte num destino (§4.6). Única por revisão da fonte: reaplicar a mesma
 * revisão (arquivo, release, coleta ou SHA) é no-op. Tudo grava em staging; a promoção exige
 * término completo e os portões de lote (§4.7).
 */
export const importRun = pgTable(
  "import_run",
  {
    id: id(),
    sourceId: uuid("source_id")
      .notNull()
      .references((): AnyPgColumn => source.id),
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    sourceRevision: text("source_revision").notNull(),
    status: runStatus("status").notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Vistos, novos, alterados, ausentes, falhas. */
    counts: jsonb("counts").$type<Record<string, number>>().notNull().default({}),
    error: text("error"),
  },
  (t) => [
    unique("import_run_revision").on(t.sourceId, t.destinationId, t.sourceRevision),
    index("import_run_destination").on(t.destinationId, t.startedAt),
  ],
);

/** Eventos de job: rota absurda descartada, valor negativo rejeitado, lote retido etc. */
export const jobEvent = pgTable(
  "job_event",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    runId: uuid("run_id").references(() => importRun.id),
    job: text("job").notNull(),
    level: text("level").notNull(),
    subjectType: text("subject_type"),
    subjectId: uuid("subject_id"),
    message: text("message").notNull(),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [
    index("job_event_created").on(t.createdAt),
    index("job_event_run").on(t.runId),
    check("job_event_level", sql`${t.level} IN ('info', 'warn', 'error')`),
  ],
);

/**
 * Alerta da operação (ADR-0024): uma linha por problema, identificada por `key`. Gravado antes de
 * qualquer envio: se o Telegram falhar, o `ops.notify` tenta de novo e nada se perde.
 *
 * - Evento (job que falhou de vez): o mesmo problema de novo só soma `occurrences`; o reaviso sai
 *   depois da espera (24 h), se ele continuou acontecendo.
 * - Estado (lote retido, fila parada, links envelhecendo…): o `sweeper.reconcile` abre o alerta
 *   enquanto a condição existe e o resolve quando ela acaba. Avisa uma vez por vez que abre.
 *
 * O histórico de cada ocorrência fica em `job_event`; aqui fica o estado do aviso.
 */
export const opsAlert = pgTable(
  "ops_alert",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    /** Ex.: `job_failed__publish__publish.destination__tiradentes`, `import_held__<run>`. */
    key: text("key").notNull().unique(),
    level: text("level").notNull(),
    destinationId: uuid("destination_id").references(() => destination.id),
    title: text("title").notNull(),
    body: text("body"),
    data: jsonb("data"),
    occurrences: integer("occurrences").notNull().default(1),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    /** Último envio que deu certo; null = nunca avisado. */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    /** `occurrences` no último envio: o reaviso diz quantas vezes aconteceu desde então. */
    notifiedOccurrences: integer("notified_occurrences").notNull().default(0),
    /** Envios que falharam desde o último que deu certo, e o erro do último. */
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lastError: text("last_error"),
    /**
     * Alerta de estado (`sweeper.reconcile`) cuja condição acabou: não é mais enviado. Se ela voltar,
     * o alerta reabre e é avisado de novo. Alerta de evento (job que falhou) nunca é resolvido.
     */
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    index("ops_alert_pending").on(t.lastSeenAt).where(sql`${t.notifiedAt} IS NULL OR ${t.lastSeenAt} > ${t.notifiedAt}`),
    check("ops_alert_level", sql`${t.level} IN ('warn', 'error')`),
    check("ops_alert_occurrences", sql`${t.occurrences} >= 1 AND ${t.notifiedOccurrences} <= ${t.occurrences}`),
  ],
);

/**
 * Clique de saída (ADR-0022). Única escrita do web (`qe_web` insere, não lê). O `click_id` é
 * também o `uuid` do evento no PostHog, para casar banco × PostHog clique a clique.
 */
export const outboundClick = pgTable(
  "outbound_click",
  {
    clickId: uuid("click_id").primaryKey(),
    /**
     * Sem chave estrangeira de propósito: o `/ir/` redireciona mesmo se a gravação falhar, e o
     * clique continua valendo se o link for apagado ou movido numa junção depois.
     */
    bookingLinkId: uuid("booking_link_id").notNull(),
    propertyId: uuid("property_id").notNull(),
    destinationId: uuid("destination_id").notNull(),
    channel: bookingChannel("channel").notNull(),
    pageType: pageType("page_type").notNull(),
    pageSlug: text("page_slug"),
    position: smallint("position"),
    distinctId: text("distinct_id"),
    uaHash: text("ua_hash"),
    isBot: boolean("is_bot").notNull(),
    isDemo: boolean("is_demo").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("outbound_click_link").on(t.bookingLinkId, t.createdAt),
    index("outbound_click_destination").on(t.destinationId, t.createdAt),
  ],
);

/** Bruto das fontes, em schema separado e com TTL (ADR-0018: coleta 30 dias; `raw.purge`). */
export const raw = pgSchema("raw");

export const rawRecord = raw.table(
  "record",
  {
    id: id(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => source.id),
    runId: uuid("run_id").references(() => importRun.id),
    externalId: text("external_id").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    contentHash: text("content_hash").notNull(),
    payload: jsonb("payload").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    unique("raw_record_content").on(t.sourceId, t.externalId, t.contentHash),
    index("raw_record_expires").on(t.expiresAt),
    index("raw_record_run").on(t.runId),
  ],
);
