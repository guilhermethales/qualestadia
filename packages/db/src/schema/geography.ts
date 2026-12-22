import { bigint, boolean, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { createdAt, geoLineString, geoMultiPolygon, geoPoint, id, updatedAt } from "./columns";
import { placeArticle, placeKind, placePrecision, regionKind } from "./enums";
import { publication } from "./publication";

/** Destino (cidade ou área turística, ADR-0003). Configuração vem de `data/destinos/<slug>/destino.yaml`. */
export const destination = pgTable(
  "destination",
  {
    id: id(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    area: geoMultiPolygon("area"),
    /** Versão publicada que o site lê (ADR-0005). Desfazer = apontar para uma anterior. */
    currentPublicationId: bigint("current_publication_id", { mode: "number" }),
    /** Faixas de inclinação (`destino.yaml › inclinacao`). */
    slopeFlatMaxPct: integer("slope_flat_max_pct").notNull().default(5),
    slopeGentleMaxPct: integer("slope_gentle_max_pct").notNull().default(10),
    /**
     * Último pedido de publicação do worker depois de uma mudança, gravado antes de o pedido entrar
     * na fila. Mais novo que `publish_checked_at` = pedido ainda não atendido; se o pedido se perdeu
     * (Redis), o `sweeper.reconcile` pede de novo.
     */
    publishRequestedAt: timestamp("publish_requested_at", { withTimezone: true }),
    /**
     * Início da última publicação que olhou o destino inteiro (publicou, nada mudou, nada aprovado ou
     * segura depois de um desfazer). Pedido feito antes disso já foi atendido.
     */
    publishCheckedAt: timestamp("publish_checked_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Composta: a versão apontada precisa ser deste destino, não só existir.
    foreignKey({
      name: "destination_current_publication_fk",
      columns: [t.id, t.currentPublicationId],
      foreignColumns: [publication.destinationId, publication.id],
    }),
  ],
);

/** Municípios do destino; filtro do Cadastur (UF + nome; IBGE quando houver). */
export const destinationMunicipality = pgTable(
  "destination_municipality",
  {
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    uf: text("uf").notNull(),
    name: text("name").notNull(),
    ibge: integer("ibge"),
  },
  (t) => [primaryKey({ columns: [t.destinationId, t.uf, t.name] })],
);

export const region = pgTable(
  "region",
  {
    id: id(),
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    kind: regionKind("kind").notNull(),
    description: text("description"),
    area: geoMultiPolygon("area"),
    updatedAt: updatedAt(),
  },
  (t) => [unique().on(t.destinationId, t.slug), index("region_area_gix").using("gist", t.area)],
);

/** Lugares e pontos de interesse (igreja, praça, estação, praia, embarque). */
export const place = pgTable(
  "place",
  {
    id: id(),
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    kind: placeKind("kind").notNull(),
    location: geoPoint("location").notNull(),
    /** `approx` nunca é usado para medir rota exibida. */
    precision: placePrecision("precision").notNull(),
    area: geoMultiPolygon("area"),
    isAnchor: boolean("is_anchor").notNull().default(false),
    osmRef: text("osm_ref"),
    article: placeArticle("article"),
    description: text("description"),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique().on(t.destinationId, t.slug),
    index("place_location_gix").using("gist", t.location),
    index("place_dest_kind").on(t.destinationId, t.kind),
  ],
);

/** Rotas turísticas (ex.: Rota Ecológica dos Milagres). */
export const route = pgTable(
  "route",
  {
    id: id(),
    destinationId: uuid("destination_id")
      .notNull()
      .references(() => destination.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    path: geoLineString("path").notNull(),
  },
  (t) => [unique().on(t.destinationId, t.slug)],
);
