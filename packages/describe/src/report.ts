import { z } from "zod";
import { inputsBlock } from "./prompt";
import type { DescribeReport, PropertyResult, UsageByPass } from "./describe";
import type { Finding, Usage } from "./types";

/**
 * Amostra em markdown (`pnpm qe describe --out`) e o teste comparativo (`describe:compare`): leitura às
 * cegas, a chave dos rótulos e o resumo por configuração.
 */

const usd = (n: number) => `US$ ${n.toFixed(4)}`;
const finding = (f: Finding) => `- item ${f.item} · ${f.code}: ${f.detail}`;

/** Uma passada: custo, tokens e, quando o provedor informa, a parte do cache e a de raciocínio. */
function passLine(name: string, u: Usage): string {
  const parts = [`${u.promptTokens} de entrada`];
  if (u.cachedTokens !== undefined && u.promptTokens > 0) parts.push(`${Math.round((u.cachedTokens / u.promptTokens) * 100)}% do cache`);
  parts.push(`${u.completionTokens} de saída`);
  if (u.reasoningTokens !== undefined) parts.push(`${u.reasoningTokens} de raciocínio`);
  return `${name} ${usd(u.costUsd)} (${parts.join(", ")})`;
}

/** Gasto separado entre a escrita e a conferência, para o relatório da rodada e o log do worker. */
export const usageLine = (u: UsageByPass) => `${passLine("escrita", u.write)} · ${passLine("conferência", u.judge)}`;

const STATUS = { approved: "aprovada", rejected: "reprovada", failed: "falhou" } as const;

/** Nota de qualidade do avaliador (0 a 100), para as linhas de resultado. */
const quality = (r: PropertyResult) => (r.quality !== undefined ? ` · nota ${r.quality}` : "");

export function renderSample(report: DescribeReport, title: string): string {
  const out = [`# ${title}`, ""];
  out.push(`Modelos: ${report.models ? `${report.models.write} (escrita) · ${report.models.judge} (avaliação)` : "—"}`);
  out.push(`Guia: ${report.guideHash.slice(0, 12)}`);
  out.push(
    `Resultado: ${report.approved} aprovadas, ${report.rejected} reprovadas, ${report.failed} falhas · ${report.usage.promptTokens + report.usage.completionTokens} tokens · ${usd(report.usage.costUsd)}`,
  );
  out.push(`Gasto: ${usageLine(report.usageByPass)}`);
  out.push("");
  for (const r of report.results) out.push(...propertySection(r), "");
  return out.join("\n");
}

function propertySection(r: PropertyResult): string[] {
  const out = [`## ${r.name} (${r.slug}): ${STATUS[r.status]}`, ""];
  out.push(`${r.attempts.length} tentativa(s) · ${(r.ms / 1000).toFixed(1)} s · ${usd(r.usage.costUsd)}${quality(r)}${r.error ? ` · erro: ${r.error}` : ""}`, "");
  out.push("<details><summary>Entradas</summary>", "", "```", inputsBlock(r.input), "```", "", "</details>", "");
  const text = r.text ?? r.draft?.texto;
  if (text) out.push(r.text ? "**Descrição**" : "**Último rascunho (reprovado)**", "", text, "");
  if (r.draft?.afirmacoes.length) {
    out.push("**Afirmações e origens**", "");
    for (const c of r.draft.afirmacoes) out.push(`- "${c.trecho}" ← ${c.origem}${c.apoio ? ` ("${c.apoio}")` : ""}`);
    out.push("");
  }
  r.attempts.forEach((a, i) => {
    if (!a.reject.length) return;
    out.push(`**Tentativa ${i + 1} reprovada**`, "", ...(a.texto ? [`> ${a.texto.replace(/\n+/g, " ")}`, ""] : []), ...a.reject.map(finding), "");
  });
  const judged = r.attempts.findLast((a) => a.scores);
  if (judged?.scores?.length) out.push("**Notas do avaliador**", "", ...judged.scores.map((s) => `- item ${s.n}: ${s.nota} · ${s.motivo}`), ...(judged.improvement ? [`- melhoria: ${judged.improvement}`] : []), "");
  if (r.notes.length) out.push("**Anotações**", "", ...r.notes.map(finding), "");
  if (r.signals.length) out.push("**Sinais**", "", ...r.signals.map(finding), "");
  return out;
}

/** Gerador pseudoaleatório com semente (mulberry32): a mesma semente sorteia a mesma amostra. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(xs: T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Amostra de referência (`data/ia/descricao/comparacao/referencia.yaml`): as hospedagens, a semente e,
 * por hospedagem, o que o texto precisa acertar e os problemas conhecidos nas entradas.
 */
export const referenceSchema = z
  .object({
    destino: z.string().min(1),
    semente: z.number().int(),
    hospedagens: z
      .array(z.object({ slug: z.string().min(1), acertar: z.array(z.string().min(3)).optional(), dado: z.array(z.string().min(3)).optional() }).strict())
      .min(1),
  })
  .strict();
export type Reference = z.infer<typeof referenceSchema>;

export interface CompareRun {
  /** Nome da configuração (arquivo). */
  config: string;
  report: DescribeReport;
}

const LABELS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Leitura às cegas (`leitura.md`): por hospedagem, as entradas e os textos com rótulos A, B, C… em
 * ordem embaralhada por hospedagem. A chave (`chave.md`) diz qual configuração escreveu cada rótulo.
 */
export function renderCompare(runs: CompareRun[], slugs: string[], seed: number, reference?: Reference): { leitura: string; chave: string; resumo: string } {
  const rand = seeded(seed ^ 0x5eed);
  const leitura = ["# Leitura às cegas", "", `Semente ${seed}. Para cada hospedagem, leia os textos e anote o melhor, os que você publicaria e os erros. Depois abra a chave.`, ""];
  const chave = ["# Chave da leitura", "", `Semente ${seed}.`, ""];
  for (const slug of slugs) {
    const entries = runs.map((run) => ({ run, r: run.report.results.find((x) => x.slug === slug) }));
    const first = entries.find((e) => e.r)?.r;
    if (!first) continue;
    leitura.push(`## ${first.name} (${slug})`, "", "<details><summary>Entradas</summary>", "", "```", inputsBlock(first.input), "```", "", "</details>", "");
    const ref = reference?.hospedagens.find((h) => h.slug === slug);
    if (ref?.acertar?.length) leitura.push("**O texto precisa acertar:**", "", ...ref.acertar.map((a) => `- ${a}`), "");
    if (ref?.dado?.length) leitura.push("**Problema conhecido nas entradas:**", "", ...ref.dado.map((a) => `- ${a}`), "");
    chave.push(`## ${first.name} (${slug})`, "");
    shuffle(entries, rand).forEach((e, i) => {
      const label = LABELS[i] ?? String(i + 1);
      const text = e.r?.text ?? e.r?.draft?.texto;
      leitura.push(`### ${label}`, "", text ?? (e.r ? "_(sem texto)_" : "_(não rodou)_"), "");
      const r = e.r;
      chave.push(
        `- **${label}** = ${e.run.config}${r ? `: ${STATUS[r.status]} em ${r.attempts.length} tentativa(s), ${usd(r.usage.costUsd)}, ${(r.ms / 1000).toFixed(1)} s${quality(r)}` : ": não rodou"}`,
      );
      // A melhoria e as reprovações dizem de que tentativa são: a última com avaliador pode não ser a última.
      const n = r?.attempts.length ?? 0;
      const k = r?.attempts.findLastIndex((a) => a.improvement) ?? -1;
      if (r && k >= 0) chave.push(`  - melhoria (tentativa ${k + 1} de ${n}): ${r.attempts[k]!.improvement}`);
      const lastReject = r?.attempts.at(-1)?.reject ?? [];
      if (lastReject.length) chave.push(`  - reprovações da tentativa ${n}:`, ...lastReject.map((f) => `    ${finding(f)}`));
      if (r?.error) chave.push(`  - erro: ${r.error}`);
      if (r?.signals.length) chave.push(`  - sinais: ${r.signals.map((s) => s.detail).join(", ")}`);
    });
    chave.push("");
  }

  const resumo = ["# Resumo por configuração", "", "| Configuração | Modelos | Aprovadas | Reprovadas | Falhas | Nota média das aprovadas | Tentativas por hospedagem | Custo total | Custo por aprovada | Tempo médio |", "|---|---|---|---|---|---|---|---|---|---|"];
  const reasons: string[] = ["", "## Reprovações por motivo", ""];
  for (const { config, report } of runs) {
    const rs = report.results;
    const tries = rs.length ? rs.reduce((n, r) => n + r.attempts.length, 0) / rs.length : 0;
    const ms = rs.length ? rs.reduce((n, r) => n + r.ms, 0) / rs.length : 0;
    const graded = rs.filter((r) => r.status === "approved" && r.quality !== undefined);
    const avg = graded.length ? Math.round(graded.reduce((n, r) => n + r.quality!, 0) / graded.length).toString() : "—";
    resumo.push(
      `| ${config} | ${report.models ? `${report.models.write} / ${report.models.judge}` : "—"} | ${report.approved} | ${report.rejected} | ${report.failed} | ${avg} | ${tries.toFixed(1)} | ${usd(report.usage.costUsd)} | ${report.approved ? usd(report.usage.costUsd / report.approved) : "—"} | ${(ms / 1000).toFixed(1)} s |`,
    );
    const byCode = new Map<string, number>();
    for (const r of rs) for (const a of r.attempts) for (const f of a.reject) byCode.set(`item ${f.item} · ${f.code}`, (byCode.get(`item ${f.item} · ${f.code}`) ?? 0) + 1);
    reasons.push(`- **${config}**: ${[...byCode].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} (${n})`).join(", ") || "nenhuma"}`);
  }
  return { leitura: leitura.join("\n"), chave: chave.join("\n"), resumo: [...resumo, ...reasons, ""].join("\n") };
}
