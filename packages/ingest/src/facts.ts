import { amenityAttributes, notOfferedAttributes, type AmenityMap } from "@qe/content";
import type { ExternalRefSignals } from "@qe/db/schema";
import { bookingUnitSlug } from "@qe/domain";
import type { AdapterKey, ExternalRecord } from "@qe/sources";

/**
 * O que cada registro afirma, como observações (`claim`) por sujeito e campo (ADR-0015). Regra pura:
 * o importador grava. Campos de casamento (site, telefone, endereço, anfitrião) não viram fato:
 * ficam em `external_ref.signals`.
 */

export interface Fact {
  /** `room` = categoria de quarto do anúncio por quarto (criada pelo importador). */
  subject: "property" | "room";
  fieldKey: string;
  value: Record<string, unknown>;
}

/** Slug do quarto criado para um anúncio por quarto do Airbnb (ADR-0029: link do quarto, nunca ficha). */
export const listingRoomSlug = (externalId: string) => `airbnb-${externalId}`;


/**
 * Unidade inteira do Booking com a tabela de quartos de uma linha só: a categoria criada para ela.
 * Pousada e hotel (várias categorias, sem "a acomodação inteira para você") não criam quarto.
 */
export function bookingUnitOf(source: AdapterKey, r: ExternalRecord): { slug: string; name: string; capacity?: number; beds: string[] } | undefined {
  const l = r.fields.listing;
  if (source !== "booking_coleta" || !l?.wholeUnit || l.units?.length !== 1) return undefined;
  const u = l.units[0]!;
  return { slug: bookingUnitSlug(r.externalId), name: u.name, ...(u.capacity ? { capacity: u.capacity } : {}), beds: u.beds };
}

/** Tamanho da unidade inteira → atributos numéricos (`data/atributos.yaml`). */
const SIZE_ATTRIBUTES = [
  ["hospedes_max", "capacity"],
  ["quartos", "bedrooms"],
  ["banheiros", "bathrooms"],
  ["area_m2", "areaM2"],
] as const;

export function recordSignals(r: ExternalRecord): ExternalRefSignals {
  const f = r.fields;
  return {
    name: f.name,
    location: f.location,
    website: f.website,
    phone: f.phone,
    cnpj: f.cnpj,
    address: f.address,
    roomListing: f.listing?.roomListing,
    hostId: f.listing?.hostId,
    linksTo: f.linksTo,
  };
}

export function recordFacts(source: AdapterKey, r: ExternalRecord, amenities: AmenityMap): Fact[] {
  const f = r.fields;
  const out: Fact[] = [];
  const add = (fieldKey: string, value: Record<string, unknown>, subject: Fact["subject"] = "property") => out.push({ subject, fieldKey, value });
  // O site oficial só sugere (ADR-0015): nenhum fato aceito.
  if (source === "site_oficial") return out;

  if (f.name) add("core:name", { name: f.name });
  if (f.kind) add("core:kind", { kind: f.kind });
  if (f.cnpj) add("core:cnpj", { cnpj: f.cnpj });
  // Coordenada publicada: o pino do Booking (`listing`) ou a aproximada do Airbnb (`approx`). A do
  // Overture só detecta conflito; o Cadastur não tem (ADR-0019).
  if (f.location && source === "booking_coleta" && f.location.precision === "exact")
    add("core:location", { lat: f.location.lat, lng: f.location.lng, precision: "listing" });
  if (f.location && source === "airbnb_coleta") add("core:location", { lat: f.location.lat, lng: f.location.lng, precision: "approx" });

  if (source === "booking_coleta" || source === "airbnb_coleta") {
    // Comodidade listada → yes; ausente não afirma nada (ADR-0017).
    const listed = amenityAttributes(amenities, f.amenities ?? []);
    for (const [key, value] of listed) add(`attr:${key}`, value === undefined ? { state: "yes" } : { state: "yes", value });
    // "Não oferecido" do Airbnb → no, só em anúncio da hospedagem inteira: o quarto anunciado sem
    // ar-condicionado não diz nada da pousada toda. O Booking não tem essa lista (o "não" dele vem só das regras da casa, abaixo).
    if (source === "airbnb_coleta" && !f.listing?.roomListing)
      for (const key of notOfferedAttributes(amenities, f.amenitiesNotOffered ?? [])) if (!listed.has(key)) add(`attr:${key}`, { state: "no" });
    if (f.parking === "on_site" || f.parking === "private_nearby" || f.parking === "street_or_nearby")
      add("attr:estacionamento", { state: "yes", value: amenities.parking[f.parking] });
    // Regras da casa do Booking: "Pets não permitidos" é um "não" escrito (ADR-0039); a comodidade
    // listada vence se o anúncio se contradiz.
    const pets = f.houseRules?.pets?.policy;
    if (pets && !listed.has("aceita_pets")) add("attr:aceita_pets", { state: pets === "not_allowed" ? "no" : "yes" });
    // Tamanho e capacidade só da unidade inteira: o anúncio de um quarto não diz nada da hospedagem toda.
    if (f.listing?.wholeUnit && !f.listing.roomListing)
      for (const [key, field] of SIZE_ATTRIBUTES) {
        const n = f.listing[field];
        if (typeof n === "number" && Number.isFinite(n) && n > 0) add(`attr:${key}`, { state: "yes", value: n });
      }

    const verifiedAt = r.partial ? undefined : f.listing?.verifiedAt;
    const channel = source === "booking_coleta" ? "booking" : "airbnb";
    if (r.url && verifiedAt) {
      if (f.listing?.roomListing) add(`link:${channel}:${listingRoomSlug(r.externalId)}`, { url: r.url, verifiedAt });
      else add(`link:${channel}`, { url: r.url, verifiedAt });
    }
    if (f.listing?.roomListing)
      add("room", { name: f.listing.title || f.name || `Anúncio ${r.externalId}`, capacityAdults: f.listing.capacity }, "room");
    // Unidade inteira do Booking: as camas de cada quarto na categoria da unidade.
    const unit = bookingUnitOf(source, r);
    if (unit)
      add("room", { name: unit.name, ...(unit.capacity ? { capacityAdults: unit.capacity } : {}), ...(unit.beds.length ? { beds: unit.beds.join("; ") } : {}) }, "room");
  }
  return out;
}
