import { describe, expect, it } from "vitest";
import { loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import type { Property } from "@qe/domain";
import { amenityBars, bestPicks, coverPhoto, defaultPicks, kindBars, mapPoints, median, regionOverview, walkBands } from "./guide-overview";

const base = loadDemoCatalog("tiradentes").properties[0]!;
const config = loadDestinationConfig("tiradentes");
const ANCHOR = "largo-das-forras";

function prop(id: string, walkMin: number | undefined, over: Partial<Property> = {}): Property {
  return {
    ...base,
    id,
    slug: id,
    name: id,
    region: "centro",
    locationPrecision: "listing",
    attributes: {},
    rooms: [],
    sponsored: undefined,
    media: [{ src: "/a.jpg", alt: "Fachada", width: 3, height: 2, license: "own" }],
    measurements:
      walkMin === undefined
        ? []
        : [{ target: { place: ANCHOR }, mode: "walk", method: "route_osm", state: "yes", durationS: walkMin * 60, slopeClass: "flat", computedAt: "2026-12-01" }],
    ...over,
  };
}

describe("home do guia: números calculados dos dados", () => {
  it("mediana com quantidade par e ímpar", () => {
    expect(median([])).toBeUndefined();
    expect(median([9, 1, 5])).toBe(5);
    expect(median([4, 1, 2, 9])).toBe(3);
  });

  it("faixas usam os minutos arredondados da ficha (300 s = 5 min; 301 s = 6 min)", () => {
    expect(walkBands([0, 300, 301, 3600]).map((b) => b.value)).toEqual([2, 1, 0, 0, 1]);
  });

  it("localização aproximada não vira ponto no mapa nem medida da região", () => {
    const props = [prop("a", 2), prop("b", 4), prop("c", 6), prop("d", 90, { locationPrecision: "approx" })];
    expect(mapPoints(props, ANCHOR).map((p) => p.slug)).toEqual(["a", "b", "c"]);
    const [r] = regionOverview(props, [{ slug: "centro", name: "Centro", kind: "bairro" }], ANCHOR);
    expect(r).toMatchObject({ total: 4, measured: 3, medianMin: 4, slope: "flat" });
  });

  it("região com menos de 3 medidas não mostra tempo típico", () => {
    const [r] = regionOverview([prop("a", 2), prop("b", undefined)], [{ slug: "centro", name: "Centro", kind: "bairro" }], ANCHOR);
    expect(r?.medianMin).toBeUndefined();
  });

  it("tipos: casa só com anúncio de quarto conta como quarto privativo, como no filtro da lista", () => {
    const link = (roomType?: string) => ({ ...base.links[0]!, roomType });
    const props = [prop("a", 1, { kind: "casa", links: [link()] }), prop("b", 1, { kind: "casa", links: [link("suite")] }), prop("c", 1, { kind: "casa", links: [link(), link("suite")] })];
    expect(kindBars(props)).toEqual([{ label: "Casas inteiras", value: 2 }, { label: "Quartos privativos", value: 1 }]);
  });

  it("atributo sem dado não aparece no gráfico", () => {
    const bars = amenityBars([prop("a", 2, { attributes: { piscina: { state: "yes" } } }), prop("b", 3)], config);
    expect(bars).toEqual([{ label: "Piscina", value: 1 }]);
  });

  it("destaques: a mais perto de cada critério, sem repetir, sem favorecer patrocinada e sem as não medidas", () => {
    const pool = { piscina: { state: "yes" as const } };
    const props = [prop("longe", 9, { attributes: pool, sponsored: true }), prop("perto", 1, { attributes: pool }), prop("meio", 5, { attributes: pool }), prop("sem-medida", undefined, { attributes: pool })];
    const picks = [
      { label: "Perto", reason: "x" },
      { label: "Piscina", reason: "x", criteria: { attribute: "piscina" } },
      { label: "Mais uma", reason: "x", criteria: { attribute: "piscina" } },
      { label: "Nada", reason: "x", criteria: { attribute: "piscina_aquecida" } },
    ];
    expect(bestPicks(props, config, picks).map((b) => [b.label, b.property.slug])).toEqual([["Perto", "perto"], ["Piscina", "meio"], ["Mais uma", "longe"]]);
    expect(bestPicks(props, config, picks.slice(0, 2))).toEqual([]);
    expect(bestPicks([...props, prop("extra", 10), prop("extra2", 11)], config, Array(6).fill({ label: "x", reason: "x" }))).toHaveLength(4);
  });

  it("destino sem destaques próprios usa a âncora e as landings", () => {
    const picks = defaultPicks(config, "Largo das Forras");
    expect(picks.length).toBeGreaterThanOrEqual(4);
    expect(new Set(picks.map((p) => JSON.stringify(p.criteria))).size).toBe(picks.length);
    expect(picks[0]!.criteria).toBeUndefined();
  });

  it("capa evita certificado e planta e prefere foto horizontal", () => {
    const photo = (alt: string, width: number) => ({ src: alt, alt, width, height: 5, license: "own" as const });
    expect(coverPhoto(prop("a", 1, { media: [photo("Um certificado", 9), photo("Fachada", 3), photo("Piscina", 9)] }))?.alt).toBe("Piscina");
    expect(coverPhoto(prop("a", 1, { media: [photo("A planta", 9)] }))?.alt).toBe("A planta");
  });
});
