/** Fatos de um registro (regra pura): comodidades, "não oferecido" do Airbnb e estacionamento. */
import { describe, expect, it } from "vitest";
import { loadAmenityMap } from "@qe/content";
import { contentHash, type AdapterKey, type ExternalRecord, type NormalizedFields } from "@qe/sources";
import { recordFacts } from "./facts";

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
  it("o Booking nunca afirma 'não'", () => {
    expect(attrs("booking_coleta", { ...whole, amenities: ["Jardim"], amenitiesNotOffered: ["Ar-condicionado"] })).toEqual({ jardim: "yes" });
  });
});
