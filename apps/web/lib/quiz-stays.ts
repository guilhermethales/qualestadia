import type { QuizWish } from "@qe/content";
import { evaluate, mainAnchor, minutes, tokenToCriterion, type DestinationConfig, type Property } from "@qe/domain";
import { walkSeconds } from "./guide-overview";
import { rangesOf } from "./listing-facts";
import { matches, type QuizSetup } from "./quiz";

/**
 * As 3 hospedagens do quiz (ADR-0048). Conta quantos pedidos cada uma confirma; empate, a nota do guia.
 * Pagamento não entra. Só o confirmado conta (regra 2): sem informação, o pedido sai como "a confirmar".
 */

export const QUIZ_STAYS = 3;
/** Avaliações somadas, só para saber que existe histórico: as notas nunca se juntam. */
const MIN_REVIEWS = 10;
const MIN_SCORE = { booking: 8, airbnb: 4.5 } as const;

/** `unknown`: o anúncio não informa. */
export type Answer = "yes" | "no" | "unknown";

/** Uma linha por hospedagem, pequena o bastante para ficar em cache. */
export interface StayRow {
  slug: string;
  name: string;
  /** Uma letra por pedido do `quiz.yaml`, na ordem dele: y, n ou u. */
  answers: string;
  guideScore?: number;
  proven: boolean;
}

export interface StayMatch {
  slug: string;
  wishes: { label: string; state: Answer }[];
}

/** Nota boa em todos os anúncios que têm nota, com histórico de avaliações. */
function isProven(p: Property): boolean {
  const ratings = p.ratings ?? [];
  const reviews = ratings.reduce((n, r) => n + r.reviewCount, 0) + (p.google?.reviewCount ?? 0);
  return reviews >= MIN_REVIEWS && ratings.every((r) => r.score >= MIN_SCORE[r.channel]);
}

const isInn = (p: Property) => p.kind === "pousada" || p.kind === "hotel" || p.kind === "hostel";
const weekendPrice = (p: Property) => rangesOf(p, { generalOnly: true }).find(({ range }) => range.weekend)?.range.weekend!.min;

function lowPriceLimit(prices: number[]): number {
  const sorted = [...prices].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 3)] ?? 0;
}

export function stayRows(properties: Property[], wishes: QuizWish[], config: DestinationConfig): StayRow[] {
  const anchor = mainAnchor(config);
  const items = properties.filter((p) => p.media.length > 0).map((p) => ({ p, price: weekendPrice(p) }));
  const limit = (inn: boolean) => lowPriceLimit(items.flatMap((x) => (isInn(x.p) === inn && x.price !== undefined ? [x.price] : [])));
  const limits = { inn: limit(true), home: limit(false) };
  const amenityTests = new Map(wishes.flatMap((w) => (w.aceita.comodidade ? [[w.id, new RegExp(w.aceita.comodidade, "i")] as const] : [])));

  const answer = ({ p, price }: (typeof items)[number], w: QuizWish): Answer => {
    const { filtros = [], a_pe_min, regioes, diaria_baixa } = w.aceita;
    const found: Answer[] = [];
    for (const token of filtros) found.push(tokenAnswer(p, token, config));
    if (a_pe_min) {
      const s = anchor ? walkSeconds(p, anchor) : undefined;
      found.push(s === undefined ? "unknown" : minutes(s) <= a_pe_min ? "yes" : "no");
    }
    if (regioes) found.push(regioes.includes(p.region) ? "yes" : "no");
    if (diaria_baixa) found.push(price === undefined ? "unknown" : price <= (isInn(p) ? limits.inn : limits.home) ? "yes" : "no");
    const test = amenityTests.get(w.id);
    if (test) found.push((p.listingAmenities ?? []).some((a) => a.groups.some((g) => g.items.some((i) => test.test(i)))) ? "yes" : "unknown");
    return found.includes("yes") ? "yes" : found.includes("unknown") ? "unknown" : "no";
  };

  return items.map((x) => ({
    slug: x.p.slug,
    name: x.p.name,
    answers: wishes.map((w) => answer(x, w)[0]).join(""),
    ...(x.p.guideScore ? { guideScore: x.p.guideScore.score } : {}),
    proven: isProven(x.p),
  }));
}

function tokenAnswer(p: Property, token: string, config: DestinationConfig): Answer {
  const c = tokenToCriterion(config, token);
  if (!c) return "unknown";
  if (evaluate(p, c)) return "yes";
  if ("attribute" in c) {
    const v = p.attributes[c.attribute];
    // "Na rua" responde a quem quer vaga no local: é um não, não uma dúvida.
    return v?.state === "no" || (v?.state === "yes" && c.value !== undefined) ? "no" : "unknown";
  }
  return "roomAttribute" in c ? "unknown" : "no";
}

const STATE = { y: "yes", n: "no", u: "unknown" } as const;

/** O mesmo anfitrião repete o anúncio com nomes parecidos ("Pousada X, Quarto 2"): um só basta. */
const hostKey = (name: string) => name.split(/[,|–]| - /)[0]!.trim().toLowerCase();

export function matchStays(rows: StayRow[], wishes: QuizWish[], setup: QuizSetup, likes: ReadonlySet<string>): StayMatch[] {
  const asked = wishes.map((w, i) => ({ w, i })).filter(({ w }) => matches(w.quando, setup, likes));
  const scored = rows
    // Pedido essencial negado pelo anúncio (não aceita pets) tira da lista.
    .filter((r) => !asked.some(({ w, i }) => w.essencial && r.answers[i] === "n"))
    .map((r) => {
      const total = (ok: (w: QuizWish) => boolean) => asked.reduce((n, { w, i }) => n + (ok(w) && r.answers[i] === "y" ? w.peso : 0), 0);
      return { r, essential: total((w) => w.essencial), points: total(() => true) };
    })
    .sort((a, b) => Number(b.r.proven) - Number(a.r.proven) || b.essential - a.essential || b.points - a.points || (b.r.guideScore ?? 0) - (a.r.guideScore ?? 0));
  const seen = new Set<string>();
  return scored
    .filter(({ r }) => !seen.has(hostKey(r.name)) && seen.add(hostKey(r.name)))
    .slice(0, QUIZ_STAYS)
    .map(({ r }) => ({ slug: r.slug, wishes: asked.map(({ w, i }) => ({ label: w.rotulo, state: STATE[r.answers[i] as keyof typeof STATE] })) }));
}
