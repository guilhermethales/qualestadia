import { describe, expect, it } from "vitest";
import { loadAmenityMap } from "@qe/content";
import type { Property } from "@qe/domain";
import { inputHashOf, petsFromHouseRules } from "./inputs";
import { sha256 } from "./text";
import type { DescribeInput } from "./types";

const input = (over: Partial<DescribeInput> = {}): DescribeInput => ({
  propertyId: "p1",
  slug: "pousada-do-largo",
  name: "Pousada do Largo",
  kind: "pousada",
  city: "Tiradentes",
  locationPrecision: "entrance",
  facts: [],
  rooms: [
    { name: "Suíte", facts: [] },
    { name: "Quarto Duplo", facts: [] },
  ],
  services: [],
  walks: [{ place: "largo-das-forras", name: "Largo das Forras", minutes: 5, main: true }],
  listings: [
    { channel: "booking", text: "Pousada com jardim.\n\nCafé incluído.", amenities: ["Jardim", "Wi-Fi"], amenityGroups: [{ name: "Áreas externas", items: ["Jardim"] }, { name: "Internet", items: ["Wi-Fi"] }] },
    { channel: "airbnb", text: "Casa inteira.", amenities: ["Lareira"] },
  ],
  ...over,
});

const hash = (i: DescribeInput) => inputHashOf(i, sha256);

describe("inputHashOf", () => {
  it("outra ordem das listas ou outros espaços no texto não refazem a descrição", () => {
    const base = input();
    const shuffled = input({
      propertyId: "outro",
      rooms: [...base.rooms].reverse(),
      listings: [
        base.listings[1]!,
        { ...base.listings[0]!, text: "  Pousada com jardim.  Café incluído. ", amenities: ["Wi-Fi", "Jardim"], amenityGroups: [{ name: "Internet", items: ["Wi-Fi"] }, { name: "Áreas externas", items: ["Jardim"] }] },
      ],
    });
    expect(hash(shuffled)).toBe(hash(base));
  });

  it("conteúdo novo refaz: comodidade, texto ou medição", () => {
    const base = input();
    const l = base.listings[0]!;
    expect(hash(input({ listings: [{ ...l, amenities: [...l.amenities, "Piscina"] }, base.listings[1]!] }))).not.toBe(hash(base));
    expect(hash(input({ listings: [{ ...l, text: "Pousada sem jardim." }, base.listings[1]!] }))).not.toBe(hash(base));
    expect(hash(input({ walks: [{ ...base.walks[0]!, minutes: 9 }] }))).not.toBe(hash(base));
  });
});

describe("petsFromHouseRules (ADR-0039)", () => {
  const map = loadAmenityMap();
  const BOOKING = "informado no anúncio do Booking";
  const doc = (state: "yes" | "no", evidence: string, amenities: string[] = ["Wi-Fi"]): Pick<Property, "attributes" | "links" | "listingRules" | "listingAmenities"> => ({
    attributes: { aceita_pets: { state, evidence, verifiedAt: "2026-12-21" } },
    links: [{ id: "l1", channel: "booking" } as Property["links"][number]],
    listingRules: [{ linkId: "l1", channel: "booking", pets: { policy: state === "no" ? "not_allowed" : "allowed" }, observedAt: "2026-12-21" }],
    listingAmenities: [{ linkId: "l1", channel: "booking", groups: [{ items: amenities }], observedAt: "2026-12-21" }],
  });

  it("o \"não\" do Booking só vem das regras da casa", () => {
    expect(petsFromHouseRules(doc("no", BOOKING), map)).toBe(true);
  });

  it("o \"sim\" do Booking vem das regras quando a lista não fala de pets", () => {
    expect(petsFromHouseRules(doc("yes", BOOKING), map)).toBe(true);
    expect(petsFromHouseRules(doc("yes", BOOKING, ["Pets permitidos. Sem custos adicionais."]), map)).toBe(false);
  });

  it("Airbnb e curadoria ficam como estão", () => {
    expect(petsFromHouseRules(doc("no", "informado no anúncio do Airbnb"), map)).toBe(false);
    expect(petsFromHouseRules(doc("yes", "conferido pela curadoria"), map)).toBe(false);
  });
});
