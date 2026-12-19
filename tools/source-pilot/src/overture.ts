import { DuckDBInstance } from "@duckdb/node-api";
import { Meter, writeOutput } from "./common";
import { destinationArea, inArea } from "./area";
import type { SourceOutput, SourceRecord } from "./types";

const BUCKET = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com";

/** Última release publicada no bucket público (ex.: 2026-12-16.0). */
async function latestRelease(meter: Meter): Promise<string> {
  const res = await fetch(`${BUCKET}/?list-type=2&prefix=release/&delimiter=/`);
  const xml = await res.text();
  meter.ok(xml.length);
  const releases = [...xml.matchAll(/<Prefix>release\/([^<]+)\/<\/Prefix>/g)].map((x) => x[1]!).sort();
  const latest = releases.at(-1);
  if (!latest) throw new Error("No Overture release found");
  return latest;
}

/** Hospedagem na taxonomia do Overture (ramo "accommodation"). */
const IS_LODGING = `(list_contains(taxonomy.hierarchy, 'accommodation') OR basic_category IN ('accommodation','hotel','bed_and_breakfast','inn','hostel','guest_house','resort','motel','cabin','cottage','holiday_rental_home','lodge'))`;

export async function collectOverture(destination: string): Promise<SourceOutput> {
  const meter = new Meter("overture");
  const area = await destinationArea(destination);
  const release = await latestRelease(meter);
  const { minLng, minLat, maxLng, maxLat } = area.bbox;

  const db = await DuckDBInstance.create(":memory:");
  const conn = await db.connect();
  await conn.run("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2';");
  const sql = `
    SELECT id, names.primary AS name, basic_category, taxonomy.primary AS category,
           array_to_string(taxonomy.hierarchy, '>') AS hierarchy, confidence, operating_status,
           websites, phones, addresses[1].freeform AS address,
           ST_X(geometry) AS lng, ST_Y(geometry) AS lat,
           array_to_string(list_transform(sources, lambda s: s.dataset), ',') AS datasets
    FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*', hive_partitioning=1)
    WHERE bbox.xmin BETWEEN ${minLng} AND ${maxLng} AND bbox.ymin BETWEEN ${minLat} AND ${maxLat}
      AND ${IS_LODGING}`;
  const t0 = Date.now();
  const rows = (await conn.runAndReadAll(sql)).getRowObjectsJson() as Record<string, unknown>[];
  meter.ok(0);

  const records: SourceRecord[] = rows
    .map((r) => {
      const point = { lat: Number(r.lat), lng: Number(r.lng) };
      return {
        source: "overture" as const,
        id: String(r.id),
        name: String(r.name ?? ""),
        kind: String(r.category ?? r.basic_category ?? ""),
        website: ((r.websites as string[] | null) ?? [])[0],
        phone: ((r.phones as string[] | null) ?? [])[0],
        address: (r.address as string | null) ?? undefined,
        location: { ...point, precision: "exact" as const },
        inMunicipality: inArea(area, point),
        extra: { confidence: r.confidence, operatingStatus: r.operating_status, hierarchy: r.hierarchy, datasets: r.datasets },
      };
    })
    .filter((r) => r.name);

  const output: SourceOutput = {
    source: "overture",
    collectedAt: new Date().toISOString(),
    revision: release,
    meter: meter.summary(),
    records,
    notes: [
      `Release ${release}; query took ${((Date.now() - t0) / 1000).toFixed(0)} s straight from the public S3 bucket (DuckDB).`,
      "Filtered by the municipality bounding box; `inMunicipality` applies the IBGE polygon.",
    ],
  };
  writeOutput(destination, "overture.json", output);
  return output;
}
