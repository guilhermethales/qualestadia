import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { PlaceRule } from "@qe/domain";
import { geoLineString, geoPoint, id } from "./columns";
import { measurementMethod, measurementMode, measurementState, placeKind, slopeClass } from "./enums";
import { destination, place } from "./geography";
import { property } from "./property";
import { claim } from "./provenance";

/** Regra "mais próximo elegível" de um destino (`destino.yaml › regras`, §3.9 c). */
export const placeRule = pgTable(
  "place_rule",
  {
    id: id(),
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    key: text("key").notNull(),
    label: text("label").notNull(),
    placeKind: placeKind("place_kind").notNull(),
    conditions: jsonb("conditions").$type<PlaceRule["conditions"]>().notNull().default([]),
    mode: measurementMode("mode").notNull(),
  },
  (t) => [unique().on(t.destinationId, t.key)],
);

/**
 * Medição hospedagem → lugar (ADR-0013). Sem medição = sem linha. Linha reta nunca vira "X min".
 * Guarda as coordenadas usadas: se a hospedagem ou o lugar se moverem mais de 25 m, a medição deixa
 * de valer (view `measurement_effective`).
 */
export const measurement = pgTable(
  "measurement",
  {
    id: id(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => property.id),
    /** Alvo resolvido: âncora (rule_key null) ou vencedora da regra. */
    targetPlaceId: uuid("target_place_id").references(() => place.id),
    ruleKey: text("rule_key"),
    mode: measurementMode("mode").notNull(),
    method: measurementMethod("method").notNull(),
    /** `not_applicable`: ex. acesso só por barco. */
    state: measurementState("state").notNull(),
    fromLocation: geoPoint("from_location").notNull(),
    toLocation: geoPoint("to_location"),
    distanceM: integer("distance_m"),
    durationS: integer("duration_s"),
    ascentM: integer("ascent_m"),
    descentM: integer("descent_m"),
    maxGradePct: numeric("max_grade_pct", { precision: 5, scale: 2 }),
    slopeClass: slopeClass("slope_class"),
    path: geoLineString("path"),
    engineVersion: text("engine_version"),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull(),
    isCurrent: boolean("is_current").notNull().default(true),
    note: text("note"),
    /** Medição manual vem da curadoria. */
    claimId: uuid("claim_id").references(() => claim.id),
  },
  (t) => [
    check("measurement_distance", sql`${t.distanceM} >= 0`),
    check("measurement_duration", sql`${t.durationS} >= 0`),
    check("measurement_ascent", sql`${t.ascentM} >= 0`),
    check("measurement_descent", sql`${t.descentM} >= 0`),
    check("measurement_grade", sql`${t.maxGradePct} BETWEEN 0 AND 100`),
    check(
      "measurement_yes_complete",
      sql`${t.state} <> 'yes' OR (${t.targetPlaceId} IS NOT NULL AND ${t.toLocation} IS NOT NULL AND (${t.durationS} IS NOT NULL OR ${t.distanceM} IS NOT NULL))`,
    ),
    check("measurement_manual_claim", sql`${t.method} <> 'manual' OR ${t.claimId} IS NOT NULL`),
    // Âncora e regra em índices separados (sem misturar nome de regra e id de lugar).
    uniqueIndex("measurement_anchor_current")
      .on(t.propertyId, t.targetPlaceId, t.mode, t.method)
      .where(sql`${t.isCurrent} AND ${t.ruleKey} IS NULL`),
    uniqueIndex("measurement_rule_current")
      .on(t.propertyId, t.ruleKey, t.mode, t.method)
      .where(sql`${t.isCurrent} AND ${t.ruleKey} IS NOT NULL`),
    index("measurement_rank")
      .on(t.targetPlaceId, t.mode, t.durationS)
      .where(sql`${t.isCurrent} AND ${t.ruleKey} IS NULL`),
    index("measurement_rule")
      .on(t.ruleKey, t.mode, t.durationS)
      .where(sql`${t.isCurrent} AND ${t.ruleKey} IS NOT NULL`),
  ],
);
