import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { Criterion, NewsStory, Place, Property, Region, SortSpec } from "@qe/domain";
import { createdAt, geoPoint, updatedAt } from "./columns";
import { destination } from "./geography";
import { property } from "./property";
import type { PublicationReason } from "./vocab";

/**
 * Publicação versionada por destino (ADR-0005, ADR-0021). O worker monta o conjunto, aplica os
 * portões, grava `pub.*` com um `publication_id` novo e troca `destination.current_publication_id`,
 * tudo numa transação. Ficam as últimas 10 por destino (`publish.prune`).
 */
export const publication = pgTable(
  "publication",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    destinationId: uuid("destination_id")
      .notNull()
      .references((): AnyPgColumn => destination.id),
    createdAt: createdAt(),
    reason: text("reason").$type<PublicationReason>().notNull(),
    /** Publicadas, rascunhos por motivo, diferenças contra a anterior. */
    counts: jsonb("counts").notNull(),
    /**
     * Hash do conteúdo da versão (documentos, regiões, lugares, encerradas e redirects). Igual ao da
     * versão no ar = nada mudou, e o `publish.destination` não cria versão nova.
     */
    contentHash: text("content_hash"),
  },
  (t) => [
    index("publication_destination").on(t.destinationId, t.createdAt),
    // Alvo da chave composta de `destination.current_publication_id`.
    unique("publication_destination_id").on(t.destinationId, t.id),
  ],
);

/** Revalidação registrada na mesma transação da publicação; reenviada até o site confirmar. */
export const pendingRevalidation = pgTable("pending_revalidation", {
  publicationId: bigint("publication_id", { mode: "number" })
    .primaryKey()
    .references(() => publication.id, { onDelete: "cascade" }),
  tags: text("tags").array().notNull(),
  attempts: integer("attempts").notNull().default(0),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
});

/** Critérios das seleções, sincronizados do MDX pelo `curation.sync` (portão por lista, §4.7). */
export const collectionDef = pgTable(
  "collection_def",
  {
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    slug: text("slug").notNull(),
    criteria: jsonb("criteria").$type<Criterion>(),
    sort: jsonb("sort").$type<SortSpec>(),
    minResults: smallint("min_results").notNull().default(3),
    /** SHA do commit que trouxe a versão atual. */
    sourceSha: text("source_sha").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.destinationId, t.slug] })],
);

/**
 * Schema `pub`: o que o site lê (usuário `qe_web`). Uma linha por (publicação, entidade), no
 * formato publicado de `@qe/domain` — o mesmo dos JSON fictícios (ADR-0026). As colunas fora de
 * `data` servem a buscas e índices.
 */
export const pub = pgSchema("pub");

const publicationRef = () =>
  bigint("publication_id", { mode: "number" })
    .notNull()
    .references(() => publication.id, { onDelete: "cascade" });

/** Regiões e lugares do destino na versão publicada (dezenas de itens: um documento por versão). */
export const pubDestination = pub.table("destination", {
  publicationId: publicationRef().primaryKey(),
  destinationId: uuid("destination_id")
    .notNull()
    .references(() => destination.id),
  slug: text("slug").notNull(),
  isDemo: boolean("is_demo").notNull(),
  regions: jsonb("regions").$type<Region[]>().notNull(),
  places: jsonb("places").$type<Place[]>().notNull(),
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull(),
});

/** Hospedagens que passaram nos portões nesta versão. Rascunhos nunca entram em `pub`. */
export const pubProperty = pub.table(
  "property",
  {
    publicationId: publicationRef(),
    /** ID interno (ADR-0029). */
    id: uuid("id").notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    regionSlug: text("region_slug").notNull(),
    location: geoPoint("location"),
    data: jsonb("data").$type<Property>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.publicationId, t.id] }),
    unique("pub_property_slug").on(t.publicationId, t.slug),
    check("pub_property_data_slug", sql`${t.data} ->> 'slug' = ${t.slug}`),
  ],
);

/** Links publicados, para o `/ir/{id}` achar a hospedagem sem varrer o destino. */
export const pubBookingLink = pub.table(
  "booking_link",
  {
    publicationId: publicationRef(),
    id: uuid("id").notNull(),
    propertyId: uuid("property_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.publicationId, t.id] }),
    foreignKey({
      name: "pub_booking_link_property_fk",
      columns: [t.publicationId, t.propertyId],
      foreignColumns: [pubProperty.publicationId, pubProperty.id],
    }).onDelete("cascade"),
  ],
);

/**
 * Hospedagens encerradas que já estiveram no ar: o site responde 410 com as publicadas mais
 * próximas (§5.2). A coordenada só serve para ordenar as vizinhas; nunca é exibida.
 */
export const pubClosedProperty = pub.table(
  "closed_property",
  {
    publicationId: publicationRef(),
    id: uuid("id").notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull(),
    location: geoPoint("location"),
    regionSlug: text("region_slug"),
  },
  (t) => [primaryKey({ columns: [t.publicationId, t.id] }), unique("pub_closed_slug").on(t.publicationId, t.slug)],
);

/**
 * Redirecionamentos do guia do destino (troca de slug → 301), versionados junto com o resto: cada
 * publicação traz o conjunto inteiro. Assim, desfazer uma publicação desfaz também os redirects
 * que ela criou, e nunca sobra um 301 apontando para um slug que não existe na versão no ar.
 *
 * O `publish.destination` monta o conjunto a cada publicação a partir de `property_public_slug`
 * (todo slug que já esteve no ar): cada slug antigo leva ao slug atual da hospedagem, ou da que a
 * absorveu numa junção, se ela estiver no ar nesta versão. Cadeias saem encurtadas (a → c, nunca
 * a → b → c) e um slug que voltou a ser página viva não redireciona. Os caminhos são relativos ao
 * host do guia (`sites/`).
 */
export const pubRedirect = pub.table(
  "redirect",
  {
    publicationId: publicationRef(),
    fromPath: text("from_path").notNull(),
    toPath: text("to_path").notNull(),
    code: smallint("code").notNull().default(301),
  },
  (t) => [
    primaryKey({ columns: [t.publicationId, t.fromPath] }),
    check("pub_redirect_code", sql`${t.code} IN (301, 308)`),
    check("pub_redirect_not_self", sql`${t.fromPath} <> ${t.toPath}`),
  ],
);

/**
 * Todo slug que já esteve no ar num destino e a hospedagem que o usou por último (ADR-0029). Fonte
 * dos redirects: sobrevive a junções, trocas de nome e desfazer, e só cresce. Gravado pelo
 * `publish.destination` na mesma transação da versão.
 */
export const propertyPublicSlug = pgTable(
  "property_public_slug",
  {
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    slug: text("slug").notNull(),
    propertyId: uuid("property_id")
      .notNull()
      .references((): AnyPgColumn => property.id),
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }).notNull(),
    lastPublishedAt: timestamp("last_published_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.destinationId, t.slug] }), index("property_public_slug_property").on(t.propertyId)],
);

/**
 * Notícias do dia (`news.daily`, ADR-0038). Fora da publicação versionada: cada notícia entra sozinha,
 * sem mexer nas hospedagens no ar. No máximo uma por dia e por destino. `withdrawn_at` tira do site e
 * guarda o endereço, para o mesmo fato não ser publicado de novo.
 */
export const pubNews = pub.table(
  "news",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    destination: text("destination").notNull(),
    slug: text("slug").notNull(),
    /** Dia em Brasília (AAAA-MM-DD). */
    day: date("day", { mode: "string" }).notNull(),
    data: jsonb("data").$type<NewsStory>().notNull(),
    model: text("model").notNull(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("pub_news_slug").on(t.destination, t.slug),
    unique("pub_news_day").on(t.destination, t.day),
    check("pub_news_data_slug", sql`${t.data} ->> 'slug' = ${t.slug}`),
  ],
);
