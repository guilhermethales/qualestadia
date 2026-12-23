import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, numeric, pgTable, smallint, text, timestamp, unique, uuid, date } from "drizzle-orm/pg-core";
import type { ListingAmenities, ListingRating, PriceSample } from "@qe/domain";
import { id, updatedAt } from "./columns";
import { importRun } from "./ops";
import { property, roomType } from "./property";
import { externalRef } from "./provenance";

/**
 * Nota atual de cada anúncio lido pela coleta (ADR-0017), na escala da fonte. Uma linha por anúncio
 * (`external_ref`): a junção e o desfazer levam a nota com o anúncio (ADR-0029). A publicação só leva
 * a nota de anúncio com link publicado, com avaliações suficientes e leitura dentro da validade.
 */
export const listingRating = pgTable(
  "listing_rating",
  {
    externalRefId: uuid("external_ref_id")
      .primaryKey()
      .references(() => externalRef.id),
    score: numeric("score", { precision: 4, scale: 2 }).notNull(),
    scale: smallint("scale").$type<ListingRating["scale"]>().notNull(),
    reviewCount: integer("review_count").notNull(),
    /** Notas por tema (Booking: limpeza, localização…). */
    subscores: jsonb("subscores").$type<NonNullable<ListingRating["subscores"]>>().notNull().default([]),
    /** Leitura do anúncio que trouxe a nota. */
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    runId: uuid("run_id").references(() => importRun.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("listing_rating_scale", sql`${t.scale} IN (5, 10)`),
    check("listing_rating_score", sql`${t.score} >= 0 AND ${t.score} <= ${t.scale}`),
    check("listing_rating_reviews", sql`${t.reviewCount} >= 0`),
  ],
);

/**
 * Lista de comodidades atual de cada anúncio lido pela coleta (ADR-0017), nos grupos da página. Uma
 * linha por anúncio (`external_ref`), como a nota: a junção e o desfazer levam a lista com o anúncio.
 * A publicação só leva a lista de anúncio com link publicado e leitura dentro da validade. Os atributos
 * saem das mesmas comodidades pelo mapa (`claim`); esta tabela é só a lista para a ficha.
 */
export const listingAmenities = pgTable("listing_amenities", {
  externalRefId: uuid("external_ref_id")
    .primaryKey()
    .references(() => externalRef.id),
  groups: jsonb("groups").$type<ListingAmenities["groups"]>().notNull(),
  /** Leitura do anúncio que trouxe a lista. */
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  runId: uuid("run_id").references(() => importRun.id),
  updatedAt: updatedAt(),
});

/**
 * Amostra de preço (ADR-0027, §4.8): o total de uma estadia para uma ocupação, lido na busca com
 * datas do `price.collect`. Cada coleta grava linhas novas; a ficha mostra a faixa por noite calculada
 * das amostras válidas. Nenhuma amostra é apagada: as vencidas ficam como histórico de preços. `observed_range`
 * (faixa informada pela pousada) fica prevista e não é gravada agora.
 */
export const priceQuote = pgTable(
  "price_quote",
  {
    id: id(),
    externalRefId: uuid("external_ref_id")
      .notNull()
      .references(() => externalRef.id),
    /** Categoria cotada; null = unidade inteira ou a mais barata do anúncio. */
    roomTypeId: uuid("room_type_id").references(() => roomType.id),
    kind: text("kind").$type<"quote" | "observed_range">().notNull().default("quote"),
    checkin: date("checkin").notNull(),
    checkout: date("checkout").notNull(),
    adults: smallint("adults").notNull(),
    children: smallint("children").notNull().default(0),
    /** Em centavos. */
    amountMin: integer("amount_min").notNull(),
    amountMax: integer("amount_max"),
    per: text("per").$type<"total" | "night">().notNull(),
    currency: text("currency").$type<"BRL">().notNull().default("BRL"),
    taxesIncluded: text("taxes_included").$type<PriceSample["taxesIncluded"]>().notNull().default("unknown"),
    /** Taxas informadas à parte pela fonte (limpeza, serviço), em centavos. */
    fees: jsonb("fees").$type<{ label: string; amount: number }[]>(),
    collectedAt: timestamp("collected_at", { withTimezone: true }).notNull(),
    /** 14 dias depois da coleta, nunca depois do check-in (`priceSampleValidUntil` em `@qe/domain`). */
    validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    runId: uuid("run_id").references(() => importRun.id),
  },
  (t) => [
    unique("price_quote_once")
      .on(t.externalRefId, t.roomTypeId, t.checkin, t.checkout, t.adults, t.children, t.collectedAt)
      .nullsNotDistinct(),
    index("price_quote_current").on(t.externalRefId, t.validUntil),
    check("price_quote_kind", sql`${t.kind} IN ('quote', 'observed_range')`),
    check("price_quote_per", sql`${t.per} IN ('total', 'night')`),
    check("price_quote_currency", sql`${t.currency} = 'BRL'`),
    check("price_quote_taxes", sql`${t.taxesIncluded} IN ('yes', 'no', 'unknown')`),
    check("price_quote_stay", sql`${t.checkout} > ${t.checkin} AND ${t.adults} > 0 AND ${t.children} >= 0`),
    check("price_quote_amount", sql`${t.amountMin} > 0 AND (${t.amountMax} IS NULL OR ${t.amountMax} >= ${t.amountMin})`),
    check("price_quote_validity", sql`${t.validUntil} > ${t.collectedAt}`),
  ],
);

/**
 * Última descrição escrita por IA para a hospedagem (ADR-0015, `describe.property`). `approved` passou
 * na conferência automática e vai ao ar se a hospedagem não tiver `summary` da curadoria; `rejected`
 * reprovou depois das novas tentativas e deixa a hospedagem sem descrição até as entradas mudarem.
 * Os hashes decidem quando gerar de novo: guia ou exemplos mudaram (`guide_hash`), ou as entradas da
 * hospedagem mudaram (`input_hash`).
 */
export const propertyDescription = pgTable(
  "property_description",
  {
    propertyId: uuid("property_id")
      .primaryKey()
      .references(() => property.id),
    status: text("status").$type<"approved" | "rejected">().notNull(),
    text: text("text"),
    model: text("model").notNull(),
    guideHash: text("guide_hash").notNull(),
    inputHash: text("input_hash").notNull(),
    attempts: smallint("attempts").notNull().default(1),
    /** Resultado da conferência: regras fixas e notas do avaliador, com os motivos de reprovação. */
    review: jsonb("review"),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("property_description_status", sql`${t.status} IN ('approved', 'rejected')`),
    check("property_description_text", sql`${t.status} <> 'approved' OR ${t.text} IS NOT NULL`),
    check("property_description_attempts", sql`${t.attempts} >= 1`),
  ],
);
