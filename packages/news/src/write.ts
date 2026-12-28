import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { repoRoot } from "@qe/content";
import { addUsage, FormatError, modelName, modelPassSchema, zeroUsage, type LlmClient, type ModelPass, type Usage } from "@qe/llm";
import type { NewsPage } from "./reader";

/**
 * Escrita e conferência da notícia (ADR-0038). O modelo escolhe um fato, escreve e aponta, para cada
 * afirmação, o trecho literal da fonte. Regras fixas conferem trechos, números, fontes e cópia; depois,
 * um modelo de outra família lê a notícia contra as páginas. Reprovou 3 vezes: não há notícia no dia.
 */
const MAX_ATTEMPTS = 3;
const MIN_WORDS = 250;
const MAX_WORDS = 1000;
/** Sequência igual à da fonte que conta como cópia. */
const COPY_WORDS = 14;
/** A partir daqui, um único trecho já reprova. */
const COPY_LONG = 18;
/** Palavras com conteúdo que a sequência precisa ter: "de 22 a 30 de janeiro de 2027, gratuita e online" é fato, não cópia. */
const COPY_CONTENT_WORDS = 7;
const FILLER = new Set("janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro para pela pelo pelas pelos como mais entre sobre partir ate com sem dos das nos nas que uma sao sera serao tem por seu sua".split(" "));

const draftSchema = z
  .object({
    publicar: z.boolean(),
    motivo: z.string(),
    titulo: z.string(),
    descricao: z.string(),
    lide: z.string(),
    secoes: z.array(z.object({ titulo: z.string(), paragrafos: z.array(z.string()) }).strict()),
    /** Números das páginas usadas. */
    fontes: z.array(z.number()),
    fatos: z.array(z.object({ afirmacao: z.string(), fonte: z.number(), trecho: z.string() }).strict()),
    /** Número da foto da lista; 0 = nenhuma serve. */
    foto: z.number(),
  })
  .strict();
export type Draft = z.infer<typeof draftSchema>;

const judgeSchema = z.object({ problemas: z.array(z.string()), aprovada: z.boolean() }).strict();

const configSchema = z.object({ escrita: modelPassSchema, avaliacao: modelPassSchema }).strict();

export interface NewsGuide {
  system: string;
  judge: string;
  passes: { escrita: ModelPass; avaliacao: ModelPass };
}

export function loadNewsGuide(): NewsGuide {
  const dir = path.join(repoRoot(), "data/ia/noticias");
  const read = (f: string) => readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n");
  return { system: read("guia.md"), judge: read("avaliador.md"), passes: configSchema.parse(parse(read("config.yaml"))) };
}

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s: string) => plain(s).match(/[a-z0-9]+/g) ?? [];
const numbers = (s: string) => s.match(/\d+(?:[.,]\d+)*/g)?.map((n) => n.replace(/[.,]/g, "").replace(/^0+(?=\d)/, "")) ?? [];
const siteOf = (url: string) => new URL(url).hostname.replace(/^www\d?\./, "");

/** Texto sem acento → o que a notícia não pode trazer. */
const FORBIDDEN: [RegExp, string][] = [
  [/r\$|\breais\b/, "traz valor em dinheiro"],
  [/https?:|www\.|[<>{}]|\]\(/, "traz link ou marcação"],
  [/—|–/, "usa travessão"],
  [/\bimperdive|\bencantador|\bincrive|\bmaravilhos|\bparadis|\binesqueci|\bcharmos|\bmagic[oa]/, "usa adjetivo de propaganda"],
  [/\bhomicid|\bassassin|\bestupr|\btrafic|\bsuspeit[oa]\b|\bpres[oa]s? em flagrante|\bbafometro|\bacusad[oa]/, "trata de crime ou acusação"],
];

export const storyText = (d: Draft) => [d.titulo, d.descricao, d.lide, ...d.secoes.flatMap((s) => [s.titulo, ...s.paragrafos])].join("\n");

/** Motivos de reprovação; vazio = passou pelas regras fixas. */
export function draftProblems(d: Draft, pages: NewsPage[], { today, city }: { today: string; city: string }): string[] {
  const out: string[] = [];
  const used = [...new Set(d.fontes)];
  const cited = used.flatMap((n) => pages[n - 1] ?? []);
  if (cited.length !== used.length) out.push("cita página que não está na lista");
  if (new Set(cited.map((p) => siteOf(p.url))).size < 2) out.push("precisa de páginas de 2 sites diferentes");
  const text = storyText(d);
  if (d.titulo.length < 20 || d.titulo.length > 110) out.push(`título com ${d.titulo.length} caracteres (de 20 a 110)`);
  if (d.descricao.length < 30 || d.descricao.length > 170) out.push(`descrição com ${d.descricao.length} caracteres (de 30 a 170)`);
  if (d.lide.length < 80 || d.lide.length > 500) out.push(`lide com ${d.lide.length} caracteres (de 80 a 500)`);
  if (!words(`${d.titulo} ${d.lide}`).join(" ").includes(words(city).join(" "))) out.push(`título e lide não citam ${city}`);
  const n = words(d.secoes.flatMap((s) => s.paragrafos).join(" ")).length;
  if (n < MIN_WORDS || n > MAX_WORDS) out.push(`corpo com ${n} palavras (de ${MIN_WORDS} a ${MAX_WORDS})`);
  for (const [re, why] of FORBIDDEN) {
    const m = re.exec(plain(text));
    if (m) out.push(`${why} ("${m[0]}")`);
  }
  if (d.fatos.length < 3) out.push("aponta menos de 3 fatos com o trecho da fonte");
  for (const f of d.fatos) {
    const quote = words(f.trecho).join(" ");
    // Vale em qualquer página citada: o que importa é o trecho existir, não o número certo.
    if (quote.length < 12 || !cited.some((p) => words(`${p.title}\n${p.text}`).join(" ").includes(quote)))
      out.push(`trecho não está nas páginas citadas (copie igual, sem corrigir nem juntar partes): "${f.trecho.slice(0, 80)}"`);
  }
  const known = new Set([...numbers(today.replace(/-/g, " ")), ...cited.flatMap((p) => numbers(`${p.title}\n${p.text}`))]);
  const loose = [...new Set(numbers(text))].filter((x) => !known.has(x));
  if (loose.length) out.push(`números que não estão nas páginas citadas: ${loose.join(", ")}`);
  const w = words(text);
  const grams = new Set<string>();
  for (const p of cited) {
    const pw = words(p.text);
    for (let i = 0; i + COPY_WORDS <= pw.length; i++) grams.add(pw.slice(i, i + COPY_WORDS).join(" "));
  }
  // Todos os trechos de uma vez, para a correção não descobrir um por tentativa.
  const copied: string[][] = [];
  for (let i = 0; i + COPY_WORDS <= w.length; i++) {
    const run = w.slice(i, i + COPY_WORDS);
    if (!grams.has(run.join(" "))) continue;
    if (run.filter((x) => x.length > 2 && !/^\d/.test(x) && !FILLER.has(x)).length < COPY_CONTENT_WORDS) continue;
    let end = i + COPY_WORDS;
    while (end < w.length && grams.has(w.slice(end - COPY_WORDS + 1, end + 1).join(" "))) end++;
    copied.push(w.slice(i, end));
    i = end - 1;
  }
  // Um trecho curto e isolado costuma ser enumeração (partes de um evento, nomes): só reprova se repetir ou for longo.
  if (copied.length > 1 || copied.some((c) => c.length >= COPY_LONG)) for (const c of copied) out.push(`trecho copiado da fonte; reescreva: "${c.join(" ")}"`);
  return out;
}

export interface WriteInput {
  city: string;
  uf: string;
  today: string;
  pages: NewsPage[];
  /** Títulos já publicados, para não repetir o fato. */
  published: string[];
  /** Descrições das fotos disponíveis. */
  photos: string[];
}

export type WriteResult = { status: "approved"; draft: Draft; model: string; attempts: number; usage: Usage } | { status: "nothing" | "rejected"; problems: string[]; attempts: number; usage: Usage };

const pagesBlock = (pages: NewsPage[]) => pages.map((p, i) => `<pagina n="${i + 1}" site="${siteOf(p.url)}" publicada="${p.date}">\n${p.title.replace(/[<>]/g, " ")}\n${p.text.replace(/[<>]/g, " ")}\n</pagina>`).join("\n\n");

export async function writeStory(llm: LlmClient, guide: NewsGuide, input: WriteInput): Promise<WriteResult> {
  let usage = zeroUsage();
  let problems: string[] = [];
  let previous: Draft | undefined;
  const base = [
    `Cidade: ${input.city} (${input.uf}). Hoje: ${input.today}.`,
    `Notícias já publicadas (não repita o fato):\n${input.published.map((t) => `- ${t}`).join("\n") || "- nenhuma"}`,
    `Fotos:\n${input.photos.map((p, i) => `${i + 1}. ${p}`).join("\n") || "nenhuma"}`,
    `Páginas encontradas:\n\n${pagesBlock(input.pages)}`,
  ].join("\n\n");
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let draft: Draft;
    try {
      const r = await llm.json({
        pass: guide.passes.escrita,
        system: guide.system,
        user: problems.length ? `${base}\n\nVersão anterior, reprovada:\n${previous ? JSON.stringify(previous) : "(sem texto)"}\n\nCorrija só o que está na lista e mantenha o resto. Se não der para corrigir, responda publicar=false:\n${problems.map((p) => `- ${p}`).join("\n")}` : base,
        name: "noticia",
        schema: draftSchema,
      });
      usage = addUsage(usage, r.usage);
      draft = r.value;
      previous = draft;
    } catch (e) {
      if (!(e instanceof FormatError)) throw e;
      if (e.usage) usage = addUsage(usage, e.usage);
      problems = [`resposta fora do formato: ${e.message}`];
      continue;
    }
    if (!draft.publicar) return { status: "nothing", problems: [draft.motivo, ...problems], attempts: attempt, usage };
    problems = draftProblems(draft, input.pages, input);
    if (problems.length) continue;
    const cited = input.pages.filter((_, i) => draft.fontes.includes(i + 1));
    try {
      const j = await llm.json({
        pass: guide.passes.avaliacao,
        system: guide.judge,
        user: `Cidade: ${input.city} (${input.uf}). Hoje: ${input.today}.\n\nNotícia:\n<noticia>\n${storyText(draft)}\n</noticia>\n\nPáginas:\n\n${pagesBlock(cited)}`,
        name: "conferencia",
        schema: judgeSchema,
      });
      usage = addUsage(usage, j.usage);
      if (j.value.aprovada && !j.value.problemas.length) return { status: "approved", draft, model: modelName(guide.passes.escrita), attempts: attempt, usage };
      problems = j.value.problemas.length ? j.value.problemas : ["o avaliador reprovou sem dizer o motivo"];
    } catch (e) {
      if (!(e instanceof FormatError)) throw e;
      if (e.usage) usage = addUsage(usage, e.usage);
      problems = [`avaliador fora do formato: ${e.message}`];
    }
  }
  return { status: "rejected", problems, attempts: MAX_ATTEMPTS, usage };
}
