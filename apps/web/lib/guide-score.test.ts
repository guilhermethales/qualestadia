import { describe, expect, it } from "vitest";
import type { Property } from "@qe/domain";
import { rankingGroups, formatGuideScore, guidePartLabel, guidePartText, guidePosition, guideWeights, rankingTitle } from "./guide-score";

describe("textos da nota do guia", () => {
  it("posição a partir da escala de 5 a 10", () => {
    expect([5, 7.5, 10].map(guidePosition)).toEqual([0, 50, 100]);
    expect(formatGuideScore(8)).toBe("8,0");
  });
  it("cada parte por extenso", () => {
    expect(guidePartText({ key: "amenities", score: 8.6 })).toBe("À frente de 72% das comparadas");
    expect(guidePartText({ key: "price", score: 6 })).toBe("Mais barata que 20% das comparadas");
    expect([9, 7.5, 6].map((score) => guidePartText({ key: "value", score }))).toEqual([
      "Qualidade acima do que o preço indica",
      "Qualidade e preço equilibrados",
      "Preço acima do que a qualidade indica",
    ]);
    expect(guidePartLabel({ key: "platform", channel: "airbnb" })).toBe("Nota no Airbnb");
  });
  it("ranking: um por tipo, na ordem da colocação, só com 10 notas ou mais", () => {
    const stay = (group: string, position: number) => ({ name: `${group}${position}`, guideScore: { group, position } }) as unknown as Property;
    const ps = [...Array.from({ length: 12 }, (_, i) => stay("inns", 12 - i)), ...Array.from({ length: 9 }, (_, i) => stay("homes", i + 1)), { name: "sem nota" } as Property];
    const r = rankingGroups(ps);
    expect(r.map((g) => g.group)).toEqual(["inns"]);
    expect(r[0]!.properties.map((p) => p.guideScore!.position)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });
  it("título diz pousadas só quando há ranking de pousadas", () => {
    expect(rankingTitle([{ group: "homes" }, { group: "inns" }], "X")).toBe("Melhores pousadas em X: ranking pela nota do guia");
    expect(rankingTitle([{ group: "homes" }], "X")).toBe("Melhores casas e chalés em X: ranking pela nota do guia");
    expect(rankingTitle([{ group: "all" }], "X")).toBe("Melhores hospedagens em X: ranking pela nota do guia");
  });
  it("pesos do maior para o menor", () => {
    expect(guideWeights({ weights: { platform: 25, google: 20, reviews: 20, amenities: 15, value: 15, price: 5 } }).map((w) => w.weight)).toEqual([25, 20, 20, 15, 15, 5]);
  });
});
