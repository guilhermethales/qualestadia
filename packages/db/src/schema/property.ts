import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, geoPoint, id, updatedAt } from "./columns";
import {
  bookingChannel,
  linkStatus,
  locationPrecision,
  mediaLicense,
  mediaStatus,
  propertyKind,
  propertyStatus,
  providedBy,
  triState,
} from "./enums";
import { destination, place, region } from "./geography";
import { attributeDefinition } from "./attributes";
import { claim, externalRef, source } from "./provenance";

/**
 * Hospedagem: o núcleo comum fica em colunas (ADR-0012). Atributos ficam em `attribute_value`.
 * Valores aqui são os resolvidos; cada um aponta para o `claim` que o justifica.
 */
export const property = pgTable(
  "property",
  {
    id: id(),
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    regionId: uuid("region_id").references(() => region.id),
    /** Só URL (ADR-0029). Mudou → `pub.redirect` com 301. */
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    kind: propertyKind("kind").notNull(),
    cnpj: text("cnpj"),
    location: geoPoint("location"),
    locationPrecision: locationPrecision("location_precision").notNull().default("unknown"),
    status: propertyStatus("status").notNull().default("draft"),
    /** Hospedagem absorvida numa junção aponta para a sobrevivente; nunca é apagada. */
    mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => property.id),
    isDemo: boolean("is_demo").notNull().default(false),
    /** Texto editorial (curadoria). Sem filtro, então fica em colunas simples e JSONB (§3.6). */
    summary: text("summary"),
    editorialNote: text("editorial_note"),
    highlights: jsonb("highlights").$type<{ label: string; detail?: string }[]>().notNull().default([]),
    sponsored: boolean("sponsored").notNull().default(false),
    nameClaimId: uuid("name_claim_id").references((): AnyPgColumn => claim.id),
    locationClaimId: uuid("location_claim_id").references((): AnyPgColumn => claim.id),
    /** Primeira vez que entrou numa versão publicada (`publish.destination`). */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /** Encerramento (`status = 'closed'`): a ficha responde 410 (§5.2). */
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /**
     * Última rodada do `media.ingest` que leu um anúncio desta hospedagem. Abaixo do mínimo de fotos,
     * ela volta à rodada depois de 7 dias (não a cada disparo); junção zera, porque chegam anúncios.
     */
    mediaCheckedAt: timestamp("media_checked_at", { withTimezone: true }),
    /**
     * Revisão das regras do resolvedor (`RESOLVER_REVISION`) da última resolução. Regra nova sobe a
     * revisão, e o importador resolve de novo, na rodada seguinte, as que ficaram para trás.
     */
    resolverRevision: integer("resolver_revision").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique().on(t.destinationId, t.slug),
    index("property_location_gix").using("gist", t.location),
    index("property_dest_status").on(t.destinationId, t.status),
    check("property_location_precision", sql`(${t.location} IS NULL) = (${t.locationPrecision} = 'unknown')`),
    check("property_merged", sql`(${t.status} = 'merged') = (${t.mergedIntoId} IS NOT NULL)`),
    check("property_not_self_merged", sql`${t.mergedIntoId} <> ${t.id}`),
    check("property_closed_at", sql`(${t.status} = 'closed') = (${t.closedAt} IS NOT NULL)`),
  ],
);

/** Categoria de quarto ou unidade inteira. Anúncio por quarto do Airbnb vira link do quarto (ADR-0029). */
export const roomType = pgTable(
  "room_type",
  {
    id: id(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => property.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    isWholeUnit: boolean("is_whole_unit").notNull().default(false),
    capacityAdults: smallint("capacity_adults"),
    beds: text("beds"),
    access: text("access"),
    /** A fonte deixou de listar o quarto. Fica guardado para desfazer junções e manter histórico. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [unique().on(t.propertyId, t.slug), check("room_capacity", sql`${t.capacityAdults} > 0`)],
);

/** Serviço oferecido (fornecedor ≠ fonte, ADR-0012): pela hospedagem ou por terceiro. */
export const serviceOffering = pgTable(
  "service_offering",
  {
    id: id(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => property.id),
    /** Atributo com `scope = 'service'` (conferido no domínio). */
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => attributeDefinition.id),
    providedBy: providedBy("provided_by").notNull(),
    providerName: text("provider_name"),
    placeId: uuid("place_id").references(() => place.id),
    included: triState("included").notNull().default("unknown"),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => claim.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("service_property").on(t.propertyId),
    check("service_provider", sql`${t.providedBy} = 'property' OR ${t.providerName} IS NOT NULL`),
  ],
);

/**
 * Link de reserva (ADR-0017, ADR-0028). O ID vai em `/ir/{id}` e no analytics.
 * Válido = `status = 'ok'` e `verified_at` dentro de 14 dias, conferido na leitura e no clique.
 */
export const bookingLink = pgTable(
  "booking_link",
  {
    id: id(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => property.id),
    /** Link de um quarto (anúncio por quarto). null = hospedagem inteira. */
    roomTypeId: uuid("room_type_id").references(() => roomType.id),
    externalRefId: uuid("external_ref_id")
      .unique()
      .references(() => externalRef.id),
    channel: bookingChannel("channel").notNull(),
    url: text("url").notNull(),
    status: linkStatus("status").notNull().default("unknown"),
    /** Última verificação bem-sucedida. */
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /** Última tentativa (com ou sem sucesso). */
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    utm: boolean("utm").notNull().default(false),
    claimId: uuid("claim_id").references(() => claim.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique().on(t.propertyId, t.channel, t.url),
    index("booking_link_property").on(t.propertyId),
    check("booking_link_ok_verified", sql`${t.status} <> 'ok' OR ${t.verifiedAt} IS NOT NULL`),
  ],
);

/**
 * Foto (ADR-0009). Original no R2 (`qe-media`; no staging, `qa-media-staging`), origem registrada para poder retirar por fonte.
 * Fotos do Google nunca entram.
 */
export const mediaAsset = pgTable(
  "media_asset",
  {
    id: id(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => property.id),
    roomTypeId: uuid("room_type_id").references(() => roomType.id),
    /** Chave no bucket `qe-media`; null enquanto o `media.ingest` não terminou. */
    storageKey: text("storage_key"),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => source.id),
    /**
     * Anúncio de onde a foto veio. Desfazer uma junção devolve a foto com o anúncio, inclusive a
     * coletada depois da junção (ADR-0029).
     */
    externalRefId: uuid("external_ref_id").references((): AnyPgColumn => externalRef.id),
    originUrl: text("origin_url"),
    /** sha256 do arquivo: o mesmo arquivo não é aprovado duas vezes na hospedagem. */
    contentHash: text("content_hash"),
    /** dHash de 64 bits (hex): pega a mesma foto recomprimida por outra fonte. */
    perceptualHash: text("perceptual_hash"),
    width: integer("width"),
    height: integer("height"),
    alt: text("alt"),
    license: mediaLicense("license").notNull(),
    credit: text("credit"),
    licenseValidUntil: date("license_valid_until"),
    status: mediaStatus("status").notNull().default("pending"),
    /**
     * Por que ficou oculto: `duplicate`, `too_small`, `too_large`; `merge_duplicate` = a junção
     * trouxe a mesma foto que a sobrevivente já tinha aprovada (desfazer a aprova de novo). A origem
     * fica, para não baixar de novo.
     */
    statusReason: text("status_reason"),
    position: smallint("position"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Só a aprovada é única: a repetida fica oculta com o hash, para a origem das duas ficar registrada.
    uniqueIndex("media_approved_hash").on(t.propertyId, t.contentHash).where(sql`${t.status} = 'approved'`),
    index("media_property").on(t.propertyId, t.status),
    index("media_external_ref").on(t.externalRefId),
    check("media_dimensions", sql`${t.width} > 0 AND ${t.height} > 0`),
    check(
      "media_approved_ready",
      sql`${t.status} <> 'approved' OR (${t.storageKey} IS NOT NULL AND ${t.width} IS NOT NULL AND ${t.height} IS NOT NULL AND ${t.alt} IS NOT NULL)`,
    ),
  ],
);
