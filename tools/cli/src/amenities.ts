import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadAmenityMap, loadDestinationConfig, repoRoot } from "@qe/content";
import { surveyAmenities, type AmenitySurvey, type AmenitySurveyRow } from "@qe/ingest";
import { airbnbRecord, bookingRecord, readCache, type ExternalRecord, type HotelDetail, type ListingDetail, type SearchHit, type SourceBatch } from "@qe/sources";

/**
 * `pnpm qe amenities:survey <destino> [--md] [--min n]` (ADR-0017): todas as comodidades dos anúncios
 * do Booking e do Airbnb do destino, com a frequência e o atributo do mapa. Lê o último lote de cada
 * fonte e os detalhes já lidos no cache da coleta (`.cache/sources/<destino>/`) e refaz os registros
 * com o adaptador atual, sem acessar as plataformas. Serve para revisar `data/fontes/comodidades.yaml`.
 */

type SurveySource = "booking_coleta" | "airbnb_coleta";
const SOURCES: SurveySource[] = ["booking_coleta", "airbnb_coleta"];
const LABEL: Record<SurveySource, string> = { booking_coleta: "Booking", airbnb_coleta: "Airbnb" };

const cacheDir = (destination: string) => process.env.QE_SOURCE_CACHE ?? path.join(repoRoot(), ".cache/sources", destination);

/** Último lote da fonte no cache (o nome traz o instante da coleta). */
function latestBatch(dir: string, source: SurveySource): { file: string; batch: SourceBatch } | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => f.startsWith(`${source}.`) && f.endsWith(".batch.json"))
    .sort();
  const file = files.at(-1);
  return file ? { file, batch: JSON.parse(readFileSync(path.join(dir, file), "utf8")) as SourceBatch } : null;
}

/** Registros do lote refeitos com o adaptador atual, a partir dos detalhes em cache (lidos na data da leitura). */
function rebuild(dir: string, source: SurveySource, batch: SourceBatch): ExternalRecord[] {
  const at = (day: string | undefined) => new Date(`${day ?? batch.collectedAt.slice(0, 10)}T12:00:00Z`);
  if (source === "booking_coleta") {
    const details = readCache<Record<string, HotelDetail>>(dir, "booking.details.json") ?? {};
    return batch.records.flatMap((r) => {
      const d = details[r.externalId];
      return d ? [bookingRecord(r.externalId, d, { landings: [], inArea: r.fields.inArea ?? null }, at(d.fetchedAt))] : [];
    });
  }
  const details = readCache<Record<string, ListingDetail>>(dir, "airbnb.details.json") ?? {};
  return batch.records.flatMap((r) => {
    const d = details[r.externalId];
    const hit = (r.raw as { hit?: SearchHit } | null)?.hit;
    return d && hit ? [airbnbRecord(hit, d, true, at(d.fetchedAt))] : [];
  });
}

const pct = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}%` : "–");
const cell = (s: string) => s.replace(/\|/g, "\\|");

function rowsTable(rows: AmenitySurveyRow[], total: number, withGroup: boolean): string[] {
  const head = withGroup ? ["Comodidade", "Grupo", "Anúncios", "%", "Atributo"] : ["Comodidade", "Anúncios", "%", "Atributo"];
  return [
    `| ${head.join(" | ")} |`,
    `|${head.map((h) => (h === "Anúncios" || h === "%" ? "---:" : "---")).join("|")}|`,
    ...rows.map((r) => {
      const cols = [cell(r.item), ...(withGroup ? [cell(r.group ?? "")] : []), String(r.listings), pct(r.listings, total), r.attributes.join(", ") || "—"];
      return `| ${cols.join(" | ")} |`;
    }),
  ];
}

function sectionMarkdown(s: AmenitySurvey, file: string, min: number): string[] {
  const offered = s.offered.filter((r) => r.listings >= min);
  const out = [
    `## ${LABEL[s.source as SurveySource]}`,
    "",
    `${s.listings} anúncios com a página lida (${s.wholeListings} da hospedagem inteira), do lote \`${file}\`. ${s.offered.length} comodidades distintas; abaixo, as que aparecem em ${min} anúncios ou mais.`,
    "",
    "### Cobertura dos atributos",
    "",
    "Pelas mesmas regras do importador: listada → sim; \"não oferecido\" do Airbnb em anúncio da hospedagem inteira → não. O estacionamento sai do texto de estacionamento do anúncio, não do mapa: por isso as comodidades de estacionamento aparecem sem atributo na tabela.",
    "",
    "| Atributo | Sim | Não |",
    "|---|---:|---:|",
    ...s.coverage.map((c) => `| ${c.attribute} | ${c.yes} | ${c.no} |`),
    "",
    "### Comodidades",
    "",
    ...rowsTable(offered, s.listings, s.source === "booking_coleta"),
  ];
  if (s.notOffered.length)
    out.push("", "### Não oferecidas", "", "Contagem de todos os anúncios; só os da hospedagem inteira geram \"não\".", "", ...rowsTable(s.notOffered, s.listings, false));
  return out;
}

export async function amenitiesSurveyCommand(args: string[]) {
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const destination = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--min");
  if (!destination) throw new Error("uso: pnpm qe amenities:survey <destino> [--md] [--min n]");
  const min = Number(flag("--min") ?? 3);
  const config = loadDestinationConfig(destination);
  const map = loadAmenityMap();
  const dir = cacheDir(destination);
  const sections: string[][] = [];
  for (const source of SOURCES) {
    const latest = latestBatch(dir, source);
    if (!latest) {
      console.log(`${LABEL[source]}: nenhum lote em ${dir} (rode pnpm qe import ${source} ${destination}).`);
      continue;
    }
    const survey = surveyAmenities(source, rebuild(dir, source, latest.batch), map);
    console.log(`\n${LABEL[source]}: ${survey.listings} anúncios lidos (${survey.wholeListings} inteiros) · ${survey.offered.length} comodidades distintas · ${latest.file}`);
    for (const c of survey.coverage) console.log(`  ${c.attribute.padEnd(24)} sim ${String(c.yes).padStart(4)}  não ${String(c.no).padStart(4)}`);
    console.log("  sem atributo, mais frequentes:");
    for (const r of survey.offered.filter((x) => !x.attributes.length).slice(0, 25))
      console.log(`    ${String(r.listings).padStart(4)} ${pct(r.listings, survey.listings).padStart(4)}  ${r.item}${r.group ? `  [${r.group}]` : ""}`);
    sections.push(sectionMarkdown(survey, latest.file, min));
  }
  if (!args.includes("--md")) return;
  if (!sections.length) throw new Error("nada para gravar: nenhum lote no cache.");
  const file = path.join(repoRoot(), "docs/research", `comodidades-${destination}.md`);
  const md = [
    `# Comodidades dos anúncios: ${config.name}`,
    "",
    `Gerado por \`pnpm qe amenities:survey ${destination} --md\` a partir do cache da coleta. Mapa: \`data/fontes/comodidades.yaml\` (ADR-0017). Grupo: onde a comodidade aparece na página do Booking.`,
    "",
    ...sections.flatMap((s) => [...s, ""]),
  ].join("\n");
  writeFileSync(file, md);
  console.log(`\n${path.relative(repoRoot(), file)}`);
}
