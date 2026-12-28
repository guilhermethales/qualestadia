import type { PriceSample, Property } from "@qe/domain";
import { describe, expect, it } from "vitest";
import { rangesOf } from "./listing-facts";
import { comparePrice, gapText, priceBenchmarks, priceBins } from "./price-comparison";

const FRIDAYS = ["2027-01-08", "2027-01-15", "2027-01-22"];
const plus2 = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);

/** Hospedagem com três fins de semana no Booking; `nightly` é o preço por noite de cada um. */
function stay(id: string, nightly: number[], extra: Partial<Property> = {}): Property {
  const priceSamples = nightly.map((n, i): PriceSample => ({ linkId: id, channel: "booking", checkin: FRIDAYS[i]!, checkout: plus2(FRIDAYS[i]!), adults: 2, total: n * 200, taxesIncluded: "yes", collectedAt: "2026-12-22T12:00:00Z", validUntil: "2027-01-05T12:00:00Z" }));
  return { id, name: id, kind: "pousada", region: "centro", rooms: [], links: [{ id, channel: "booking" }], priceSamples, ...extra } as unknown as Property;
}

const others = Array.from({ length: 20 }, (_, i) => stay(`p${i}`, [100 + i * 10, 100 + i * 10, 900]));

describe("priceBenchmarks", () => {
  it("usa a mediana de cada anúncio e só existe com 20 anúncios na fonte", () => {
    expect(priceBenchmarks(others.slice(0, 19))).toEqual({});
    const b = priceBenchmarks(others)["booking|2|0|weekend"]!;
    expect(b.all).toEqual(others.map((_, i) => 100 + i * 10));
    expect(b.byKind).toEqual({ Pousada: { median: 195, count: 20 } });
    expect(b.byRegion).toEqual({ centro: { median: 195, count: 20 } });
  });

  it("tipo com poucos anúncios não vira grupo", () => {
    expect(priceBenchmarks([...others, stay("h", [500, 500, 500], { kind: "hotel" })])["booking|2|0|weekend"]!.byKind).not.toHaveProperty("Hotel");
  });
});

describe("comparePrice", () => {
  it("conta os anúncios mais caros e mais baratos, sem contar o próprio", () => {
    const p = others[4]!;
    const c = comparePrice(p, rangesOf(p)[0]!.range, "weekend", priceBenchmarks(others))!;
    expect(c).toMatchObject({ own: 140, cheaper: 4, pricier: 15, others: 19, city: { median: 195, count: 20 } });
    expect(comparePrice(p, rangesOf(p)[0]!.range, "weekday", priceBenchmarks(others))).toBeUndefined();
  });
});

describe("priceBins", () => {
  it("cobre todos os anúncios, com a última faixa aberta e uma só marcada", () => {
    const all = [...Array.from({ length: 30 }, (_, i) => 210 + i * 20), 9000];
    const bins = priceBins(all, 9000);
    expect(bins.reduce((n, b) => n + b.count, 0)).toBe(all.length);
    expect(bins.at(-1)).toMatchObject({ own: true });
    expect(bins.at(-1)!.to).toBeUndefined();
    expect(bins.filter((b) => b.own)).toHaveLength(1);
    expect(bins.length).toBeLessThanOrEqual(8);
  });

  it("todos com o mesmo preço viram uma faixa", () => {
    expect(priceBins([300, 300, 300], 300)).toEqual([{ from: 300, count: 3, own: true }]);
  });
});

it("gapText diz a direção", () => {
  expect([gapText(80, 100), gapText(118, 100), gapText(100, 100)]).toEqual(["20% abaixo", "18% acima", "igual"]);
});
