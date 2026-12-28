import { stayToday, type BookingChannel } from "@qe/domain";

/**
 * Datas e adultos que o visitante escolheu na ficha. A saída (/ir/) repassa ao Booking e ao Airbnb, para
 * que a pessoa chegue na página do anúncio com a busca dela, e não com a que a plataforma escolheria
 * (uma noite qualquer, às vezes abaixo do mínimo da hospedagem). Não diz nada sobre disponibilidade
 * (ADR-0027): quem responde é a plataforma.
 */
export interface Stay {
  /** AAAA-MM-DD. */
  checkin: string;
  /** AAAA-MM-DD, depois da entrada. */
  checkout: string;
  adults: number;
}

export const STAY_MAX_NIGHTS = 30;
export const STAY_MAX_ADULTS = 16;
/** Ocupação padrão: a mesma da coleta de preços (`destino.yaml › precos.ocupacoes`). */
export const STAY_DEFAULT_ADULTS = 2;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

/** Dia válido do calendário (2027-02-30 não passa). */
function isDay(s: string | null | undefined): s is string {
  if (!s || !DAY.test(s)) return false;
  const n = dayNumber(s);
  return Number.isFinite(n) && new Date(n * DAY_MS).toISOString().slice(0, 10) === s;
}

export function stayNights(stay: Pick<Stay, "checkin" | "checkout">): number {
  return dayNumber(stay.checkout) - dayNumber(stay.checkin);
}

/** Dia seguinte (AAAA-MM-DD). */
export function nextDay(day: string): string {
  return new Date((dayNumber(day) + 1) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Valida a estadia: entrada a partir de hoje (Brasília), saída depois da entrada, até 30 noites, de 1 a 16
 * adultos (sem adultos, o padrão). Qualquer problema devolve `undefined`, e o link segue sem datas.
 */
export function parseStay(
  input: { checkin?: string | null; checkout?: string | null; adults?: string | number | null },
  now: Date = new Date(),
): Stay | undefined {
  const { checkin, checkout } = input;
  if (!isDay(checkin) || !isDay(checkout)) return undefined;
  if (checkin < stayToday(now)) return undefined;
  const nights = stayNights({ checkin, checkout });
  if (nights < 1 || nights > STAY_MAX_NIGHTS) return undefined;
  const raw = input.adults;
  let adults = STAY_DEFAULT_ADULTS;
  if (raw !== null && raw !== undefined && raw !== "") {
    const n = typeof raw === "number" ? raw : /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > STAY_MAX_ADULTS) return undefined;
    adults = n;
  }
  return { checkin, checkout, adults };
}

/** Parâmetros do `/ir/` (curtos, para não pesar no link): `ci`, `co` e `a`. */
export function stayQuery(stay: Stay): Record<string, string> {
  return { ci: stay.checkin, co: stay.checkout, a: String(stay.adults) };
}

/** Lê a estadia dos parâmetros do `/ir/`. */
export function stayFromQuery(params: URLSearchParams, now: Date = new Date()): Stay | undefined {
  return parseStay({ checkin: params.get("ci"), checkout: params.get("co"), adults: params.get("a") }, now);
}

/**
 * Parâmetros de busca na página do anúncio, por canal. Site oficial e motor de reservas não têm formato
 * conhecido: ficam sem datas.
 */
export function channelStayParams(channel: BookingChannel, stay: Stay): Record<string, string> {
  switch (channel) {
    case "booking":
      return {
        checkin: stay.checkin,
        checkout: stay.checkout,
        group_adults: String(stay.adults),
        group_children: "0",
        no_rooms: "1",
      };
    case "airbnb":
      return { check_in: stay.checkin, check_out: stay.checkout, adults: String(stay.adults) };
    default:
      return {};
  }
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "9 a 11 de jan · 2 noites" (ou "30 de jan a 1 de fev · 2 noites"). */
export function rangeLabel(stay: Pick<Stay, "checkin" | "checkout">): string {
  const [, m1, d1] = stay.checkin.split("-").map(Number);
  const [, m2, d2] = stay.checkout.split("-").map(Number);
  const days = m1 === m2 ? `${d1} a ${d2} de ${MONTHS[m2 - 1]}` : `${d1} de ${MONTHS[m1 - 1]} a ${d2} de ${MONTHS[m2 - 1]}`;
  const nights = stayNights(stay);
  return `${days} · ${nights} ${nights === 1 ? "noite" : "noites"}`;
}

/** "9 a 11 de jan · 2 noites · 2 adultos". */
export function stayLabel(stay: Stay): string {
  return `${rangeLabel(stay)} · ${stay.adults} ${stay.adults === 1 ? "adulto" : "adultos"}`;
}

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "sex, 8 de jan" (campo de datas da ficha). */
export function shortDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WEEKDAYS[wd]}, ${d} de ${MONTHS[m - 1]}`;
}

/** Dia AAAA-MM-DD → `Date` local ao meio-dia (o calendário trabalha no fuso do navegador). */
export function dayToDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

/** `Date` local → AAAA-MM-DD. */
export function dateToDay(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** Dia + n (AAAA-MM-DD). */
export function addDays(day: string, n: number): string {
  return new Date((dayNumber(day) + n) * DAY_MS).toISOString().slice(0, 10);
}
