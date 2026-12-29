import { describe, expect, it } from "vitest";
import { loadDemoCatalog } from "@qe/content";
import type { Place, Property } from "@qe/domain";
import { bestOfEach, comparisonLabel, comparisonsDescription, groupedPoints, profileDuel, sideBySide } from "./comparison";
import { tourQuestions } from "./tours";

const base = loadDemoCatalog("tiradentes").properties[0]!;
const anchor = { slug: "largo-das-forras", name: "Largo das Forras", article: "o", kind: "praca", lat: 0, lng: 0, isAnchor: true, attributes: {} } as unknown as Place;

function prop(id: string, walkMin: number | undefined, over: Partial<Property> = {}): Property {
  return {
    ...base, id, slug: id, name: id, kind: "pousada", locationPrecision: walkMin === undefined ? "approximate" : "listing",
    attributes: {}, rooms: [], highlights: [],
    measurements: walkMin === undefined ? [] : [{ target: { place: anchor.slug }, mode: "walk", method: "route_osm", state: "yes", durationS: walkMin * 60, distanceM: walkMin * 75, slopeClass: "flat", computedAt: "2026-12-01" }],
    ...over,
  } as Property;
}
const value = (rows: ReturnType<typeof sideBySide>, label: string) => rows.find((r) => r.label === label)?.values;

describe("comparações", () => {
  const near = [prop("a", 2), prop("b", 6), prop("c", 12)];
  const houses = [prop("x", undefined, { kind: "casa" }), prop("y", undefined, { kind: "casa" }), prop("z", undefined, { kind: "casa" })];

  it("sem medição é “A confirmar”; lado fora do guia nunca vira zero", () => {
    const rows = sideBySide([{ name: "A", properties: near }, { name: "B", properties: houses }], [anchor]);
    expect(value(rows, "Caminhada até o Largo das Forras")).toEqual(["6 min no meio (de 2 a 12)", "A confirmar: só têm localização aproximada"]);
    expect(value(rows, "A até 10 min a pé do Largo das Forras")).toEqual(["2 de 3 medidas", "A confirmar"]);
    expect(value(rows, "Piscina")).toEqual(["Nenhuma confirmada ainda", "Nenhuma confirmada ainda"]);
    const outside = sideBySide([{ name: "A", properties: near }, { name: "Outra cidade" }], [anchor]);
    expect(outside.every((r) => r.values[1] === "Fora do guia")).toBe(true);
  });

  it("vila de município vizinho: longe para ir a pé, e não “a confirmar”", () => {
    const rows = sideBySide([{ name: "Cidade", properties: near }, { name: "Vila", properties: houses, neighbor: true }], [anchor]);
    expect(value(rows, "Caminhada até o Largo das Forras")).toEqual(["6 min no meio (de 2 a 12)", "Longe para ir a pé: fica em outro município"]);
    expect(value(rows, "A até 10 min a pé do Largo das Forras")).toEqual(["2 de 3 medidas", "Não se aplica"]);
    expect(value(rows, "Caminho plano")).toEqual(["3 de 3 medidas", "Não se aplica"]);
    expect(value(rows, "Hospedagens no guia")).toEqual(["3", "3"]);
    // Sem âncora, os perfis de caminhada saem do duelo.
    expect(profileDuel(near, houses, [...near, ...houses], undefined).map((d) => d.profile)).not.toContain("Quem está a pé");
  });

  it("só há vencedor quando os dois lados têm nota", () => {
    const duel = profileDuel(near, houses, [...near, ...houses], anchor.slug);
    expect(duel.find((d) => d.profile === "Quem está a pé")).toMatchObject({ scores: [7, undefined] });
    expect(duel.find((d) => d.profile === "Quem está a pé")).not.toHaveProperty("winner");
    const give = (ps: Property[], ...keys: string[]) => ps.map((p) => ({ ...p, attributes: Object.fromEntries(keys.map((k) => [k, { state: "yes" as const }])) }));
    const rest = (a: Property[], b: Property[]) => profileDuel(a, b, [...a, ...b], anchor.slug).find((d) => d.profile === "Quem quer descansar")!;
    expect(rest([...give(near.slice(0, 1), "piscina", "jardim"), ...near.slice(1)], give(houses, "piscina", "jardim")).winner).toBe(1);
    // Um lado nunca informa jardim: há nota, mas não vencedor.
    expect(rest(give(near, "piscina", "jardim"), [...give(houses.slice(0, 1), "piscina"), ...houses.slice(1)])).not.toHaveProperty("winner");
  });

  it("hospedagem dos dois lados aparece uma vez no mapa, marcada como “nos dois”", () => {
    const sides = [{ name: "A", properties: [near[0]!, near[1]!] }, { name: "B", properties: [near[1]!, near[2]!] }];
    expect(groupedPoints(sides, anchor.slug).map((p) => [p.slug, p.group])).toEqual([["a", 0], ["b", 2], ["c", 1]]);
  });

  it("destaques não repetem entre os lados quando há opção própria", () => {
    const own = (n: string) => ["1", "2", "3", "4"].map((i, k) => prop(n + i, k + 2));
    const both = prop("both", 1);
    const best = bestOfEach([{ name: "A", properties: [both, ...own("a")] }, { name: "B", properties: [both, ...own("b")] }]);
    expect(best.flat().map((p) => p.slug)).not.toContain("both");
    expect(bestOfEach([{ name: "A", properties: [both] }, { name: "B" }])).toEqual([[both], []]);
  });
});

describe("nome da comparação", () => {
  it("usa o conjunto quando há; senão, junta os lados", () => {
    expect(comparisonLabel(["A", "B"], undefined)).toBe("A ou B");
    expect(comparisonLabel(["A", "B"], undefined, "e")).toBe("A e B");
    expect(comparisonLabel(["A", "B", "C"], "Praias da cidade")).toBe("Praias da cidade");
  });
});

describe("perguntas de passeio", () => {
  it("saem da ficha: de graça, com chuva e trilhas", () => {
    const t = (nome: string, entrada: string, se_chover: string, tipo: "museu" | "trilha" = "museu") => ({ nome, tipo, ficha: { entrada, se_chover, duracao: "1 hora" } });
    const qs = tourQuestions([t("Museu", "Paga", "Sim."), t("Praça", "Gratuita", "Não."), t("Morro", "Gratuita", "Não.", "trilha")], "Cidade");
    expect(qs.map((q) => q.answer)).toEqual(["Museu e Praça.", "Sem ingresso: Praça e Morro.", "Boas opções para dia de chuva: Museu.", "Morro. Confirme a situação do acesso antes de ir."]);
  });
});

describe("página de comparações", () => {
  it("a descrição alterna cidade e bairro, pula o que não é escolha e cabe no resultado de busca", () => {
    const text = comparisonsDescription(["Centro ou Arredores", "Piscinas naturais", "Gramado ou Canela", "Pousada ou Casa", "Um nome muito comprido de lugar ou Outro nome muito comprido de lugar"], "Gramado");
    expect(text).toBe("Gramado ou Canela? Centro ou Arredores? Pousada ou Casa? Veja os prós de cada lado e para quem cada um serve.");
    expect(text.length).toBeLessThanOrEqual(160);
  });
});
