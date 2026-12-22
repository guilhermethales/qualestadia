import { describe, expect, it } from "vitest";
import { pointInPolygon } from "@qe/domain";
import type { DestinationArea } from "./area";
import { buildRegionAreas, osmNeighbourhoods, type Neighbourhood } from "./regions";

// Município sintético: quadrado de ~4,4 km de lado, perto do equador (graus ≈ 111 km).
const area: DestinationArea = {
  destination: "teste",
  municipalities: [{ uf: "MG", name: "Teste", ibgeCode: 1 }],
  polygons: [[[[0, 0], [0.04, 0], [0.04, 0.04], [0, 0.04], [0, 0]]]],
  bbox: { minLng: 0, minLat: 0, maxLng: 0.04, maxLat: 0.04 },
};
const seed = (name: string, lng: number, lat: number): Neighbourhood => ({ name, osm: `node/${name.length}${lng}${lat}`, lat, lng });
const seeds = [
  seed("Centro", 0.02, 0.02),
  seed("Leste", 0.026, 0.02),
  seed("Oeste", 0.014, 0.02),
  seed("Sítio", 0.035, 0.035), // não listado: limita os vizinhos e vai para o resto
];
const regionsOf = (coords: number[][][][][], slugs: string[], p: { lat: number; lng: number }) =>
  slugs.filter((_, i) => coords[i]!.some((rings) => pointInPolygon(p, rings)));

describe("buildRegionAreas", () => {
  const specs = [
    { slug: "centro", neighbourhoods: ["Centro"], rest: false },
    { slug: "lados", neighbourhoods: ["Leste", "Oeste"], rest: false },
    { slug: "resto", neighbourhoods: [], rest: true },
  ];
  const r = buildRegionAreas(area, specs, seeds, 600);
  const coords = r.areas.map((a) => a.coordinates);
  const slugs = r.areas.map((a) => a.slug);

  it("cada bairro cai na própria região; o não listado e o longe caem no resto", () => {
    expect(regionsOf(coords, slugs, { lng: 0.02, lat: 0.02 })).toEqual(["centro"]);
    expect(regionsOf(coords, slugs, { lng: 0.026, lat: 0.02 })).toEqual(["lados"]);
    expect(regionsOf(coords, slugs, { lng: 0.014, lat: 0.02 })).toEqual(["lados"]);
    expect(regionsOf(coords, slugs, { lng: 0.035, lat: 0.035 })).toEqual(["resto"]);
    // 900 m ao norte do Centro: fora do raio de 600 m.
    expect(regionsOf(coords, slugs, { lng: 0.02, lat: 0.0281 })).toEqual(["resto"]);
  });

  it("sem sobreposição nem buraco numa grade de pontos do município", () => {
    for (let i = 1; i < 40; i++)
      for (let j = 1; j < 40; j++) expect(regionsOf(coords, slugs, { lng: i * 0.001, lat: j * 0.001 })).toHaveLength(1);
  });

  it("divisa entre Centro e Leste fica no meio dos dois pontos", () => {
    expect(regionsOf(coords, slugs, { lng: 0.0229, lat: 0.02 })).toEqual(["centro"]);
    expect(regionsOf(coords, slugs, { lng: 0.0231, lat: 0.02 })).toEqual(["lados"]);
  });

  it("marca o bairro que não existe no OSM e devolve o destino de cada ponto", () => {
    const x = buildRegionAreas(area, [{ slug: "a", neighbourhoods: ["Centro", "Inexistente"], rest: false }, { slug: "z", neighbourhoods: [], rest: true }], seeds, 600);
    expect(x.missing).toEqual([{ region: "a", name: "Inexistente" }]);
    expect(x.seeds.find((s) => s.name === "Sítio")!.region).toBeNull();
    expect(x.seeds.find((s) => s.name === "Centro")!.region).toBe("a");
  });

  it("bairros com o mesmo nome se separam pela referência do OSM", () => {
    const twins: Neighbourhood[] = [
      { name: "Centro", osm: "node/1", lng: 0.01, lat: 0.02 },
      { name: "Centro", osm: "node/2", lng: 0.03, lat: 0.02 },
    ];
    const x = buildRegionAreas(
      area,
      [{ slug: "a", neighbourhoods: ["node/1"], rest: false }, { slug: "b", neighbourhoods: ["node/2"], rest: false }, { slug: "z", neighbourhoods: [], rest: true }],
      twins,
      600,
    );
    expect(x.missing).toEqual([]);
    expect(x.seeds.map((s) => s.region)).toEqual(["a", "b"]);
  });
});

describe("osmNeighbourhoods", () => {
  const body = {
    osm3s: { timestamp_osm_base: "2026-12-21T00:00:00Z" },
    elements: [
      { type: "node", id: 1, lat: 0.02, lon: 0.02, tags: { name: "Centro" } },
      { type: "way", id: 2, center: { lat: 0.01, lon: 0.01 }, tags: { name: "Vila" } },
      { type: "node", id: 3, lat: 0.05, lon: 0.05, tags: { name: "Fora" } },
      { type: "node", id: 4, lat: 0.021, lon: 0.021, tags: { name: "Teste" } }, // sede do município
    ],
  };

  it("fica com os bairros dentro do município, sem a sede, e cai para a próxima instância se uma falhar", async () => {
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      if (url === "https://a") return new Response("<html>504</html>", { status: 504 });
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await osmNeighbourhoods(area, { endpoints: ["https://a", "https://b"], fetch: fake });
    expect(calls).toEqual(["https://a", "https://b"]);
    expect(r.osmBase).toBe("2026-12-21T00:00:00Z");
    expect(r.neighbourhoods.map((n) => [n.name, n.osm])).toEqual([
      ["Centro", "node/1"],
      ["Vila", "way/2"],
    ]);
  });
});
