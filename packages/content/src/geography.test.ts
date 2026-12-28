import { describe, expect, it } from "vitest";
import { checkGeography, geographyFileSchema, regionAt, toGeography, type RegionAreasFile } from "./geography";
import { loadDestinationConfig, loadDestinationGeography } from "./loaders";

const square = (x0: number, y0: number, x1: number, y1: number) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]];
const areas = (over: Partial<RegionAreasFile["metadata"]> = {}): RegionAreasFile => ({
  type: "FeatureCollection",
  metadata: {
    destination: "teste",
    generatedAt: "2026-12-21T00:00:00Z",
    osmBase: "2026-12-21T00:00:00Z",
    bufferM: 600,
    seeds: [
      { name: "Centro", osm: "node/1", lat: 0.5, lng: 0.5, region: "centro" },
      { name: "Sítio", osm: "node/2", lat: 1.5, lng: 1.5, region: null },
    ],
    ...over,
  },
  features: [
    { type: "Feature", properties: { slug: "centro" }, geometry: { type: "MultiPolygon", coordinates: square(0, 0, 1, 1) } },
    { type: "Feature", properties: { slug: "arredores" }, geometry: { type: "MultiPolygon", coordinates: square(1, 0, 2, 1) } },
  ],
});
const file = (over: Record<string, unknown> = {}) =>
  geographyFileSchema.parse({
    regioes: [
      { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro"] },
      { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true },
    ],
    lugares: [{ slug: "praca", nome: "Praça", tipo: "praca", lat: 0.5, lng: 0.5, precisao: "exact", ancora: true, artigo: "a" }],
    ...over,
  });
const config = { anchors: ["praca"], walkFilters: [{ anchor: "praca", optionsMin: [5] }] };

describe("checkGeography", () => {
  it("destino que publica descrições exige na_frase em toda região", () => {
    const geo = toGeography("teste", file(), areas());
    expect(checkGeography(geo, config)).toEqual([]);
    expect(checkGeography(geo, { ...config, description: { publish: true } })).toEqual([
      'região "centro": o destino publica descrições; diga em na_frase como a região entra numa frase ("na zona rural de …")',
      'região "arredores": o destino publica descrições; diga em na_frase como a região entra numa frase ("na zona rural de …")',
    ]);
    const withPhrase = file({
      regioes: [
        { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro"], na_frase: "no Centro de Teste" },
        { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true, na_frase: "nos arredores de Teste" },
      ],
    });
    expect(checkGeography(toGeography("teste", withPhrase, areas()), { ...config, description: { publish: true } })).toEqual([]);
    expect(toGeography("teste", withPhrase, areas()).regions[1]!.phrase).toBe("nos arredores de Teste");
  });


  it("município vizinho: a região não lista bairros, precisa existir e o contorno segue o recorte", () => {
    const clip = { lat: 0.5, lng: 2.5, radiusM: 3000 };
    const municipalities = [{ uf: "MG", name: "Teste" }, { uf: "MG", name: "Vizinho", region: "vila", clip }];
    const regioes = [
      { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro"] },
      { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true },
      { slug: "vila", nome: "Vila", tipo: "arredores" },
    ];
    const withVila = (neighbors?: RegionAreasFile["metadata"]["neighbors"]) => {
      const a = areas(neighbors ? { neighbors } : {});
      a.features.push({ type: "Feature", properties: { slug: "vila" }, geometry: { type: "MultiPolygon", coordinates: square(2, 0, 3, 1) } });
      return a;
    };
    const neighbors = [{ name: "Vizinho", region: "vila", clip }];
    expect(checkGeography(toGeography("teste", file({ regioes }), withVila(neighbors)), { ...config, municipalities })).toEqual([]);
    expect(checkGeography(toGeography("teste", file({ regioes }), withVila([{ ...neighbors[0]!, clip: { ...clip, radiusM: 2000 } }])), { ...config, municipalities })).toEqual([
      expect.stringContaining("regioes.geojson desatualizado"),
    ]);
    expect(checkGeography(toGeography("teste", file(), areas()), { ...config, municipalities })).toContain('município Vizinho: a região "vila" do destino.yaml não está em regioes');
  });

  it("geografia coerente não tem problema; regionAt acha a região do ponto", () => {
    const geo = toGeography("teste", file(), areas());
    expect(checkGeography(geo, config)).toEqual([]);
    expect(regionAt(geo, { lat: 0.5, lng: 1.5 })).toBe("arredores");
    expect(regionAt(geo, { lat: 5, lng: 5 })).toBeUndefined();
  });

  it("sem regioes.geojson, ou desatualizado em bairros ou raio, pede o geo:regions", () => {
    expect(checkGeography(toGeography("teste", file(), null), config)).toEqual(["regioes.geojson não existe: rode pnpm qe geo:regions teste"]);
    const moreNames = file({
      regioes: [
        { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro", "Prainha"] },
        { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true },
      ],
    });
    expect(checkGeography(toGeography("teste", moreNames, areas()), config)).toEqual([
      "regioes.geojson desatualizado (bairros ou raio mudaram no geografia.yaml): rode pnpm qe geo:regions teste",
    ]);
    expect(checkGeography(toGeography("teste", file({ contorno_raio_m: 800 }), areas()), config)).toHaveLength(1);
  });

  it("região resto, bairro repetido, âncora e lugar fora do município", () => {
    const bad = file({
      regioes: [
        { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["Centro"] },
        { slug: "norte", nome: "Norte", tipo: "bairro", bairros_osm: ["Centro"] },
      ],
      lugares: [
        { slug: "praca", nome: "Praça", tipo: "praca", lat: 0.5, lng: 0.5, precisao: "exact" },
        { slug: "longe", nome: "Longe", tipo: "outro", lat: 9, lng: 9, precisao: "approx", ancora: true },
      ],
    });
    expect(checkGeography(toGeography("teste", bad, areas()), config)).toEqual([
      'bairro "Centro" em mais de uma região',
      'exatamente uma região precisa de "resto: true" (há 0)',
      'lugar "praca" é âncora no destino.yaml: marque "ancora: true"',
      'lugar "longe" tem "ancora: true" mas não está em ancoras do destino.yaml',
      "regioes.geojson não tem as mesmas regiões do geografia.yaml: rode pnpm qe geo:regions teste",
      'lugar "longe" fica fora de todas as regiões (fora do município?)',
    ]);
  });

  it("praia pode cair até 400 m fora da linha de costa; praça, só 20 m", () => {
    const at = (tipo: string, lng: number) => {
      const geo = loadDestinationGeography("sao-miguel-dos-milagres")!;
      return checkGeography({ ...geo, places: [{ ...geo.places[0]!, kind: tipo as "praia", lng }] }, { anchors: ["praia-do-toque"], walkFilters: [] });
    };
    const lng = -35.354705; // Praia do Toque: 12 m mar adentro na malha do IBGE
    expect(at("praia", lng)).toEqual([]);
    expect(at("praca", lng)).toEqual([]);
    expect(at("praia", lng + 0.002)).toEqual([]); // ~220 m
    expect(at("praca", lng + 0.002)).toHaveLength(1);
    expect(at("praia", lng + 0.005)).toHaveLength(1); // ~550 m
  });

  it("os arquivos de São Miguel dos Milagres no repositório estão coerentes", () => {
    const geo = loadDestinationGeography("sao-miguel-dos-milagres")!;
    expect(checkGeography(geo, loadDestinationConfig("sao-miguel-dos-milagres"))).toEqual([]);
  });

  it.each([
    ["paraty", { lat: -23.2206, lng: -44.7131 }, "centro-historico"],
    ["gramado", { lat: -29.378444, lng: -50.873012 }, "centro"], // Rua Coberta
    ["ouro-preto", { lat: -20.38541, lng: -43.50363 }, "centro-historico"], // Praça Tiradentes
    ["morro-de-sao-paulo", { lat: -13.37828, lng: -38.91692 }, "vila-e-primeiras-praias"], // Praça Aureliano Lima
    ["angra-dos-reis", { lat: -23.008304, lng: -44.315634 }, "centro"], // Estação Santa Luzia
    ["ilha-grande", { lat: -23.140259, lng: -44.168409 }, "abraao"], // Igreja de São Sebastião
    ["ilhabela", { lat: -23.779, lng: -45.35865 }, "vila"], // Praça Coronel Julião
  ])("os arquivos de %s no repositório estão coerentes", (slug, point, region) => {
    const geo = loadDestinationGeography(slug)!;
    expect(checkGeography(geo, loadDestinationConfig(slug))).toEqual([]);
    expect(regionAt(geo, point)).toBe(region);
  });

  it("bairro listado pela referência do OSM conta como atualizado", () => {
    const byRef = file({
      regioes: [
        { slug: "centro", nome: "Centro", tipo: "centro_historico", bairros_osm: ["node/1"] },
        { slug: "arredores", nome: "Arredores", tipo: "arredores", resto: true },
      ],
    });
    expect(checkGeography(toGeography("teste", byRef, areas()), config)).toEqual([]);
  });

  it("os arquivos de Tiradentes no repositório estão coerentes", () => {
    const geo = loadDestinationGeography("tiradentes")!;
    expect(checkGeography(geo, loadDestinationConfig("tiradentes"))).toEqual([]);
    expect(regionAt(geo, { lat: -21.1103631, lng: -44.1738917 })).toBe("centro-historico"); // Largo das Forras
    expect(regionAt(geo, { lat: -21.114791, lng: -44.1674914 })).toBe("estacao-varzea-e-bandeirantes"); // Estação
  });
});
