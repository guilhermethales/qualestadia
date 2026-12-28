import { Minus, Plus } from "lucide-react";
import { STAY_MAX_ADULTS } from "@/lib/stay";

/** − 2 + (de 1 a 16 adultos). */
export function AdultsStepper({ adults, onAdults }: { adults: number; onAdults(n: number): void }) {
  const btn = "grid size-9 place-items-center rounded-full border border-line text-ink hover:border-ink disabled:pointer-events-none disabled:opacity-30";
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-ink">Adultos</span>
      <div className="flex items-center gap-3">
        <button type="button" className={btn} aria-label="Menos um adulto" disabled={adults <= 1} onClick={() => onAdults(adults - 1)}>
          <Minus aria-hidden className="size-4" strokeWidth={2} />
        </button>
        <span className="w-5 text-center font-medium tabular-nums" aria-live="polite" aria-label={`${adults} ${adults === 1 ? "adulto" : "adultos"}`}>
          {adults}
        </span>
        <button type="button" className={btn} aria-label="Mais um adulto" disabled={adults >= STAY_MAX_ADULTS} onClick={() => onAdults(adults + 1)}>
          <Plus aria-hidden className="size-4" strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}
