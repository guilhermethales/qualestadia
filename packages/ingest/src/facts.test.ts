/** Fatos de um registro (regra pura): comodidades, "não oferecido" do Airbnb e estacionamento. */
import { describe, expect, it } from "vitest";
import { loadAmenityMap } from "@qe/content";
import { contentHash, type AdapterKey, type ExternalRecord, type NormalizedFields } from "@qe/sources";
import { bookingUnitOf, recordFacts } from "./facts";

const map = loadAmenityMap();
const rec = (fields: NormalizedFields): ExternalRecord => ({ externalId: "1", url: "https://x/1", fetchedAt: "2026-12-21T09:00:00.000Z", contentHash: contentHash(fields), fields, raw: {} });
const attrs = (source: AdapterKey, fields: NormalizedFields) =>
  Object.fromEntries(recordFacts(source, rec(fields), map).filter((f) => f.fieldKey.startsWith("attr:")).map((f) => [f.fieldKey.slice(5), f.value.state]));

describe("comodidades do anúncio → atributos (ADR-0017)", () => {
  const whole = { listing: { verifiedAt: "2026-12-21" } };
  it("Airbnb inteiro: listada → yes; não oferecida → no", () => {
    expect(attrs("airbnb_coleta", { ...whole, amenities: ["Permitido animais", "Lareira interna"], amenitiesNotOffered: ["Ar-condicionado", "Cozinha", "Secadora"] })).toEqual({
      aceita_pets: "yes",
      lareira: "yes",
      ar_condicionado: "no",
      cozinha: "no",
    });
  });
  it("anúncio de quarto não gera 'não': o quarto não fala pela pousada toda", () => {
    expect(attrs("airbnb_coleta", { listing: { verifiedAt: "2026-12-21", roomListing: true }, amenities: ["Wi-Fi"], amenitiesNotOffered: ["Ar-condicionado"] })).toEqual({});
  });
  it("listada e 'não oferecida' no mesmo anúncio: vale o sim", () => {
    expect(attrs("airbnb_coleta", { ...whole, amenities: ["Ar-condicionado split"], amenitiesNotOffered: ["Ar-condicionado"] })).toEqual({ ar_condicionado: "yes" });
  });
  it("o Booking não afirma 'não' pela lista de comodidades", () => {
    expect(attrs("booking_coleta", { ...whole, amenities: ["Jardim"], amenitiesNotOffered: ["Ar-condicionado"] })).toEqual({ jardim: "yes" });
  });
});

describe("dados do anúncio → atributos (ADR-0039)", () => {
  const unit = {
    verifiedAt: "2026-12-21",
    wholeUnit: true,
    bedrooms: 3,
    bathrooms: 4,
    areaM2: 134,
    capacity: 6,
    units: [{ name: "Casa de 3 Quartos", capacity: 6, beds: ["Quarto 1: 2 camas de solteiro", "Quarto 2: 1 cama de casal"] }],
  };
  const values = (source: AdapterKey, fields: NormalizedFields) =>
    Object.fromEntries(recordFacts(source, rec(fields), map).filter((f) => f.fieldKey.startsWith("attr:")).map((f) => [f.fieldKey.slice(5), f.value.value ?? f.value.state]));
  it("vaga privativa em localização próxima tem valor próprio, fora de 'Vaga no local'", () => {
    expect(values("booking_coleta", { listing: { verifiedAt: "2026-12-21" }, parking: "private_nearby" })).toEqual({ estacionamento: "privativo_proximo" });
  });
  it("tamanho só da unidade inteira; regra 'Pets não permitidos' vira não, a comodidade listada vence", () => {
    expect(values("booking_coleta", { listing: unit, houseRules: { pets: { policy: "not_allowed" } } })).toEqual({ hospedes_max: 6, quartos: 3, banheiros: 4, area_m2: 134, aceita_pets: "no" });
    expect(values("booking_coleta", { listing: unit, amenities: ["Pets permitidos. Sem custos adicionais."], houseRules: { pets: { policy: "not_allowed" } } }).aceita_pets).toBe("yes");
    expect(values("booking_coleta", { listing: { ...unit, wholeUnit: undefined } })).toEqual({});
    expect(values("airbnb_coleta", { listing: { ...unit, roomListing: true } })).toEqual({});
  });
  it("camas por quarto só na unidade inteira do Booking com uma linha na tabela", () => {
    const room = (fields: NormalizedFields, source: AdapterKey = "booking_coleta") => recordFacts(source, rec(fields), map).find((f) => f.subject === "room")?.value;
    expect(room({ listing: unit })).toEqual({ name: "Casa de 3 Quartos", capacityAdults: 6, beds: "Quarto 1: 2 camas de solteiro; Quarto 2: 1 cama de casal" });
    expect(bookingUnitOf("booking_coleta", rec({ listing: unit }))?.slug).toBe("booking-1");
    expect(room({ listing: { ...unit, units: [...unit.units, { name: "Suíte", beds: [] }] } })).toBeUndefined();
    expect(room({ listing: unit }, "airbnb_coleta")).toBeUndefined();
  });
});
