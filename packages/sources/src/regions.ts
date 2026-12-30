import booleanPointInPolygon from "@turf/boolean-point-in-polygon";
import buffer from "@turf/buffer";
import difference from "@turf/difference";
import { featureCollection, multiPolygon, point, polygon } from "@turf/helpers";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import intersect from "@turf/intersect";
import union from "@turf/union";
import { Delaunay } from "d3-delaunay";
import { beachPoints, beachProjection, stripAccents, type BeachPoint } from "@qe/domain";
import type { DestinationArea } from "./area";
import { FetchError, Meter, sleep } from "./http";

/**
 * Contornos das regiões de um destino a partir dos bairros do OpenStreetMap (ADR-0014; formato em
 * `@qe/content` › geography). Ninguém desenha polígono: cada região lista bairros do OSM, e cada
 * bairro fica com a área mais próxima do ponto dele (diagrama de Voronoi), limitada a um raio e ao
 * município. A região `resto` fica com o que sobrar. Os bairros que nenhuma região lista também
 * entram no Voronoi (limitam as áreas vizinhas) e caem no resto.
 */

export interface Neighbourhood {
  name: string;
  /** `node/<id>`, `way/<id>` ou `relation/<id>`. */
  osm: string;
  lat: number;
  lng: number;
}

/** Tipos de `place=*` do OSM tratados como bairro ou localidade. */
const PLACE_TYPES = ["suburb", "neighbourhood", "quarter", "hamlet", "village", "isolated_dwelling"];

/** Instâncias públicas do Overpass: a principal cai com frequência (502/504), as outras cobrem. */
export const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

/**
 * Bairros e localidades do OSM dentro do município (pontos; áreas entram pelo centro). Tenta as
 * instâncias do Overpass em sequência, com pausas, até uma responder.
 */
export async function osmNeighbourhoods(
  area: DestinationArea,
  opts: { endpoints?: string[]; attempts?: number; fetch?: typeof fetch } = {},
): Promise<{ neighbourhoods: Neighbourhood[]; osmBase: string }> {
  const { minLat, minLng, maxLat, maxLng } = area.bbox;
  const query = `[out:json][timeout:60][bbox:${minLat},${minLng},${maxLat},${maxLng}];nwr["place"~"^(${PLACE_TYPES.join("|")})$"]["name"];out tags center;`;
  const meter = new Meter("osm");
  const seats = new Set(area.municipalities.map((m) => stripAccents(m.name.toLowerCase())));
  const doFetch = opts.fetch ?? fetch;
  const endpoints = opts.endpoints ?? OVERPASS_ENDPOINTS;
  let lastError = "";
  for (let attempt = 0; attempt < (opts.attempts ?? 3); attempt++) {
    for (const url of endpoints) {
      try {
        const res = await doFetch(url, {
          method: "POST",
          // Identificação genérica: o Overpass pede um User-Agent que não seja o de navegador.
          headers: { "User-Agent": "qe-geo-regions/0.1", "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(90_000),
        });
        const text = await res.text();
        if (!res.ok || !text.trimStart().startsWith("{")) {
          meter.fail(`${res.status} ${url}`, [429, 502, 503, 504].includes(res.status));
          lastError = `HTTP ${res.status} em ${url}`;
          continue;
        }
        meter.ok(text.length);
        const json = JSON.parse(text) as {
          osm3s?: { timestamp_osm_base?: string };
          elements: { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags: { name: string } }[];
        };
        const neighbourhoods = json.elements
          .map((e) => ({ name: e.tags.name, osm: `${e.type}/${e.id}`, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon }))
          .filter((n): n is Neighbourhood => n.lat !== undefined && n.lng !== undefined)
          .filter((n) => area.polygons.some((rings) => booleanPointInPolygon([n.lng, n.lat], polygon(rings))))
          // O ponto da sede (place=town/village com o nome do município) fica no meio do centro: não é bairro.
          .filter((n) => !seats.has(stripAccents(n.name.toLowerCase())))
          .sort((a, b) => a.osm.localeCompare(b.osm));
        return { neighbourhoods, osmBase: json.osm3s?.timestamp_osm_base ?? "" };
      } catch (e) {
        meter.fail(`${(e as Error).message} ${url}`);
        lastError = `${(e as Error).message} em ${url}`;
      }
    }
    await sleep(5_000 * (attempt + 1));
  }
  throw new FetchError(`Overpass indisponível (${lastError})`);
}

export interface RegionSpec {
  slug: string;
  /** Nomes como no OSM, ou a referência (`node/<id>`) quando dois bairros têm o mesmo nome. Vazio na região `rest`. */
  neighbourhoods: string[];
  rest: boolean;
  /** Município vizinho (nome) que é a região inteira: o contorno é a parte dele que entra no destino. */
  municipality?: string;
}

export interface RegionAreasResult {
  /** Na ordem das regiões recebidas; coordenadas arredondadas a 6 casas (~10 cm). */
  areas: { slug: string; coordinates: number[][][][] }[];
  /** Bairro → região (`null` = resto). */
  seeds: (Neighbourhood & { region: string | null })[];
  /** Bairros listados no YAML que não existem no OSM dentro do município. */
  missing: { region: string; name: string }[];
}

type Area = Feature<Polygon | MultiPolygon>;
const fc = (...xs: Area[]) => featureCollection<Polygon | MultiPolygon>(xs);

/**
 * Calcula os contornos. Garante regiões sem sobreposição: cada região é recortada do que as
 * anteriores (na ordem do YAML) já ocuparam, e o resto é o município menos todas elas.
 */
export function buildRegionAreas(area: DestinationArea, regions: RegionSpec[], seeds: Neighbourhood[], bufferM: number): RegionAreasResult {
  const muni = multiPolygon(area.polygons) as Area;
  const regionOf = new Map<string, string>();
  for (const r of regions) for (const n of r.neighbourhoods) regionOf.set(n, r.slug);
  // A referência vale mais que o nome: separa o "Centro" de um município do "Centro" do outro.
  const regionOfSeed = (s: Neighbourhood) => regionOf.get(s.osm) ?? regionOf.get(s.name);
  const known = new Set(seeds.flatMap((s) => [s.name, s.osm]));
  const missing = regions.flatMap((r) => r.neighbourhoods.filter((n) => !known.has(n)).map((name) => ({ region: r.slug, name })));

  const { minLng, minLat, maxLng, maxLat } = area.bbox;
  const pad = 0.05;
  const voronoi = Delaunay.from(seeds.map((s) => [s.lng, s.lat])).voronoi([minLng - pad, minLat - pad, maxLng + pad, maxLat + pad]);

  const taken: Area[] = [];
  const out: RegionAreasResult["areas"] = [];
  const urban = regions.filter((r) => !r.rest && !r.municipality);
  const byRegion = new Map<string, Area | null>();
  // Município vizinho primeiro: nenhum bairro da cidade passa da divisa.
  for (const r of regions) {
    if (!r.municipality) continue;
    const own = area.municipalities.find((m) => stripAccents(m.name.toLowerCase()) === stripAccents(r.municipality!.toLowerCase()))?.polygons;
    if (!own?.length) throw new Error(`região "${r.slug}": município ${r.municipality} sem área no destino`);
    const whole = multiPolygon(own) as Area;
    taken.push(whole);
    byRegion.set(r.slug, whole);
    for (const s of seeds) if (booleanPointInPolygon([s.lng, s.lat], whole)) regionOf.set(s.osm, r.slug);
  }
  for (const r of urban) {
    let acc: Area | null = null;
    seeds.forEach((s, i) => {
      if (regionOfSeed(s) !== r.slug) return;
      const cell = voronoi.cellPolygon(i);
      if (!cell) return;
      const near = buffer(point([s.lng, s.lat]), bufferM, { units: "meters", steps: 16 }) as Area;
      const piece = intersect(fc(polygon([cell]) as Area, near));
      if (piece) acc = acc ? union(fc(acc, piece)) : piece;
    });
    if (acc) {
      // Fecha frestas entre células vizinhas (arredondamento do recorte) e não sai do município.
      const closed = buffer(buffer(acc, 5, { units: "meters" }) as Area, -5, { units: "meters" }) as Area | undefined;
      acc = closed ? intersect(fc(closed, muni)) : intersect(fc(acc, muni));
    }
    for (const t of taken) if (acc) acc = difference(fc(acc, t));
    if (acc) taken.push(acc);
    byRegion.set(r.slug, acc);
  }
  const occupied = taken.length ? taken.reduce((a, b) => union(fc(a, b))!) : null;
  const restArea = occupied ? difference(fc(muni, occupied)) : muni;
  for (const r of regions) {
    const a = r.rest ? restArea : byRegion.get(r.slug);
    if (!a) throw new Error(`região "${r.slug}" ficou sem área (bairros fora do município ou cobertos por regiões anteriores)`);
    out.push({ slug: r.slug, coordinates: toMulti(a) });
  }
  return {
    areas: out,
    seeds: seeds.map((s) => ({ ...s, region: regionOfSeed(s) ?? null })),
    missing,
  };
}

/**
 * Contornos de um destino de praia (ADR-0047): cada praia fica com tudo o que está mais perto dos
 * pontos dela do que dos das outras, nos municípios e na faixa das praias. Usa a projeção e os pontos
 * de `nearestBeach`, para as duas contas darem a mesma praia.
 */
export function buildBeachAreas(area: DestinationArea, line: (BeachPoint & { region: string })[]): RegionAreasResult["areas"] {
  const { project, unproject } = beachProjection(line);
  const whole = area.polygons.map((rings) => polygon(rings) as Area).reduce((a, b) => union(fc(a, b))!);
  const { minLng, minLat, maxLng, maxLat } = area.bbox;
  const pad = 0.05;
  const [x0, y0] = project({ lng: minLng - pad, lat: minLat - pad });
  const [x1, y1] = project({ lng: maxLng + pad, lat: maxLat + pad });
  const seeds = line.flatMap((b) => beachPoints(b).map((p) => ({ region: b.region, point: project(p) })));
  const voronoi = Delaunay.from(seeds.map((s) => s.point)).voronoi([x0, y0, x1, y1]);
  return line.map((b) => {
    const cells = seeds.flatMap((s, i) => {
      const cell = s.region === b.region && voronoi.cellPolygon(i);
      if (!cell) return [];
      return [polygon([cell.map((p) => {
        const { lng, lat } = unproject(p as [number, number]);
        return [lng, lat];
      })]) as Area];
    });
    const piece = cells.length > 0 && intersect(fc(cells.reduce((a, c) => union(fc(a, c))!), whole));
    if (!piece) throw new Error(`região "${b.region}" ficou sem área (praia repetida ou fora do destino)`);
    return { slug: b.region, coordinates: toMulti(piece as Area) };
  });
}

const round = (x: number) => Math.round(x * 1e6) / 1e6;
function toMulti(a: Area): number[][][][] {
  const polys = (a.geometry.type === "Polygon" ? [a.geometry.coordinates] : a.geometry.coordinates) as number[][][][];
  return polys.map((rings) => rings.map((ring) => ring.map(([x, y]) => [round(x!), round(y!)])));
}
