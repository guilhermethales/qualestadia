import type { TourKind } from "@qe/content";

/** Textos e perguntas das páginas de passeio, iguais para todos os destinos. */

export const TOUR_KIND_LABEL: Record<TourKind, string> = {
  caminhada: "Passeio a pé",
  igreja: "Igreja",
  museu: "Museu",
  monumento: "Monumento",
  trem: "Passeio de trem",
  praia: "Praia",
  natureza: "Natureza",
  bate_volta: "Bate-volta",
  motorizado: "Bugre ou 4x4",
  evento: "Evento",
  trilha: "Trilha",
};

export const DIFFICULTY_LABEL = { facil: "Fácil", moderada: "Moderada", dificil: "Difícil" } as const;

interface TourSummary {
  nome: string;
  tipo: TourKind;
  ficha: { entrada: string; se_chover: string; duracao: string };
}

const list = (tours: TourSummary[]) => tours.map((t) => t.nome).join(", ").replace(/, ([^,]*)$/, " e $1");

/** Evento dura poucos dias: fora das listas do que se faz em qualquer data. */
export const isEvent = (t: { tipo: TourKind }) => t.tipo === "evento";

/** Perguntas que as fichas respondem sozinhas. Os prefixos de `entrada` e `se_chover` são validados no schema. */
export function tourQuestions(all: TourSummary[], city: string): { question: string; answer: string }[] {
  const tours = all.filter((t) => !isEvent(t));
  const free = tours.filter((t) => t.ficha.entrada.startsWith("Gratuit"));
  const rain = tours.filter((t) => t.ficha.se_chover.startsWith("Sim"));
  const trails = tours.filter((t) => t.tipo === "trilha");
  return [
    ...(tours.length > 0 ? [{ question: `Quais são os principais passeios em ${city}?`, answer: `${list(tours.filter((t) => t.tipo !== "trilha").slice(0, 6))}.` }] : []),
    ...(free.length > 0 ? [{ question: `O que fazer de graça em ${city}?`, answer: `Sem ingresso: ${list(free)}.` }] : []),
    ...(rain.length > 0 ? [{ question: `O que fazer em ${city} quando chove?`, answer: `Boas opções para dia de chuva: ${list(rain)}.` }] : []),
    ...(trails.length > 0 ? [{ question: `Quais trilhas fazer em ${city}?`, answer: `${list(trails)}. Confirme a situação do acesso antes de ir.` }] : []),
  ];
}
