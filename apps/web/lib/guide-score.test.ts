import { describe, expect, it } from "vitest";
import { formatGuideScore, guidePartLabel, guidePartText, guidePosition, guideWeights } from "./guide-score";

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
  it("pesos do maior para o menor", () => {
    expect(guideWeights({ weights: { platform: 25, google: 20, reviews: 20, amenities: 15, value: 15, price: 5 } }).map((w) => w.weight)).toEqual([25, 20, 20, 15, 15, 5]);
  });
});
