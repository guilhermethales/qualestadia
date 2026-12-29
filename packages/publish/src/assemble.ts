import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";
import {
  channelUrlProblem,
  cityStays,
  ENABLED_CHANNELS,
  guideScores,
  isGoogleShown,
  isNearDuplicate,
  isPriceSampleCurrent,
  isListingAmenitiesShown,
  isListingRulesShown,
  isRatingShown,
  MAX_PHOTOS_PER_PROPERTY,
  PRECEDENCE,
  type AttributeMap,
  type AttributeValue,
  type BookingLink,
  type DestinationConfig,
  type GoogleReviews,
  type ListingAmenities,
  type ListingRating,
  type ListingRules,
  type MediaAsset,
  type Measurement,
  type Place,
  type PriceSample,
  neighborMunicipality,
  priceLevels,
  type Property,
  type Region,
  type RoomType,
  type ServiceOffering,
  unitLabels,
} from "@qe/domain";

type Tx = Parameters<Parameters<AnyDatabase["transaction"]>[0]>[0];

/**
 * Montagem da versão publicada de um destino a partir das tabelas internas (§3.1: afirmação →
 * valor resolvido → versão publicada). Só lê: os portões, a troca de slug e a gravação ficam em
 * `publishDestination`.
 *
 * Cada hospedagem vira um documento no formato publicado (`Property` de `@qe/domain`, o mesmo dos
 * JSON fictícios, ADR-0026):
 * - núcleo, texto editorial e região (a que contém a coordenada);
 * - atributos e quartos resolvidos, cada valor com a evidência em texto público ("informado no
 *   anúncio do Booking") e a data da observação; nada do texto privado da evidência sai daqui;
 * - medições de `measurement_effective` (manual > rota; coordenada que mudou > 25 m não vale);
 * - links verificados (`ok`) de canal habilitado e com URL do domínio do canal (ADR-0028);
 * - fotos aprovadas na ordem da precedência de mídia, sem a mesma foto recomprimida vinda de outra
 *   fonte (dHash) e com no máximo 30 (ADR-0009, ADR-0039: o que a junção deixou para a publicação);
 * - nota, comodidades, regras da casa e amostras de preço válidas de cada anúncio com link publicado, e o nível de preço calculado
 *   com o destino inteiro (ADR-0017, ADR-0027);
 * - nota, contagem e resumo aprovado do Google Maps, dentro da validade (ADR-0033), e a nota do guia, com a
 *   régua do destino inteiro (ADR-0034);
 * - descrição gerada aprovada, só quando não há `summary` da curadoria e o destino tem
 *   `descricao.publicar` (ADR-0036).
 */
export interface AssembleInput {
  destinationId: string;
  config: DestinationConfig;
  now: Date;
  /** Endereço público do bucket de mídia (`R2_MEDIA_PUBLIC_URL`): `src` = base + chave. */
  mediaBaseUrl?: string;
}

export interface InternalProperty {
  id: string;
  slug: string;
  name: string;
  status: "draft" | "published" | "hidden" | "closed" | "merged";
  isDemo: boolean;
  mergedIntoId: string | null;
  closedAt: Date | null;
  publishedAt: Date | null;
  regionSlug: string | null;
  location: { lat: number; lng: number } | null;
  locationPrecision: Property["locationPrecision"];
}

export interface Assembled {
  properties: InternalProperty[];
  /** Documento de cada hospedagem candidata (rascunho ou publicada) com coordenada; sem `updatedAt` definitivo. */
  docs: Map<string, Property>;
  regions: Region[];
  places: Place[];
  /** Google Maps: saldo dos comentários (0 a 1) e quem já foi procurada, para a nota do guia. */
  reviews: { sentiment: ReadonlyMap<string, number>; enrolled: ReadonlySet<string> };
}

export class AssembleError extends Error {
  override name = "AssembleError";
}

const day = (d: Date) => d.toISOString().slice(0, 10);

const rowsOf = <T>(r: unknown): T[] => (Array.isArray(r) ? (r as T[]) : ((r as { rows: T[] }).rows ?? []));

/** Texto público da evidência de um valor: de onde veio, sem o conteúdo da evidência (§5.3). */
export function evidenceLabel(sourceKey: string, evidenceKind: string | null): string | undefined {
  if (sourceKey === "curadoria") {
    switch (evidenceKind) {
      case "owner_message":
        return "confirmado pela hospedagem";
      case "site_visit":
        return "verificado no local";
      case "url":
        return "conferido em página pública";
      case "listing":
        return "conferido no anúncio";
      case "dataset":
        return "conferido em base pública";
      case "document":
        return "conferido em documento";
      default:
        return "conferido pela curadoria";
    }
  }
  const bySource: Record<string, string> = {
    proprietario: "informado pela hospedagem",
    booking_coleta: "informado no anúncio do Booking",
    airbnb_coleta: "informado no anúncio do Airbnb",
    booking_demand: "informado pelo Booking",
    site_oficial: "informado no site oficial",
  };
  return bySource[sourceKey];
}

const REGION_ORDER: Record<Region["kind"], number> = { centro_historico: 0, bairro: 1, praia: 2, municipio: 3, arredores: 4 };

export async function assembleDestination(tx: Tx, input: AssembleInput): Promise<Assembled> {
  const { destinationId, config, now } = input;
  const p = schema.property;
  const inDest = tx.select({ id: p.id }).from(p).where(eq(p.destinationId, destinationId));
  const roomsInDest = tx
    .select({ id: schema.roomType.id })
    .from(schema.roomType)
    .innerJoin(p, eq(p.id, schema.roomType.propertyId))
    .where(eq(p.destinationId, destinationId));
  const placesInDest = tx.select({ id: schema.place.id }).from(schema.place).where(eq(schema.place.destinationId, destinationId));

  const av = schema.attributeValue;
  const ad = schema.attributeDefinition;
  const c = schema.claim;
  const src = schema.source;
  const ev = schema.evidence;
  const rt = schema.roomType;
  const ma = schema.mediaAsset;
  const bl = schema.bookingLink;
  const so = schema.serviceOffering;
  const pl = schema.place;

  const lr = schema.listingRating;
  const la = schema.listingAmenities;
  const pq = schema.priceQuote;
  const pd = schema.propertyDescription;
  const er = schema.externalRef;
  const rs = schema.reviewSummary;
  const gp = schema.googlePlace;

  const [props, regions, places, attrs, rooms, links, media, services, measurements, seasonality, observations, ratings, amenityLists, quotes, descriptions, googleRefs, googlePlaces] = await Promise.all([
    tx
      .select({
        id: p.id,
        slug: p.slug,
        name: p.name,
        kind: p.kind,
        status: p.status,
        isDemo: p.isDemo,
        mergedIntoId: p.mergedIntoId,
        closedAt: p.closedAt,
        publishedAt: p.publishedAt,
        regionSlug: schema.region.slug,
        location: p.location,
        locationPrecision: p.locationPrecision,
        summary: p.summary,
        editorialNote: p.editorialNote,
        highlights: p.highlights,
        sponsored: p.sponsored,
      })
      .from(p)
      .leftJoin(schema.region, eq(schema.region.id, p.regionId))
      .where(eq(p.destinationId, destinationId))
      .orderBy(p.id),
    tx.select().from(schema.region).where(eq(schema.region.destinationId, destinationId)),
    tx.select().from(pl).where(eq(pl.destinationId, destinationId)),
    tx
      .select({
        propertyId: av.propertyId,
        roomTypeId: av.roomTypeId,
        placeId: av.placeId,
        key: ad.key,
        valueType: ad.valueType,
        state: av.state,
        valueEnum: av.valueEnum,
        valueNum: av.valueNum,
        observedAt: c.observedAt,
        sourceKey: src.key,
        evidenceKind: ev.kind,
      })
      .from(av)
      .innerJoin(ad, eq(ad.id, av.attributeId))
      .innerJoin(c, eq(c.id, av.claimId))
      .innerJoin(src, eq(src.id, c.sourceId))
      .leftJoin(ev, eq(ev.id, c.evidenceId))
      .where(sql`${av.propertyId} IN ${inDest} OR ${av.roomTypeId} IN ${roomsInDest} OR ${av.placeId} IN ${placesInDest}`),
    tx
      .select()
      .from(rt)
      .where(and(inArray(rt.propertyId, inDest), isNull(rt.removedAt))),
    tx
      .select({
        id: bl.id,
        propertyId: bl.propertyId,
        channel: bl.channel,
        url: bl.url,
        status: bl.status,
        verifiedAt: bl.verifiedAt,
        utm: bl.utm,
        roomTypeId: bl.roomTypeId,
        externalRefId: bl.externalRefId,
        listingName: sql<string | null>`${er.signals}->>'name'`,
      })
      .from(bl)
      .leftJoin(er, eq(er.id, bl.externalRefId))
      // Os que não estão no ar também: uma casa continua sendo uma entre várias quando as outras saem.
      .where(inArray(bl.propertyId, inDest)),
    tx
      .select({
        id: ma.id,
        propertyId: ma.propertyId,
        roomTypeId: ma.roomTypeId,
        storageKey: ma.storageKey,
        contentHash: ma.contentHash,
        perceptualHash: ma.perceptualHash,
        width: ma.width,
        height: ma.height,
        alt: ma.alt,
        license: ma.license,
        credit: ma.credit,
        licenseValidUntil: ma.licenseValidUntil,
        position: ma.position,
        createdAt: ma.createdAt,
        sourceKey: src.key,
      })
      .from(ma)
      .innerJoin(src, eq(src.id, ma.sourceId))
      .where(and(inArray(ma.propertyId, inDest), eq(ma.status, "approved"))),
    tx
      .select({
        propertyId: so.propertyId,
        key: ad.key,
        providedBy: so.providedBy,
        providerName: so.providerName,
        placeSlug: pl.slug,
        included: so.included,
      })
      .from(so)
      .innerJoin(ad, eq(ad.id, so.attributeId))
      .leftJoin(pl, eq(pl.id, so.placeId))
      .where(inArray(so.propertyId, inDest)),
    tx.execute(sql`
      SELECT me.property_id, pl.slug AS place, me.rule_key, me.mode, me.method, me.state, me.distance_m, me.duration_s,
             me.ascent_m, me.descent_m, me.max_grade_pct, me.slope_class, me.computed_at, me.note
      FROM measurement_effective me
      JOIN property p ON p.id = me.property_id
      JOIN place pl ON pl.id = me.target_place_id
      WHERE p.destination_id = ${destinationId}`),
    tx
      .select({ placeId: schema.placeSeasonality.placeId, key: ad.key, months: schema.placeSeasonality.months, value: schema.placeSeasonality.value, note: schema.placeSeasonality.note })
      .from(schema.placeSeasonality)
      .innerJoin(ad, eq(ad.id, schema.placeSeasonality.attributeId))
      .where(inArray(schema.placeSeasonality.placeId, placesInDest)),
    tx
      .select({
        placeId: schema.placeObservation.placeId,
        key: ad.key,
        value: schema.placeObservation.value,
        observedAt: schema.placeObservation.observedAt,
        validUntil: schema.placeObservation.validUntil,
        sourceKey: src.key,
      })
      .from(schema.placeObservation)
      .innerJoin(ad, eq(ad.id, schema.placeObservation.attributeId))
      .innerJoin(c, eq(c.id, schema.placeObservation.claimId))
      .innerJoin(src, eq(src.id, c.sourceId))
      .where(and(inArray(schema.placeObservation.placeId, placesInDest), sql`${schema.placeObservation.validUntil} > ${now.toISOString()}::timestamptz`)),
    tx
      .select({
        externalRefId: lr.externalRefId,
        score: lr.score,
        scale: lr.scale,
        reviewCount: lr.reviewCount,
        subscores: lr.subscores,
        observedAt: lr.observedAt,
      })
      .from(lr)
      .innerJoin(bl, eq(bl.externalRefId, lr.externalRefId))
      .where(and(inArray(bl.propertyId, inDest), eq(bl.status, "ok"))),
    tx
      .select({ externalRefId: la.externalRefId, groups: la.groups, houseRules: la.houseRules, observedAt: la.observedAt })
      .from(la)
      .innerJoin(bl, eq(bl.externalRefId, la.externalRefId))
      .where(and(inArray(bl.propertyId, inDest), eq(bl.status, "ok"))),
    tx
      .select({
        externalRefId: pq.externalRefId,
        roomTypeId: pq.roomTypeId,
        checkin: pq.checkin,
        checkout: pq.checkout,
        adults: pq.adults,
        children: pq.children,
        amountMin: pq.amountMin,
        per: pq.per,
        taxesIncluded: pq.taxesIncluded,
        collectedAt: pq.collectedAt,
        validUntil: pq.validUntil,
      })
      .from(pq)
      .innerJoin(bl, eq(bl.externalRefId, pq.externalRefId))
      .where(
        and(
          inArray(bl.propertyId, inDest),
          eq(bl.status, "ok"),
          eq(pq.kind, "quote"),
          sql`${pq.validUntil} > ${now.toISOString()}::timestamptz`,
        ),
      ),
    tx
      .select({ propertyId: pd.propertyId, text: pd.text, generatedAt: pd.generatedAt })
      .from(pd)
      .where(and(inArray(pd.propertyId, inDest), eq(pd.status, "approved"))),
    tx
      .select({
        propertyId: er.propertyId,
        score: lr.score,
        reviewCount: lr.reviewCount,
        observedAt: lr.observedAt,
        status: rs.status,
        text: rs.text,
        praises: rs.praises,
        concerns: rs.concerns,
        sentiment: rs.sentiment,
        reviewsRead: rs.reviewsRead,
        generatedAt: rs.generatedAt,
      })
      .from(er)
      .innerJoin(src, and(eq(src.id, er.sourceId), eq(src.key, "google_coleta")))
      .innerJoin(lr, eq(lr.externalRefId, er.id))
      .leftJoin(rs, eq(rs.externalRefId, er.id))
      .where(inArray(er.propertyId, inDest))
      .orderBy(er.id),
    tx.select({ propertyId: gp.propertyId }).from(gp).where(inArray(gp.propertyId, inDest)),
  ]);

  // Valores de atributo por sujeito.
  const toValue = (a: (typeof attrs)[number]): AttributeValue => {
    const v: AttributeValue = { state: a.state };
    if (a.state === "yes" && a.valueType === "enum" && a.valueEnum !== null) v.value = a.valueEnum;
    if (a.state === "yes" && a.valueType === "number" && a.valueNum !== null) v.value = Number(a.valueNum);
    const label = evidenceLabel(a.sourceKey, a.evidenceKind);
    if (label) v.evidence = label;
    v.verifiedAt = day(a.observedAt);
    return v;
  };
  const attrMap = (rows: typeof attrs): AttributeMap =>
    Object.fromEntries(rows.sort((x, y) => x.key.localeCompare(y.key)).map((a) => [a.key, toValue(a)]));
  const group = <T, K>(rows: T[], key: (r: T) => K | null | undefined) => {
    const m = new Map<K, T[]>();
    for (const r of rows) {
      const k = key(r);
      if (k === null || k === undefined) continue;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  };
  const attrsByProperty = group(attrs, (a) => a.propertyId);
  const attrsByRoom = group(attrs, (a) => a.roomTypeId);
  const attrsByPlace = group(attrs, (a) => a.placeId);

  // Lugares: âncoras na ordem do destino.yaml, depois o resto por nome.
  const anchorOrder = new Map(config.anchors.map((a, i) => [a, i]));
  const seasonByPlace = group(seasonality, (s) => s.placeId);
  const obsByPlace = group(observations, (o) => o.placeId);
  const outPlaces: Place[] = places
    .map((x) => {
      const doc: Place = {
        slug: x.slug,
        name: x.name,
        kind: x.kind,
        lat: x.location.lat,
        lng: x.location.lng,
        precision: x.precision,
        isAnchor: x.isAnchor,
        attributes: attrMap(attrsByPlace.get(x.id) ?? []),
      };
      if (x.osmRef) doc.osmRef = x.osmRef;
      if (x.article) doc.article = x.article;
      if (x.description) doc.description = x.description;
      const seasons = seasonByPlace.get(x.id);
      if (seasons?.length)
        doc.seasonality = seasons
          .map((s) => ({ attribute: s.key, months: [...s.months].sort((a, b) => a - b), value: s.value, ...(s.note ? { note: s.note } : {}) }))
          .sort((a, b) => a.attribute.localeCompare(b.attribute) || a.value.localeCompare(b.value));
      const obs = obsByPlace.get(x.id);
      if (obs?.length)
        doc.observations = obs
          .map((o) => ({
            attribute: o.key,
            value: o.value,
            observedAt: day(o.observedAt),
            validUntil: day(o.validUntil),
            source: evidenceLabel(o.sourceKey, null) ?? o.sourceKey,
          }))
          .sort((a, b) => b.observedAt.localeCompare(a.observedAt));
      return doc;
    })
    .sort((a, b) => (anchorOrder.get(a.slug) ?? Infinity) - (anchorOrder.get(b.slug) ?? Infinity) || a.name.localeCompare(b.name, "pt-BR"));

  const outRegions: Region[] = regions
    .map((r) => ({ slug: r.slug, name: r.name, kind: r.kind, ...(r.description ? { description: r.description } : {}) }))
    .sort((a, b) => REGION_ORDER[a.kind] - REGION_ORDER[b.kind] || a.name.localeCompare(b.name, "pt-BR"));

  // Quartos publicados (os que a fonte ainda lista), por hospedagem.
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const roomsByProperty = group(rooms, (r) => r.propertyId);
  const linksByProperty = group(links, (l) => l.propertyId);
  const mediaByProperty = group(media, (m) => m.propertyId);
  const servicesByProperty = group(services, (s) => s.propertyId);
  const ratingByRef = new Map(ratings.map((r) => [r.externalRefId, r]));
  const amenitiesByRef = new Map(amenityLists.map((a) => [a.externalRefId, a]));
  const quotesByRef = group(quotes, (q) => q.externalRefId);
  // Junção de duas fichas pode deixar dois lugares: vale o de mais avaliações.
  const googleByProperty = new Map<string, { doc: GoogleReviews; sentiment: number | null }>();
  for (const g of googleRefs) {
    const doc: GoogleReviews = { score: Number(g.score), reviewCount: g.reviewCount, observedAt: day(g.observedAt) };
    if (!isGoogleShown(doc, now) || (googleByProperty.get(g.propertyId!)?.doc.reviewCount ?? -1) >= doc.reviewCount) continue;
    if (g.status === "approved" && g.text)
      doc.summary = {
        text: g.text,
        praises: g.praises!.map((t) => t.theme),
        concerns: g.concerns!.map((t) => t.theme),
        reviewsRead: g.reviewsRead!,
        generatedAt: day(g.generatedAt!),
      };
    googleByProperty.set(g.propertyId!, { doc, sentiment: g.sentiment });
  }
  const descriptionByProperty = new Map(descriptions.map((d) => [d.propertyId, d]));
  type MRow = {
    property_id: string;
    place: string;
    rule_key: string | null;
    mode: Measurement["mode"];
    method: Measurement["method"];
    state: Measurement["state"];
    distance_m: number | null;
    duration_s: number | null;
    ascent_m: number | null;
    descent_m: number | null;
    max_grade_pct: string | number | null;
    slope_class: Measurement["slopeClass"] | null;
    computed_at: string | Date;
    note: string | null;
  };
  const measByProperty = group(rowsOf<MRow>(measurements), (m) => m.property_id);

  const mediaRank = (sourceKey: string) => {
    const i = (PRECEDENCE.midia as readonly string[]).indexOf(sourceKey);
    return i < 0 ? PRECEDENCE.midia.length : i;
  };
  if (media.length > 0 && !input.mediaBaseUrl) throw new AssembleError("há fotos aprovadas e falta o endereço público da mídia (R2_MEDIA_PUBLIC_URL)");
  const mediaBase = (input.mediaBaseUrl ?? "").replace(/\/+$/, "");

  const internal: InternalProperty[] = props.map((x) => ({
    id: x.id,
    slug: x.slug,
    name: x.name,
    status: x.status,
    isDemo: x.isDemo,
    mergedIntoId: x.mergedIntoId,
    closedAt: x.closedAt,
    publishedAt: x.publishedAt,
    regionSlug: x.regionSlug,
    location: x.location,
    locationPrecision: x.locationPrecision,
  }));

  const docs = new Map<string, Property>();
  for (const x of props) {
    // A oculta não vai ao ar, mas conta na régua do nível de preço, como o rascunho (ADR-0045).
    if (x.status !== "draft" && x.status !== "published" && x.status !== "hidden") continue;
    if (x.isDemo || !x.location) continue;

    const roomRows = (roomsByProperty.get(x.id) ?? []).sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.slug.localeCompare(b.slug));
    const outRooms: RoomType[] = roomRows.map((r) => {
      const room: RoomType = { slug: r.slug, name: r.name, attributes: attrMap(attrsByRoom.get(r.id) ?? []) };
      if (r.capacityAdults !== null) room.capacityAdults = r.capacityAdults;
      if (r.beds) room.beds = r.beds;
      if (r.access) room.access = r.access;
      return room;
    });

    const outLinks: BookingLink[] = [];
    const outRatings: ListingRating[] = [];
    const outAmenities: ListingAmenities[] = [];
    const outRules: ListingRules[] = [];
    const outSamples: PriceSample[] = [];
    const ownLinks = (linksByProperty.get(x.id) ?? []).sort((a, b) => a.channel.localeCompare(b.channel) || a.id.localeCompare(b.id));
    // Várias casas numa ficha: cada anúncio leva o rótulo da sua (ADR-0029).
    const units = new Map(
      [...group(ownLinks, (l) => l.channel).values()].flatMap((ls) => [...unitLabels(x.name, ls.map((l) => ({ id: l.id, name: l.listingName, room: !!l.roomTypeId })))]),
    );
    for (const l of ownLinks) {
      if (l.status !== "ok") continue;
      if (!ENABLED_CHANNELS.has(l.channel) || !l.verifiedAt) continue;
      if (channelUrlProblem(l.channel, l.url)) continue;
      const room = l.roomTypeId ? roomById.get(l.roomTypeId) : undefined;
      // Link de um quarto que a fonte deixou de listar: o anúncio também saiu.
      if (l.roomTypeId && !room) continue;
      const link: BookingLink = { id: l.id, channel: l.channel, url: l.url, verifiedAt: day(l.verifiedAt), status: "ok" };
      if (room) link.roomType = room.slug;
      const unit = units.get(l.id);
      if (unit) link.unit = unit;
      if (l.utm) link.utm = true;
      outLinks.push(link);
      if (!l.externalRefId || (l.channel !== "booking" && l.channel !== "airbnb")) continue;
      const channel = l.channel;

      // Nota do anúncio (ADR-0017): só com avaliações suficientes e leitura dentro da validade.
      const r = ratingByRef.get(l.externalRefId);
      if (r) {
        const rating: ListingRating = {
          linkId: l.id,
          channel,
          score: Number(r.score),
          scale: r.scale,
          reviewCount: r.reviewCount,
          observedAt: day(r.observedAt),
        };
        if (r.subscores.length) rating.subscores = r.subscores;
        if (isRatingShown(rating, now)) outRatings.push(rating);
      }

      // Lista de comodidades do anúncio (ADR-0017): leitura dentro da validade.
      const a = amenitiesByRef.get(l.externalRefId);
      if (a) {
        const list: ListingAmenities = { linkId: l.id, channel, groups: a.groups, observedAt: day(a.observedAt) };
        if (isListingAmenitiesShown(list, now)) outAmenities.push(list);
        // Regras da casa (ADR-0039): da mesma leitura, com a mesma validade.
        if (a.houseRules) {
          const rules: ListingRules = { linkId: l.id, channel, ...a.houseRules, observedAt: day(a.observedAt) };
          if (isListingRulesShown(rules, now)) outRules.push(rules);
        }
      }

      // Amostras de preço válidas do anúncio (ADR-0027); quarto que a fonte deixou de listar fica fora.
      for (const q of quotesByRef.get(l.externalRefId) ?? []) {
        const qRoom = q.roomTypeId ? roomById.get(q.roomTypeId) : undefined;
        if ((q.roomTypeId && !qRoom) || q.per !== "total") continue;
        const sample: PriceSample = {
          linkId: l.id,
          channel,
          checkin: q.checkin,
          checkout: q.checkout,
          adults: q.adults,
          total: q.amountMin,
          taxesIncluded: q.taxesIncluded,
          collectedAt: q.collectedAt.toISOString(),
          validUntil: q.validUntil.toISOString(),
        };
        if (q.children) sample.children = q.children;
        if (qRoom) sample.roomType = qRoom.slug;
        if (isPriceSampleCurrent(sample, now)) outSamples.push(sample);
      }
    }
    // A coleta mais recente de cada estadia (anúncio, quarto, datas e ocupação) vence as anteriores.
    const latestSamples = new Map<string, PriceSample>();
    for (const q of outSamples) {
      const k = [q.linkId, q.roomType ?? "", q.checkin, q.checkout, q.adults, q.children ?? 0].join("|");
      const cur = latestSamples.get(k);
      if (!cur || q.collectedAt > cur.collectedAt) latestSamples.set(k, q);
    }
    const priceSamples = [...latestSamples.values()].sort(
      (a, b) =>
        a.checkin.localeCompare(b.checkin) ||
        a.channel.localeCompare(b.channel) ||
        a.linkId.localeCompare(b.linkId) ||
        (a.roomType ?? "").localeCompare(b.roomType ?? "") ||
        a.adults - b.adults ||
        (a.children ?? 0) - (b.children ?? 0),
    );
    outRatings.sort((a, b) => a.channel.localeCompare(b.channel) || a.linkId.localeCompare(b.linkId));
    outAmenities.sort((a, b) => a.channel.localeCompare(b.channel) || a.linkId.localeCompare(b.linkId));
    outRules.sort((a, b) => a.channel.localeCompare(b.channel) || a.linkId.localeCompare(b.linkId));

    const outMedia: MediaAsset[] = [];
    const seenHashes = new Set<string>();
    const looks: string[] = [];
    const today = day(now);
    const ordered = (mediaByProperty.get(x.id) ?? []).sort(
      (a, b) =>
        mediaRank(a.sourceKey) - mediaRank(b.sourceKey) ||
        (a.position ?? Infinity) - (b.position ?? Infinity) ||
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    );
    for (const m of ordered) {
      if (outMedia.length >= MAX_PHOTOS_PER_PROPERTY) break;
      if (!m.storageKey || !m.width || !m.height || !m.alt) continue;
      // Licença vencida sai da página (media.license_expiry).
      if (m.licenseValidUntil && m.licenseValidUntil < today) continue;
      if (m.contentHash && seenHashes.has(m.contentHash)) continue;
      if (m.perceptualHash && looks.some((h) => isNearDuplicate(h, m.perceptualHash!))) continue;
      if (m.contentHash) seenHashes.add(m.contentHash);
      if (m.perceptualHash) looks.push(m.perceptualHash);
      const asset: MediaAsset = { src: `${mediaBase}/${m.storageKey}`, alt: m.alt, width: m.width, height: m.height, license: m.license };
      if (m.credit) asset.credit = m.credit;
      const room = m.roomTypeId ? roomById.get(m.roomTypeId) : undefined;
      if (room) asset.roomType = room.slug;
      outMedia.push(asset);
    }

    const outServices: ServiceOffering[] = (servicesByProperty.get(x.id) ?? [])
      .map((s) => {
        const o: ServiceOffering = { service: s.key, providedBy: s.providedBy, included: s.included };
        if (s.providerName) o.providerName = s.providerName;
        if (s.placeSlug) o.place = s.placeSlug;
        return o;
      })
      .sort((a, b) => a.service.localeCompare(b.service) || (a.providerName ?? "").localeCompare(b.providerName ?? ""));

    // Região vizinha fica longe demais para ir a pé às âncoras: "2 h a pé" não ajuda, e a página diz a distância de carro.
    const walkable = !neighborMunicipality(config, x.regionSlug ?? undefined);
    const outMeasurements: Measurement[] = (measByProperty.get(x.id) ?? [])
      .filter((m) => walkable || m.mode !== "walk")
      .map((m) => {
        const o: Measurement = {
          target: m.rule_key ? { place: m.place, rule: m.rule_key } : { place: m.place },
          mode: m.mode,
          method: m.method,
          state: m.state,
          computedAt: day(new Date(m.computed_at)),
        };
        if (m.distance_m !== null) o.distanceM = m.distance_m;
        if (m.duration_s !== null) o.durationS = m.duration_s;
        if (m.ascent_m !== null) o.ascentM = m.ascent_m;
        if (m.descent_m !== null) o.descentM = m.descent_m;
        if (m.max_grade_pct !== null) o.maxGradePct = Number(m.max_grade_pct);
        if (m.slope_class) o.slopeClass = m.slope_class;
        if (m.note) o.note = m.note;
        return o;
      })
      .sort((a, b) => `${a.target.rule ?? ""}/${a.target.place}/${a.mode}`.localeCompare(`${b.target.rule ?? ""}/${b.target.place}/${b.mode}`));

    const doc: Property = {
      id: x.id,
      slug: x.slug,
      name: x.name,
      kind: x.kind,
      region: x.regionSlug ?? "",
      status: "published",
      isDemo: false,
      lat: x.location.lat,
      lng: x.location.lng,
      locationPrecision: x.locationPrecision,
      highlights: x.highlights ?? [],
      attributes: attrMap(attrsByProperty.get(x.id) ?? []),
      rooms: outRooms,
      services: outServices,
      measurements: outMeasurements,
      links: outLinks,
      media: outMedia,
      // Data provisória: a publicação troca pela data da última mudança visível.
      updatedAt: day(now),
    };
    if (x.summary) doc.summary = x.summary;
    else if (config.description?.publish) {
      // A curadoria vence a descrição gerada; a gerada só vai ao ar com o destino calibrado (ADR-0036).
      const d = descriptionByProperty.get(x.id);
      if (d?.text) doc.description = { text: d.text, generatedAt: day(d.generatedAt) };
    }
    if (outRatings.length) doc.ratings = outRatings;
    if (outAmenities.length) doc.listingAmenities = outAmenities;
    if (outRules.length) doc.listingRules = outRules;
    if (priceSamples.length) doc.priceSamples = priceSamples;
    const google = config.googleReviews ? googleByProperty.get(x.id) : undefined;
    if (google) doc.google = google.doc;
    if (x.editorialNote) doc.editorialNote = x.editorialNote;
    if (x.sponsored) doc.sponsored = true;
    docs.set(x.id, doc);
  }

  // Nível de preço (ADR-0027): na primeira ocupação do destino, com os quartis só das hospedagens da cidade.
  const occupancy = config.prices.occupancies[0];
  if (occupancy) {
    const all = [...docs.values()];
    const levels = priceLevels(all, occupancy, cityStays(all, config));
    const byLink = new Map(levels.map((l) => [l.linkId, l]));
    for (const doc of docs.values()) {
      const own = doc.links.map((l) => byLink.get(l.id)).filter((l) => l !== undefined);
      if (own.length) doc.priceLevels = own;
    }
  }

  const reviews = {
    sentiment: new Map([...googleByProperty].flatMap(([id, g]) => (g.sentiment !== null ? [[id, g.sentiment] as const] : []))),
    enrolled: new Set([...googlePlaces.map((g) => g.propertyId), ...googleByProperty.keys()]),
  };
  return { properties: internal, docs, regions: outRegions, places: outPlaces, reviews };
}

/**
 * Nota do guia (ADR-0034), gravada nas fichas. Roda depois do portão: a régua são todas as que vão ao ar
 * na cidade e podem ser reservadas (as de região vizinha ficam sem nota), mesmo quando só as do piloto mostram a nota.
 */
export function applyGuideScores(published: Property[], config: DestinationConfig, reviews: Assembled["reviews"]): void {
  const occupancy = config.prices.occupancies[0];
  if (!config.guideScore || !occupancy) return;
  const scores = guideScores(cityStays(published, config).filter((p) => p.links.length > 0), { config: config.guideScore, occupancy, sentiment: reviews.sentiment });
  for (const doc of published) {
    const score = scores.get(doc.id);
    if (score && (config.guideScore.scope === "all" || reviews.enrolled.has(doc.id))) doc.guideScore = score;
  }
}

/** Hospedagens com proposta de junção aberta, que segura a publicação de quem não tem coordenada exata (ADR-0029). */
export async function pendingMerges(tx: Tx, destinationId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ propertyId: schema.proposal.propertyId, payload: schema.proposal.payload })
    .from(schema.proposal)
    .where(and(eq(schema.proposal.destinationId, destinationId), eq(schema.proposal.status, "open"), eq(schema.proposal.kind, "merge")));
  const pendingMerge = new Set<string>();
  for (const r of rows) {
    const pl = r.payload as { a?: { propertyId?: string }; b?: { propertyId?: string } };
    for (const id of [pl.a?.propertyId, pl.b?.propertyId, r.propertyId]) if (id) pendingMerge.add(id);
  }
  return pendingMerge;
}

/** Hospedagens com fato vigente da curadoria: o slug delas é o nome do arquivo e não muda sozinho. */
export async function curatedProperties(tx: Tx, destinationId: string): Promise<Set<string>> {
  const rows = await tx
    .selectDistinct({ id: schema.claim.subjectId })
    .from(schema.claim)
    .innerJoin(schema.source, eq(schema.source.id, schema.claim.sourceId))
    .innerJoin(schema.property, eq(schema.property.id, schema.claim.subjectId))
    .where(
      and(
        eq(schema.source.key, "curadoria"),
        eq(schema.claim.subjectType, "property"),
        isNull(schema.claim.validTo),
        eq(schema.property.destinationId, destinationId),
      ),
    );
  return new Set(rows.map((r) => r.id));
}
