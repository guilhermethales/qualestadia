"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DayPicker, type ClassNames, type Matcher } from "react-day-picker";
import { ptBR } from "react-day-picker/locale";
import { AdultsStepper } from "./adults-stepper";
import { STAY_MAX_NIGHTS, addDays, dateToDay, dayToDate, nextDay, rangeLabel, stayNights } from "@/lib/stay";

/**
 * Calendário de entrada e saída (react-day-picker), carregado só quando a pessoa abre as datas: fora
 * da carga inicial da ficha. No computador, um painel com dois meses sob o campo; no celular, um painel
 * de baixo para cima com 12 meses em rolagem, como no Booking e no Airbnb.
 */

export type DraftRange = { checkin?: string; checkout?: string };
export type ActiveField = "checkin" | "checkout";

export interface StayCalendarProps {
  variant: "popover" | "sheet";
  range: DraftRange;
  active: ActiveField;
  today: string;
  adults: number;
  onPick(range: DraftRange): void;
  onAdults(n: number): void;
  onClear(): void;
  onClose(): void;
}

const MONTHS_AHEAD = 12;
const WEEKDAY_LETTERS = ["D", "S", "T", "Q", "Q", "S", "S"];

const caption = (d: Date) => {
  const s = d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** O que o próximo toque faz, em uma linha: guia a escolha como no Booking. */
function promptOf(range: DraftRange, active: ActiveField): string {
  if (range.checkin && range.checkout) return rangeLabel({ checkin: range.checkin, checkout: range.checkout });
  if (range.checkin || active === "checkout") return "Escolha a saída";
  return "Escolha a entrada";
}

/** Dias do calendário: classes do Tailwind sobre a estrutura (tabela) do react-day-picker. */
function classNamesFor(variant: StayCalendarProps["variant"]): Partial<ClassNames> {
  const sheet = variant === "sheet";
  return {
    root: "relative text-ink",
    months: sheet ? "flex flex-col gap-8" : "relative flex gap-8",
    month: sheet ? "w-full space-y-2" : "w-[17.5rem] space-y-2",
    month_caption: sheet ? "px-1 font-serif text-lg font-semibold" : "flex h-9 items-center justify-center font-serif text-lg font-semibold",
    nav: "absolute inset-x-0 top-0 z-10 flex justify-between",
    button_previous:
      "grid size-9 place-items-center rounded-full text-ink hover:bg-accent-soft disabled:pointer-events-none disabled:opacity-30",
    button_next:
      "grid size-9 place-items-center rounded-full text-ink hover:bg-accent-soft disabled:pointer-events-none disabled:opacity-30",
    month_grid: "w-full table-fixed border-collapse",
    weekdays: sheet ? "sr-only" : "",
    weekday: "h-8 text-center text-xs font-medium text-muted",
    // No celular, semanas já passadas inteiras somem: o painel abre direto nos dias que dá para escolher.
    week: sheet ? "[&:not(:has(button:enabled))]:hidden" : "",
    day: `relative p-0 text-center ${sheet ? "h-12" : "h-10 w-10"}`,
    day_button: `relative z-[1] mx-auto grid place-items-center rounded-full text-sm tabular-nums outline-offset-2 hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent ${sheet ? "size-11" : "size-10"}`,
    // Entrada, saída e faixa são modificadores próprios (abaixo): a biblioteca só marca o início do
    // intervalo quando a saída existe.
    range_middle: "",
    range_start: "",
    range_end: "",
    selected: "",
    today: "[&>button]:font-semibold [&>button]:underline [&>button]:decoration-2 [&>button]:underline-offset-4",
    disabled: "[&>button]:cursor-not-allowed [&>button]:text-muted/40 [&>button]:no-underline [&>button]:hover:bg-transparent",
    outside: "invisible",
    hidden: "invisible",
  };
}

const HALF_RIGHT = "bg-linear-to-r from-transparent from-50% to-accent-soft to-50%";
const HALF_LEFT = "bg-linear-to-l from-transparent from-50% to-accent-soft to-50%";

export default function StayCalendar(props: StayCalendarProps) {
  return props.variant === "popover" ? <Popover {...props} /> : <Sheet {...props} />;
}

function Calendar({ variant, range, active, today, onPick }: StayCalendarProps) {
  const [hover, setHover] = useState<string | undefined>();
  const { checkin, checkout } = range;
  const choosingCheckout = !!checkin && (!checkout || active === "checkout");
  const preview = choosingCheckout && !checkout && hover && hover > checkin && hover <= addDays(checkin, STAY_MAX_NIGHTS) ? hover : undefined;
  const end = checkout ?? preview;

  const disabled: Matcher[] = [{ before: dayToDate(today) }];
  if (checkin && !checkout) disabled.push({ after: dayToDate(addDays(checkin, STAY_MAX_NIGHTS)) });

  const modifiers: Record<string, Matcher | undefined> = {
    picked: [checkin, checkout].filter((d): d is string => !!d).map(dayToDate),
    between: checkin && checkout && stayNights({ checkin, checkout }) > 1 ? { from: dayToDate(nextDay(checkin)), to: dayToDate(addDays(checkout, -1)) } : undefined,
    band_start: checkin && end ? dayToDate(checkin) : undefined,
    band_end: checkin && end ? dayToDate(end) : undefined,
    preview: preview ? { from: dayToDate(nextDay(checkin!)), to: dayToDate(preview) } : undefined,
    preview_end: preview ? dayToDate(preview) : undefined,
  };

  function pick(day: string) {
    if (choosingCheckout && day > checkin! && day <= addDays(checkin!, STAY_MAX_NIGHTS)) onPick({ checkin, checkout: day });
    else onPick({ checkin: day });
    setHover(undefined);
  }

  const first = dayToDate(today);
  const sheet = variant === "sheet";
  return (
    <DayPicker
      mode="range"
      locale={ptBR}
      weekStartsOn={0}
      selected={checkin ? { from: dayToDate(checkin), to: checkout ? dayToDate(checkout) : undefined } : undefined}
      onSelect={() => {}}
      onDayClick={(date, m) => {
        if (!m.disabled) pick(dateToDay(date));
      }}
      onDayMouseEnter={(date, m) => setHover(m.disabled ? undefined : dateToDay(date))}
      onDayMouseLeave={() => setHover(undefined)}
      disabled={disabled}
      modifiers={modifiers}
      modifiersClassNames={{
        picked: "[&>button]:bg-accent [&>button]:font-semibold [&>button]:text-accent-ink [&>button]:hover:bg-accent",
        between: "bg-accent-soft [&>button]:hover:bg-paper",
        band_start: HALF_RIGHT,
        band_end: HALF_LEFT,
        preview: "bg-accent-soft",
        preview_end: "[&>button]:ring-2 [&>button]:ring-accent [&>button]:ring-inset",
      }}
      numberOfMonths={sheet ? MONTHS_AHEAD : 2}
      hideNavigation={sheet}
      defaultMonth={sheet ? first : checkin ? dayToDate(checkin) : first}
      startMonth={first}
      endMonth={new Date(first.getFullYear(), first.getMonth() + MONTHS_AHEAD - 1, 1)}
      autoFocus={!sheet}
      formatters={{ formatCaption: caption, formatWeekdayName: (d) => WEEKDAY_LETTERS[d.getDay()] }}
      classNames={classNamesFor(variant)}
      components={{
        Chevron: ({ orientation }) =>
          orientation === "left" ? <ChevronLeft aria-hidden className="size-5" strokeWidth={1.75} /> : <ChevronRight aria-hidden className="size-5" strokeWidth={1.75} />,
      }}
    />
  );
}

function Footer({ range, onClear, onClose, className = "" }: Pick<StayCalendarProps, "range" | "onClear" | "onClose"> & { className?: string }) {
  const any = range.checkin || range.checkout;
  return (
    <div className={`flex items-center justify-between gap-4 ${className}`}>
      <button type="button" onClick={onClear} disabled={!any} className="text-sm font-medium text-ink underline underline-offset-4 disabled:text-muted/50 disabled:no-underline">
        Limpar datas
      </button>
      <button type="button" onClick={onClose} className="rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-accent-ink">
        Pronto
      </button>
    </div>
  );
}

function Popover(props: StayCalendarProps) {
  return (
    <div role="dialog" aria-label="Escolher as datas" className="absolute top-full right-0 z-30 mt-2 rounded-2xl border border-line bg-paper p-5 shadow-[0_12px_40px_-12px_rgb(0_0_0/0.25)]">
      <p className="mb-3 text-sm font-medium text-ink" aria-live="polite">
        {promptOf(props.range, props.active)}
      </p>
      <Calendar {...props} />
      <Footer {...props} className="mt-4 border-t border-line pt-4" />
    </div>
  );
}

function Sheet(props: StayCalendarProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const { range, onClose } = props;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    // Sem fechar na limpeza: o React de desenvolvimento roda o efeito duas vezes, e o `close` dispararia
    // o `onClose`. Ao desmontar, o <dialog> sai da página e o modal acaba junto.
    if (!d.open) d.showModal();
    // Abre no mês da entrada, se já houver uma.
    d.querySelector('[data-selected="true"]')?.scrollIntoView({ block: "center" });
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label="Escolher as datas"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none flex-col overflow-hidden rounded-t-2xl bg-paper p-0 text-ink backdrop:bg-black/40 open:flex"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <div>
          <p className="font-semibold">Suas datas</p>
          <p className="text-sm text-muted" aria-live="polite">
            {promptOf(range, props.active)}
          </p>
        </div>
        <button type="button" onClick={() => ref.current?.close()} aria-label="Fechar" className="grid size-10 place-items-center rounded-full hover:bg-accent-soft">
          <X aria-hidden className="size-5" strokeWidth={1.75} />
        </button>
      </div>
      <div aria-hidden className="grid grid-cols-7 border-b border-line px-5 py-2 text-center text-xs font-medium text-muted">
        {WEEKDAY_LETTERS.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        <Calendar {...props} />
      </div>
      <div className="space-y-3 border-t border-line px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <AdultsStepper adults={props.adults} onAdults={props.onAdults} />
        <Footer range={range} onClear={props.onClear} onClose={() => ref.current?.close()} />
      </div>
    </dialog>
  );
}
