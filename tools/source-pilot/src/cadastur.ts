import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { Meter, digitsOnly, fetchChecked, fetchText, outputDir, stripAccents, writeOutput } from "./common";
import { destinationArea } from "./area";
import type { SourceOutput, SourceRecord } from "./types";

const CKAN_PACKAGE = "https://dados.turismo.gov.br/api/3/action/package_show?id=meios-de-hospedagem";

type CkanResource = { name: string; url: string; format: string };

/** "Terceiro Trimestre 2026" → 2026.3; ordena as competências do Cadastur. */
function quarterOf(resourceName: string): number {
  const year = Number(resourceName.match(/20\d\d/)?.[0] ?? 0);
  const n = stripAccents(resourceName.toLowerCase());
  const q = n.includes("primeiro") ? 1 : n.includes("segundo") ? 2 : n.includes("terceiro") ? 3 : n.includes("quarto") ? 4 : 0;
  return year + q / 10;
}

const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object" && "text" in v) return String(v.text);
  if (typeof v === "object" && "result" in v) return String(v.result ?? "");
  return String(v).trim();
};

/** `row.values` é esparso (índice 0 vazio): Array.from preenche os buracos. */
const rowValues = (row: ExcelJS.Row) => Array.from(row.values as ExcelJS.CellValue[], (v) => cellText(v));

const orUndefined = (s: string | undefined) => (!s || s === "-" ? undefined : s);

export async function collectCadastur(destination: string): Promise<SourceOutput> {
  const meter = new Meter("cadastur");
  const area = await destinationArea(destination);
  const pkg = JSON.parse(await fetchText(CKAN_PACKAGE, meter)) as { result: { resources: CkanResource[] } };
  const latest = pkg.result.resources
    .filter((r) => /xlsx?/i.test(r.format))
    .sort((a, b) => quarterOf(b.name) - quarterOf(a.name))[0];
  if (!latest) throw new Error("No Cadastur spreadsheet found in CKAN");

  // A revisão da fonte é a competência: reimportar o mesmo arquivo não muda nada (arquitetura §4.5).
  const revision = latest.name;
  const file = path.join(outputDir("cache"), `cadastur-${digitsOnly(String(quarterOf(revision)))}.xlsx`);
  if (!existsSync(file)) {
    const res = await fetchChecked(latest.url, meter, {}, 300000);
    const buf = Buffer.from(await res.arrayBuffer());
    meter.ok(buf.length);
    writeFileSync(file, buf);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0]!;
  const header = rowValues(ws.getRow(1));
  const col = (label: string) => {
    const i = header.findIndex((c) => stripAccents(c.toLowerCase()) === stripAccents(label.toLowerCase()));
    if (i < 0) throw new Error(`Cadastur columns changed: "${label}" not found`);
    return i;
  };
  // Rótulos das colunas como vêm no arquivo oficial.
  const C = {
    cnpj: col("Número de Inscrição do CNPJ"),
    name: col("Nome Fantasia"),
    status: col("Situação Cadastral"),
    activity: col("Situação da Atividade"),
    address: col("Endereço Completo Receita Federal"),
    uf: col("UF"),
    municipality: col("Município"),
    phone: col("Telefone Comercial"),
    website: col("Website"),
    certificateValidUntil: col("Validade do Certificado"),
    kind: col("Tipo de Hospedagem"),
    units: col("Unidade Habitacionais"),
  };

  const wanted = new Set(area.municipalities.map((x) => `${x.uf}|${stripAccents(x.name.toLowerCase())}`));
  const records: SourceRecord[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const v = rowValues(row);
    if (!wanted.has(`${v[C.uf]}|${stripAccents((v[C.municipality] ?? "").toLowerCase())}`)) return;
    const cnpj = digitsOnly(v[C.cnpj]);
    records.push({
      source: "cadastur",
      id: cnpj,
      cnpj,
      name: v[C.name] ?? "",
      kind: orUndefined(v[C.kind]),
      address: orUndefined(v[C.address]),
      phone: orUndefined(v[C.phone]),
      website: orUndefined(v[C.website]),
      extra: {
        status: v[C.status],
        activity: v[C.activity],
        certificateValidUntil: v[C.certificateValidUntil],
        units: Number(v[C.units]) || undefined,
      },
    });
  });

  const output: SourceOutput = {
    source: "cadastur",
    collectedAt: new Date().toISOString(),
    revision,
    meter: meter.summary(),
    records,
    notes: [`File: ${latest.url}`, "No coordinates: only the Receita Federal address."],
  };
  writeOutput(destination, "cadastur.json", output);
  return output;
}
