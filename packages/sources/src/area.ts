import { beachLine, loadDestinationConfig, loadDestinationGeography } from "@qe/content";
import buffer from "@turf/buffer";
import difference from "@turf/difference";
import { featureCollection, lineString, multiPolygon, point } from "@turf/helpers";
import intersect from "@turf/intersect";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import { pointInPolygon, stripAccents, type DestinationMunicipality, type Point } from "@qe/domain";
import { readCache, writeCache } from "./common";
import { Meter, fetchText } from "./http";

/**
 * Recorte do destino pela malha municipal do IBGE (ADR-0016). As buscas das plataformas
 * filtram pelo polígono.
 */
export interface DestinationArea {
  destination: string;
  /** `polygons`: a parte do município que entra no destino (inteiro ou só o recorte). */
  municipalities: { uf: string; name: string; ibgeCode: number; polygons?: number[][][][] }[];
  /** Municípios, recortes e linha das praias usados: se mudarem, a área guardada não vale mais. */
  key?: string;
  /** Lista de polígonos, cada um com anéis [lng, lat]. A faixa das praias se sobrepõe aos municípios. */
  polygons: number[][][][];
  bbox: { minLng: number; minLat: number; maxLng: number; maxLat: number };
}

type GeoJson = { features: { properties?: { codarea?: string }; geometry: { type: string; coordinates: unknown } }[] };

/** Faixa ao longo da linha das praias que entra no destino mesmo fora da malha do IBGE (ADR-0047). */
export interface BeachStrip {
  line: Point[];
  widthM: number;
}

/** Identidade da área: municípios, recortes e faixa das praias. Sem os dois últimos, é igual à dos arquivos guardados antes da chave. */
export const areaKey = (municipalities: Pick<DestinationMunicipality, "uf" | "name" | "clip">[], strip?: BeachStrip) =>
  [
    ...municipalities.map((m) => `${m.uf}|${stripAccents(m.name.toLowerCase())}${m.clip ? `|${m.clip.lat},${m.clip.lng},${m.clip.radiusM}` : ""}`),
    ...(strip ? [`praias|${strip.widthM}|${strip.line.map((p) => `${p.lat},${p.lng}`).join("|")}`] : []),
  ].join(";");

const polygonsOf = (g: Polygon | MultiPolygon): number[][][][] => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);

/**
 * Faixa de `widthM` metros de cada lado da linha das praias, sem os municípios de fora do destino
 * (`others`): a malha do IBGE corta a areia, mas a outra margem de um rio de divisa é outra cidade.
 */
export function beachStripPolygons(strip: BeachStrip, others: number[][][][][]): number[][][][] {
  const [first] = strip.line;
  const base = strip.line.length > 1 ? lineString(strip.line.map((p) => [p.lng, p.lat])) : point([first!.lng, first!.lat]);
  let area = buffer(base, strip.widthM, { units: "meters", steps: 32 })! as Feature<Polygon | MultiPolygon>;
  for (const o of others) {
    const cut = difference(featureCollection<Polygon | MultiPolygon>([area, multiPolygon(o)]));
    if (!cut) return [];
    area = cut;
  }
  return polygonsOf(area.geometry);
}

/** Parte do município a até `radiusM` do ponto. */
export function clipPolygons(polygons: number[][][][], clip: NonNullable<DestinationMunicipality["clip"]>): number[][][][] {
  const circle = buffer(point([clip.lng, clip.lat]), clip.radiusM, { units: "meters", steps: 32 })!;
  const piece = intersect(featureCollection<Polygon | MultiPolygon>([multiPolygon(polygons), circle]));
  if (!piece) return [];
  return polygonsOf(piece.geometry);
}

/**
 * Área do destino, guardada em `cacheDir/area.json` (a malha do IBGE quase nunca muda). O worker guarda
 * a pasta entre deploys: município, recorte ou praia nova refaz o arquivo.
 */
export async function destinationArea(destination: string, cacheDir: string): Promise<DestinationArea> {
  const config = loadDestinationConfig(destination);
  const geo = loadDestinationGeography(destination);
  const line = geo ? beachLine(geo).map(({ lat, lng }) => ({ lat, lng })) : [];
  const strip = geo && line.length ? { line, widthM: geo.bufferM } : undefined;
  const key = areaKey(config.municipalities, strip);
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
    const mesh = JSON.parse(
      await fetchText(
        `https://servicodados.ibge.gov.br/api/v3/malhas/municipios/${found.id}?formato=application/vnd.geo+json&qualidade=maxima`,
        meter,
      ),
    ) as GeoJson;
    const whole = mesh.features.flatMap((f) => polygonsOf(f.geometry as Polygon | MultiPolygon));
    const own = mun.clip ? clipPolygons(whole, mun.clip) : whole;
    if (!own.length) throw new Error(`Clip outside the municipality: ${mun.name}/${mun.uf}`);
    municipalities.push({ uf: mun.uf, name: found.nome, ibgeCode: found.id, polygons: own });
    polygons.push(...own);
  }
  if (strip) {
    const own = new Set(municipalities.map((m) => String(m.ibgeCode)));
    const others: number[][][][][] = [];
    for (const uf of new Set(municipalities.map((m) => m.uf))) {
      const state = JSON.parse(
        await fetchText(
          `https://servicodados.ibge.gov.br/api/v3/malhas/estados/${uf}?formato=application/vnd.geo+json&qualidade=maxima&intrarregiao=municipio`,
          meter,
        ),
      ) as GeoJson;
      for (const f of state.features) if (!own.has(f.properties?.codarea ?? "")) others.push(polygonsOf(f.geometry as Polygon | MultiPolygon));
    }
    polygons.push(...beachStripPolygons(strip, others));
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
