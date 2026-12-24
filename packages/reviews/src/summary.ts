import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { repoRoot } from "@qe/content";
import { addUsage, FormatError, modelPassSchema, zeroUsage, type LlmClient, type ModelPass, type Usage } from "@qe/llm";
import type { GoogleReview } from "./dataforseo";

/**
 * Resumo dos comentários escrito por IA e conferido por regras fixas (ADR-0033). Reprovou: tenta de novo
 * com o motivo, até 2 vezes. Reprovou de novo: a ficha fica sem resumo.
 */

/** Um tema só vale com este número de comentários diferentes. */
export const THEME_MIN_REVIEWS = 3;
/** Resumo só com este número de comentários com texto. */
export const SUMMARY_MIN_REVIEWS = 5;
/** O comentário mais novo pode ter até 2 anos; os de mais de 5 anos não são lidos. */
export const NEWEST_MAX_AGE_DAYS = 730;
export const REVIEW_MAX_AGE_DAYS = 5 * 365;
/** Crítica só de comentários de mais de 3 anos não entra. */
const CONCERN_MAX_AGE_DAYS = 3 * 365;
const MAX_ATTEMPTS = 3;
const DAY_MS = 86_400_000;

const TOPICS = ["limpeza", "atendimento", "conforto", "conservacao", "cafe_da_manha", "silencio", "lazer", "estacionamento", "outro"] as const;

// `z.number()` sem `.int()`: o zod poria limites que a saída estruturada da Anthropic recusa.
const ids = z.array(z.number());
const theme = z.object({ tema: z.string(), topico: z.enum(TOPICS), ids }).strict();
const outputSchema = z
  .object({
    elogios: z.array(theme),
    atencao: z.array(theme),
    topicos: z.array(z.object({ topico: z.enum(TOPICS), positivos: ids, negativos: ids }).strict()),
    resumo: z.string(),
  })
  .strict();
export type SummaryOutput = z.infer<typeof outputSchema>;

export interface ReviewGuide {
  system: string;
  pass: ModelPass;
  /** Guia e modelo: mudou, o resumo é refeito na próxima leitura. */
  hash: string;
}

export function loadReviewGuide(): ReviewGuide {
  const dir = path.join(repoRoot(), "data/ia/avaliacoes");
  const system = readFileSync(path.join(dir, "guia.md"), "utf8").replace(/\r\n/g, "\n");
  const pass = modelPassSchema.parse(parse(readFileSync(path.join(dir, "modelo.yaml"), "utf8")));
  return { system, pass, hash: createHash("sha256").update(system).update(JSON.stringify(pass)).digest("hex") };
}

const ageDays = (date: string, now: Date) => (now.getTime() - Date.parse(`${date}T00:00:00Z`)) / DAY_MS;

/** Comentários que a IA lê; vazio = poucos ou velhos demais para um resumo. */
export function readableReviews(reviews: GoogleReview[], now: Date): GoogleReview[] {
  const recent = reviews.filter((r) => ageDays(r.date, now) <= REVIEW_MAX_AGE_DAYS);
  if (recent.length < SUMMARY_MIN_REVIEWS || !recent.some((r) => ageDays(r.date, now) <= NEWEST_MAX_AGE_DAYS)) return [];
  return recent;
}

const words = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** Texto sem acento → o que o resumo não pode dizer. */
const FORBIDDEN: [RegExp, string][] = [
  [/r\$|\bprecos?\b|\bcustos?\b|\bdiarias?\b|\bcar[oa]s?\b|\bbarat[oa]s?\b/, "fala de preço"],
  [/\bminutos?\b|\bkm\b|\bmetros\b|\ba pe\b|\bperto\b|\bproxim[oa]s? (a|ao|do|da|de)\b|\bproximidade\b|\bdistan/, "fala de distância ou tempo"],
  [/\bbooking\b|\bairbnb\b|\btripadvisor\b/, "cita plataforma"],
  [/\bestrelas?\b|\bnotas?\b/, "cita nota"],
  [/\baconchegante|\bcharmos|\bencantador|\bincrive|\bperfeit|\bidea(l|is)\b|\bimpecave|bem localizad|otima localizacao/, "usa adjetivo proibido"],
  [/\bnao ha (critica|queixa|reclama|ponto|relato)|numero suficiente/, "comenta a falta de críticas"],
  [/\bracis|\broub|\bfurt|\bassedi|\bcrime|\bgolpe|\bdiscrimina|\bhomofob/, "traz acusação"],
];

/** Motivos de reprovação; vazio = aprovado. */
export function summaryProblems(o: SummaryOutput, reviews: GoogleReview[], now: Date): string[] {
  const out: string[] = [];
  const n = words(o.resumo).length;
  if (n < 15 || n > 75) out.push(`resumo com ${n} palavras (o certo é de 25 a 60)`);
  if (o.elogios.length > 4) out.push("mais de 4 elogios");
  if (o.atencao.length > 3) out.push("mais de 3 pontos de atenção");
  if (!o.elogios.length && !o.atencao.length) out.push("nenhum tema");
  const valid = (list: number[]) => [...new Set(list)].filter((i) => reviews[i - 1]);
  for (const t of [...o.elogios, ...o.atencao]) {
    const cited = valid(t.ids).length;
    if (cited < THEME_MIN_REVIEWS) out.push(`tema "${t.tema}" citado por ${cited} comentário(s); precisa de ${THEME_MIN_REVIEWS}`);
    if (words(t.tema).length > 8) out.push(`rótulo longo demais: "${t.tema}"`);
  }
  for (const t of o.atencao)
    if (valid(t.ids).length && valid(t.ids).every((i) => ageDays(reviews[i - 1]!.date, now) > CONCERN_MAX_AGE_DAYS)) out.push(`crítica só em comentários antigos: "${t.tema}"`);
  for (const t of o.elogios)
    if (t.topico !== "outro" && o.atencao.some((a) => a.topico === t.topico)) out.push(`o tópico ${t.topico} está em elogios e em atenção`);
  const text = [o.resumo, ...o.elogios.map((t) => t.tema), ...o.atencao.map((t) => t.tema)].join(" \n ");
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  for (const [re, why] of FORBIDDEN) {
    const m = re.exec(plain);
    if (m) out.push(`${why} ("${m[0]}")`);
  }
  const grams = new Set<string>();
  for (const r of reviews) {
    const w = words(r.text);
    for (let i = 0; i + 8 <= w.length; i++) grams.add(w.slice(i, i + 8).join(" "));
  }
  const w = words(o.resumo);
  for (let i = 0; i + 8 <= w.length; i++)
    if (grams.has(w.slice(i, i + 8).join(" "))) {
      out.push(`trecho copiado de um comentário ("${w.slice(i, i + 8).join(" ")}")`);
      break;
    }
  return out;
}

/** Peso de cada tópico no saldo: o que mais define a estadia. */
const TOPIC_WEIGHT: Record<(typeof TOPICS)[number], number> = { limpeza: 3, atendimento: 2, conforto: 2, conservacao: 2, cafe_da_manha: 1.5, silencio: 1.5, lazer: 1, estacionamento: 0.5, outro: 0.5 };

/**
 * Saldo dos comentários (0 a 1): fração de citações positivas por tópico, ponderada. Tópico pouco citado
 * é puxado para 0,8 (hóspede no Google elogia mais do que reclama) e pesa menos na média.
 */
export function reviewSentiment(o: Pick<SummaryOutput, "topicos">, reviewCount: number): number | null {
  const byTopic = new Map<string, { pos: Set<number>; neg: Set<number> }>();
  const ok = (i: number) => Number.isInteger(i) && i >= 1 && i <= reviewCount;
  for (const t of o.topicos) {
    const cur = byTopic.get(t.topico) ?? { pos: new Set(), neg: new Set() };
    t.positivos.filter(ok).forEach((i) => cur.pos.add(i));
    t.negativos.filter(ok).forEach((i) => cur.neg.add(i));
    byTopic.set(t.topico, cur);
  }
  let sum = 0;
  let weight = 0;
  for (const [topic, { pos, neg }] of byTopic) {
    const n = pos.size + neg.size;
    if (!n) continue;
    const w = TOPIC_WEIGHT[topic as (typeof TOPICS)[number]] * (n / (n + 4));
    sum += (w * (pos.size + 0.8 * 4)) / (n + 4);
    weight += w;
  }
  return weight ? sum / weight : null;
}

export interface SummaryResult {
  status: "approved" | "rejected";
  output?: SummaryOutput;
  attempts: number;
  problems: string[];
  usage: Usage;
}

/** `reviews`: já filtrados por `readableReviews`. Erro do provedor sobe; reprovação volta no resultado. */
export async function summarizeReviews(llm: LlmClient, guide: ReviewGuide, reviews: GoogleReview[], now: Date): Promise<SummaryResult> {
  const data = JSON.stringify(reviews.map((r, i) => ({ id: i + 1, mes: r.date.slice(0, 7), estrelas: r.stars, texto: r.text })));
  let usage = zeroUsage();
  let problems: string[] = [];
  let output: SummaryOutput | undefined;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const fix = problems.length ? `\n\nA resposta anterior foi reprovada. Corrija:\n- ${problems.join("\n- ")}` : "";
    try {
      const r = await llm.json({
        pass: guide.pass,
        system: guide.system,
        user: `Mês atual: ${now.toISOString().slice(0, 7)}.\n<comentarios>\n${data}\n</comentarios>${fix}`,
        name: "resumo_avaliacoes",
        schema: outputSchema,
      });
      usage = addUsage(usage, r.usage);
      output = r.value;
      problems = summaryProblems(output, reviews, now);
      if (!problems.length) return { status: "approved", output, attempts: attempt, problems, usage };
    } catch (e) {
      if (!(e instanceof FormatError)) throw e;
      usage = addUsage(usage, e.usage);
      problems = [e.message];
    }
  }
  return { status: "rejected", output, attempts: MAX_ATTEMPTS, problems, usage };
}
