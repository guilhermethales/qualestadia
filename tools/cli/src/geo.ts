import { writeFileSync } from "node:fs";
import path from "node:path";
import { beachLine, beachSeeds, checkSecondPoints, clipsOf, loadDestinationConfig, loadDestinationGeography, neighborsOf, regionAreasFileSchema, repoRoot, type RegionAreasFile } from "@qe/content";
import { stripAccents } from "@qe/domain";
import { buildBeachAreas, buildRegionAreas, destinationArea, osmNeighbourhoods } from "@qe/sources";

const cacheDir = (destination: string) => process.env.QE_SOURCE_CACHE ?? path.join(repoRoot(), ".cache/sources", destination);

/**
 * `pnpm qe geo:regions <destino>`: gera `data/destinos/<destino>/regioes.geojson` a partir dos
 * bairros listados no `geografia.yaml` e dos pontos de bairro do OSM (Overpass), dentro do
 * município (malha do IBGE). Em destino de praia, a partir dos lugares das regiões, sem consultar o
 * OSM (ADR-0047). O arquivo gerado vai para o git e entra no banco pelo `curation.sync`.
 */
export async function geoRegionsCommand(args: string[]) {
  const dest = args[0];
  if (!dest) throw new Error("uso: pnpm qe geo:regions <destino>");
  const geo = loadDestinationGeography(dest);
  if (!geo) throw new Error(`data/destinos/${dest}/geografia.yaml não existe (modelo em templates/geografia.yaml)`);

  const config = loadDestinationConfig(dest);
  if (geo.regions.some((r) => r.place)) {
    const bad = geo.regions.filter((r) => !geo.places.some((p) => p.slug === r.place));
    if (bad.length)
      throw new Error(`regiões sem um lugar que exista em lugares do geografia.yaml:\n${bad.map((r) => `- ${r.slug}: ${r.place ? `"${r.place}"` : "sem lugar"}`).join("\n")}`);
  }
  const badPoints = checkSecondPoints(geo);
  if (badPoints.length) throw new Error(badPoints.join("\n"));
  const line = beachLine(geo);
  if (line.length) {
    const area = await destinationArea(dest, cacheDir(dest));
    const clips = clipsOf(config);
    writeAreas(dest, { osmBase: "", bufferM: geo.bufferM, ...(clips.length ? { clips } : {}), seeds: beachSeeds(geo) }, buildBeachAreas(area, line));
    console.log(`  ${line.length} praias, faixa de ${geo.bufferM} m: ${line.map((p) => p.region).join(", ")}`);
    return;
  }

  const neighbors = neighborsOf(config);
  const municipalityOf = (region: string) => neighbors.find((n) => n.region === region)?.name;
  const area = await destinationArea(dest, cacheDir(dest));
  console.log(`município: ${area.municipalities.map((m) => `${m.name}/${m.uf}`).join(", ")}; consultando o OSM…`);
  const { neighbourhoods, osmBase } = await osmNeighbourhoods(area);
  const result = buildRegionAreas(
    area,
    geo.regions.map((r) => ({ slug: r.slug, neighbourhoods: r.osmNeighbourhoods, rest: r.rest, municipality: municipalityOf(r.slug) })),
    neighbourhoods,
    geo.bufferM,
  );
  if (result.missing.length) {
    const norm = (s: string) => stripAccents(s.toLowerCase());
    const hint = (name: string) =>
      neighbourhoods.filter((n) => norm(n.name).includes(norm(name)) || norm(name).includes(norm(n.name))).map((n) => `"${n.name}"`);
    throw new Error(
      `bairros do geografia.yaml que não existem no OSM dentro do município (o nome precisa ser igual ao do OSM):\n${result.missing
        .map((m) => `- ${m.region}: "${m.name}"${hint(m.name).length ? ` (parecidos: ${hint(m.name).join(", ")})` : ""}`)
        .join("\n")}`,
    );
  }

  writeAreas(
    dest,
    {
      osmBase,
      bufferM: geo.bufferM,
      ...(neighbors.length ? { neighbors } : {}),
      seeds: result.seeds.map(({ name, osm, lat, lng, region }) => ({ name, osm, lat, lng, region })),
    },
    result.areas,
  );
  for (const r of geo.regions) {
    const names = result.seeds.filter((s) => s.region === r.slug).map((s) => s.name);
    console.log(`  ${r.slug}: ${r.rest ? "o resto do município" : municipalityOf(r.slug) ? `a parte de ${municipalityOf(r.slug)} no destino` : names.join(", ")}`);
  }
  const loose = result.seeds.filter((s) => s.region === null).map((s) => s.name);
  if (loose.length) console.log(`  bairros do OSM sem região (foram para o resto): ${loose.join(", ")}`);
}

/** Grava `regioes.geojson`, conferido contra o schema. */
function writeAreas(dest: string, metadata: Omit<RegionAreasFile["metadata"], "destination" | "generatedAt">, areas: { slug: string; coordinates: number[][][][] }[]) {
  const file: RegionAreasFile = regionAreasFileSchema.parse({
    type: "FeatureCollection",
    metadata: { destination: dest, generatedAt: new Date().toISOString(), ...metadata },
    features: areas.map((a) => ({
      type: "Feature",
      properties: { slug: a.slug },
      geometry: { type: "MultiPolygon", coordinates: a.coordinates },
    })),
  });
  const out = path.join(repoRoot(), "data/destinos", dest, "regioes.geojson");
  // Metadados legíveis; cada contorno numa linha só (o diff mostra qual região mudou).
  const body = [
    `{"type":"FeatureCollection",`,
    `"metadata":${JSON.stringify(file.metadata, null, 1)},`,
    `"features":[`,
    file.features.map((f) => JSON.stringify(f)).join(",\n"),
    `]}`,
    ``,
  ].join("\n");
  writeFileSync(out, body);

  console.log(`\n${path.relative(repoRoot(), out)} (${metadata.osmBase ? `OSM de ${metadata.osmBase}, ` : ""}raio ${metadata.bufferM} m)`);
}
