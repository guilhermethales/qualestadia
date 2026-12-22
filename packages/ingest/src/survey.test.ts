import { describe, expect, it } from "vitest";
import { loadAmenityMap } from "@qe/content";
import { contentHash, type ExternalRecord, type NormalizedFields } from "@qe/sources";
import { amenityKey, surveyAmenities } from "./survey";

const map = loadAmenityMap();
let n = 0;
const rec = (fields: NormalizedFields, partial = false): ExternalRecord => ({
  externalId: String(++n),
  url: `https://x/${n}`,
  fetchedAt: "2026-12-21T09:00:00.000Z",
  contentHash: contentHash(fields),
  fields: { listing: { verifiedAt: "2026-12-21" }, ...fields },
  raw: {},
  partial,
});

describe("amenities:survey", () => {
  it("chave sem o detalhe depois de ':'", () => {
    expect(amenityKey("Estacionamento gratuito na propriedade:  8 vagas")).toBe("Estacionamento gratuito na propriedade");
  });
  it("conta anúncios por comodidade, com grupo e atributo; cobertura pelas regras do importador", () => {
    const s = surveyAmenities(
      "airbnb_coleta",
      [
        rec({ amenities: ["Wi-Fi", "Lareira interna: a lenha"], amenityGroups: [{ name: "Internet", items: ["Wi-Fi"] }], amenitiesNotOffered: ["Ar-condicionado"] }),
        rec({ amenities: ["Wi-Fi", "Lareira interna: etanol"], amenitiesNotOffered: ["Ar-condicionado"], listing: { verifiedAt: "2026-12-21", roomListing: true } }),
        rec({ amenities: ["Piscina"] }, true),
      ],
      map,
    );
    expect(s).toMatchObject({ listings: 2, wholeListings: 1 });
    expect(s.offered).toEqual([
      { item: "Lareira interna", listings: 2, attributes: ["lareira"] },
      { item: "Wi-Fi", listings: 2, group: "Internet", attributes: [] },
    ]);
    expect(s.notOffered).toEqual([{ item: "Ar-condicionado", listings: 2, attributes: ["ar_condicionado"] }]);
    // O "não" só vem do anúncio inteiro.
    expect(s.coverage).toEqual([
      { attribute: "lareira", yes: 2, no: 0 },
      { attribute: "ar_condicionado", yes: 0, no: 1 },
    ]);
  });
});
