import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pointInPolygon } from "@qe/domain";
import { areaKey, beachStripPolygons, destinationArea, inArea, type DestinationArea } from "./area";
import { buildBeachAreas } from "./regions";

const box = (w: number, s: number, e: number, n: number) => [[[w, s], [e, s], [e, n], [w, n], [w, s]]];
const inside = (polygons: number[][][][], lng: number, lat: number) => polygons.some((rings) => pointInPolygon({ lat, lng }, rings));

describe("faixa das praias", () => {
  const strip = { line: [{ lat: 0.01, lng: 0 }, { lat: 0.03, lng: 0 }], widthM: 1500 };

  it("entra dos dois lados da linha, até a largura, e não no município vizinho", () => {
    const neighbor = [box(-0.05, 0.035, 0.05, 0.1)];
    const polygons = beachStripPolygons(strip, [neighbor]);
    expect(inside(polygons, 0.012, 0.02)).toBe(true);
    expect(inside(polygons, -0.012, 0.02)).toBe(true);
    expect(inside(polygons, 0.015, 0.02)).toBe(false); // ~1.670 m
    expect(inside(polygons, 0, 0.0349)).toBe(true);
    expect(inside(polygons, 0, 0.0351)).toBe(false);
  });

  it("os contornos cobrem município e faixa, cada ponto com a praia mais próxima", () => {
    const muni = [box(-0.05, 0, 0, 0.04)];
    const polygons = [...muni, ...beachStripPolygons(strip, [])];
    const area: DestinationArea = { destination: "teste", municipalities: [], polygons, bbox: { minLng: -0.05, minLat: -0.01, maxLng: 0.02, maxLat: 0.05 } };
    const areas = buildBeachAreas(area, [{ region: "sul", ...strip.line[0]! }, { region: "norte", ...strip.line[1]! }]);
    const at = (lng: number, lat: number) => areas.filter((a) => inside(a.coordinates, lng, lat)).map((a) => a.slug);
    expect(at(0.005, 0.0199)).toEqual(["sul"]);
    expect(at(0.005, 0.0201)).toEqual(["norte"]);
    expect(at(-0.045, 0.0201)).toEqual(["norte"]); // interior
    expect(at(0.02, 0.02)).toEqual([]); // mar, além da faixa
  });

  it("a área guardada não vale quando a linha das praias muda", () => {
    const own = [{ uf: "AL", name: "Teste" }];
    const keys = [areaKey(own), areaKey(own, strip), areaKey(own, { ...strip, widthM: 1000 }), areaKey(own, { ...strip, line: [...strip.line].reverse() })];
    expect(new Set(keys).size).toBe(4);
  });
});

describe("área de coleta de Milagres", () => {
  const cacheDir = mkdtempSync(path.join(tmpdir(), "qe-area-"));
  afterEach(() => vi.unstubAllGlobals());

  it("anúncio na faixa, fora da malha do IBGE, não é descartado; em Japaratinga ou longe no mar, é", async () => {
    // Malha simplificada: todo município termina 500 m antes da areia.
    const mesh = (id: string, rings: number[][][]) => ({ properties: { codarea: id }, geometry: { type: "Polygon", coordinates: rings } });
    const meshes: Record<string, ReturnType<typeof mesh>> = {
      1: mesh("1", box(-35.45, -9.29, -35.39, -9.23)),
      2: mesh("2", box(-35.45, -9.23, -35.31, -9.155)),
      3: mesh("3", box(-35.55, -9.33, -35.415, -9.29)),
      4: mesh("4", box(-35.45, -9.155, -35.25, -9.05)), // Japaratinga
    };
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      const names = ["São Miguel dos Milagres", "Porto de Pedras", "Passo de Camaragibe", "Japaratinga"];
      const body = url.includes("/localidades/")
        ? names.map((nome, i) => ({ id: i + 1, nome }))
        : { features: url.includes("/estados/") ? Object.values(meshes) : [meshes[/municipios\/(\d)/.exec(url)![1]!]] };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const area = await destinationArea("sao-miguel-dos-milagres", cacheDir);
    expect(inArea(area, { lat: -9.256106, lng: -35.354705 })).toBe(true); // Praia do Toque
    expect(inArea(area, { lat: -9.176626, lng: -35.297947 })).toBe(true); // Patacho
    expect(inArea(area, { lat: -9.1501, lng: -35.2925 })).toBe(false); // Japaratinga, a 1.300 m da vila
    expect(inArea(area, { lat: -9.256106, lng: -35.33 })).toBe(false); // 2 km mar adentro
    expect(inArea(area, { lat: -9.32, lng: -35.5 })).toBe(false); // interior de Passo de Camaragibe
    expect(area.municipalities.map((m) => m.name)).toEqual(["São Miguel dos Milagres", "Porto de Pedras", "Passo de Camaragibe"]);

    const before = calls.length;
    expect(await destinationArea("sao-miguel-dos-milagres", cacheDir)).toEqual(area);
    expect(calls.length).toBe(before);
    rmSync(cacheDir, { recursive: true });
  });
});
