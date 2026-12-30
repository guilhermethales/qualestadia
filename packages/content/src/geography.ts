import { z } from "zod";
import { BEACH_STRIP_M, nearestBeach, pointInPolygon, type DestinationConfig, type Place, type Region } from "@qe/domain";

/**
 * Geografia de um destino: regiões e lugares (`data/destinos/<slug>/geografia.yaml`) e os contornos
 * das regiões (`regioes.geojson`, gerado por `pnpm qe geo:regions <destino>`).
 *
 * Os contornos não são desenhados à mão: cada região lista bairros do OpenStreetMap, e o gerador dá
 * a cada bairro a área mais próxima do ponto dele (até `contorno_raio_m`), dentro do município. A
 * região marcada com `resto` fica com o que sobra do município. O resolvedor põe cada hospedagem
 * na região que contém a coordenada dela.
 *
 * Destino de praia (ADR-0047): cada região aponta para um lugar (`lugar`), na ordem da costa, e fica
 * com tudo o que está mais perto dele do que dos outros, no município e na faixa ao longo da linha
 * que liga os lugares. Não há `resto`: a região da hospedagem é a praia mais próxima.
 */

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug em kebab-case");
export const REGION_KINDS = ["centro_historico", "bairro", "arredores", "praia", "municipio"] as const;
export const PLACE_KINDS = ["praca", "igreja", "estacao", "chafariz", "cais", "praia", "embarque", "supermercado", "mirante", "outro"] as const;

export const geographyFileSchema = z
  .object({
    /** Raio máximo, em metros, da área de cada bairro em volta do ponto do OSM. */
    contorno_raio_m: z.number().int().positive().default(600),
    regioes: z
      .array(
        z
          .object({
            slug,
            nome: z.string().min(1),
            tipo: z.enum(REGION_KINDS),
            descricao: z.string().min(1).optional(),
            /**
             * Como a região entra numa frase, com a preposição e a cidade ("na zona rural de Tiradentes").
             * A descrição por IA escreve assim; exigida quando o destino publica descrições.
             */
            na_frase: z.string().min(1).optional(),
            /**
             * Nomes exatamente como no OSM (`place=suburb|neighbourhood|quarter|hamlet|village`), ou a
             * referência (`node/<id>`) quando dois bairros do destino têm o mesmo nome.
             */
            bairros_osm: z.array(z.string().min(1)).default([]),
            /** Slug em `lugares`: a região é a área mais próxima deste ponto (ADR-0047). Se uma tem, todas têm. */
            lugar: slug.optional(),
            /**
             * Segundo ponto da mesma praia, só na conta da praia mais próxima: move a divisa com a vizinha sem
             * mexer no ponto do lugar nem nas distâncias. Fica entre as praias vizinhas, na ordem da costa.
             */
            segundo_ponto: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict().optional(),
            /** Fica com o que sobra do município. Exatamente uma região tem `resto: true`. */
            resto: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1),
    lugares: z
      .array(
        z
          .object({
            slug,
            nome: z.string().min(1),
            tipo: z.enum(PLACE_KINDS),
            lat: z.number().min(-90).max(90),
            lng: z.number().min(-180).max(180),
            precisao: z.enum(["exact", "approx"]),
            osm: z
              .string()
              .regex(/^(node|way|relation)\/\d+$/, "node/<id>, way/<id> ou relation/<id>")
              .optional(),
            ancora: z.boolean().default(false),
            artigo: z.enum(["o", "a", "os", "as"]).optional(),
            descricao: z.string().min(1).optional(),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();
export type GeographyFile = z.infer<typeof geographyFileSchema>;

/** MultiPolygon do GeoJSON: polígonos → anéis → pontos [lng, lat]. */
export type MultiPolygonCoords = number[][][][];

const position = z.array(z.number()).length(2, "posição [lng, lat]");
export const regionAreasFileSchema = z.object({
  type: z.literal("FeatureCollection"),
  metadata: z
    .object({
      destination: slug,
      generatedAt: z.string(),
      /** Data da base do OSM usada (Overpass `timestamp_osm_base`). */
      osmBase: z.string(),
      bufferM: z.number(),
      /** Municípios vizinhos usados (região e recorte): mudou no `destino.yaml`, o contorno está velho. */
      neighbors: z
        .array(z.object({ name: z.string(), region: slug, clip: z.object({ lat: z.number(), lng: z.number(), radiusM: z.number() }).strict().optional() }).strict())
        .optional(),
      /** Recortes de município usados num destino de praia: mudou no `destino.yaml`, o contorno está velho. */
      clips: z.array(z.object({ name: z.string(), lat: z.number(), lng: z.number(), radiusM: z.number() }).strict()).optional(),
      /** Pontos usados (bairros do OSM ou praias), com a região de cada um (`null` = foi para a região `resto`). */
      seeds: z.array(
        z.object({ name: z.string(), osm: z.string(), lat: z.number(), lng: z.number(), region: slug.nullable() }).strict(),
      ),
    })
    .strict(),
  features: z.array(
    z
      .object({
        type: z.literal("Feature"),
        properties: z.object({ slug }).strict(),
        geometry: z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(z.array(position))) }).strict(),
      })
      .strict(),
  ),
});
export type RegionAreasFile = z.infer<typeof regionAreasFileSchema>;

export interface GeographyRegion extends Region {
  /** `na_frase`: a região dentro de uma frase, com a preposição e a cidade. */
  phrase?: string;
  osmNeighbourhoods: string[];
  rest: boolean;
  /** Lugar que define a região num destino de praia (ADR-0047). */
  place?: string;
  /** Segundo ponto da praia, só na conta da praia mais próxima. */
  secondPoint?: { lat: number; lng: number };
}

export interface DestinationGeography {
  destination: string;
  /** Raio em volta de cada bairro ou, num destino de praia, largura da faixa de cada lado da linha das praias. */
  bufferM: number;
  regions: GeographyRegion[];
  places: Place[];
  /** Contornos gerados; `null` se `regioes.geojson` ainda não existe. */
  areas: RegionAreasFile | null;
}

export function toGeography(destination: string, raw: GeographyFile, areas: RegionAreasFile | null): DestinationGeography {
  return {
    destination,
    bufferM: raw.regioes.some((r) => r.lugar) ? BEACH_STRIP_M : raw.contorno_raio_m,
    regions: raw.regioes.map((r) => ({
      slug: r.slug,
      name: r.nome,
      kind: r.tipo,
      ...(r.descricao ? { description: r.descricao } : {}),
      ...(r.na_frase ? { phrase: r.na_frase } : {}),
      osmNeighbourhoods: r.bairros_osm,
      rest: r.resto,
      ...(r.lugar ? { place: r.lugar } : {}),
      ...(r.segundo_ponto ? { secondPoint: r.segundo_ponto } : {}),
    })),
    places: raw.lugares.map((l) => ({
      slug: l.slug,
      name: l.nome,
      kind: l.tipo,
      lat: l.lat,
      lng: l.lng,
      precision: l.precisao,
      ...(l.osm ? { osmRef: l.osm } : {}),
      isAnchor: l.ancora,
      ...(l.artigo ? { article: l.artigo } : {}),
      ...(l.descricao ? { description: l.descricao } : {}),
      attributes: {},
    })),
    areas,
  };
}

/** Municípios vizinhos do destino no formato gravado em `regioes.geojson`. */
export function neighborsOf(config: Pick<DestinationConfig, "municipalities">): NonNullable<RegionAreasFile["metadata"]["neighbors"]> {
  return config.municipalities.flatMap((m) => (m.region ? [{ name: m.name, region: m.region, ...(m.clip ? { clip: m.clip } : {}) }] : []));
}

/**
 * Linha das praias (ADR-0047), na ordem do YAML, com a região de cada ponto: é o que `nearestBeach`
 * recebe. Vazia em destino que não é de praia.
 */
export function beachLine(geo: DestinationGeography): (Place & { region: string; secondPoint?: { lat: number; lng: number } })[] {
  return geo.regions.flatMap((r) => {
    const place = r.place && geo.places.find((p) => p.slug === r.place);
    return place ? [{ ...place, region: r.slug, ...(r.secondPoint ? { secondPoint: r.secondPoint } : {}) }] : [];
  });
}

/** Recortes de município de um destino de praia, no formato gravado em `regioes.geojson`. */
export function clipsOf(config: Pick<DestinationConfig, "municipalities">): NonNullable<RegionAreasFile["metadata"]["clips"]> {
  return config.municipalities.flatMap((m) => (m.clip ? [{ name: m.name, ...m.clip }] : []));
}

/** Pontos da linha das praias no formato de `metadata.seeds`. */
export function beachSeeds(geo: DestinationGeography): RegionAreasFile["metadata"]["seeds"] {
  return beachLine(geo).flatMap((p) => [
    { name: p.name, osm: p.osmRef ?? "", lat: p.lat, lng: p.lng, region: p.region },
    ...(p.secondPoint ? [{ name: `${p.name} (segundo ponto)`, osm: "", ...p.secondPoint, region: p.region }] : []),
  ]);
}

/** Problemas dos segundos pontos: precisam ficar na faixa das praias, entre as duas vizinhas da praia deles. */
export function checkSecondPoints(geo: DestinationGeography): string[] {
  const line = beachLine(geo);
  const out = geo.regions.filter((r) => r.secondPoint && !r.place).map((r) => `região "${r.slug}": segundo_ponto só vale com lugar, em destino de praia`);
  line.forEach((b, i) => {
    if (!b.secondPoint) return;
    const at = `região "${b.region}": segundo_ponto`;
    const { distanceM, position } = nearestBeach(b.secondPoint, line)!;
    const taken = line.find((o) => o.lat === b.secondPoint!.lat && o.lng === b.secondPoint!.lng);
    if (taken) out.push(`${at} repete o ponto do lugar "${taken.slug}"`);
    else if (distanceM > geo.bufferM) out.push(`${at} fica a ${Math.round(distanceM)} m da linha das praias (máximo: ${geo.bufferM} m)`);
    else if (position <= i - 1 || position >= i + 1) {
      const [before, after] = [line[i - 1]?.name, line[i + 1]?.name];
      out.push(`${at} fora da ordem da costa: precisa ficar ${before && after ? `entre ${before} e ${after}` : before ? `depois de ${before}` : `antes de ${after}`}`);
    }
  });
  return out;
}

/** Contorno de cada região, por slug. */
export function regionAreas(geo: DestinationGeography): Map<string, MultiPolygonCoords> {
  return new Map((geo.areas?.features ?? []).map((f) => [f.properties.slug, f.geometry.coordinates]));
}

/** Região que contém o ponto (a primeira em ordem de slug, como no banco), ou `undefined`. */
export function regionAt(geo: DestinationGeography, p: { lat: number; lng: number }): string | undefined {
  return [...regionAreas(geo)]
    .sort(([a], [b]) => a.localeCompare(b))
    .find(([, polys]) => polys.some((rings) => pointInPolygon(p, rings)))?.[0];
}

/** Pontos na água ou na areia: a linha de costa do IBGE é simplificada e chega a cortar mais de 300 m de praia. */
const SHORE_KINDS: readonly string[] = ["praia", "embarque", "cais"];
const SHORE_TOLERANCE_M = 400;
/** Construção na beira-mar (forte, farol): só a folga do traçado. */
const EDGE_TOLERANCE_M = 20;

/** O ponto está a até `maxM` metros do contorno de alguma região (projeção plana, boa para distâncias curtas). */
function nearAnyRegion(geo: DestinationGeography, p: { lat: number; lng: number }, maxM: number): boolean {
  const mLat = 111_320;
  const mLng = mLat * Math.cos((p.lat * Math.PI) / 180);
  return [...regionAreas(geo).values()].flat(2).some((ring) =>
    ring.some((b, i) => {
      const a = ring[i - 1] ?? b;
      const [ax, ay] = [(a[0]! - p.lng) * mLng, (a[1]! - p.lat) * mLat];
      const [dx, dy] = [(b[0]! - a[0]!) * mLng, (b[1]! - a[1]!) * mLat];
      const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(ax + t * dx, ay + t * dy) <= maxM;
    }),
  );
}

/**
 * Problemas da geografia (erros do `validate`): slugs, bairros repetidos, região `resto`, âncoras
 * do `destino.yaml` e contornos ausentes ou desatualizados em relação ao YAML.
 */
export function checkGeography(geo: DestinationGeography, config: Pick<DestinationConfig, "anchors" | "walkFilters"> & Partial<Pick<DestinationConfig, "description" | "municipalities">>): string[] {
  const out: string[] = [];
  const neighbors = neighborsOf({ municipalities: config.municipalities ?? [] });
  const isNeighbor = (slug: string) => neighbors.some((n) => n.region === slug);
  const dup = (xs: string[]) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];
  for (const s of dup(geo.regions.map((r) => r.slug))) out.push(`região repetida "${s}"`);
  for (const s of dup(geo.places.map((p) => p.slug))) out.push(`lugar repetido "${s}"`);
  for (const b of dup(geo.regions.flatMap((r) => r.osmNeighbourhoods))) out.push(`bairro "${b}" em mais de uma região`);
  const beach = geo.regions.some((r) => r.place);
  const rest = geo.regions.filter((r) => r.rest);
  if (!beach && rest.length !== 1) out.push(`exatamente uma região precisa de "resto: true" (há ${rest.length})`);
  for (const n of neighbors) if (!geo.regions.some((r) => r.slug === n.region)) out.push(`município ${n.name}: a região "${n.region}" do destino.yaml não está em regioes`);
  if (beach && neighbors.length) out.push("destino de praia não aceita município com regiao no destino.yaml: use só o recorte");
  for (const r of geo.regions) {
    if (beach) {
      const place = geo.places.find((p) => p.slug === r.place);
      if (!r.place) out.push(`região "${r.slug}": falta o lugar (se uma região tem lugar, todas têm)`);
      else if (!place) out.push(`região "${r.slug}": o lugar "${r.place}" não está em lugares`);
      else if (place.precision !== "exact") out.push(`região "${r.slug}": o lugar "${r.place}" precisa de coordenada exata`);
      if (r.rest || r.osmNeighbourhoods.length) out.push(`região "${r.slug}": destino de praia não leva bairros_osm nem resto`);
    }
    if (isNeighbor(r.slug) && (r.rest || r.osmNeighbourhoods.length)) out.push(`região "${r.slug}": é um município vizinho inteiro, não leva bairros_osm nem resto`);
    if (r.rest && r.osmNeighbourhoods.length) out.push(`região "${r.slug}": a região resto não lista bairros`);
    if (!beach && !r.rest && !isNeighbor(r.slug) && !r.osmNeighbourhoods.length) out.push(`região "${r.slug}": liste ao menos um bairro do OSM em bairros_osm`);
    if (config.description?.publish && !r.phrase) out.push(`região "${r.slug}": o destino publica descrições; diga em na_frase como a região entra numa frase ("na zona rural de …")`);
  }

  out.push(...checkSecondPoints(geo));

  const places = new Map(geo.places.map((p) => [p.slug, p]));
  for (const a of config.anchors) {
    const p = places.get(a);
    if (!p) out.push(`âncora "${a}" do destino.yaml não está em lugares`);
    else if (!p.isAnchor) out.push(`lugar "${a}" é âncora no destino.yaml: marque "ancora: true"`);
  }
  for (const s of dup(geo.regions.flatMap((r) => r.place ?? []))) out.push(`lugar "${s}" em mais de uma região`);
  for (const w of config.walkFilters) if (!places.has(w.anchor)) out.push(`filtro de tempo usa lugar inexistente "${w.anchor}"`);
  for (const p of geo.places) if (p.isAnchor && !config.anchors.includes(p.slug)) out.push(`lugar "${p.slug}" tem "ancora: true" mas não está em ancoras do destino.yaml`);

  const regen = "rode pnpm qe geo:regions " + geo.destination;
  if (!geo.areas) {
    out.push(`regioes.geojson não existe: ${regen}`);
    return out;
  }
  const featured = geo.areas.features.map((f) => f.properties.slug);
  const declared = geo.regions.map((r) => r.slug);
  if (featured.slice().sort().join() !== declared.slice().sort().join())
    out.push(`regioes.geojson não tem as mesmas regiões do geografia.yaml: ${regen}`);
  else if (beach) {
    const { bufferM, seeds, clips } = geo.areas.metadata;
    const used = JSON.stringify([bufferM, seeds.map((s) => [s.region, s.lat, s.lng]), clips ?? []]);
    const wanted = JSON.stringify([geo.bufferM, beachSeeds(geo).map((s) => [s.region, s.lat, s.lng]), clipsOf({ municipalities: config.municipalities ?? [] })]);
    if (used !== wanted) out.push(`regioes.geojson desatualizado (praias, faixa ou recorte mudaram): ${regen}`);
  } else {
    const byRef = new Set(geo.regions.flatMap((r) => r.osmNeighbourhoods));
    const fromSeeds = (slug: string) =>
      geo.areas!.metadata.seeds.filter((s) => s.region === slug).map((s) => (byRef.has(s.osm) ? s.osm : s.name));
    const same = (a: string[], b: string[]) => [...new Set(a)].sort().join("|") === [...new Set(b)].sort().join("|");
    const stale =
      geo.areas.metadata.bufferM !== geo.bufferM || geo.regions.some((r) => !r.rest && !isNeighbor(r.slug) && !same(fromSeeds(r.slug), r.osmNeighbourhoods));
    if (stale) out.push(`regioes.geojson desatualizado (bairros ou raio mudaram no geografia.yaml): ${regen}`);
    else if (JSON.stringify(geo.areas.metadata.neighbors ?? []) !== JSON.stringify(neighbors))
      out.push(`regioes.geojson desatualizado (município vizinho ou recorte mudou no destino.yaml): ${regen}`);
  }
  for (const p of geo.places)
    if (!regionAt(geo, p) && !nearAnyRegion(geo, p, SHORE_KINDS.includes(p.kind) ? SHORE_TOLERANCE_M : EDGE_TOLERANCE_M))
      out.push(`lugar "${p.slug}" fica fora de todas as regiões (fora do município?)`);
  return out;
}
