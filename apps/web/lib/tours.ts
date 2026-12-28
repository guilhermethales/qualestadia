import type { Season, TourKind, TourSection } from "@qe/content";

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

export const TOUR_SECTION_LABEL: Record<TourSection, string> = { eventos: "Eventos", passeios: "Passeios", trilhas: "Trilhas", roteiros: "Roteiros" };

export const DIFFICULTY_LABEL = { facil: "Fácil", moderada: "Moderada", dificil: "Difícil" } as const;

interface TourSummary {
  nome: string;
  tipo: TourKind;
  ficha: { entrada: string; se_chover: string; duracao: string };
}

const list = (tours: { nome: string }[]) => tours.map((t) => t.nome).join(", ").replace(/, ([^,]*)$/, " e $1");

/** Evento dura poucos dias: fora das listas do que se faz em qualquer data. */
export const isEvent = (t: { tipo: TourKind }) => t.tipo === "evento";

export const isTrail = (t: { tipo: TourKind }) => t.tipo === "trilha";
/** O que se visita em qualquer data, fora as trilhas. */
export const isAttraction = (t: { tipo: TourKind }) => !isEvent(t) && !isTrail(t);

export interface CityEvent {
  nome: string;
  quando: string;
  efeito: string;
  url?: string;
  /** Página do evento no guia, se existe. */
  slug?: string;
}

/** Calendário da cidade: os eventos de `quando-ir.mdx`, com a página de quem tem uma (mesmas datas), e os que só têm página. */
export function cityEvents(tours: { slug: string; nome: string; tipo: TourKind; description: string; ficha: { horario: string }; evento?: { de: string; ate: string } }[], calendar: Season["eventos"]): CityEvent[] {
  const pages = tours.filter(isEvent);
  const pageOf = (e: Season["eventos"][number]) => pages.find((t) => t.evento && t.evento.de === e.de && t.evento.ate === e.ate);
  const linked = new Set(calendar.map((e) => pageOf(e)?.slug));
  return [
    ...calendar.map((e) => ({ nome: e.nome, quando: e.quando, efeito: e.efeito, url: e.url, slug: pageOf(e)?.slug })),
    ...pages.filter((t) => !linked.has(t.slug)).map((t) => ({ nome: t.nome, quando: t.ficha.horario, efeito: t.description, slug: t.slug })),
  ];
}

interface TrailSummary {
  nome: string;
  trilha?: { distancia_km: number; dificuldade: keyof typeof DIFFICULTY_LABEL };
}

const km = (n: number) => `${n.toLocaleString("pt-BR")} km`;
const byDistance = (trails: TrailSummary[]) => trails.flatMap((t) => (t.trilha ? [{ nome: t.nome, ...t.trilha }] : [])).sort((a, b) => a.distancia_km - b.distancia_km);

/** Resposta direta das páginas de /o-que-fazer, tirada das fichas e do calendário. */
export function attractionsAnswer(tours: TourSummary[], city: string): string {
  const free = tours.filter((t) => t.ficha.entrada.startsWith("Gratuit"));
  return `Os principais passeios em ${city} são ${list(tours.slice(0, 6))}.${free.length > 0 ? ` Sem ingresso: ${list(free)}.` : ""} Cada página traz tempo de visita, horário, como chegar e as fontes.`;
}

export function trailsAnswer(trails: TrailSummary[], city: string): string {
  const sorted = byDistance(trails);
  const [short, long] = [sorted[0], sorted.at(-1)];
  const range = short && long && short !== long ? ` A mais curta é ${short.nome}, com ${km(short.distancia_km)}, e a mais longa é ${long.nome}, com ${km(long.distancia_km)}.` : "";
  return `O guia reúne ${trails.length} trilhas em ${city}.${range} Confirme a situação do acesso antes de ir.`;
}

export function eventsAnswer(events: CityEvent[], city: string): string {
  return `O calendário de ${city} tem ${events.length} eventos e feriados que mudam o movimento da cidade: ${list(events)}. As datas de cada um estão na tabela abaixo.`;
}

export function trailQuestions(trails: TrailSummary[], city: string): { question: string; answer: string }[] {
  const sorted = byDistance(trails);
  const easy = sorted.filter((t) => t.dificuldade === "facil");
  const hard = sorted.filter((t) => t.dificuldade === "dificil");
  return [
    ...(easy.length > 0 ? [{ question: `Quais são as trilhas fáceis em ${city}?`, answer: `${easy.map((t) => `${t.nome} (${km(t.distancia_km)})`).join(", ")}.` }] : []),
    ...(hard.length > 0 ? [{ question: `Quais são as trilhas difíceis em ${city}?`, answer: `${hard.map((t) => `${t.nome} (${km(t.distancia_km)})`).join(", ")}.` }] : []),
  ];
}

/** Uma pergunta por evento com página própria. */
export const eventQuestions = (events: CityEvent[]) => events.filter((e) => e.slug).map((e) => ({ question: `Quando é ${e.nome}?`, answer: `${e.nome}: ${e.quando}. ${e.efeito}` }));

/** Perguntas que as fichas respondem sozinhas. Os prefixos de `entrada` e `se_chover` são validados no schema. */
export function tourQuestions(all: TourSummary[], city: string): { question: string; answer: string }[] {
  const tours = all.filter((t) => !isEvent(t));
  const free = tours.filter((t) => t.ficha.entrada.startsWith("Gratuit"));
  const rain = tours.filter((t) => t.ficha.se_chover.startsWith("Sim"));
  const trails = tours.filter(isTrail);
  return [
    ...(tours.length > 0 ? [{ question: `Quais são os principais passeios em ${city}?`, answer: `${list(tours.filter((t) => !isTrail(t)).slice(0, 6))}.` }] : []),
    ...(free.length > 0 ? [{ question: `O que fazer de graça em ${city}?`, answer: `Sem ingresso: ${list(free)}.` }] : []),
    ...(rain.length > 0 ? [{ question: `O que fazer em ${city} quando chove?`, answer: `Boas opções para dia de chuva: ${list(rain)}.` }] : []),
    ...(trails.length > 0 ? [{ question: `Quais trilhas fazer em ${city}?`, answer: `${list(trails)}. Confirme a situação do acesso antes de ir.` }] : []),
  ];
}
