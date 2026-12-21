import { loadDestinationConfig } from "@qe/content";
import { pointInPolygon, stripAccents, type Point } from "@qe/domain";
import { readCache, writeCache } from "./common";
import { Meter, fetchText } from "./http";

/**
 * Recorte do destino pela malha municipal do IBGE (ADR-0016). O Cadastur filtra por UF + nome;
 * o Overture e as buscas das plataformas filtram pelo polígono.
 */
export interface DestinationArea {
  destination: string;
  municipalities: { uf: string; name: string; ibgeCode: number }[];
  /** MultiPolygon: lista de polígonos, cada um com anéis [lng, lat]. */
  polygons: number[][][][];
  bbox: { minLng: number; minLat: number; maxLng: number; maxLat: number };
}

type GeoJson = { features: { geometry: { type: string; coordinates: unknown } }[] };

/** Área do destino, guardada em `cacheDir/area.json` (a malha do IBGE quase nunca muda). */
export async function destinationArea(destination: string, cacheDir: string): Promise<DestinationArea> {
  const cached = readCache<DestinationArea>(cacheDir, "area.json");
  if (cached) return cached;
  const config = loadDestinationConfig(destination);
  const meter = new Meter("ibge");
  const municipalities: DestinationArea["municipalities"] = [];
  const polygons: number[][][][] = [];
  for (const mun of config.municipalities) {
    const list = JSON.parse(
      await fetchText(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${mun.uf}/municipios`, meter),
    ) as { id: number; nome: string }[];
    const wanted = stripAccents(mun.name.toLowerCase());
    const found = list.find((x) => stripAccents(x.nome.toLowerCase()) === wanted);
    if (!found) throw new Error(`Municipality not found at IBGE: ${mun.name}/${mun.uf}`);
    municipalities.push({ uf: mun.uf, name: found.nome, ibgeCode: found.id });
    const geo = JSON.parse(
      await fetchText(
        `https://servicodados.ibge.gov.br/api/v3/malhas/municipios/${found.id}?formato=application/vnd.geo+json&qualidade=maxima`,
        meter,
      ),
    ) as GeoJson;
    for (const f of geo.features) {
      if (f.geometry.type === "Polygon") polygons.push(f.geometry.coordinates as number[][][]);
      else if (f.geometry.type === "MultiPolygon") polygons.push(...(f.geometry.coordinates as number[][][][]));
    }
  }
  const points = polygons.flat(2) as [number, number][];
  const bbox = {
    minLng: Math.min(...points.map((p) => p[0])),
    minLat: Math.min(...points.map((p) => p[1])),
    maxLng: Math.max(...points.map((p) => p[0])),
    maxLat: Math.max(...points.map((p) => p[1])),
  };
  const area: DestinationArea = { destination, municipalities, polygons, bbox };
  writeCache(cacheDir, "area.json", area);
  return area;
}

/** Ponto dentro de algum polígono do destino. */
export function inArea(area: DestinationArea, p: Point): boolean {
  return area.polygons.some((rings) => pointInPolygon(p, rings));
}
