import type { Period, Quiz, QuizStop, Weekday } from "@qe/content";
import { matches, tripWeekdays, type QuizSetup } from "./quiz";

/**
 * Monta o roteiro do quiz (ADR-0048). Cada período comporta 2 unidades; cada parada diz quanto ocupa e em
 * que dias da semana abre. Primeiro as grandes, testando todas as posições; depois as pequenas, no dia
 * mais folgado; por fim, o que só preenche período vazio. O que não coube sai com o motivo.
 */

const PERIOD_ORDER: Period[] = ["manha", "tarde", "noite"];
const CAPACITY = 2;

export interface PlannedStop {
  id: string;
  passeio?: string;
  titulo?: string;
  link?: string;
  texto: string;
}

export interface PlannedDay {
  weekday: Weekday;
  periods: { period: Period; stops: PlannedStop[]; /** A parada do período anterior continua aqui. */ continues: boolean }[];
}

export interface LeftOut {
  id: string;
  passeio?: string;
  titulo?: string;
  /** `closed`: não abre nos dias da viagem; `full`: não coube. */
  reason: "closed" | "full";
}

export interface TripPlan {
  days: PlannedDay[];
  leftOut: LeftOut[];
}

interface Slot {
  day: number;
  period: Period;
}
type Placed = Map<string, Slot>;

export function planTrip(quiz: Pick<Quiz, "paradas">, setup: QuizSetup, likes: ReadonlySet<string>): TripPlan {
  const week = tripWeekdays(setup);
  const active = quiz.paradas.filter((s) => matches(s.quando, setup, likes));
  const byId = new Map(active.map((s) => [s.id, s]));
  const wanted = active.filter((s) => !s.preenche);
  // Na última noite a pessoa já foi embora, a não ser no passeio de um dia só.
  const lastNight = (day: number) => setup.dias > 1 && day === setup.dias - 1;

  const slots = (s: QuizStop): Slot[] =>
    week.flatMap((weekday, day) =>
      PERIOD_ORDER.filter((period) => {
        const open = s.abre[period];
        return open && (open === "todos" || open.includes(weekday)) && !(period === "noite" && lastNight(day)) && !(s.emenda && period === "noite");
      }).map((period) => ({ day, period })),
    );
  const options = new Map(active.map((s) => [s.id, slots(s)]));

  const load = (placed: Placed, day: number, period: Period): number => {
    let sum = 0;
    for (const [id, at] of placed) {
      if (at.day !== day) continue;
      const s = byId.get(id)!;
      if (at.period === period) sum += s.tamanho;
      else if (s.emenda && PERIOD_ORDER.indexOf(at.period) + 1 === PERIOD_ORDER.indexOf(period)) sum += s.emenda;
    }
    return sum;
  };
  const dayLoad = (placed: Placed, day: number) => PERIOD_ORDER.reduce((n, p) => n + load(placed, day, p), 0);
  const clashes = (placed: Placed, s: QuizStop, day: number) => [...placed].some(([id, at]) => at.day === day && (s.evita.includes(id) || byId.get(id)!.evita.includes(s.id)));
  const fits = (placed: Placed, s: QuizStop, at: Slot) => {
    if (load(placed, at.day, at.period) + s.tamanho > CAPACITY || clashes(placed, s, at.day)) return false;
    const after = PERIOD_ORDER[PERIOD_ORDER.indexOf(at.period) + 1];
    return !s.emenda || !after || load(placed, at.day, after) + s.emenda <= CAPACITY;
  };
  const prefers = (s: QuizStop, at: Slot) => (s.prefere?.includes(week[at.day]!) ? 1 : 0);

  const isBig = (s: QuizStop) => s.tamanho + s.emenda >= CAPACITY;
  const big = wanted.filter(isBig);
  // O que pesa mais escolhe o lugar primeiro.
  const small = wanted.filter((s) => !isBig(s)).sort((a, b) => b.peso - a.peso);

  const placeSmall = (placed: Placed): Placed => {
    const out = new Map(placed);
    for (const s of small) {
      let best: { at: Slot; cost: number } | undefined;
      for (const at of options.get(s.id)!) {
        if (!fits(out, s, at)) continue;
        const cost = dayLoad(out, at.day) - 2 * prefers(s, at) + at.day * 0.01;
        if (!best || cost < best.cost) best = { at, cost };
      }
      if (best) out.set(s.id, best.at);
    }
    return out;
  };
  const score = (placed: Placed) => {
    let total = 0;
    for (const [id, at] of placed) {
      const s = byId.get(id)!;
      // Chegar e já sair para um passeio de meio dia cansa: a manhã do primeiro dia fica por último.
      total += s.peso + prefers(s, at) - (isBig(s) && at.day === 0 && setup.dias > 1 ? 0.5 : 0);
    }
    return total;
  };

  let best: { placed: Placed; score: number } | undefined;
  const search = (i: number, placed: Placed) => {
    const s = big[i];
    if (!s) {
      const full = placeSmall(placed);
      const n = score(full);
      if (!best || n > best.score) best = { placed: full, score: n };
      return;
    }
    for (const at of options.get(s.id)!) if (fits(placed, s, at)) search(i + 1, new Map(placed).set(s.id, at));
    search(i + 1, placed);
  };
  search(0, new Map());
  const placed = best!.placed;

  const fillers = active.filter((s) => s.preenche);
  const openAt = (s: QuizStop, at: Slot) => options.get(s.id)!.some((o) => o.day === at.day && o.period === at.period);
  week.forEach((_, day) => {
    for (const period of PERIOD_ORDER) {
      // À noite sempre cabe um jantar; de dia, só preenche o que ficou vazio.
      if (period !== "noite" && load(placed, day, period) > 0) continue;
      const s = fillers.find((f) => !placed.has(f.id) && openAt(f, { day, period }) && fits(placed, f, { day, period }));
      if (s) placed.set(s.id, { day, period });
    }
  });

  const text = (s: QuizStop, weekday: Weekday) => [s.texto, ...s.adendos.filter((a) => (!a.dias || a.dias.includes(weekday)) && matches(a.quando, setup, likes)).map((a) => a.texto)].join(" ");
  const ref = (s: QuizStop) => ({ id: s.id, ...(s.passeio ? { passeio: s.passeio } : {}), ...(s.titulo ? { titulo: s.titulo } : {}) });
  return {
    days: week.map((weekday, day) => ({
      weekday,
      periods: PERIOD_ORDER.filter((p) => !(p === "noite" && lastNight(day))).map((period) => {
        // Na ordem do arquivo: o pôr do sol fecha a tarde, e o jantar, a noite.
        const stops = active.filter((s) => placed.get(s.id)?.day === day && placed.get(s.id)?.period === period);
        return {
          period,
          stops: stops.map((s) => ({ ...ref(s), ...(s.link ? { link: s.link } : {}), texto: text(s, weekday) })),
          continues: load(placed, day, period) > stops.reduce((n, s) => n + s.tamanho, 0),
        };
      }),
    })),
    leftOut: wanted.filter((s) => !placed.has(s.id)).map((s) => ({ ...ref(s), reason: options.get(s.id)!.length > 0 ? ("full" as const) : ("closed" as const) })),
  };
}
