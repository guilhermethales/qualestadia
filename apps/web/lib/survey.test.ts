import { describe, expect, it } from "vitest";
import { loadDemoCatalog } from "@qe/content";
import type { Place, Property } from "@qe/domain";
import { surveyAnswer, surveyQuestions, walkSurvey } from "./survey";

const base = loadDemoCatalog("tiradentes").properties[0]!;
const PLACE = { slug: "praca", name: "Praça", article: "a", kind: "praca", lat: 0, lng: 0, isAnchor: true, attributes: {} } as unknown as Place;
const REGIONS = [{ slug: "centro", name: "Centro", kind: "bairro" as const }, { slug: "longe", name: "Longe", kind: "bairro" as const }];

function prop(i: number, min: number | undefined, over: Partial<Property> = {}): Property {
  return {
    ...base, id: `p${i}`, slug: `p${i}`, kind: "pousada", region: min !== undefined && min <= 10 ? "centro" : "longe", locationPrecision: "listing",
    measurements: min === undefined ? [] : [{ target: { place: "praca" }, mode: "walk", method: "route_osm", state: "yes", durationS: min * 60, slopeClass: min <= 5 ? "flat" : "steep", computedAt: "2026-12-01" }],
    ...over,
  };
}
const survey = (ps: Property[]) => walkSurvey(ps, REGIONS, [PLACE], "praca");

describe("levantamento de caminhada", () => {
  const measured = Array.from({ length: 20 }, (_, i) => prop(i, (i + 1) * 2)); // 2 a 40 min

  it("poucas medidas: não há levantamento", () => {
    expect(survey(measured.slice(1))).toBeNull();
  });

  it("conta por faixa e separa quem ficou de fora, sem tratar como longe", () => {
    const s = survey([...measured, prop(90, undefined), prop(91, 3, { locationPrecision: "approx" }), prop(92, undefined, { kind: "casa" })])!;
    expect(s).toMatchObject({ measured: 20, eligible: 22, kinds: "pousadas", within5: 2, within10: 5, over30: 5, medianMin: 21, slopes: { flat: 2, gentle: 0, steep: 3 } });
    expect(s.bands.reduce((n, b) => n + b.value, 0)).toBe(20);
    expect(s.regions.map((r) => [r.slug, r.measured, r.within10])).toEqual([["centro", 5, 5], ["longe", 15, 0]]);
  });

  it("a resposta traz o total, a parte e o limite da conta", () => {
    const s = survey(measured)!;
    const text = surveyAnswer(s, "Cidade", PLACE);
    expect(text).toContain("Das 20 pousadas de Cidade com o caminho medido, 5 (25%) ficam a até 10 minutos a pé da Praça.");
    expect(text).toContain("deixa de fora quem não informa o endereço exato");
    expect(surveyQuestions(s, "Cidade", PLACE)).toHaveLength(3);
  });
});
