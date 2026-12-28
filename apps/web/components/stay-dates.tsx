"use client";

import { stayToday } from "@qe/domain";
import { CalendarDays } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { plural } from "@/lib/format";
import { STAY_DEFAULT_ADULTS, parseStay, shortDay, stayLabel, stayNights, type Stay } from "@/lib/stay";
import { adoptStayFromUrl, readStay, subscribeStay, writeStay } from "@/lib/stay-client";
import { AdultsStepper } from "./adults-stepper";
import { capture } from "./analytics";
import type { ActiveField, DraftRange } from "./stay-calendar";

/** O calendário só baixa quando a pessoa abre as datas (ou passa o mouse no campo). */
const loadCalendar = () => import("./stay-calendar");
const StayCalendar = dynamic(loadCalendar, { ssr: false });

/** Estadia guardada, igual no servidor (nada) e no primeiro render do cliente. */
function useStay(): Stay | undefined {
  return useSyncExternalStore(subscribeStay, readStay, () => undefined);
}

const noop = () => () => {};
const todaySnapshot = () => stayToday(new Date());
let adopted = false;

/**
 * Estado das datas de um bloco (ficha ou barra do celular). A escolha completa vai para a estadia
 * guardada, que os links de saída leem; a incompleta (só a entrada) fica no bloco e tira as datas dos links.
 */
function useStayPicker() {
  const stay = useStay();
  const today = useSyncExternalStore(noop, todaySnapshot, () => "");
  const [draft, setDraft] = useState<DraftRange | null>(null);
  const [adultsDraft, setAdultsDraft] = useState<number | null>(null);
  const [open, setOpen] = useState<false | "popover" | "sheet">(false);
  const [active, setActive] = useState<ActiveField>("checkin");

  useEffect(() => {
    if (adopted) return;
    adopted = true;
    adoptStayFromUrl();
  }, []);

  const range: DraftRange = draft ?? (stay ? { checkin: stay.checkin, checkout: stay.checkout } : {});
  const adults = adultsDraft ?? stay?.adults ?? STAY_DEFAULT_ADULTS;

  function pick(next: DraftRange) {
    const parsed = parseStay({ ...next, adults });
    writeStay(parsed);
    if (parsed) {
      setDraft(null);
      setActive("checkin");
      capture("stay_dates_set", { nights: stayNights(parsed), adults: parsed.adults });
      if (open === "popover") setOpen(false);
    } else {
      setDraft(next);
      setActive(next.checkin ? "checkout" : "checkin");
    }
  }

  function changeAdults(n: number) {
    setAdultsDraft(n);
    if (stay) writeStay({ ...stay, adults: n });
  }

  function clear() {
    setDraft({});
    setActive("checkin");
    writeStay(undefined);
  }

  return { stay, today, range, adults, open, setOpen, active, setActive, pick, changeAdults, clear };
}

type Picker = ReturnType<typeof useStayPicker>;

function Calendar({ picker, onClose }: { picker: Picker; onClose(): void }) {
  if (!picker.open) return null;
  return (
    <StayCalendar
      variant={picker.open}
      range={picker.range}
      active={picker.active}
      today={picker.today}
      adults={picker.adults}
      onPick={picker.pick}
      onAdults={picker.changeAdults}
      onClear={picker.clear}
      onClose={onClose}
    />
  );
}

/**
 * "Onde reservar": entrada, saída e adultos numa caixa só, como no Airbnb. As datas abrem o calendário
 * (dois meses no computador; painel de baixo para cima no celular). A página não diz se há vaga
 * (ADR-0027): quem responde é a plataforma.
 */
export function StayDates() {
  const picker = useStayPicker();
  const { range, open, setOpen, active, setActive } = picker;
  const wrap = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);

  // Painel do computador: fecha com Esc ou clique fora (o do celular é um <dialog>, que já faz isso).
  useEffect(() => {
    if (open !== "popover") return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      field.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);

  function openAt(which: ActiveField) {
    setActive(which === "checkout" && !range.checkin ? "checkin" : which);
    setOpen(window.matchMedia("(min-width: 768px)").matches ? "popover" : "sheet");
  }

  const nights = range.checkin && range.checkout ? stayNights({ checkin: range.checkin, checkout: range.checkout }) : 0;
  const label = "block text-[11px] font-semibold tracking-wide text-muted uppercase";
  const half = (which: ActiveField) =>
    `min-w-0 px-3 py-2.5 text-left transition-colors hover:bg-accent-soft/50 ${which === "checkin" ? "rounded-tl-lg" : "rounded-tr-lg"} ${open && active === which ? "bg-paper ring-2 ring-inset ring-accent" : ""}`;
  return (
    <div ref={wrap} className="relative space-y-2">
      <div className="rounded-lg border border-line bg-paper">
        <div ref={field} role="group" aria-label="Datas da estadia" className="grid grid-cols-2 divide-x divide-line border-b border-line" onPointerEnter={loadCalendar} onFocus={loadCalendar}>
          <button type="button" aria-haspopup="dialog" aria-expanded={!!open && active === "checkin"} onClick={() => openAt("checkin")} className={half("checkin")}>
            <span className={label}>Entrada</span>
            <span className={`block truncate text-sm ${range.checkin ? "text-ink" : "text-muted"}`}>{range.checkin ? shortDay(range.checkin) : "Adicionar"}</span>
          </button>
          <button type="button" aria-haspopup="dialog" aria-expanded={!!open && active === "checkout"} onClick={() => openAt("checkout")} className={half("checkout")}>
            <span className={label}>
              Saída{nights > 0 && <span className="font-normal normal-case tracking-normal"> · {plural(nights, "noite", "noites")}</span>}
            </span>
            <span className={`block truncate text-sm ${range.checkout ? "text-ink" : "text-muted"}`}>{range.checkout ? shortDay(range.checkout) : "Adicionar"}</span>
          </button>
        </div>
        <div className="px-3 py-2">
          <AdultsStepper adults={picker.adults} onAdults={picker.changeAdults} />
        </div>
      </div>
      {range.checkin && !range.checkout && (
        <p className="text-xs text-muted" aria-live="polite">
          Escolha a saída.
        </p>
      )}
      <Calendar picker={picker} onClose={() => setOpen(false)} />
    </div>
  );
}

/** Barra fixa do celular: uma linha com as datas (ou "Escolher datas") que abre o calendário. */
export function StayDatesToggle() {
  const picker = useStayPicker();
  const { stay, range, setOpen, setActive } = picker;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onPointerEnter={loadCalendar}
        onClick={() => {
          setActive(range.checkin && !range.checkout ? "checkout" : "checkin");
          setOpen("sheet");
        }}
        className="flex w-full items-center gap-2 py-1 text-left text-sm text-ink"
      >
        <CalendarDays aria-hidden className="size-4 shrink-0 text-accent" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate">{stay ? stayLabel(stay) : range.checkin ? `${shortDay(range.checkin)} · escolha a saída` : "Escolher datas"}</span>
        <span className="text-xs font-medium text-accent underline underline-offset-2">{stay ? "Alterar" : "Datas"}</span>
      </button>
      <Calendar picker={picker} onClose={() => setOpen(false)} />
    </>
  );
}
