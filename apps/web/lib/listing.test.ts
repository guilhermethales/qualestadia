import { describe, expect, it } from "vitest";
import { loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import type { AttributeDefinition, Place, Property } from "@qe/domain";
import { cardData, compareTable, listingQuestions, nearby, profileScores } from "./listing";
import { sourcesNote } from "./listing-facts";

const base = loadDemoCatalog("tiradentes").properties[0]!;
const config = loadDestinationConfig("tiradentes");
const anchor: Place = { slug: "largo-das-forras", name: "Largo das Forras", article: "o", kind: "praca", lat: 0, lng: 0, isAnchor: true, attributes: {} } as unknown as Place;
const attributes = [{ key: "piscina", label: "Piscina", scope: "property", valueType: "boolean" }] as AttributeDefinition[];

function prop(id: string, walkMin: number | undefined, over: Partial<Property> = {}): Property {
  return {
    ...base, id, slug: id, name: id, kind: "pousada", region: "centro", locationPrecision: "listing",
    attributes: {}, rooms: [], highlights: [], sponsored: undefined,
    measurements: walkMin === undefined ? [] : [{ target: { place: anchor.slug }, mode: "walk", method: "route_osm", state: "yes", durationS: walkMin * 60, distanceM: walkMin * 75, slopeClass: "flat", computedAt: "2026-12-01" }],
    ...over,
  };
}
const pool = { attributes: { piscina: { state: "yes" as const } } };
const score = (rows: ReturnType<typeof profileScores>, profile: string) => rows.find((r) => r.profile === profile)!;

describe("páginas de lista", () => {
  it("nota a pé usa só quem tem trajeto medido; a indicada é a primeira que atende", () => {
    const props = [prop("a", 5), prop("b", 10), prop("c", 11), prop("d", 40), prop("e", undefined)];
    expect(score(profileScores(props, props, anchor.slug), "Quem está a pé")).toMatchObject({ score: 5, evidence: "2 de 4 com trajeto medido", pick: { slug: "a", detail: "5 min a pé" } });
  });

  it("dado que ninguém no destino tem fica sem nota, não com zero", () => {
    const props = [prop("a", 1), prop("b", 2), prop("c", 3)];
    expect(score(profileScores(props, props, anchor.slug), "Quem está de carro").score).toBeUndefined();
    // Existe no destino, mas não neste recorte: aí é zero, comparado com o destino.
    const all = [...props, prop("d", 30, pool)];
    expect(score(profileScores(props, all, anchor.slug), "Quem quer descansar")).toMatchObject({ score: 0, cityScore: 3 });
  });

  it("casa sem localização exata não vira nota zero num recorte de medidas", () => {
    const near = [prop("a", 1), prop("b", 2), prop("c", 3)];
    const all = [...near, prop("casa", undefined, { kind: "casa" })];
    expect(score(profileScores(near, all, anchor.slug), "Grupo de amigos").score).toBeUndefined();
    expect(score(profileScores(all, all, anchor.slug), "Grupo de amigos").score).toBe(3);
  });

  it("luxo e economia nunca ganham nota: nem toda hospedagem tem preço, e não há categoria", () => {
    const rows = profileScores([prop("a", 1), prop("b", 2), prop("c", 3)], [], anchor.slug);
    expect(rows.slice(-2).map((r) => r.score)).toEqual([undefined, undefined]);
  });

  it("perto é até 10 min medidos", () => {
    expect(nearby([prop("a", 10), prop("b", 11), prop("c", undefined)], anchor.slug).map((p) => p.slug)).toEqual(["a"]);
  });

  it("tabela: ausente é “A confirmar”, nunca “Não”", () => {
    const t = compareTable([prop("a", 2, pool), prop("b", undefined)], { anchor, regions: [], config, attributes });
    const i = t.columns.indexOf("Piscina");
    expect(t.rows.map((r) => r.cells[i])).toEqual(["Sim", "A confirmar"]);
    expect(t.rows[1]!.cells).not.toContain("Não");
    expect(t.rows.every((r) => r.cells.length === t.columns.length)).toBe(true);
  });

  it("perguntas citam as hospedagens com o tempo medido e pulam o que todas têm", () => {
    const some = listingQuestions([prop("a", 2), prop("b", 3, pool)], "em Tiradentes", anchor);
    expect(some.find((q) => q.question.includes("piscina"))?.answer).toContain("b (3 min a pé)");
    const every = listingQuestions([prop("a", 2, pool), prop("b", 3, pool)], "com piscina", anchor);
    expect(every.some((q) => q.question.endsWith("têm piscina?"))).toBe(false);
  });
});

describe("cartão das listas: notas e preço", () => {
  const demo = loadDemoCatalog("tiradentes");
  const card = (slug: string) => cardData(demo.properties.find((p) => p.slug === slug)!, 1, { regions: demo.regions, config });

  it("notas da hospedagem inteira lado a lado; menor preço de fim de semana, com a fonte", () => {
    const c = card("pousada-quintal-da-serra");
    expect(c.ratings).toEqual({
      items: [
        { key: expect.any(String), label: "Booking", score: "9,1", scale: 10, reviews: "214 avaliações" },
        { key: expect.any(String), label: "Airbnb", score: "4,86", scale: 5, reviews: "97 avaliações" },
      ],
      readDay: "2026-12-10",
    });
    expect(c.price).toEqual({ from: "R$ 480", source: "Airbnb", occupancy: "2 adultos", collectedDay: "2026-12-18" });
  });

  it("topo da lista: fonte, ocupação e data uma vez só, com a leitura e a coleta mais recentes", () => {
    const cards = demo.properties.filter((p) => p.status === "published").map((p, i) => cardData(p, i + 1, { regions: demo.regions, config }));
    expect(sourcesNote(cards)).toMatch(/^Notas do Booking e do Airbnb lidas até \d\d\/12\. Preço: o menor por noite no fim de semana \(sexta a domingo\), para 2 adultos, coletado até 18\/12\.$/);
    expect(sourcesNote([card("pousada-pedra-do-chafariz")])).toBeUndefined();
  });

  it("sem nota nem amostra, o cartão não ganha os campos", () => {
    const c = card("pousada-pedra-do-chafariz");
    expect(c).not.toHaveProperty("ratings");
    expect(c).not.toHaveProperty("price");
  });
});
