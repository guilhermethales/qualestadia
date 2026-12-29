import type { Quiz, QuizCard, QuizCompany, QuizWhen, Weekday } from "@qe/content";

/**
 * Regras do quiz de viagem (ADR-0048), usadas no servidor e no navegador (só tipos de fora). Funções
 * puras e iguais para todos os destinos: o que muda por cidade está no `quiz.yaml`.
 */

export const WEEK: Weekday[] = ["segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo"];
export const WEEKDAY_LABEL: Record<Weekday, string> = { segunda: "Segunda", terca: "Terça", quarta: "Quarta", quinta: "Quinta", sexta: "Sexta", sabado: "Sábado", domingo: "Domingo" };
export const COMPANY_LABEL: Record<QuizCompany, string> = { sozinho: "Só eu", casal: "Casal", familia: "Família", amigos: "Amigos" };
export const MAX_DAYS = 5;
/** Sem dia de chegada, o roteiro começa na sexta: é quando mais coisa abre. */
const DEFAULT_ARRIVAL: Weekday = "sexta";

export interface QuizSetup {
  quem: QuizCompany;
  dias: number;
  /** Ausente = a pessoa ainda não sabe. */
  chegada?: Weekday;
}

/** Resposta de cada carta mostrada: `true` = quero. */
export type QuizAnswers = Record<string, boolean>;

export function tripWeekdays({ dias, chegada = DEFAULT_ARRIVAL }: Pick<QuizSetup, "dias" | "chegada">): Weekday[] {
  const start = WEEK.indexOf(chegada);
  return Array.from({ length: dias }, (_, i) => WEEK[(start + i) % 7]!);
}

/** `nao` vale para carta recusada e para carta que nem apareceu. */
export function matches(when: QuizWhen, setup: QuizSetup, likes: ReadonlySet<string>): boolean {
  if (!when) return true;
  const days = tripWeekdays(setup);
  return [when].flat().some(
    (c) =>
      (c.sim ?? []).every((id) => likes.has(id)) &&
      !(c.nao ?? []).some((id) => likes.has(id)) &&
      (!c.quem || c.quem.includes(setup.quem)) &&
      (!c.dias_min || setup.dias >= c.dias_min) &&
      (!c.inclui || c.inclui.some((d) => days.includes(d))),
  );
}

export const likesOf = (answers: QuizAnswers): Set<string> => new Set(Object.keys(answers).filter((id) => answers[id]));

/** Próxima carta: a primeira sem resposta que faz sentido com o que já se sabe. Só depende de cartas anteriores. */
export function nextCard<T extends Pick<QuizCard, "id" | "quando">>(cards: T[], setup: QuizSetup, answers: QuizAnswers): T | undefined {
  const likes = likesOf(answers);
  return cards.find((c) => !(c.id in answers) && matches(c.quando, setup, likes));
}

/* ------------------------- endereço do roteiro ------------------------- */

/** `casal-3-sexta-carro-igreja-trem`: quem vai, dias, chegada e as cartas aceitas. */
export function encodeTrip(setup: QuizSetup, answers: QuizAnswers, cards: Pick<QuizCard, "id">[]): string {
  return [setup.quem, setup.dias, setup.chegada ?? "qualquer", ...cards.filter((c) => answers[c.id]).map((c) => c.id)].join("-");
}

/**
 * Lê o endereço e refaz o caminho das cartas: carta desconhecida, repetida ou que não apareceria com
 * essas respostas é ignorada. Assim um link antigo continua abrindo quando as cartas mudam.
 */
export function decodeTrip(code: string, cards: Pick<QuizCard, "id" | "quando">[]): { setup: QuizSetup; likes: Set<string> } | null {
  const [quem, dias, chegada, ...ids] = code.split("-");
  const n = Number(dias);
  if (!quem || !Object.hasOwn(COMPANY_LABEL, quem) || !Number.isInteger(n) || n < 1 || n > MAX_DAYS) return null;
  if (chegada !== "qualquer" && !WEEK.includes(chegada as Weekday)) return null;
  const setup: QuizSetup = { quem: quem as QuizCompany, dias: n, ...(chegada === "qualquer" ? {} : { chegada: chegada as Weekday }) };
  const wanted = new Set(ids);
  const answers: QuizAnswers = {};
  for (let c = nextCard(cards, setup, answers); c; c = nextCard(cards, setup, answers)) answers[c.id] = wanted.has(c.id);
  return { setup, likes: likesOf(answers) };
}

/** O perfil com a maior proporção de cartas aceitas; empate, o que tem mais cartas aceitas; nenhuma, o padrão. */
export function travelerProfile(profiles: Quiz["perfis"], likes: ReadonlySet<string>): Quiz["perfis"][number] {
  const scored = profiles
    .filter((p) => p.cartas.length > 0)
    .map((p) => ({ p, hits: p.cartas.filter((c) => likes.has(c)).length }))
    .filter((x) => x.hits > 1)
    .sort((a, b) => b.hits / b.p.cartas.length - a.hits / a.p.cartas.length || b.hits - a.hits);
  return scored[0]?.p ?? profiles.find((p) => p.cartas.length === 0)!;
}

/* ------------------------------- contato ------------------------------- */

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());

/** Celular brasileiro, com ou sem o 55 na frente. */
export function isPhone(s: string): boolean {
  const d = phoneDigits(s);
  return /^[1-9]{2}9\d{8}$/.test(d);
}

const phoneDigits = (s: string) => {
  const d = s.replace(/\D/g, "");
  return d.length > 11 && d.startsWith("55") ? d.slice(2, 13) : d.slice(0, 11);
};

/** "(32) 99999-9999", enquanto se digita. */
export function maskPhone(s: string): string {
  const d = phoneDigits(s);
  if (d.length <= 2) return d;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
