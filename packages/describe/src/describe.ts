import { eq, inArray, sql } from "drizzle-orm";
import type { DescriptionGuide } from "@qe/content";
import { schema, type AnyDatabase } from "@qe/db";
import type { DestinationConfig } from "@qe/domain";
import { checkDraft, farFromTown, type CheckContext } from "./checks";
import { screenJudge } from "./judge";
import { inputHashOf, loadDestinationInputs } from "./inputs";
import { addUsage, FormatError, ProviderError, ProviderStoppedError, zeroUsage, type Describer } from "./model";
import { PROMPT_VERSION, qualityOf, type Feedback } from "./prompt";
import { sha256 } from "./text";
import type { DescribeInput, Draft, Finding, JudgeAnswer, JudgeScore, Usage } from "./types";

/**
 * `describe.property` (ADR-0036, docs/arquitetura.md §6.3): a descrição de cada hospedagem do destino,
 * escrita pelo guia (`data/ia/descricao/guia.md`) a partir dos anúncios e dos fatos, e conferida
 * antes de ir para `property_description`.
 *
 * Só as hospedagens no ar: rascunho espera entrar na publicação (o worker pede as descrições depois
 * de uma versão com hospedagens novas), para não pagar por quem talvez nunca vá ao ar. Um slug pedido
 * pelo nome (`slugs`) entra mesmo em rascunho (teste comparativo, conferência à mão).
 *
 * Para cada hospedagem com o texto de pelo menos um anúncio (só a lista de comodidades não basta: o
 * texto sairia uma reescrita do bloco "Nos anúncios" da ficha) e sem `resumo` da curadoria (que vence
 * a descrição gerada):
 * 1. Pula se a última descrição tem o mesmo guia, as mesmas entradas e os mesmos modelos (menos com
 *    `all`). Uma reprovada também espera o guia ou as entradas mudarem.
 * 2. Escrita → conferência fixa (`checkDraft`). Reprovou: reescreve com os motivos, sem chamar o
 *    avaliador. Passou: o avaliador responde ao "Antes de entregar"; um "não" de 1 a 3 reprova quando o
 *    trecho citado está no texto, o do item 4 (cópia, conferida pelo código) só anota (`screenJudge`),
 *    e as notas de 5 a 10 (de 0 a 100 no total) só anotam. Anúncio que contradiz a região urbana dos
 *    fatos (`farFromTown`) reprova sem chamar a IA: a região vai para a curadoria.
 * 3. Até `tentativas` escritas. Aprovada vai para `approved`; reprovada em todas, `rejected` (sem texto,
 *    com o último rascunho e os motivos em `review`) e `job_event` de erro, que vira alerta.
 *
 * Falha do provedor mantém a descrição anterior (`job_event` de aviso); chave recusada ou crédito
 * esgotado param a rodada. Texto igual ao anterior mantém a data (a publicação não muda à toa).
 */

export interface DescribeOptions {
  destination: string;
  config: DestinationConfig;
  guide: DescriptionGuide;
  /** Escritor e avaliador. Dispensado em `plan`. */
  describer?: Describer;
  /** Só estas hospedagens (slugs). */
  slugs?: string[];
  /** No máximo n hospedagens a escrever. */
  limit?: number;
  /** Escreve de novo mesmo as que estão em dia. */
  all?: boolean;
  /** Chama a IA e não grava nada. */
  dryRun?: boolean;
  /** Só lista o que seria escrito: não chama a IA nem grava. */
  plan?: boolean;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface AttemptRecord {
  texto: string;
  reject: Finding[];
  notes: Finding[];
  judge?: JudgeAnswer[];
  /** Notas de qualidade do avaliador (itens 5 a 10), a nota de 0 a 100 e a melhoria sugerida. */
  scores?: JudgeScore[];
  quality?: number;
  improvement?: string;
  error?: string;
}

export interface PropertyResult {
  slug: string;
  name: string;
  status: "approved" | "rejected" | "failed";
  text?: string;
  draft?: Draft;
  attempts: AttemptRecord[];
  notes: Finding[];
  signals: Finding[];
  /** Nota de qualidade (0 a 100) da última conferência do avaliador. */
  quality?: number;
  usage: Usage;
  /** O mesmo gasto, separado entre a escrita e a conferência do avaliador. */
  usageByPass: UsageByPass;
  ms: number;
  error?: string;
  input: DescribeInput;
}

/** Gasto de cada passada: quanto foi da escrita (com as reescritas) e quanto da conferência. */
export interface UsageByPass {
  write: Usage;
  judge: Usage;
}

const zeroByPass = (): UsageByPass => ({ write: zeroUsage(), judge: zeroUsage() });
const addByPass = (a: UsageByPass, b: UsageByPass): UsageByPass => ({ write: addUsage(a.write, b.write), judge: addUsage(a.judge, b.judge) });

export interface DescribeReport {
  /** Hospedagens com coordenada, em rascunho ou publicadas. */
  considered: number;
  /** Em rascunho: ficam para quando entrarem no ar. */
  drafts: number;
  /** Com `resumo` da curadoria: não precisam de descrição gerada. */
  curated: number;
  /** Sem texto de anúncio (só a lista, ou nenhum anúncio lido): não ganha descrição, e a anterior continua. */
  noListingText: number;
  upToDate: number;
  /** A escrever (depois do `limit`). */
  planned: number;
  approved: number;
  rejected: number;
  failed: number;
  /** Rascunhos com sinal, por código ("a_confirmar"). */
  signals: Record<string, number>;
  usage: Usage;
  usageByPass: UsageByPass;
  stopped?: string;
  results: PropertyResult[];
  /** Hash do guia desta rodada e modelos (para o relatório). */
  guideHash: string;
  models?: { write: string; judge: string };
}

/** Hash do guia: guia, exemplos, complemento do destino, configuração e versão dos prompts. */
export function guideHashOf(guide: DescriptionGuide): string {
  return sha256({
    prompt: PROMPT_VERSION,
    guide: guide.guide,
    examples: guide.examples,
    destinationNotes: guide.destinationNotes ?? null,
    config: guide.configText,
  });
}

export const modelLabel = (m: { write: string; judge: string }) => `${m.write} + ${m.judge}`;

/** Motivo de reprovação legível, para a reescrita e para a amostra. */
const reasonOf = (f: Finding) => `item ${f.item} (${f.code}): ${f.detail}`;

async function describeOne(input: DescribeInput, describer: Describer, ctx: CheckContext, maxAttempts: number): Promise<Omit<PropertyResult, "ms">> {
  const attempts: AttemptRecord[] = [];
  const byPass = zeroByPass();
  // Cada chamada soma na sua passada; o `usage` do resultado é a soma das duas (`cost`).
  const spent = (pass: keyof UsageByPass, u: Usage | undefined) => {
    byPass[pass] = addUsage(byPass[pass], u);
  };
  let pass: keyof UsageByPass = "write";
  let feedback: Feedback | undefined;
  // Motivos de todas as tentativas: a reescrita não pode trazer de volta o que uma anterior já corrigiu.
  const seen: string[] = [];
  const retry = (previous: string, reasons: string[]): Feedback => {
    const earlier = seen.filter((r) => !reasons.includes(r));
    for (const r of reasons) if (!seen.includes(r)) seen.push(r);
    return { previous, reasons, ...(earlier.length ? { earlier } : {}) };
  };
  let last: Draft | undefined;
  let lastNotes: Finding[] = [];
  let lastSignals: Finding[] = [];
  let lastQuality: number | undefined;
  const base = { slug: input.slug, name: input.name, input };
  const cost = () => ({ usage: addUsage(byPass.write, byPass.judge), usageByPass: byPass });
  const q = () => (lastQuality !== undefined ? { quality: lastQuality } : {});
  // O anúncio põe a hospedagem longe da região urbana dos fatos ("a 12 km de Tiradentes" no Centro
  // Histórico): a região está em dúvida, e o texto a repetiria. Fica sem descrição até a curadoria conferir.
  const far = farFromTown(input);
  if (far) {
    const detail = `o anúncio contradiz a região ${input.region?.name ?? ""} ("${far}"): confira a região na curadoria`;
    return {
      ...base,
      status: "rejected",
      attempts: [{ texto: "", reject: [{ item: 2, code: "regiao_anuncio", detail }], notes: [] }],
      notes: [],
      signals: [{ item: 0, code: "regiao_anuncio", detail: `${input.region?.name}: "${far}"` }],
      ...cost(),
    };
  }
  try {
    while (attempts.length < maxAttempts) {
      let draft: Draft;
      pass = "write";
      try {
        const w = await describer.write(input, feedback);
        spent("write", w.usage);
        draft = w.draft;
      } catch (e) {
        if (!(e instanceof FormatError)) throw e;
        spent("write", e.usage);
        const f: Finding = { item: 0, code: "formato", detail: e.message };
        attempts.push({ texto: "", reject: [f], notes: [] });
        feedback = retry(last?.texto ?? "", ["a resposta não veio no formato JSON pedido; responda só com o JSON"]);
        continue;
      }
      last = draft;
      const c = checkDraft(draft, input, ctx);
      lastNotes = c.notes;
      lastSignals = c.signals;
      if (c.reject.length) {
        attempts.push({ texto: draft.texto, reject: c.reject, notes: c.notes });
        feedback = retry(draft.texto, c.reject.map(reasonOf));
        continue;
      }
      pass = "judge";
      const j = await describer.judge(input, draft.texto);
      spent("judge", j.usage);
      // Um "não" reprova só quando o trecho citado está no texto; o do item 4 (cópia) é do código (`screenJudge`).
      const screened = screenJudge(j.answers, draft.texto, input.caveats?.map((c) => c.quote) ?? []);
      const judgeReject = screened.reject;
      // Nota 2 ou menos fica anotada, com o motivo, para ajustar o guia e os exemplos.
      const judgeNotes: Finding[] = j.scores.filter((s) => s.nota <= 2).map((s) => ({ item: s.n, code: "avaliador", detail: `nota ${s.nota}: ${s.motivo}` }));
      lastNotes = [...c.notes, ...screened.notes, ...judgeNotes];
      const quality = qualityOf(j.scores);
      lastQuality = quality;
      attempts.push({
        texto: draft.texto,
        reject: judgeReject,
        notes: lastNotes,
        judge: j.answers,
        scores: j.scores,
        ...(quality !== undefined ? { quality } : {}),
        ...(j.improvement ? { improvement: j.improvement } : {}),
      });
      if (judgeReject.length) {
        feedback = retry(draft.texto, judgeReject.map(reasonOf));
        continue;
      }
      return { ...base, status: "approved", text: draft.texto.trim(), draft, attempts, notes: lastNotes, signals: lastSignals, ...q(), ...cost() };
    }
    return { ...base, status: "rejected", ...(last ? { draft: last } : {}), attempts, notes: lastNotes, signals: lastSignals, ...q(), ...cost() };
  } catch (e) {
    if (e instanceof ProviderStoppedError) throw e;
    // Resposta do avaliador fora do formato (item faltando) chega aqui, com o uso já gasto.
    if (e instanceof FormatError) spent(pass, e.usage);
    const error = e instanceof ProviderError || e instanceof FormatError ? e.message : `${(e as Error).name}: ${(e as Error).message}`;
    return { ...base, status: "failed", attempts, notes: lastNotes, signals: lastSignals, ...cost(), error };
  }
}

/** O que fica em `review`: a conferência de cada tentativa, as afirmações com origem, os sinais e o custo. */
function reviewOf(r: PropertyResult) {
  return {
    attempts: r.attempts,
    claims: r.draft?.afirmacoes ?? [],
    ...(r.status === "rejected" ? { lastDraft: r.draft?.texto ?? null } : {}),
    notes: r.notes,
    signals: r.signals,
    ...(r.quality !== undefined ? { quality: r.quality } : {}),
    usage: r.usage,
    usageByPass: r.usageByPass,
  };
}

async function save(db: AnyDatabase, r: PropertyResult, meta: { model: string; guideHash: string; inputHash: string }, at: Date) {
  const pd = schema.propertyDescription;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`description:${r.input.propertyId}`}, 0))`);
    const [prev] = await tx.select().from(pd).where(eq(pd.propertyId, r.input.propertyId));
    const text = r.status === "approved" ? r.text! : null;
    const generatedAt = prev && prev.status === "approved" && text !== null && prev.text === text ? prev.generatedAt : at;
    const row = {
      status: r.status as "approved" | "rejected",
      text,
      model: meta.model,
      guideHash: meta.guideHash,
      inputHash: meta.inputHash,
      attempts: Math.max(1, r.attempts.length),
      review: reviewOf(r),
      generatedAt,
    };
    await tx
      .insert(pd)
      .values({ propertyId: r.input.propertyId, ...row })
      .onConflictDoUpdate({ target: pd.propertyId, set: row });
  });
}

async function event(db: AnyDatabase, destination: string, r: PropertyResult, level: "info" | "warn" | "error", message: string, data: Record<string, unknown> = {}) {
  await db.insert(schema.jobEvent).values({
    job: "describe.property",
    level,
    subjectType: "property",
    subjectId: r.input.propertyId,
    message,
    data: { destination, slug: r.slug, ...data },
  });
}

/** Roda `fn` em cada item com no máximo `n` ao mesmo tempo; `stop()` impede que novos comecem. */
async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>, stopped: () => boolean) {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !stopped()) await fn(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

export async function describeDestination(db: AnyDatabase, opts: DescribeOptions): Promise<DescribeReport> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? (() => new Date());
  if (opts.limit !== undefined && !(opts.limit > 0)) throw new Error("limit must be positive");
  if (!opts.plan && !opts.describer) throw new Error("describeDestination needs a describer (or plan)");

  const { candidates, regionNames, placeNames, catalog } = await loadDestinationInputs(db, { destination: opts.destination, config: opts.config, now: now() });
  const guideHash = guideHashOf(opts.guide);
  const model = opts.describer ? modelLabel(opts.describer.models) : undefined;
  const report: DescribeReport = {
    considered: 0,
    drafts: 0,
    curated: 0,
    noListingText: 0,
    upToDate: 0,
    planned: 0,
    approved: 0,
    rejected: 0,
    failed: 0,
    signals: {},
    usage: zeroUsage(),
    usageByPass: zeroByPass(),
    results: [],
    guideHash,
    ...(opts.describer ? { models: opts.describer.models } : {}),
  };

  const wanted = opts.slugs?.length ? new Set(opts.slugs) : undefined;
  const pool0 = candidates.filter((c) => !wanted || wanted.has(c.doc.slug));
  if (wanted) {
    const unknown = [...wanted].filter((s) => !pool0.some((c) => c.doc.slug === s));
    if (unknown.length) throw new Error(`unknown or unpublishable slug(s) in ${opts.destination}: ${unknown.join(", ")}`);
  }
  const ids = pool0.map((c) => c.input.propertyId);
  const existing = ids.length ? await db.select().from(schema.propertyDescription).where(inArray(schema.propertyDescription.propertyId, ids)) : [];
  const prevById = new Map(existing.map((e) => [e.propertyId, e]));

  const todo: { input: DescribeInput; inputHash: string }[] = [];
  for (const c of pool0) {
    report.considered++;
    if (!c.published && !wanted) {
      report.drafts++;
      continue;
    }
    if (c.doc.summary) {
      report.curated++;
      continue;
    }
    if (!c.input.listings.some((l) => l.text)) {
      report.noListingText++;
      continue;
    }
    const inputHash = inputHashOf(c.input, sha256);
    const prev = prevById.get(c.input.propertyId);
    const sameModel = !model || prev?.model === model;
    if (!opts.all && prev && prev.guideHash === guideHash && prev.inputHash === inputHash && sameModel) {
      report.upToDate++;
      continue;
    }
    todo.push({ input: c.input, inputHash });
  }
  const selected = opts.limit ? todo.slice(0, opts.limit) : todo;
  report.planned = selected.length;
  if (opts.plan || !selected.length) return report;

  const describer = opts.describer!;
  const ctx: CheckContext = { bannedWords: opts.guide.bannedWords, regionNames, placeNames, catalog };
  const maxAttempts = opts.guide.config.tentativas;
  let done = 0;
  await pool(
    selected,
    opts.guide.config.concorrencia,
    async ({ input, inputHash }) => {
      const t0 = Date.now();
      let r: PropertyResult;
      try {
        r = { ...(await describeOne(input, describer, ctx, maxAttempts)), ms: Date.now() - t0 };
      } catch (e) {
        report.stopped ??= (e as Error).message;
        return;
      }
      report.results.push(r);
      report.usage = addUsage(report.usage, r.usage);
      report.usageByPass = addByPass(report.usageByPass, r.usageByPass);
      for (const s of r.signals) report.signals[s.code] = (report.signals[s.code] ?? 0) + 1;
      report[r.status]++;
      done++;
      log(`  ${done}/${selected.length} ${r.slug}: ${r.status === "approved" ? "aprovada" : r.status === "rejected" ? "reprovada" : `falhou (${r.error})`} em ${r.attempts.length} tentativa(s)`);
      if (opts.dryRun) return;
      if (r.status === "failed") {
        await event(db, opts.destination, r, "warn", "description provider failed", { error: r.error });
        return;
      }
      await save(db, r, { model: model!, guideHash, inputHash }, now());
      // Reprovar é esperado: fica registrado, e o alerta é um resumo só, no fim da rodada (worker).
      if (r.status === "rejected")
        await event(db, opts.destination, r, "info", `description rejected after ${r.attempts.length} attempts`, {
          reasons: r.attempts.at(-1)?.reject.map(reasonOf) ?? [],
        });
    },
    () => report.stopped !== undefined,
  );
  report.results.sort((a, b) => a.slug.localeCompare(b.slug));
  if (!report.stopped && selected.length > 0 && report.failed === selected.length) report.stopped = `all ${selected.length} descriptions failed; last: ${report.results.at(-1)?.error ?? "?"}`;
  return report;
}
