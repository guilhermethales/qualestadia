import { pgEnum } from "drizzle-orm/pg-core";
import type {
  AttributeScope,
  BookingChannel,
  LocationPrecision,
  MeasurementMethod,
  MeasurementMode,
  MeasurementState,
  MediaAsset,
  PageType,
  PlaceKind,
  Place,
  PropertyKind,
  Region,
  ServiceOffering,
  SlopeClass,
  TriState,
  ValueType,
} from "@qe/domain";

/**
 * Enums do banco. Os que espelham um tipo de `@qe/domain` são conferidos na compilação
 * (`sameAs`): mudar um lado sem o outro quebra o typecheck. Acrescentar valor a um enum do
 * Postgres é `ALTER TYPE … ADD VALUE` numa migração; remover exige recriar o tipo.
 */

type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
function sameAs<T>() {
  return <const V extends readonly string[]>(values: V & (Exact<V[number], T> extends true ? unknown : never)) => values;
}

export const triState = pgEnum("tri_state", sameAs<TriState>()(["yes", "no", "unknown", "not_applicable"]));
export const attrScope = pgEnum(
  "attr_scope",
  sameAs<AttributeScope>()(["property", "room_type", "location", "service", "place"]),
);
export const valueType = pgEnum("value_type", sameAs<ValueType>()(["boolean", "enum", "number"]));
export const attrUnit = pgEnum("attr_unit", ["m", "s", "pct", "count"]);
/** null em `destination_attribute.filter_kind` = só aparece na ficha. */
export const filterKind = pgEnum("filter_kind", ["toggle", "enum_multi", "range", "walk_time"]);

export const propertyKind = pgEnum("property_kind", sameAs<PropertyKind>()(["pousada", "hotel", "chale", "hostel", "casa"]));
/**
 * Estado interno da hospedagem. `published`/`draft` saem dos portões (§4.7); `hidden` é decisão da
 * curadoria; `closed` = encerrada por dois sinais (410); `merged` = absorvida numa junção (ADR-0029),
 * nunca apagada. O formato publicado (`Property.status`) só conhece draft | published | hidden.
 */
export const propertyStatus = pgEnum("property_status", ["draft", "published", "hidden", "closed", "merged"]);
export const locationPrecision = pgEnum(
  "location_precision",
  sameAs<LocationPrecision>()(["entrance", "rooftop", "listing", "approx", "unknown"]),
);

export const regionKind = pgEnum(
  "region_kind",
  sameAs<Region["kind"]>()(["centro_historico", "bairro", "arredores", "praia", "municipio"]),
);
export const placeKind = pgEnum(
  "place_kind",
  sameAs<PlaceKind>()(["praca", "igreja", "estacao", "chafariz", "cais", "praia", "embarque", "supermercado", "mirante", "outro"]),
);
export const placePrecision = pgEnum("place_precision", sameAs<Place["precision"]>()(["exact", "approx"]));
export const placeArticle = pgEnum("place_article", sameAs<NonNullable<Place["article"]>>()(["o", "a", "os", "as"]));

export const measurementMode = pgEnum("measurement_mode", sameAs<MeasurementMode>()(["walk", "drive", "boat"]));
export const measurementMethod = pgEnum(
  "measurement_method",
  sameAs<MeasurementMethod>()(["straight_line", "route_osm", "manual"]),
);
/** Sem medição = sem linha; "desconhecido" nunca é gravado (ADR-0013). */
export const measurementState = pgEnum("measurement_state", sameAs<MeasurementState>()(["yes", "not_applicable"]));
export const slopeClass = pgEnum("slope_class", sameAs<SlopeClass>()(["flat", "gentle", "steep"]));

export const providedBy = pgEnum("provided_by", sameAs<ServiceOffering["providedBy"]>()(["property", "third_party"]));

export const bookingChannel = pgEnum(
  "booking_channel",
  sameAs<BookingChannel>()(["booking", "airbnb", "official_site", "booking_engine"]),
);
/** `expired` não é gravado: é calculado na leitura a partir de `verified_at` (ADR-0017, 14 dias). */
export const linkStatus = pgEnum("link_status", ["ok", "broken", "unknown"]);

export const mediaLicense = pgEnum(
  "media_license",
  sameAs<MediaAsset["license"]>()(["demo", "owner_granted", "own", "licensed_ota", "ota_listing", "cc"]),
);
/** ADR-0009: ativo fica oculto até passar (download, deduplicação, licença). */
export const mediaStatus = pgEnum("media_status", ["pending", "approved", "hidden"]);

export const claimSubject = pgEnum("claim_subject", [
  "property",
  "room_type",
  "place",
  "region",
  "service_offering",
  "booking_link",
  "media_asset",
]);
export const claimDecision = pgEnum("claim_decision", ["suggested", "accepted", "rejected"]);
export const evidenceKind = pgEnum("evidence_kind", [
  "url", // página pública (site oficial, notícia)
  "listing", // anúncio do Booking/Airbnb na data da coleta
  "dataset", // arquivo de dado aberto (Cadastur, Overture)
  "owner_message", // mensagem do proprietário (WhatsApp, e-mail, formulário)
  "site_visit", // visita da curadoria
  "document", // arquivo privado (print, PDF)
]);

export const proposalStatus = pgEnum("proposal_status", ["open", "accepted", "rejected", "superseded"]);
export const runStatus = pgEnum("run_status", ["running", "completed", "failed", "held", "promoted"]);
export const pageType = pgEnum(
  "page_type",
  sameAs<PageType>()(["property", "catalog", "facet", "poi", "collection", "region", "closed", "unknown"]),
);
