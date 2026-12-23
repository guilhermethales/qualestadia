import { MIN_SURVEY } from "@qe/content";
import { ateLugar, deLugar, effectiveMeasurement, minutes, type Place, type Property, type PropertyKind, type Region, type SlopeClass } from "@qe/domain";
import { median, walkBands, type Bar } from "./guide-overview";

/**
 * Levantamento do guia ("quantas pousadas ficam a pé do Largo?"): contas sobre as rotas medidas da versão
 * publicada. Funções puras, iguais para todos os destinos. Só entra quem tem medição válida, e o texto
 * sempre diz quantas ficaram de fora: a amostra não é a cidade inteira.
 */

/** Região com menos medidas do que isto não ganha tempo típico. */
const MIN_REGION = 3;

export interface SurveyRow {
  slug: string;
  name: string;
  measured: number;
  within10: number;
  medianMin?: number;
}

export interface WalkSurvey {
  measured: number;
  /** Publicadas dos mesmos tipos, com ou sem localização exata. */
  eligible: number;
  /** "pousadas e hotéis": só os tipos que têm medição. */
  kinds: string;
  within5: number;
  within10: number;
  over30: number;
  medianMin: number;
  bands: Bar[];
  /** Subida do caminho, só entre as que ficam a até 10 minutos. */
  slopes: Record<SlopeClass, number>;
  regions: SurveyRow[];
  /** O mesmo total medido até cada ponto de referência da cidade. */
  places: SurveyRow[];
  /** Dia da rota mais recente. */
  measuredAt?: string;
}

const KIND_TEXT: Record<PropertyKind, string> = { pousada: "pousadas", hotel: "hotéis", chale: "chalés", hostel: "hostels", casa: "casas para temporada" };

const walkOf = (p: Property, place: string) => {
  const m = effectiveMeasurement(p, { place }, "walk");
  return m?.durationS === undefined ? undefined : { ...m, min: minutes(m.durationS), durationS: m.durationS };
};

export function joinList(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`;
}

export const percent = (n: number, total: number) => Math.round((n / total) * 100);

function row(slug: string, name: string, props: Property[], place: string): SurveyRow {
  const walks = props.flatMap((p) => walkOf(p, place) ?? []);
  const base = { slug, name, measured: walks.length, within10: walks.filter((w) => w.min <= 10).length };
  return walks.length < MIN_REGION ? base : { ...base, medianMin: minutes(median(walks.map((w) => w.durationS))!) };
}

export function walkSurvey(props: Property[], regions: Region[], places: Place[], place: string): WalkSurvey | null {
  const measured = props.flatMap((p) => {
    const walk = walkOf(p, place);
    return walk ? [{ p, walk }] : [];
  });
  if (measured.length < MIN_SURVEY) return null;
  const kinds = (Object.keys(KIND_TEXT) as PropertyKind[]).filter((k) => measured.some((m) => m.p.kind === k));
  const slopes: Record<SlopeClass, number> = { flat: 0, gentle: 0, steep: 0 };
  for (const { walk } of measured) if (walk.min <= 10 && walk.slopeClass) slopes[walk.slopeClass]++;
  const count = (test: (min: number) => boolean) => measured.filter((m) => test(m.walk.min)).length;
  return {
    measured: measured.length,
    eligible: props.filter((p) => kinds.includes(p.kind)).length,
    kinds: joinList(kinds.map((k) => KIND_TEXT[k])),
    within5: count((m) => m <= 5),
    within10: count((m) => m <= 10),
    over30: count((m) => m > 30),
    medianMin: minutes(median(measured.map((m) => m.walk.durationS))!),
    bands: walkBands(measured.map((m) => m.walk.durationS)),
    slopes,
    regions: regions
      .map((r) => row(r.slug, r.name, props.filter((p) => p.region === r.slug), place))
      .filter((r) => r.measured > 0)
      .sort((a, b) => (a.medianMin ?? Infinity) - (b.medianMin ?? Infinity)),
    places: places.map((x) => row(x.slug, x.name, props, x.slug)).filter((r) => r.measured > 0),
    measuredAt: measured.reduce<string | undefined>((a, m) => (m.walk.computedAt && (!a || m.walk.computedAt > a) ? m.walk.computedAt : a), undefined),
  };
}

/** A resposta do topo, inteira: quantas, de quantas e o que ficou de fora. */
export function surveyAnswer(s: WalkSurvey, city: string, place: Place): string {
  return (
    `Das ${s.measured} ${s.kinds} de ${city} com o caminho medido, ${s.within10} (${percent(s.within10, s.measured)}%) ficam a até 10 minutos a pé ${deLugar(place)}. ` +
    `Metade está a até ${s.medianMin} minutos, e ${s.over30} (${percent(s.over30, s.measured)}%) passam de meia hora. ` +
    `A conta segue as ruas, não a linha reta, e deixa de fora quem não informa o endereço exato.`
  );
}

export function surveyQuestions(s: WalkSurvey, city: string, place: Place): { question: string; answer: string }[] {
  const near = s.regions.find((r) => r.medianMin !== undefined);
  const { flat, gentle, steep } = s.slopes;
  return [
    {
      question: `Quantas ${s.kinds} de ${city} ficam a até 5 minutos a pé ${deLugar(place)}?`,
      answer: `São ${s.within5} das ${s.measured} medidas, ou ${percent(s.within5, s.measured)}%. A até 10 minutos, o número sobe para ${s.within10}.`,
    },
    ...(near
      ? [{ question: `Qual região de ${city} fica mais perto ${deLugar(place)}?`, answer: `${near.name}. O tempo típico das hospedagens medidas ali é de ${near.medianMin} minutos a pé ${ateLugar(place)}.` }]
      : []),
    ...(flat + gentle + steep > 0
      ? [{ question: `O caminho ${ateLugar(place)} tem ladeira?`, answer: `Entre as que ficam a até 10 minutos, ${flat} têm caminho plano, ${gentle} têm ladeira leve e ${steep}, ladeira forte. A ficha de cada hospedagem mostra a dela.` }]
      : []),
  ];
}
