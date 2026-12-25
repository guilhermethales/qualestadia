import { normalize } from "./text";
import type { Finding, JudgeAnswer } from "./types";

/**
 * Triagem dos "não" do avaliador (ADR-0015): um "não" de 1 a 4 reprova só quando se sustenta no texto
 * conferido. O guia pede que o avaliador cite o trecho que viola a regra; o código confere a citação.
 *
 * - **Itens 1 a 3:** o motivo cita entre aspas palavras do texto. Se nenhuma citação está no texto (o
 *   avaliador citou o anúncio como se fosse o rascunho, ou uma versão anterior), o "não" vira nota.
 *   Sem citação nenhuma, o "não" vale: o código não tem como conferir. No item 2, citar uma das
 *   "Ressalvas dos anúncios" também vale: a ressalva que falta não está no texto, por definição (Solar
 *   da Ponte, exemplos de 24/12/2026).
 * - **Item 4:** a cópia é do código. O avaliador só é chamado depois que a conferência fixa passou, e
 *   ela já aplica as exceções da regra (nomes, enumeração, itens da lista): oito palavras que o código
 *   não acusou estão numa delas. O "não" vira nota. Na rodada 17, o avaliador reprovou o flat por "O
 *   flat fica no primeiro andar após o térreo", e o rascunho dizia "A unidade fica…".
 */

/** Trechos entre aspas (retas, curvas ou angulares) no motivo. */
export function quotesIn(motivo: string): string[] {
  // Um padrão por tipo de aspa, para uma reta não fechar uma curva. Citação de menos de três letras não conta.
  const found = [/“([^”]+)”/g, /«([^»]+)»/g, /"([^"]+)"/g].flatMap((re) => [...motivo.matchAll(re)].map((m) => ({ at: m.index ?? 0, q: m[1]!.trim() })));
  return found
    .filter((f) => f.q.length >= 3)
    .sort((a, b) => a.at - b.at)
    .map((f) => f.q);
}

const padded = (s: string) => ` ${normalize(s)} `;

/** A citação está no texto? Com reticências ("O estacionamento ... é gratuito"), cada pedaço precisa estar. */
export function quotedInText(quote: string, text: string): boolean {
  const t = padded(text);
  const pieces = quote
    .split(/\.\.\.|…/)
    .map(normalize)
    .filter((p) => p.length > 0);
  return pieces.length > 0 && pieces.every((p) => t.includes(` ${p} `));
}

export interface JudgeScreen {
  /** Os "não" que reprovam. */
  reject: Finding[];
  /** Os "não" que não se sustentam no texto, anotados para ajustar o guia e o prompt. */
  notes: Finding[];
}

/** A citação é (parte de) uma das ressalvas das entradas? */
const quotedCaveat = (quote: string, caveats: string[]) => {
  const q = normalize(quote);
  return q.length > 0 && caveats.some((c) => padded(c).includes(` ${q} `) || padded(q).includes(` ${normalize(c)} `));
};

export function screenJudge(answers: JudgeAnswer[], text: string, caveats: string[] = []): JudgeScreen {
  const reject: Finding[] = [];
  const notes: Finding[] = [];
  for (const a of answers) {
    if (a.n < 1 || a.n > 4 || a.sim) continue;
    const quotes = quotesIn(a.motivo);
    const cited = (q: string) => quotedInText(q, text) || (a.n === 2 && quotedCaveat(q, caveats));
    const holds = a.n !== 4 && (!quotes.length || quotes.some(cited));
    if (holds) reject.push({ item: a.n, code: "avaliador", detail: a.motivo });
    else
      notes.push({
        item: a.n,
        code: "avaliador_sem_trecho",
        detail: `${a.n === 4 ? "cópia que a conferência fixa não acusou" : "o trecho citado não está no texto"}: ${a.motivo}`,
      });
  }
  return { reject, notes };
}
