import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { and, eq, ne, sql } from "drizzle-orm";
import { loadAmenityMap, loadDestinationConfig, repoRoot } from "@qe/content";
import { createDb, schema } from "@qe/db";
import { collectPrices, importBatch, planVerification, reprocessDestination, staleDestinations, undoMerge, verifyListings, VERIFY_DEFAULTS, type ImportReport, type VerifiableSource } from "@qe/ingest";
import { ADAPTERS, VERIFY_REVISION_PREFIX, site, type AdapterKey, type ExternalRecord, type SourceBatch } from "@qe/sources";

/**
 * Comandos do importador (passo 6 da §6.3). Rodam na máquina de quem opera ou no worker, contra
 * DATABASE_URL (usuário qe_worker). O worker do backend chama as mesmas funções.
 */

const KEYS: AdapterKey[] = ["booking_coleta", "airbnb_coleta", "cadastur", "overture", "site_oficial"];

/** Cache local dos adaptadores (área, planilha, detalhes já lidos) e dos lotes coletados; fora do git. */
const cacheDir = (destination: string) => process.env.QE_SOURCE_CACHE ?? path.join(repoRoot(), ".cache/sources", destination);

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("import exige DATABASE_URL (usuário qe_worker).");
  // Conexão direta, sem PgBouncer: prepared statements ligados (pipelining; ver createDb).
  return createDb(url, { max: 1, prepare: true });
}

function printReport(label: string, r: ImportReport, dryRun = false) {
  if (r.skipped) return console.log(`${label}: revisão já importada; nada a fazer.`);
  const head = r.status === "held" ? "lote RETIDO (nada mudou nas hospedagens)" : dryRun ? "prévia, nada gravado" : "promovido";
  console.log(`${label}: ${head}${r.runId ? ` · run ${r.runId}` : ""}`);
  for (const g of r.gateFailures) console.log(`  ! ${g}`);
  console.log(`  ${Object.entries(r.counts).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  for (const c of r.changes.slice(0, 200)) console.log(`  ${c}`);
  if (r.changes.length > 200) console.log(`  … mais ${r.changes.length - 200}`);
  if (r.status === "held") console.log(`  Depois de conferir o motivo: pnpm qe import:promote ${r.runId}`);
}

/** Sites citados pelas hospedagens ativas do destino (Cadastur, Overture), para o adaptador do site oficial. */
async function destinationWebsites(db: ReturnType<typeof createDb>["db"], destination: string) {
  const rows = await db
    .select({ website: sql<string | null>`${schema.externalRef.signals}->>'website'`, name: schema.property.name })
    .from(schema.externalRef)
    .innerJoin(schema.property, eq(schema.property.id, schema.externalRef.propertyId))
    .innerJoin(schema.destination, eq(schema.destination.id, schema.property.destinationId))
    .where(and(eq(schema.destination.slug, destination), ne(schema.property.status, "merged")));
  return rows.filter((r) => r.website).map((r) => ({ url: r.website!, names: [r.name] }));
}

/**
 * `pnpm qe import <fonte> <destino> [--from <lote.json>] [--detail-limit n] [--dry-run]`: coleta (ou lê
 * um lote já coletado) e importa. O lote coletado fica em `.cache/sources/<destino>/` para reimportar
 * sem buscar de novo.
 */
export async function importCommand(args: string[]) {
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const dryRun = args.includes("--dry-run");
  const positional = args.filter((a, i) => !a.startsWith("--") && !["--from", "--detail-limit"].includes(args[i - 1] ?? ""));
  const [source, destination] = positional as [AdapterKey | undefined, string | undefined];
  if (!source || !destination || !KEYS.includes(source))
    throw new Error(`uso: pnpm qe import <${KEYS.join("|")}> <destino> [--from <lote.json>] [--detail-limit n] [--dry-run]`);
  const config = loadDestinationConfig(destination);
  const { db, client } = database();
  try {
    let batch: SourceBatch;
    const from = flag("--from");
    if (from) {
      batch = JSON.parse(readFileSync(from, "utf8")) as SourceBatch;
      if (batch.source !== source || batch.destination !== destination)
        throw new Error(`${from} é um lote de ${batch.source} em ${batch.destination}, não de ${source} em ${destination}`);
    } else {
      const dir = cacheDir(destination);
      const ctx = { cacheDir: dir, detailLimit: flag("--detail-limit") ? Number(flag("--detail-limit")) : undefined, log: (l: string) => console.log(l) };
      batch =
        source === "site_oficial"
          ? await site.collect(destination, ctx, { websites: await destinationWebsites(db, destination) })
          : await ADAPTERS[source]!.collect(destination, ctx, undefined);
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${source}.${batch.revision.replace(/[:.]/g, "-")}.batch.json`);
      writeFileSync(file, JSON.stringify(batch));
      console.log(`lote: ${batch.records.length} registros · ${file}`);
      for (const n of batch.notes) console.log(`  ${n}`);
    }
    const report = await importBatch(db, { batch, destinationName: config.name, amenities: loadAmenityMap(), dryRun });
    printReport(`${source} em ${destination}`, report, dryRun);
    if (report.status === "held") process.exitCode = 2;
  } finally {
    await client.end();
  }
}

/** `pnpm qe import:promote <run>`: promove um lote retido, a partir do bruto guardado. */
export async function promoteCommand(args: string[]) {
  const [runId] = args;
  if (!runId) throw new Error("uso: pnpm qe import:promote <run-id>");
  const { db, client } = database();
  try {
    const [run] = await db
      .select({ status: schema.importRun.status, revision: schema.importRun.sourceRevision, error: schema.importRun.error, source: schema.source.key, destination: schema.destination.slug })
      .from(schema.importRun)
      .innerJoin(schema.source, eq(schema.source.id, schema.importRun.sourceId))
      .innerJoin(schema.destination, eq(schema.destination.id, schema.importRun.destinationId))
      .where(eq(schema.importRun.id, runId));
    if (!run) throw new Error(`import_run ${runId} não existe`);
    if (run.status !== "held") throw new Error(`import_run ${runId} está ${run.status}; só lote retido é promovido`);
    const adapter = (KEYS as string[]).includes(run.source) ? (run.source as AdapterKey) : undefined;
    if (!adapter) throw new Error(`fonte ${run.source} não tem adaptador`);
    const raw = await db.select({ payload: schema.rawRecord.payload }).from(schema.rawRecord).where(eq(schema.rawRecord.runId, runId));
    console.log(`promovendo ${run.source} em ${run.destination} (${raw.length} registros do bruto), retido por: ${run.error}`);
    const batch: SourceBatch = {
      source: adapter,
      destination: run.destination,
      revision: run.revision,
      mode: run.revision.startsWith(VERIFY_REVISION_PREFIX) ? "verify" : adapter === "cadastur" || adapter === "overture" ? "full_list" : "discovery",
      collectedAt: run.revision,
      complete: true,
      meter: { source: adapter, requests: 0, failures: 0, blocks: 0, gone: 0, failureRate: 0, parseFailures: 0, megabytes: 0, minutes: 0, errors: [] },
      records: raw.map((r) => r.payload as unknown as ExternalRecord),
      notes: [],
    };
    const report = await importBatch(db, { batch, destinationName: loadDestinationConfig(run.destination).name, amenities: loadAmenityMap(), force: true });
    printReport(`${run.source} em ${run.destination}`, report);
  } finally {
    await client.end();
  }
}

/** `pnpm qe import:undo-merge <merge-id>`: desfaz uma junção (ADR-0029). */
export async function undoMergeCommand(args: string[]) {
  const [mergeId] = args;
  if (!mergeId) throw new Error("uso: pnpm qe import:undo-merge <merge-id>");
  const { db, client } = database();
  try {
    const r = await undoMerge(db, mergeId);
    console.log(`junção desfeita: ${r.absorbedId} separada de ${r.survivorId}; o par não volta a juntar sozinho.`);
  } finally {
    await client.end();
  }
}

const VERIFIABLE: VerifiableSource[] = ["booking_coleta", "airbnb_coleta"];

/**
 * `pnpm qe verify <destino> [booking_coleta|airbnb_coleta] [--limit n] [--all] [--dry-run]`: o
 * `ota.verify` (ADR-0017) à mão, o mesmo que o worker roda todo dia. Relê a página de cada anúncio
 * vinculado cuja última checagem tem 6 dias ou mais (`--all`: todos) e importa o que leu; 404/410
 * deixa o link quebrado. `--dry-run` só lista o que seria relido, sem abrir nenhuma página.
 * Depois, `pnpm qe publish <destino>` leva as verificações ao site.
 */
export async function verifyCommand(args: string[]) {
  const i = args.indexOf("--limit");
  const limit = i >= 0 ? Number(args[i + 1]) : undefined;
  const dryRun = args.includes("--dry-run");
  const all = args.includes("--all");
  const [destination, only] = args.filter((a, j) => !a.startsWith("--") && args[j - 1] !== "--limit");
  const sources = only ? VERIFIABLE.filter((s) => s === only) : VERIFIABLE;
  if (!destination || !sources.length || (limit !== undefined && !(limit > 0)))
    throw new Error(`uso: pnpm qe verify <destino> [${VERIFIABLE.join("|")}] [--limit n] [--all] [--dry-run]`);
  const config = loadDestinationConfig(destination);
  const { db, client } = database();
  try {
    let changed = false;
    for (const source of sources) {
      if (dryRun) {
        const plan = await planVerification(db, { destination, source, all, limit });
        const oldest = plan[0]?.verifiedAt?.toISOString().slice(0, 10);
        console.log(`${source} em ${destination}: ${plan.length} links a reler${oldest ? ` (verificação mais antiga: ${oldest})` : ""}; prévia, nada lido nem gravado`);
        continue;
      }
      const adapter = ADAPTERS[source]!;
      const r = await verifyListings(db, {
        destination,
        destinationName: config.name,
        source,
        all,
        limit,
        amenities: loadAmenityMap(),
        openReader: () => adapter.listings!(destination, { cacheDir: cacheDir(destination), log: console.log }),
        log: console.log,
      });
      changed ||= r.changed;
      const rd = r.read;
      console.log(`${source} em ${destination}: ${r.planned} a reler (checagem com ${VERIFY_DEFAULTS.staleAfterDays} dias ou mais${all ? "; --all: todos" : ""})`);
      if (!r.planned) continue;
      console.log(`  lidos ${rd.ok} · fora do ar ${rd.gone} (${r.broken} links quebrados) · sem leitura ${rd.unavailable}${rd.blocked ? ` (${rd.blocked} bloqueios)` : ""}`);
      if (r.aborted) console.log(`  ! parou antes do fim: ${VERIFY_DEFAULTS.maxConsecutiveFailures} leituras seguidas sem sucesso. O resto fica para a próxima rodada.`);
      if (r.goneSuspicious) console.log("  ! anúncios fora do ar demais de uma vez: nenhum link marcado como quebrado (job_event, job = 'ota.verify')");
      for (const e of r.errors.slice(0, 5)) console.log(`    ${e}`);
      if (r.import) printReport(`  lote ${source}`, r.import);
    }
    if (changed) console.log(`para levar ao site: pnpm qe publish ${destination}`);
  } finally {
    await client.end();
  }
}

/** Fontes com busca com datas (ADR-0027): Booking (Chrome com janela) e Airbnb. */
const PRICED = (Object.keys(ADAPTERS) as AdapterKey[]).filter((k) => ADAPTERS[k]?.prices) as VerifiableSource[];

/**
 * `price.collect` à mão: as 3 buscas do rodízio de hoje, por ocupação do destino. O worker faz uma
 * vez por dia; aqui roda sempre (a amostra repetida no mesmo instante não duplica). `--dry-run` busca e
 * conta, sem gravar nem apagar.
 */
export async function pricesCommand(args: string[]) {
  const dryRun = args.includes("--dry-run");
  const [destination, only] = args.filter((a) => !a.startsWith("--"));
  const sources = only ? PRICED.filter((s) => s === only) : PRICED;
  if (!destination || !sources.length) throw new Error(`uso: pnpm qe prices <destino> [${PRICED.join("|")}] [--dry-run]`);
  const config = loadDestinationConfig(destination);
  const { db, client } = database();
  try {
    let written = 0;
    for (const source of sources) {
      const r = await collectPrices(db, {
        destination,
        source,
        occupancies: config.prices.occupancies,
        openReader: () => ADAPTERS[source]!.prices!(destination, { cacheDir: cacheDir(destination), log: console.log }),
        dryRun,
        log: console.log,
      });
      written += dryRun ? 0 : r.written;
      console.log(
        `${source} em ${destination}: ${r.linked} anúncios vinculados · ${r.searches.length} buscas · ${r.written} amostras ${dryRun ? "(prévia, nada gravado)" : "gravadas"}`,
      );
      if (r.aborted) console.log("  ! busca interrompida sem resultado: rodada parada (provável bloqueio)");
      if (r.empty) console.log("  ! nenhum preço lido em nenhuma busca (bloqueio ou página nova)");
      if (r.meter) console.log(`  ${r.meter.requests} requisições · ${r.meter.failures} falhas · ${r.meter.blocks} bloqueios`);
    }
    if (written) console.log(`para levar ao site: pnpm qe publish ${destination}`);
  } finally {
    await client.end();
  }
}

/**
 * `pnpm qe resolve [destino] [--dry-run]`: o reprocessamento do `sweeper.reconcile` à mão (regra nova
 * de resolução, ADR-0032). Sem destino, todos os que têm hospedagem na revisão anterior. Depois,
 * `pnpm qe publish <destino>` (o worker publica sozinho).
 */
export async function resolveCommand(args: string[]) {
  const dryRun = args.includes("--dry-run");
  const [only] = args.filter((a) => !a.startsWith("--"));
  const { db, client } = database();
  try {
    const destinations = only ? [only] : await staleDestinations(db);
    if (!destinations.length) return console.log("Nenhuma hospedagem na revisão anterior; nada a fazer.");
    for (const destination of destinations) {
      const r = await reprocessDestination(db, { destination, now: new Date(), dryRun, log: (l) => console.log(l) });
      if (!r.properties) console.log(`${destination}: nenhuma hospedagem na revisão anterior.`);
      else if (dryRun) console.log(`${destination}: prévia, nada gravado.`);
    }
  } finally {
    await client.end();
  }
}
