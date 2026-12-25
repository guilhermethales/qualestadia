import { z } from "zod";
import { isoDay } from "./curation";

/**
 * Decisões de junção da curadoria: `data/curadoria/<destino>/_juncoes.yaml` (ADR-0011, ADR-0029).
 *
 * O robô de PR (`pnpm qe proposals:render`) escreve um item `pendente` para cada proposta de junção
 * aberta no banco; a curadoria troca para `juntar` (é a mesma hospedagem) ou `separar` (não é) e
 * assina com `por` e `em`. No merge, o `curation:sync` grava as decisões (`merge_decision`) e o
 * casamento as aplica: `juntar` junta com a regra `manual`; `separar` impede a junção automática e
 * a proposta do par. `pendente` não faz nada.
 *
 * Cada lado é identificado pela fonte e pelo id na fonte, não pelos ids do banco: o mesmo arquivo
 * vale para o staging e a produção, e para anúncios que ainda vão ser importados.
 */

/** Fontes que criam vínculo externo (`external_ref`) e podem ser juntadas. */
export const MERGE_SOURCES = ["booking_coleta", "airbnb_coleta", "cadastur", "overture", "site_oficial"] as const;
export type MergeSource = (typeof MERGE_SOURCES)[number];

const sideSchema = z
  .object({
    fonte: z.enum(MERGE_SOURCES),
    id: z.string().min(1),
    /** Informativos, escritos pelo robô: o nome no registro e o endereço do anúncio. */
    nome: z.string().optional(),
    url: z.url().optional(),
  })
  .strict();

const DECISIONS = { pendente: "pending", juntar: "merge", separar: "separate" } as const;

const entrySchema = z
  .object({
    a: sideSchema,
    b: sideSchema,
    /** Da proposta (regra, score e distância em metros): só informativos. */
    regra: z.string().optional(),
    score: z.number().optional(),
    distancia_m: z.number().nullable().optional(),
    decisao: z.enum(Object.keys(DECISIONS) as [keyof typeof DECISIONS, ...(keyof typeof DECISIONS)[]]),
    /** Quem decidiu e quando: obrigatórios em `juntar` e `separar`. */
    por: z.string().min(2).optional(),
    em: isoDay.optional(),
    /** Observação livre da curadoria (não é publicada). */
    nota: z.string().optional(),
  })
  .strict()
  .refine((e) => e.decisao === "pendente" || (!!e.por && !!e.em), "juntar e separar exigem por e em")
  .refine((e) => !(e.a.fonte === e.b.fonte && e.a.id === e.b.id), "os dois lados são o mesmo registro");

export const mergeDecisionsFileSchema = z.object({ juncoes: z.array(entrySchema).nullable().default([]) }).strict();
export type MergeDecisionsFile = z.infer<typeof mergeDecisionsFileSchema>;

export interface MergeSide {
  source: MergeSource;
  externalId: string;
  name?: string;
  url?: string;
}

export type MergeDecisionKind = (typeof DECISIONS)[keyof typeof DECISIONS];

/** Um par do arquivo, normalizado: lados em ordem canônica (`a` < `b` por `fonte:id`). */
export interface MergeDecision {
  a: MergeSide;
  b: MergeSide;
  rule?: string;
  score?: number;
  distanceM?: number | null;
  decision: MergeDecisionKind;
  by?: string;
  on?: string;
  note?: string;
}

export const mergeSideKey = (s: Pick<MergeSide, "source" | "externalId">) => `${s.source}:${s.externalId}`;
export const mergePairKey = (d: Pick<MergeDecision, "a" | "b">) => `${mergeSideKey(d.a)}|${mergeSideKey(d.b)}`;

/** Lados em ordem canônica: a mesma dupla escrita ao contrário é o mesmo par. */
function ordered<T extends { a: MergeSide; b: MergeSide }>(d: T): T {
  return mergeSideKey(d.a) <= mergeSideKey(d.b) ? d : { ...d, a: d.b, b: d.a };
}

export function toMergeDecisions(raw: MergeDecisionsFile): MergeDecision[] {
  const side = (s: z.infer<typeof sideSchema>): MergeSide => ({
    source: s.fonte,
    externalId: s.id,
    ...(s.nome ? { name: s.nome } : {}),
    ...(s.url ? { url: s.url } : {}),
  });
  return (raw.juncoes ?? []).map((e) =>
    ordered({
      a: side(e.a),
      b: side(e.b),
      ...(e.regra !== undefined ? { rule: e.regra } : {}),
      ...(e.score !== undefined ? { score: e.score } : {}),
      ...(e.distancia_m !== undefined ? { distanceM: e.distancia_m } : {}),
      decision: DECISIONS[e.decisao],
      ...(e.por ? { by: e.por } : {}),
      ...(e.em ? { on: e.em } : {}),
      ...(e.nota ? { note: e.nota } : {}),
    }),
  );
}

/**
 * Regras que o schema sozinho não confere: par repetido, data no futuro e decisões contraditórias
 * (`separar` entre dois registros que as decisões `juntar` põem na mesma hospedagem).
 */
export function checkMergeDecisions(decisions: MergeDecision[], today: string): string[] {
  const errors: string[] = [];
  const label = (d: MergeDecision) => `${mergeSideKey(d.a)} × ${mergeSideKey(d.b)}`;
  const seen = new Set<string>();
  for (const d of decisions) {
    const k = mergePairKey(d);
    if (seen.has(k)) errors.push(`${label(d)}: par repetido`);
    seen.add(k);
    if (d.on && d.on > today) errors.push(`${label(d)}: em no futuro`);
  }
  // Grupos formados pelas decisões `juntar`: `separar` dentro de um grupo é contradição.
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  for (const d of decisions) if (d.decision === "merge") parent.set(find(mergeSideKey(d.a)), find(mergeSideKey(d.b)));
  for (const d of decisions)
    if (d.decision === "separate" && find(mergeSideKey(d.a)) === find(mergeSideKey(d.b)))
      errors.push(`${label(d)}: separar contradiz as decisões juntar do arquivo (os dois acabam na mesma hospedagem)`);
  return errors;
}

/** Proposta de junção aberta no banco, como o robô a lê (`openMergeProposals` em `@qe/ingest`). */
export interface OpenMergeProposalSide extends MergeSide {
  /** Estado e slug da hospedagem a que o registro pertence hoje. */
  propertyStatus: string;
  propertySlug: string;
  address?: string;
  phone?: string;
  website?: string;
  cnpj?: string;
  /** Coordenada do registro: `exact` (pino) ou `approx` (Airbnb); ausente = sem coordenada. */
  location?: { lat: number; lng: number; precision: "exact" | "approx" };
}

export interface OpenMergeProposal {
  rule: string;
  score: number;
  distanceM: number | null;
  a: OpenMergeProposalSide;
  b: OpenMergeProposalSide;
}

/**
 * Arquivo novo a partir do atual e das propostas abertas: as decisões tomadas ficam como estão;
 * cada proposta aberta sem decisão entra (ou é atualizada) como `pendente`; o `pendente` cuja
 * proposta deixou de estar aberta sai. Ordem estável: pendentes primeiro, depois as decididas,
 * cada grupo pelo nome do lado `a` e pelo par.
 */
export function mergeOpenProposals(current: MergeDecision[], open: OpenMergeProposal[]): MergeDecision[] {
  const decided = current.filter((d) => d.decision !== "pending");
  const decidedKeys = new Set(decided.map(mergePairKey));
  const side = (s: OpenMergeProposalSide): MergeSide => ({
    source: s.source,
    externalId: s.externalId,
    ...(s.name ? { name: s.name } : {}),
    ...(s.url ? { url: s.url } : {}),
  });
  const pending = new Map<string, MergeDecision>();
  for (const p of open) {
    const d = ordered({ a: side(p.a), b: side(p.b), rule: p.rule, score: p.score, distanceM: p.distanceM, decision: "pending" as const });
    const k = mergePairKey(d);
    if (!decidedKeys.has(k) && !pending.has(k)) pending.set(k, d);
  }
  const sort = (l: MergeDecision[]) =>
    l.sort((x, y) => (x.a.name ?? "").localeCompare(y.a.name ?? "", "pt-BR") || mergePairKey(x).localeCompare(mergePairKey(y)));
  return [...sort([...pending.values()]), ...sort(decided)];
}

const DECISION_WORD: Record<MergeDecisionKind, keyof typeof DECISIONS> = { pending: "pendente", merge: "juntar", separate: "separar" };

/** Texto do `_juncoes.yaml`, sempre igual para o mesmo conteúdo (o robô só abre PR quando muda). */
export function mergeDecisionsToYaml(destination: string, decisions: MergeDecision[]): string {
  const q = (v: string) => JSON.stringify(v);
  const side = (s: MergeSide) =>
    `{ fonte: ${s.source}, id: ${q(s.externalId)}${s.name ? `, nome: ${q(s.name)}` : ""}${s.url ? `, url: ${q(s.url)}` : ""} }`;
  const lines = [
    `# Decisões de junção da curadoria em ${destination} (ADR-0029; regras em data/curadoria/AGENTS.md).`,
    "# O robô de PR (pnpm qe proposals:render) acrescenta um item pendente por proposta aberta no banco.",
    "# Para decidir: troque decisao para juntar (mesma hospedagem) ou separar (não é) e preencha por e em.",
    "# Na dúvida, deixe pendente. Apagar uma decisão não desfaz junção (use pnpm qe import:undo-merge).",
    decisions.length ? "juncoes:" : "juncoes: []",
  ];
  for (const d of decisions) {
    lines.push(`  - a: ${side(d.a)}`, `    b: ${side(d.b)}`);
    if (d.rule !== undefined) lines.push(`    regra: ${q(d.rule)}`);
    if (d.score !== undefined) lines.push(`    score: ${d.score}`);
    if (d.distanceM !== undefined) lines.push(`    distancia_m: ${d.distanceM === null ? "null" : Math.round(d.distanceM)}`);
    lines.push(`    decisao: ${DECISION_WORD[d.decision]}`);
    if (d.by) lines.push(`    por: ${q(d.by)}`);
    if (d.on) lines.push(`    em: ${d.on}`);
    if (d.note) lines.push(`    nota: ${q(d.note)}`);
  }
  return `${lines.join("\n")}\n`;
}
