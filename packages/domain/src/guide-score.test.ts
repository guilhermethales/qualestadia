import { describe, expect, it } from "vitest";
import { guideScores, positionIn, type GuideScoreConfig } from "./guide-score";
import type { Property } from "./types";

const config: Pick<GuideScoreConfig, "weights" | "amenities"> = {
  weights: { platform: 25, google: 20, reviews: 20, amenities: 15, value: 15, price: 5 },
  amenities: [
    { key: "wifi", label: "Wi-Fi", pattern: "wi-?fi" },
    { key: "piscina", label: "Piscina", attribute: "piscina" },
    { key: "sauna", label: "Sauna", pattern: "sauna" },
    { key: "vaga", label: "Estacionamento", attribute: "estacionamento", values: ["na_propriedade", "privativo_proximo", "pago_proximo"] },
  ],
};
const occupancy = { adults: 2, children: 0 };

interface Opts {
  kind?: Property["kind"];
  score?: number | null;
  reviews?: number;
  pool?: boolean;
  items?: string[];
  /** Por noite; padrão 500, `null` = sem preço. */
  price?: number | null;
  google?: number;
  /** Valor do atributo `estacionamento`. */
  parking?: string;
}
function stay(id: string, o: Opts = {}): Property {
  const linkId = `l-${id}`;
  const price = o.price === undefined ? 500 : o.price;
  return {
    id,
    slug: id,
    name: id,
    kind: o.kind ?? "pousada",
    attributes: {
      ...(o.pool ? { piscina: { state: "yes" } } : {}),
      ...(o.parking ? { estacionamento: { state: "yes", value: o.parking } } : {}),
    },
    rooms: [],
    links: [],
    ...(o.score === null ? {} : { ratings: [{ linkId, channel: "booking", score: o.score ?? 9, scale: 10, reviewCount: o.reviews ?? 200, observedAt: "2026-12-20" }] }),
    listingAmenities: [{ linkId, channel: "booking", observedAt: "2026-12-20", groups: [{ name: "Geral", items: o.items ?? ["Wi-Fi gratuito"] }] }],
    ...(o.google ? { google: { score: o.google, reviewCount: 100, observedAt: "2026-12-20" } } : {}),
    ...(price
      ? { priceSamples: ["2027-01-08", "2027-01-15", "2027-01-22"].map((d) => ({ linkId, channel: "booking", checkin: d, checkout: `${d.slice(0, 8)}${String(Number(d.slice(8)) + 2).padStart(2, "0")}`, adults: 2, total: price * 2, taxesIncluded: "unknown", collectedAt: "2026-12-20T09:00:00Z", validUntil: "2027-01-03T09:00:00Z" })) }
      : {}),
  } as unknown as Property;
}
const score = (ps: Property[], sentiment = new Map<string, number>()) => guideScores(ps, { config, occupancy, sentiment });
const part = (ps: Property[], id: string, key: string) => score(ps).get(id)!.parts.find((p) => p.key === key)!.score;
/** Cidade com 40 pousadas, das quais `withPool` têm piscina; a de teste (`x`) não tem. */
const city = (withPool: number, x: Opts = {}) => [...Array.from({ length: 39 }, (_, i) => stay(`p${i}`, { score: 8 + (i % 10) / 10, pool: i < withPool })), stay("x", { score: 8.5, ...x })];

describe("nota do guia", () => {
  it("posição com empate no meio", () => {
    expect(positionIn(2, [1, 2, 3])).toBe(0.5);
    expect(positionIn(5, [5, 5, 5, 5])).toBe(0.5);
  });

  it("não ter piscina custa mais onde a maioria tem do que onde poucas têm", () => {
    const common = city(36);
    const rare = city(4);
    expect(part(common, "x", "amenities")).toBeLessThan(part(rare, "x", "amenities"));
    expect(score(common).get("x")!.score).toBeLessThan(score(rare).get("x")!.score);
    expect(score(common).get("x")!.missing).toEqual(["Piscina"]);
    expect(score(rare).get("x")!.missing).toBeUndefined();
    expect(score(rare).get("p0")!.uncommon).toEqual(["Piscina"]);
  });

  it("várias casas com anúncio próprio: o que é de uma só não conta, se há anúncio da hospedagem toda", () => {
    const x = stay("x", { score: 8.5, price: null });
    const house = stay("h", { score: 5, items: ["Sauna"], price: 900 });
    const own = [...x.listingAmenities!, ...house.listingAmenities!];
    const both = (links: object[]) => ({ ...x, links, ratings: [...x.ratings!, ...house.ratings!], listingAmenities: own, priceSamples: house.priceSamples }) as unknown as Property;
    const rest = city(4).slice(0, -1);
    expect(score([...rest, both([{ id: "l-x" }, { id: "l-h", unit: "Casa 1" }])]).get("x")).toEqual(score([...rest, x]).get("x"));
    expect(score([...rest, both([{ id: "l-x", unit: "Casa 2" }, { id: "l-h", unit: "Casa 1" }])]).get("x")!.uncommon).toContain("Sauna");
  });

  it("a mesma hospedagem muda de nota conforme a cidade", () => {
    const strong = Array.from({ length: 30 }, (_, i) => stay(`s${i}`, { score: 9 + (i % 9) / 10 }));
    const weak = Array.from({ length: 30 }, (_, i) => stay(`w${i}`, { score: 7 + (i % 9) / 10 }));
    const x = stay("x", { score: 8.5 });
    expect(score([...weak, x]).get("x")!.score).toBeGreaterThan(score([...strong, x]).get("x")!.score);
  });

  it("parte sem dado sai da conta e o peso vai para as outras", () => {
    const s = score(city(10));
    // Sem Google e sem comentários: 60 dos 100 pontos, redistribuídos.
    expect(s.get("x")!.parts.map((p) => [p.key, p.weight])).toEqual([["platform", 42], ["amenities", 25], ["value", 25], ["price", 8]]);
    // Sem preço também: sobram 40, menos da metade, e não há nota.
    expect(score(city(10, { price: null })).has("x")).toBe(false);
  });

  it("sem nota de hóspedes não há nota; casas e pousadas têm réguas separadas", () => {
    const ps = [...city(10), ...Array.from({ length: 25 }, (_, i) => stay(`c${i}`, { kind: "casa" })), stay("n", { score: null })];
    const s = score(ps);
    expect(s.has("n")).toBe(false);
    expect(s.get("c0")).toMatchObject({ group: "homes", comparedWith: 25 });
    expect(s.get("x")).toMatchObject({ group: "inns", comparedWith: 41 });
  });

  it("nota alta com poucas avaliações pesa menos", () => {
    const ps = city(10);
    const few = score([...ps, stay("few", { score: 10, reviews: 5 }), stay("many", { score: 9.5, reviews: 500 })]);
    expect(few.get("many")!.score).toBeGreaterThan(few.get("few")!.score);
  });

  it("mais barata com a mesma qualidade ganha em preço e em custo-benefício", () => {
    const ps = Array.from({ length: 30 }, (_, i) => stay(`p${i}`, { price: 300 + i * 20 }));
    const s = score(ps);
    const get = (id: string, key: string) => s.get(id)!.parts.find((p) => p.key === key)!.score;
    expect(get("p0", "price")).toBeGreaterThan(get("p29", "price"));
    expect(get("p0", "value")).toBeGreaterThan(get("p29", "value"));
  });

  it("vaga: o atributo de estacionamento conta mesmo sem a palavra na lista do anúncio; na rua não conta", () => {
    const parking = (x: Opts) => [...Array.from({ length: 39 }, (_, i) => stay(`p${i}`, { score: 8 + (i % 10) / 10, parking: "na_propriedade" })), stay("x", { score: 8.5, ...x })];
    expect(score(parking({})).get("x")!.missing).toEqual(["Estacionamento"]);
    expect(score(parking({ parking: "privativo_proximo" })).get("x")!.missing).toBeUndefined();
    expect(score(parking({ parking: "rua_ou_proximidades" })).get("x")!.missing).toEqual(["Estacionamento"]);
    expect(part(parking({ parking: "na_propriedade" }), "x", "amenities")).toBeGreaterThan(part(parking({}), "x", "amenities"));
  });

  it("vaga só pelo atributo: a frase da lista não muda nada, nem para dar nem para tirar", () => {
    const parking = (x: Opts) => [...Array.from({ length: 39 }, (_, i) => stay(`p${i}`, { score: 8 + (i % 10) / 10, parking: "na_propriedade" })), stay("x", { score: 8.5, ...x })];
    // A frase não dá a vaga: quem decide é o adaptador, que gravou rua (ou nada).
    expect(score(parking({ items: ["Wi-Fi gratuito", "Estacionamento gratuito no local"], parking: "rua_ou_proximidades" })).get("x")!.missing).toEqual(["Estacionamento"]);
    expect(score(parking({ items: ["Wi-Fi gratuito", "Estacionamento gratuito"] })).get("x")!.missing).toEqual(["Estacionamento"]);
    // Nem tira: a vaga privativa perto conta mesmo com "na rua" na lista.
    expect(score(parking({ items: ["Wi-Fi gratuito", "Estacionamento gratuito na rua"], parking: "privativo_proximo" })).get("x")!.missing).toBeUndefined();
  });

  it("comodidades só com a lista do anúncio: sem ela, o atributo de vaga não basta e a parte sai da conta", () => {
    const ps = [...Array.from({ length: 39 }, (_, i) => stay(`p${i}`, { score: 8 + (i % 10) / 10, parking: "na_propriedade" })), { ...stay("x", { score: 8.5, parking: "na_propriedade" }), listingAmenities: undefined }];
    // Com os comentários, a nota de "x" fica com mais da metade do peso mesmo sem as comodidades.
    const sentiment = new Map(ps.map((p, i) => [p.id, i / ps.length]));
    const x = score(ps, sentiment).get("x")!;
    expect(x.parts.map((p) => p.key)).not.toContain("amenities");
    expect(x.missing).toBeUndefined();
    // Com a lista (sem a palavra), o atributo conta.
    const withList = score([...ps.slice(0, 39), stay("x", { score: 8.5, parking: "na_propriedade", items: ["Wi-Fi gratuito"] })], sentiment).get("x")!;
    expect(withList.parts.map((p) => p.key)).toContain("amenities");
    expect(withList.missing).toBeUndefined();
  });

  it("colocação: cada grupo tem o seu ranking, da maior nota para a menor; empate divide o lugar", () => {
    const ps = [...Array.from({ length: 25 }, (_, i) => stay(`p${i}`, { score: 7 + Math.min(i, 23) / 10 })), ...Array.from({ length: 22 }, (_, i) => stay(`c${i}`, { kind: "casa", score: 7 + i / 10 })), stay("sem", { score: null })];
    const s = score(ps);
    // p23 e p24 têm os mesmos dados.
    expect([s.get("p24")!, s.get("p23")!, s.get("p22")!, s.get("p0")!].map((x) => x.position)).toEqual([1, 1, 3, 25]);
    expect(s.get("p0")!.ranked).toBe(25);
    expect(s.get("c21")).toMatchObject({ position: 1, ranked: 22, group: "homes" });
  });

  it("comentários entram pelo saldo, e a nota fica entre 5 e 10", () => {
    const ps = city(10);
    const sentiment = new Map(ps.map((p, i) => [p.id, i / ps.length]));
    const s = score(ps, sentiment);
    expect(s.get("x")!.parts.some((p) => p.key === "reviews")).toBe(true);
    for (const v of s.values()) {
      expect(v.score).toBeGreaterThanOrEqual(5);
      expect(v.score).toBeLessThanOrEqual(10);
    }
  });
});
