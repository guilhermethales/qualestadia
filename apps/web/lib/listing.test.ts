import { describe, expect, it } from "vitest";
import { loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import type { AttributeDefinition, Place, Property } from "@qe/domain";
import { cardData, compareTable, listingQuestions, nearby, profileScores, stripPhotoBase, type CardData } from "./listing";
import { sourcesNote } from "./listing-facts";
import { byRating } from "./cards";
import { kindLabel } from "./format";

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

  it("sem âncora (região vizinha), os perfis que dependem de caminhada saem da tabela", () => {
    const profiles = profileScores([prop("a", 1), prop("b", 2), prop("c", 3)], [], undefined).map((r) => r.profile);
    expect(profiles).toContain("Quem quer descansar");
    expect(profiles).not.toContain("Quem está a pé");
    expect(profiles).not.toContain("Casal");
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
  const find = (slug: string) => demo.properties.find((p) => p.slug === slug)!;
  const card = (slug: string) => cardData(find(slug), { regions: demo.regions, config });

  it("notas da hospedagem inteira lado a lado, em números; menor preço de fim de semana, com a fonte", () => {
    const c = card("pousada-quintal-da-serra");
    expect(c.ratings).toEqual([
      { channel: "booking", score: 9.1, scale: 10, reviews: 214 },
      { channel: "airbnb", score: 4.86, scale: 5, reviews: 97 },
    ]);
    expect(c.price).toEqual({ from: 480, channel: "airbnb" });
  });

  it("casa com anúncio próprio não leva a sua nota, o seu preço nem o seu link para o cartão", () => {
    const p = find("pousada-quintal-da-serra");
    const units = { ...p, links: p.links.flatMap((l) => (l.channel === "airbnb" ? [{ ...l, unit: "Casa 1" }] : [l])) };
    const c = cardData(units, { regions: demo.regions, config });
    expect(c.ratings?.map((r) => r.channel)).toEqual(["booking"]);
    expect(c.price?.channel).not.toBe("airbnb");
    expect(c.channels.map((x) => x.label)).toEqual(["Booking"]);
    const only = { ...units, links: ["Casa 10", "Casa 2", "Casa 1"].map((unit, i) => ({ ...units.links.find((l) => l.channel === "airbnb")!, id: `u${i}`, unit })) };
    expect(cardData(only, { regions: demo.regions, config }).channels.map((x) => x.label)).toEqual(["Airbnb: Casa 1", "Airbnb: Casa 2"]);
  });

  it("topo da lista: fonte, ocupação e data uma vez só, com a leitura e a coleta mais recentes", () => {
    const published = demo.properties.filter((p) => p.status === "published");
    expect(sourcesNote(published)).toMatch(/^Notas do Booking e do Airbnb lidas até \d\d\/12\. Preço: o menor por noite no fim de semana \(sexta a domingo\), para 2 adultos, coletado até 18\/12\.$/);
    expect(sourcesNote([find("pousada-pedra-do-chafariz")])).toBeUndefined();
  });

  it("sem nota nem amostra, o cartão não ganha os campos", () => {
    const c = card("pousada-pedra-do-chafariz");
    expect(c).not.toHaveProperty("ratings");
    expect(c).not.toHaveProperty("price");
  });

  it("até 3 fotos, a capa primeiro; o endereço comum vai uma vez só", () => {
    const c = card("pousada-quintal-da-serra");
    expect(c.photos.length).toBeLessThanOrEqual(3);
    const { base, cards } = stripPhotoBase([c, card("pousada-pedra-do-chafariz")]);
    expect(cards.flatMap((x) => x.photos).every((s) => !s.startsWith(base) || base === "")).toBe(true);
    expect(cards.flatMap((x) => x.photos.map((s) => base + s))).toEqual([...c.photos, ...card("pousada-pedra-do-chafariz").photos]);
  });

  it("prefixo comum só até a última barra, mesmo com hosts diferentes", () => {
    const mk = (photos: string[]) => ({ ...card("pousada-pedra-do-chafariz"), photos });
    expect(stripPhotoBase([mk(["https://a/m/1.jpg"]), mk(["https://a/m/2.jpg", "https://a/m/x/3.jpg"])]).base).toBe("https://a/m/");
    expect(stripPhotoBase([mk(["https://a/m/1.jpg"]), mk(["https://b/m/2.jpg"])]).base).toBe("https://");
    expect(stripPhotoBase([mk(["/a.jpg"]), mk(["x.jpg"])]).base).toBe("");
  });

  it("sem localização exata: “Localização aproximada”, sem tempo a pé", () => {
    const p = { ...find("pousada-quintal-da-serra"), locationPrecision: "approx" as const };
    const c = cardData(p, { anchor: "largo-das-forras", regions: demo.regions, config });
    expect(c.approx).toBe(true);
    expect(c).not.toHaveProperty("walk");
  });

  it("região vizinha: sem linha de caminhada, que pareceria falta de medição", () => {
    const p = { ...find("pousada-quintal-da-serra"), locationPrecision: "listing" as const, measurements: [] };
    expect(cardData(p, { anchor: "largo-das-forras", regions: demo.regions, config }).walk).toBe("Caminhada não medida");
    const c = cardData({ ...p, region: "bichinho" }, { anchor: "largo-das-forras", regions: demo.regions, config });
    expect(c).not.toHaveProperty("walk");
    expect(c).not.toHaveProperty("approx");
  });
});

describe("ordem por nota (escolhida pelo visitante)", () => {
  const c = (slug: string, ratings?: { channel: "booking" | "airbnb"; score: number; reviews: number }[]) =>
    ({ slug, name: slug, meta: "", photos: [], channels: [], ...(ratings ? { ratings: ratings.map((r) => ({ ...r, scale: r.channel === "booking" ? 10 : 5 })) } : {}) }) as CardData;

  it("só a nota do canal escolhido; desempate por avaliações; sem nota no canal vai para o fim, na ordem do guia", () => {
    const cards = [
      c("sem"),
      c("so-airbnb", [{ channel: "airbnb", score: 5, reviews: 3 }]),
      c("b9-10", [{ channel: "booking", score: 9, reviews: 10 }]),
      c("b9-50", [{ channel: "booking", score: 9, reviews: 50 }, { channel: "airbnb", score: 4.1, reviews: 9 }]),
      c("b8", [{ channel: "booking", score: 8, reviews: 900 }]),
    ];
    expect(byRating(cards, "booking").map((x) => x.slug)).toEqual(["b9-50", "b9-10", "b8", "sem", "so-airbnb"]);
    expect(byRating(cards, "airbnb").map((x) => x.slug)).toEqual(["so-airbnb", "b9-50", "sem", "b9-10", "b8"]);
  });
});

describe("kindLabel", () => {
  const link = (roomType?: string) => ({ ...(roomType ? { roomType } : {}) });
  it("casa ou chalé só com anúncio de quarto é quarto privativo", () => {
    expect(kindLabel({ kind: "casa", links: [link("suite")] } as never)).toBe("Quarto privativo");
    expect(kindLabel({ kind: "chale", links: [link("suite")] } as never)).toBe("Quarto privativo");
    expect(kindLabel({ kind: "casa", links: [link("suite"), link()] } as never)).toBe("Casa inteira");
    expect(kindLabel({ kind: "casa", links: [] } as never)).toBe("Casa inteira");
    expect(kindLabel({ kind: "pousada", links: [link("suite")] } as never)).toBe("Pousada");
  });
});
