import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  timestamp,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { id, updatedAt } from "./columns";
import { attrScope, attrUnit, filterKind, triState, valueType } from "./enums";
import { destination, place } from "./geography";
import { property, roomType } from "./property";
import { claim } from "./provenance";

/** Atributo global (`data/atributos.yaml`, ADR-0012). Abrir uma cidade é configuração. */
export const attributeDefinition = pgTable(
  "attribute_definition",
  {
    id: id(),
    key: text("key").notNull().unique(),
    scope: attrScope("scope").notNull(),
    valueType: valueType("value_type").notNull(),
    label: text("label").notNull(),
    unit: attrUnit("unit"),
    minValue: numeric("min_value"),
    maxValue: numeric("max_value"),
    evidenceRequired: boolean("evidence_required").notNull().default(true),
    reverifyMonths: smallint("reverify_months").notNull().default(12),
    /** null | 'spatial:region:centro-historico' | 'rule:…' */
    derivedBy: text("derived_by"),
    updatedAt: updatedAt(),
  },
  (t) => [check("attribute_unit_number", sql`${t.unit} IS NULL OR ${t.valueType} = 'number'`)],
);

export const attributeEnumValue = pgTable(
  "attribute_enum_value",
  {
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => attributeDefinition.id),
    value: text("value").notNull(),
    label: text("label").notNull(),
    position: smallint("position").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.attributeId, t.value] })],
);

/** Atributo habilitado num destino, com rótulo e filtro locais (`destino.yaml › atributos`). */
export const destinationAttribute = pgTable(
  "destination_attribute",
  {
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => attributeDefinition.id),
    label: text("label").notNull(),
    /** null = só aparece na ficha. */
    filterKind: filterKind("filter_kind"),
    /** Token na URL (`?f=hidro`). */
    filterSlug: text("filter_slug"),
    /** Toggle sobre atributo enum: valor exigido. */
    filterValue: text("filter_value"),
    facetGroup: text("facet_group"),
    facetOrder: smallint("facet_order"),
    isLanding: boolean("is_landing").notNull().default(false),
    landingSlug: text("landing_slug"),
    minResults: smallint("min_results").notNull().default(3),
    requiredForPublish: boolean("required_for_publish").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.destinationId, t.attributeId] }),
    check("destination_attribute_landing", sql`NOT ${t.isLanding} OR ${t.landingSlug} IS NOT NULL`),
    check("destination_attribute_filter_slug", sql`${t.filterKind} IS NULL OR ${t.filterSlug} IS NOT NULL`),
  ],
);

/**
 * Valor resolvido de um atributo: de uma hospedagem (escopos property/location), de um quarto ou de
 * um lugar. Sem linha = `unknown` (§3.1). Para enum e number, `state = 'yes'` = valor presente.
 */
export const attributeValue = pgTable(
  "attribute_value",
  {
    id: id(),
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => attributeDefinition.id),
    propertyId: uuid("property_id").references(() => property.id),
    roomTypeId: uuid("room_type_id").references(() => roomType.id),
    placeId: uuid("place_id").references(() => place.id),
    state: triState("state").notNull(),
    valueEnum: text("value_enum"),
    valueNum: numeric("value_num"),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claim.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("attribute_value_one_subject", sql`num_nonnulls(${t.propertyId}, ${t.roomTypeId}, ${t.placeId}) = 1`),
    check(
      "attribute_value_payload",
      sql`${t.state} = 'yes' OR (${t.valueEnum} IS NULL AND ${t.valueNum} IS NULL)`,
    ),
    check("attribute_value_single_payload", sql`${t.valueEnum} IS NULL OR ${t.valueNum} IS NULL`),
    // Valor de enum precisa existir na definição (MATCH SIMPLE: não se aplica quando value_enum é null).
    foreignKey({
      name: "attribute_value_enum_fk",
      columns: [t.attributeId, t.valueEnum],
      foreignColumns: [attributeEnumValue.attributeId, attributeEnumValue.value],
    }),
    uniqueIndex("av_prop").on(t.attributeId, t.propertyId).where(sql`${t.propertyId} IS NOT NULL`),
    uniqueIndex("av_room").on(t.attributeId, t.roomTypeId).where(sql`${t.roomTypeId} IS NOT NULL`),
    uniqueIndex("av_place").on(t.attributeId, t.placeId).where(sql`${t.placeId} IS NOT NULL`),
    index("av_filter_yes").on(t.attributeId, t.valueEnum).where(sql`${t.state} = 'yes'`),
    index("av_property").on(t.propertyId),
    index("av_room_type").on(t.roomTypeId),
  ],
);

/** Valor típico por mês, exibido com "costuma" (ADR-0014). */
export const placeSeasonality = pgTable(
  "place_seasonality",
  {
    id: id(),
    placeId: uuid("place_id")
      .notNull()
      .references(() => place.id),
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => attributeDefinition.id),
    months: smallint("months").array().notNull(),
    value: text("value").notNull(),
    note: text("note"),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claim.id),
  },
  (t) => [
    check("seasonality_months", sql`${t.months} <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[] AND cardinality(${t.months}) > 0`),
  ],
);

/** Observação datada, exibida só dentro da validade e sempre com a data (ADR-0014). */
export const placeObservation = pgTable(
  "place_observation",
  {
    id: id(),
    placeId: uuid("place_id")
      .notNull()
      .references(() => place.id),
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => attributeDefinition.id),
    value: text("value").notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claim.id),
  },
  (t) => [
    index("place_observation_current").on(t.placeId, t.validUntil),
    check("place_observation_validity", sql`${t.validUntil} > ${t.observedAt}`),
  ],
);
