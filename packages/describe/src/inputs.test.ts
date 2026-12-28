import { describe, expect, it } from "vitest";
import { inputHashOf } from "./inputs";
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
