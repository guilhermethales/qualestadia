"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  Accessibility,
  Baby,
  Bath,
  BedDouble,
  ChevronDown,
  ConciergeBell,
  CookingPot,
  KeyRound,
  Languages,
  Mountain,
  ScrollText,
  ShieldCheck,
  Sparkles,
  SquareParking,
  Thermometer,
  Trees,
  Tv,
  WashingMachine,
  Waves,
  Wifi,
  type LucideIcon,
} from "lucide-react";
import type { AmenityCategory, AmenityCategoryKey, AmenitySummary } from "@/lib/amenities";

const ICONS: Record<AmenityCategoryKey, LucideIcon> = {
  clima: Thermometer,
  internet: Wifi,
  cozinha: CookingPot,
  estacionamento: SquareParking,
  externo: Trees,
  vista: Mountain,
  lazer: Waves,
  quarto: BedDouble,
  banheiro: Bath,
  familia: Baby,
  entretenimento: Tv,
  lavanderia: WashingMachine,
  chegada: KeyRound,
  servicos: ConciergeBell,
  seguranca: ShieldCheck,
  acessibilidade: Accessibility,
  regras: ScrollText,
  idiomas: Languages,
  outros: Sparkles,
};

/** Altura da lista fechada (px): cerca de 9 linhas por coluna. */
const COLLAPSED_PX = 300;
/** Linhas a partir das quais a lista começa fechada (o título do grupo conta como 1,5). */
const COLLAPSE_LINES = 18;

const weight = (c: AmenityCategory) => 1.5 + c.items.length;

/** Duas colunas na ordem dos grupos, com alturas parecidas: a da esquerda termina onde passa da metade. */
function columns(categories: AmenityCategory[]): [AmenityCategory[], AmenityCategory[]] {
  const total = categories.reduce((n, c) => n + weight(c), 0);
  let acc = 0;
  let cut = categories.length;
  for (let i = 0; i < categories.length; i++) {
    const next = acc + weight(categories[i]!);
    if (next >= total / 2) {
      // Fica na esquerda se isso deixar as colunas mais parecidas.
      cut = Math.abs(total - 2 * next) < Math.abs(total - 2 * acc) ? i + 1 : i;
      break;
    }
    acc = next;
  }
  cut = Math.max(1, cut);
  return [categories.slice(0, cut), categories.slice(cut)];
}

function Category({ category }: { category: AmenityCategory }) {
  const Icon = ICONS[category.key];
  return (
    <div className="break-inside-avoid">
      <h4 className="flex items-center gap-2 font-medium">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent" aria-hidden>
          <Icon className="size-4" strokeWidth={1.75} />
        </span>
        {category.label}
      </h4>
      <ul className="mt-2 space-y-2 pl-10 text-[15px] leading-snug">
        {category.items.map((item) => (
          <li key={item.text}>
            {item.text}
            {item.note && (
              <span className="block text-xs text-muted" title={item.where ? `Listado em: ${item.where}` : undefined}>
                {item.note}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Comodidades dos anúncios (ADR-0017), dentro de "Estrutura e comodidades": os anúncios somados, nos
 * grupos do guia, em duas colunas. Lista longa começa fechada, com o começo de cada coluna à mostra; o
 * texto todo já vem no HTML.
 */
export function AmenityList({ summary }: { summary: AmenitySummary }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  const lines = summary.categories.reduce((n, c) => n + weight(c), 0);
  const [collapsible, setCollapsible] = useState(lines > COLLAPSE_LINES);
  const [open, setOpen] = useState(false);
  const [left, right] = columns(summary.categories);

  // A estimativa por linhas não sabe a largura da tela: confere a altura de verdade.
  useEffect(() => {
    const el = ref.current;
    if (el) setCollapsible(el.scrollHeight > COLLAPSED_PX + 80);
  }, []);

  const closed = collapsible && !open;
  const toggle = () => {
    if (open) {
      const top = blockRef.current?.getBoundingClientRect().top ?? 0;
      if (top < 0) blockRef.current?.scrollIntoView({ block: "start" });
    }
    setOpen(!open);
  };

  return (
    <div ref={blockRef} className="scroll-mt-6 space-y-4" aria-labelledby={`${id}-title`} role="group">
      <div>
        <h3 id={`${id}-title`} className="font-semibold">
          Nos anúncios
        </h3>
        <p className="mt-0.5 text-sm text-muted">
          {summary.total} itens, segundo {summary.source}. Não conferimos item por item: o que for decisivo, confirme no anúncio antes de reservar.
        </p>
      </div>
      <div ref={ref} id={`${id}-list`} className="relative overflow-hidden" style={closed ? { maxHeight: COLLAPSED_PX } : undefined}>
        <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {[left, right].map((col, i) =>
            col.length ? (
              <div key={i} className="space-y-6">
                {col.map((c) => (
                  <Category key={c.key} category={c} />
                ))}
              </div>
            ) : null,
          )}
        </div>
        {closed && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-paper to-transparent" aria-hidden />}
      </div>
      {collapsible && (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line px-4 py-2 text-sm font-medium hover:bg-surface"
        >
          {open ? "Mostrar menos" : `Mostrar todas as ${summary.total} comodidades`}
          <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
      )}
    </div>
  );
}
