import { CROWD_LEVELS, MONTHS, type CrowdLevel, type Month, type RateLevel, type Season } from "@qe/content";
import { plural } from "./format";

/** Textos e perguntas da página "Quando ir", iguais para todos os destinos. */

type SeasonMonth = Season["meses"][number];

export const MONTH_LABEL: Record<Month, string> = {
  janeiro: "janeiro",
  fevereiro: "fevereiro",
  marco: "março",
  abril: "abril",
  maio: "maio",
  junho: "junho",
  julho: "julho",
  agosto: "agosto",
  setembro: "setembro",
  outubro: "outubro",
  novembro: "novembro",
  dezembro: "dezembro",
};

export const CROWD_LABEL: Record<CrowdLevel, string> = { vazia: "Vazia", tranquila: "Tranquila", movimentada: "Movimentada", cheia: "Cheia", lotada: "Lotada" };
export const RATE_LABEL: Record<RateLevel, string> = { baixas: "Baixas", medias: "Médias", altas: "Altas" };

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const mm = (n: number) => `${Math.round(n)} mm`;

function join(xs: string[]): string {
  return xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} e ${xs.at(-1)}`;
}

/** "setembro a fevereiro", "abril, maio e agosto": três ou mais meses seguidos viram um intervalo, inclusive na virada do ano. */
export function monthRanges(months: readonly Month[]): string {
  const has = (i: number) => months.includes(MONTHS[(i + 12) % 12]!);
  if (MONTHS.every((_, i) => has(i))) return "o ano todo";
  const runs: Month[][] = [];
  for (let i = 0; i < 12; i++) {
    if (!has(i) || has(i - 1)) continue;
    const run: Month[] = [];
    for (let j = i; has(j); j++) run.push(MONTHS[j % 12]!);
    runs.push(run);
  }
  return join(runs.flatMap((r) => (r.length > 2 ? [`${MONTH_LABEL[r[0]!]} a ${MONTH_LABEL[r.at(-1)!]}`] : r.map((m) => MONTH_LABEL[m]))));
}

/** Um evento na cidade, para o schema.org. */
export function eventEntity(e: { name: string; from: string; to: string; description: string; sameAs?: string }, city: string) {
  return {
    "@type": "Event",
    name: e.name,
    startDate: e.from,
    endDate: e.to,
    description: e.description,
    eventStatus: "https://schema.org/EventScheduled",
    location: { "@type": "Place", name: city, address: { "@type": "PostalAddress", addressLocality: city, addressCountry: "BR" } },
    ...(e.sameAs ? { sameAs: e.sameAs } : {}),
  };
}

/** Eventos com começo e fim certos. Feriado e "férias" não levam `de` e ficam só na tabela. */
export function eventGraph(events: Season["eventos"], city: string) {
  return events.flatMap((e) => (e.de && e.ate ? [eventEntity({ name: e.nome, from: e.de, to: e.ate, description: e.efeito, sameAs: e.url }, city)] : []));
}

const by = (months: SeasonMonth[], value: (m: SeasonMonth) => number) => [...months].sort((a, b) => value(b) - value(a))[0]!;

/** Perguntas que a tabela do ano responde sozinha. As escritas em `perguntas` vêm antes. */
export function seasonQuestions(months: SeasonMonth[], city: string): { question: string; answer: string }[] {
  const wet = by(months, (m) => m.chuva_mm);
  const dry = by(months, (m) => -m.chuva_mm);
  const cold = by(months, (m) => -m.min);
  const hot = by(months, (m) => m.max);
  const crowd = (m: SeasonMonth) => CROWD_LEVELS.indexOf(m.movimento);
  const top = Math.max(...months.map(crowd));
  const low = Math.min(...months.map(crowd));
  const at = (level: number) => monthRanges(months.filter((m) => crowd(m) === level).map((m) => m.mes));
  const name = (m: SeasonMonth) => MONTH_LABEL[m.mes];
  const out = [
    {
      question: `Qual é o mês mais chuvoso em ${city}?`,
      answer: `${capitalize(name(wet))}, com média de ${mm(wet.chuva_mm)} em ${plural(wet.dias_chuva, "dia", "dias")} de chuva. O mais seco é ${name(dry)}, com ${mm(dry.chuva_mm)} em ${plural(dry.dias_chuva, "dia", "dias")}.`,
    },
    {
      question: `Qual é o mês mais frio em ${city}?`,
      answer: `${capitalize(name(cold))}, com mínima média de ${Math.round(cold.min)} °C e máxima de ${Math.round(cold.max)} °C. O mais quente é ${name(hot)}, com máxima média de ${Math.round(hot.max)} °C.`,
    },
  ];
  if (top > low)
    out.push({
      question: `Quando ${city} fica mais cheia e quando fica mais vazia?`,
      answer: `Mais cheia: ${at(top)}. Mais vazia: ${at(low)}. Feriados prolongados fogem à regra em qualquer mês.`,
    });
  return out;
}
