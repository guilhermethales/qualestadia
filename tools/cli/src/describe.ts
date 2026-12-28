import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { descriptionConfigSchema, loadDescriptionGuide, loadDestinationConfig, type DescriptionGuide } from "@qe/content";
import { createDb } from "@qe/db";
import { providerKeysFromEnv } from "@qe/llm";
import { createDescriber, describeDestination, loadDestinationInputs, missingKeys, referenceSchema, renderCompare, renderSample, seeded, shuffle, usageLine, type CompareRun, type DescribeReport, type ProviderKeys, type Reference } from "@qe/describe";

const usd = (n: number) => `US$ ${n.toFixed(4)}`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function positional(args: string[], withValue: string[]): string[] {
  return args.filter((a, j) => !a.startsWith("--") && !withValue.includes(args[j - 1] ?? ""));
}

function dbUrl(cmd: string): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error(`${cmd} exige DATABASE_URL (usuário qe_worker: só ele lê o texto dos anúncios no bruto).`);
  return url;
}

/** Chaves dos provedores da configuração: OPENROUTER_API_KEY e, se alguma passada usa a Maritaca, MARITACA_API_KEY. */
function apiKeys(cmd: string, guides: DescriptionGuide[]): ProviderKeys {
  const keys = providerKeysFromEnv();
  const missing = [...new Set(guides.flatMap((g) => missingKeys(g.config, keys)))];
  if (missing.length) throw new Error(`${cmd} exige ${missing.join(" e ")} (provedores da configuração; a lista com --plan dispensa).`);
  return keys;
}

function printReport(destination: string, r: DescribeReport, mode: string) {
  console.log(`${destination}: ${r.considered} hospedagens · ${r.drafts} em rascunho (esperam entrar no ar) · ${r.curated} com resumo da curadoria · ${r.noListingText} sem texto de anúncio · ${r.upToDate} em dia`);
  console.log(`  a escrever: ${r.planned}${r.models ? ` (${r.models.write} escreve, ${r.models.judge} confere)` : ""}`);
  if (mode === "plan") return;
  console.log(
    `${mode === "dry-run" ? "prévia (nada gravado)" : "concluído"}: ${r.approved} aprovadas, ${r.rejected} reprovadas, ${r.failed} falhas · ${r.usage.promptTokens + r.usage.completionTokens} tokens · ${usd(r.usage.costUsd)}${r.approved ? ` (${usd(r.usage.costUsd / r.approved)} por aprovada)` : ""}`,
  );
  if (r.usage.costUsd > 0) console.log(`  gasto: ${usageLine(r.usageByPass)}`);
  const signals = Object.entries(r.signals);
  if (signals.length) console.log(`  sinais: ${signals.map(([k, n]) => `${k} em ${n}`).join(", ")}`);
  if (r.stopped) console.log(`  ! parou: ${r.stopped}`);
  if (mode === "write" && (r.rejected || r.failed)) console.log("  motivos em job_event (job = 'describe.property') e em property_description.review");
}

/**
 * `pnpm qe describe <destino> [--limit n] [--slug s …] [--all] [--dry-run] [--plan] [--out amostra.md]`:
 * descrição das hospedagens por IA (ADR-0015), pelo guia `data/ia/descricao/`. Escreve as que não têm
 * descrição em dia (guia, entradas ou modelos mudaram); `--all` escreve todas de novo. `--dry-run`
 * chama a IA e não grava; `--plan` só conta, sem chamar a IA. `--out` grava a amostra em markdown
 * (entradas, texto, origens, conferência, custo). Exige DATABASE_URL (qe_worker) e a chave de cada
 * provedor da configuração (OPENROUTER_API_KEY; MARITACA_API_KEY se alguma passada usa a Maritaca).
 * Depois, `pnpm qe publish <destino>`; o texto só vai ao site com `destino.yaml › descricao.publicar`.
 */
export async function describeCommand(args: string[]) {
  const withValue = ["--limit", "--slug", "--out"];
  const [destination] = positional(args, withValue);
  const limitArg = flag(args, "--limit");
  const limit = limitArg !== undefined ? Number(limitArg) : undefined;
  const slugs = args.flatMap((a, i) => (a === "--slug" && args[i + 1] ? [args[i + 1]!] : []));
  const out = flag(args, "--out");
  const plan = args.includes("--plan");
  const dryRun = args.includes("--dry-run");
  if (!destination || (limit !== undefined && !(limit > 0)))
    throw new Error("uso: pnpm qe describe <destino> [--limit n] [--slug s …] [--all] [--dry-run] [--plan] [--out amostra.md]");
  const config = loadDestinationConfig(destination);
  const guide = loadDescriptionGuide(destination);
  const describer = plan ? undefined : createDescriber({ keys: apiKeys("describe", [guide]), guide, log: console.log });

  const { db, client } = createDb(dbUrl("describe"), { max: 4, prepare: true });
  try {
    const r = await describeDestination(db, { destination, config, guide, describer, slugs, limit, all: args.includes("--all"), dryRun, plan, log: console.log });
    printReport(destination, r, plan ? "plan" : dryRun ? "dry-run" : "write");
    if (out && !plan) {
      writeFileSync(out, renderSample(r, `Descrições de ${config.name}${dryRun ? " (prévia)" : ""}`));
      console.log(`amostra em ${out}`);
    }
    if (!plan && !dryRun && r.approved + r.rejected > 0) {
      console.log(`para levar ao site: pnpm qe publish ${destination}`);
      if (!config.description?.publish) console.log(`  (o destino ainda não publica descrições: destino.yaml › descricao.publicar é false)`);
    }
    if (r.stopped) process.exitCode = 1;
  } finally {
    await client.end();
  }
}

/**
 * `pnpm qe describe:compare <destino> --configs a.yaml,b.yaml,… [--limit 20] [--slugs s1,s2] [--seed n] [--referencia r.yaml] --out <pasta>`:
 * teste comparativo dos modelos (ADR-0015). Sorteia a amostra uma vez (semente gravada) e roda cada
 * configuração (mesmo formato do `data/ia/descricao/config.yaml`) nas mesmas hospedagens, sempre sem
 * gravar no banco. `--referencia` usa a amostra de referência (`data/ia/descricao/comparacao/referencia.yaml`):
 * as mesmas hospedagens e semente, e o que cada texto precisa acertar ao lado das entradas na leitura.
 * Grava na pasta `leitura.md` (às cegas), `chave.md`, `resumo.md` e a amostra de cada configuração.
 */
export async function describeCompareCommand(args: string[]) {
  const withValue = ["--configs", "--limit", "--slugs", "--seed", "--referencia", "--out"];
  const [destination] = positional(args, withValue);
  const configs = (flag(args, "--configs") ?? "").split(",").filter(Boolean);
  const out = flag(args, "--out");
  const limit = Number(flag(args, "--limit") ?? 20);
  const usage = "uso: pnpm qe describe:compare <destino> --configs a.yaml,b.yaml,… [--limit 20] [--slugs s1,s2] [--seed n] [--referencia r.yaml] --out <pasta>";
  const refFile = flag(args, "--referencia");
  let reference: Reference | undefined;
  if (refFile) {
    const parsed = referenceSchema.safeParse(parseYaml(readFileSync(refFile, "utf8")));
    if (!parsed.success) throw new Error(`${refFile}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    reference = parsed.data;
    if (destination && reference.destino !== destination) throw new Error(`${refFile} é de ${reference.destino}, não de ${destination}`);
  }
  const seed = Number(flag(args, "--seed") ?? reference?.semente ?? Math.floor(Date.now() / 1000) % 100_000);
  const fixed = reference ? reference.hospedagens.map((h) => h.slug) : (flag(args, "--slugs") ?? "").split(",").filter(Boolean);
  if (!destination || !configs.length || !out || !(limit > 0) || !Number.isInteger(seed)) throw new Error(usage);
  const config = loadDestinationConfig(destination);
  const base = loadDescriptionGuide(destination);
  const guides: { name: string; guide: DescriptionGuide }[] = configs.map((file) => {
    const configText = readFileSync(file, "utf8");
    const parsed = descriptionConfigSchema.safeParse(parseYaml(configText));
    if (!parsed.success) throw new Error(`${file}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    return { name: path.basename(file), guide: { ...base, configText, config: parsed.data } };
  });
  const keys = apiKeys("describe:compare", guides.map((g) => g.guide));

  const { db, client } = createDb(dbUrl("describe:compare"), { max: 4, prepare: true });
  try {
    let slugs = fixed;
    if (!slugs.length) {
      const { candidates } = await loadDestinationInputs(db, { destination, config, now: new Date() });
      const pool = candidates.filter((c) => c.published && !c.doc.summary && c.input.listings.some((l) => l.text)).map((c) => c.doc.slug);
      slugs = shuffle(pool, seeded(seed)).slice(0, limit).sort();
    }
    console.log(`${destination}: ${slugs.length} hospedagens, semente ${seed}, ${guides.length} configurações`);
    mkdirSync(out, { recursive: true });
    const runs: CompareRun[] = [];
    for (const g of guides) {
      console.log(`- ${g.name}: ${g.guide.config.escrita.modelo} escreve, ${g.guide.config.avaliacao.modelo} confere`);
      const describer = createDescriber({ keys, guide: g.guide, log: console.log });
      const report = await describeDestination(db, { destination, config, guide: g.guide, describer, slugs, all: true, dryRun: true, log: console.log });
      console.log(`  ${report.approved} aprovadas, ${report.rejected} reprovadas, ${report.failed} falhas · ${usd(report.usage.costUsd)}${report.stopped ? ` · parou: ${report.stopped}` : ""}`);
      writeFileSync(path.join(out, `amostra-${g.name.replace(/\.ya?ml$/, "")}.md`), renderSample(report, `${g.name} em ${config.name}`));
      runs.push({ config: g.name, report });
    }
    const { leitura, chave, resumo } = renderCompare(runs, slugs, seed, reference);
    writeFileSync(path.join(out, "leitura.md"), leitura);
    writeFileSync(path.join(out, "chave.md"), chave);
    writeFileSync(path.join(out, "resumo.md"), resumo);
    writeFileSync(path.join(out, "amostra.json"), JSON.stringify({ destination, seed, slugs, configs: guides.map((g) => g.name) }, null, 2));
    console.log(`em ${out}: leitura.md (às cegas), chave.md, resumo.md e a amostra de cada configuração`);
  } finally {
    await client.end();
  }
}
