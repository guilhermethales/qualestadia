import { loadDestinationConfig } from "@qe/content";
import buffer from "@turf/buffer";
import { featureCollection, multiPolygon, point } from "@turf/helpers";
import intersect from "@turf/intersect";
import type { MultiPolygon, Polygon } from "geojson";
import { pointInPolygon, stripAccents, type DestinationMunicipality, type Point } from "@qe/domain";
import { readCache, writeCache } from "./common";
import { Meter, fetchText } from "./http";

/**
 * Recorte do destino pela malha municipal do IBGE (ADR-0016). O Cadastur filtra por UF + nome;
 * o Overture e as buscas das plataformas filtram pelo polígono.
 */
export interface DestinationArea {
  destination: string;
  /** `polygons`: a parte do município que entra no destino (inteiro ou só o recorte). */
  municipalities: { uf: string; name: string; ibgeCode: number; polygons?: number[][][][] }[];
  /** Municípios e recortes do `destino.yaml` usados: se mudarem, a área guardada não vale mais. */
  key?: string;
  /** MultiPolygon: lista de polígonos, cada um com anéis [lng, lat]. */
  polygons: number[][][][];
  bbox: { minLng: number; minLat: number; maxLng: number; maxLat: number };
}

type GeoJson = { features: { geometry: { type: string; coordinates: unknown } }[] };

/** Identidade da área: municípios e recortes. Sem recorte, é igual à dos arquivos guardados antes da chave. */
export const areaKey = (municipalities: Pick<DestinationMunicipality, "uf" | "name" | "clip">[]) =>
  municipalities.map((m) => `${m.uf}|${stripAccents(m.name.toLowerCase())}${m.clip ? `|${m.clip.lat},${m.clip.lng},${m.clip.radiusM}` : ""}`).join(";");

/** Parte do município a até `radiusM` do ponto. */
export function clipPolygons(polygons: number[][][][], clip: NonNullable<DestinationMunicipality["clip"]>): number[][][][] {
  const circle = buffer(point([clip.lng, clip.lat]), clip.radiusM, { units: "meters", steps: 32 })!;
  const piece = intersect(featureCollection<Polygon | MultiPolygon>([multiPolygon(polygons), circle]));
  if (!piece) return [];
  return piece.geometry.type === "Polygon" ? [piece.geometry.coordinates] : piece.geometry.coordinates;
}

/**
 * Área do destino, guardada em `cacheDir/area.json` (a malha do IBGE quase nunca muda). O worker guarda
 * a pasta entre deploys: município ou recorte novo no `destino.yaml` refaz o arquivo.
 */
export async function destinationArea(destination: string, cacheDir: string): Promise<DestinationArea> {
  const config = loadDestinationConfig(destination);
  const key = areaKey(config.municipalities);
  const cached = readCache<DestinationArea>(cacheDir, "area.json");
  if (cached && (cached.key ?? areaKey(cached.municipalities)) === key) return cached;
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
    const geo = JSON.parse(
      await fetchText(
        `https://servicodados.ibge.gov.br/api/v3/malhas/municipios/${found.id}?formato=application/vnd.geo+json&qualidade=maxima`,
        meter,
      ),
    ) as GeoJson;
    const whole: number[][][][] = [];
    for (const f of geo.features) {
      if (f.geometry.type === "Polygon") whole.push(f.geometry.coordinates as number[][][]);
      else if (f.geometry.type === "MultiPolygon") whole.push(...(f.geometry.coordinates as number[][][][]));
    }
    const own = mun.clip ? clipPolygons(whole, mun.clip) : whole;
    if (!own.length) throw new Error(`Clip outside the municipality: ${mun.name}/${mun.uf}`);
    municipalities.push({ uf: mun.uf, name: found.nome, ibgeCode: found.id, polygons: own });
    polygons.push(...own);
  }
  const points = polygons.flat(2) as [number, number][];
  const bbox = {
    minLng: Math.min(...points.map((p) => p[0])),
    minLat: Math.min(...points.map((p) => p[1])),
    maxLng: Math.max(...points.map((p) => p[0])),
    maxLat: Math.max(...points.map((p) => p[1])),
  };
  const area: DestinationArea = { destination, key, municipalities, polygons, bbox };
  writeCache(cacheDir, "area.json", area);
  return area;
}

/** Ponto dentro de algum polígono do destino. */
export function inArea(area: DestinationArea, p: Point): boolean {
  return area.polygons.some((rings) => pointInPolygon(p, rings));
}
