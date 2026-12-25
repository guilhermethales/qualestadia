import { createHash } from "node:crypto";

/** JSON com as chaves em ordem (o mesmo objeto dá sempre o mesmo texto, para o hash). */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

export const sha256 = (v: unknown) => createHash("sha256").update(typeof v === "string" ? v : canonical(v)).digest("hex");

/** Minúsculas, sem acento, sem pontuação (hífen vira espaço), espaços simples. */
export function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9§]+/g, " ")
    .trim();
}

export const tokens = (s: string): string[] => (normalize(s) ? normalize(s).split(" ") : []);

/** Texto com tags HTML e entidades comuns trocadas por texto (o Airbnb guarda a descrição em HTML). */
export function plainText(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export const wordCount = (s: string): number => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

export const paragraphs = (s: string): string[] =>
  s
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

/** Frases pelo ponto final, de exclamação ou de interrogação seguido de espaço ou fim. */
export function sentences(s: string): string[] {
  return s
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý0-9"“])/u)
    .map((x) => x.trim())
    .filter(Boolean);
}

const UNITS: Record<string, number> = {
  zero: 0,
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  quatorze: 14,
  catorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
  sessenta: 60,
  setenta: 70,
  oitenta: 80,
  noventa: 90,
  cem: 100,
};

export const isNumberWord = (t: string) => t in UNITS || /^\d+$/.test(t);

/**
 * Número escrito por extenso que termina na posição `end` (inclusive) de `toks`, lido para trás:
 * "vinte e tres" → 23. `undefined` se não há número ali.
 */
export function numberEndingAt(toks: string[], end: number): { value: number; start: number } | undefined {
  let i = end;
  let value = 0;
  let found = false;
  while (i >= 0) {
    const t = toks[i]!;
    if (/^\d+$/.test(t)) {
      value += Number(t);
      found = true;
      i--;
    } else if (t in UNITS) {
      value += UNITS[t]!;
      found = true;
      i--;
    } else break;
    if (i >= 1 && toks[i] === "e" && isNumberWord(toks[i - 1]!)) i--;
    else break;
  }
  return found ? { value, start: i + 1 } : undefined;
}

/** Posições (em tokens) em que a frase `phrase` aparece em `toks`. */
export function findPhrase(toks: string[], phrase: string[]): number[] {
  const out: number[] = [];
  if (!phrase.length) return out;
  for (let i = 0; i + phrase.length <= toks.length; i++) if (phrase.every((p, j) => toks[i + j] === p)) out.push(i);
  return out;
}

/** Troca cada ocorrência das frases protegidas (nomes próprios) por "§", para as checagens não as lerem. */
export function maskPhrases(text: string, phrases: string[]): string {
  let toks = tokens(text);
  const list = phrases
    .map(tokens)
    .filter((p) => p.length > 0)
    .sort((a, b) => b.length - a.length);
  for (const p of list) {
    const next: string[] = [];
    for (let i = 0; i < toks.length; ) {
      if (i + p.length <= toks.length && p.every((w, j) => toks[i + j] === w)) {
        next.push("§");
        i += p.length;
      } else next.push(toks[i++]!);
    }
    toks = next;
  }
  return toks.join(" ");
}

/** Sequências de `n` tokens seguidos, sem as que passam por um trecho protegido. */
export function ngrams(toks: string[], n: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + n <= toks.length; i++) {
    const g = toks.slice(i, i + n);
    if (g.includes("§")) continue;
    out.add(g.join(" "));
  }
  return out;
}

/** Palavras do texto e, para cada uma, se vem logo antes de uma vírgula, ponto e vírgula, barra ou dois-pontos. */
function wordsWithBreaks(text: string): { toks: string[]; breakAfter: boolean[]; conj: boolean[] } {
  const toks: string[] = [];
  const breakAfter: boolean[] = [];
  // "e" e "ou" como conjunção, lidos antes de tirar o acento: o verbo "é" não separa itens.
  const conj: boolean[] = [];
  for (const raw of text.split(/\s+/).filter(Boolean)) {
    const t = tokens(raw);
    const isConj = /^(e|ou)[,;]?$/i.test(raw);
    if (t.length) for (const w of t) (toks.push(w), breakAfter.push(false), conj.push(isConj));
    if (breakAfter.length && /[,;/:]$/.test(raw)) breakAfter[breakAfter.length - 1] = true;
  }
  return { toks, breakAfter, conj };
}

/**
 * Palavras que abrem uma oração, não um item: o particípio de um verbo de condição ("oferecido
 * mediante reserva", "cobrado à parte", "servido na varanda") e o pronome relativo. Lista fechada,
 * sem regra de terminação: "gramado", "comida" e "bebidas" são itens.
 */
const CLAUSE_START = new Set([
  ...["oferecid", "cobrad", "servid", "preparad", "incluid", "inclus", "reservad", "solicitad", "disponibilizad", "fornecid", "pag", "feit"].flatMap((s) => [
    `${s}o`,
    `${s}a`,
    `${s}os`,
    `${s}as`,
  ]),
  "mediante",
  "que",
  "onde",
  "quando",
  "cujo",
  "cuja",
]);

/**
 * O trecho é uma enumeração de itens? Pelo menos três itens curtos (até quatro palavras), separados
 * por vírgula, ponto e vírgula, barra, "e" ou "ou", com ao menos uma vírgula: "café da manhã
 * vegetariano, vegano ou sem glúten". Uma frase comum ("a pousada fica numa rua tranquila do
 * centro") não é, nem condições em sequência: "café da manhã, oferecido mediante reserva e cobrado
 * à parte" são orações, e a cópia conta.
 */
function isEnumeration(toks: string[], breakAfter: boolean[], conj: boolean[], start: number, n: number): boolean {
  const parts: { start: number; size: number }[] = [];
  let cur = 0;
  let from = start;
  let comma = false;
  for (let i = start; i < start + n; i++) {
    if (conj[i]) {
      if (cur) parts.push({ start: from, size: cur });
      cur = 0;
      from = i + 1;
      continue;
    }
    cur++;
    if (breakAfter[i] && i < start + n - 1) {
      comma = true;
      parts.push({ start: from, size: cur });
      cur = 0;
      from = i + 1;
    }
  }
  if (cur) parts.push({ start: from, size: cur });
  // A primeira parte só abre um item (ou uma oração) se a janela começa logo depois de um separador.
  const afterBreak = start > 0 && (breakAfter[start - 1] || conj[start - 1]);
  const clause = parts.some((p, k) => (k > 0 || afterBreak) && CLAUSE_START.has(toks[p.start] ?? ""));
  return comma && !clause && parts.length >= 3 && parts.every((p) => p.size <= 4);
}

/** Todas as ocorrências da sequência de palavras no texto são enumerações de itens? */
export function onlyInEnumerations(text: string, gram: string[]): boolean {
  const { toks, breakAfter, conj } = wordsWithBreaks(text);
  const at = findPhrase(toks, gram);
  return at.length > 0 && at.every((i) => isEnumeration(toks, breakAfter, conj, i, gram.length));
}
