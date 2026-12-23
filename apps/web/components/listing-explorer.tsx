"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useSyncExternalStore } from "react";
import type { ListPageType } from "./property";
import type { CardData } from "@/lib/listing";
import { OutboundLink } from "./analytics";

const PAGE_SIZES = [12, 24, 48] as const;
const DEFAULT_PAGE_SIZE = 24;
const CHANGE = "qe:listing";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

function navigate(next: { size?: string; page?: number }) {
  const url = new URL(window.location.href);
  if (next.size !== undefined) {
    if (next.size === String(DEFAULT_PAGE_SIZE)) url.searchParams.delete("por");
    else url.searchParams.set("por", next.size);
  }
  if (!next.page || next.page === 1) url.searchParams.delete("pagina");
  else url.searchParams.set("pagina", String(next.page));
  window.history.pushState(null, "", url);
  window.dispatchEvent(new Event(CHANGE));
}

/**
 * Cartões com escolha de quantos ver por página. O HTML do servidor já traz a primeira página; a troca
 * acontece no navegador e fica na URL (`?por=48&pagina=2`), com o canonical na página sem parâmetros.
 */
export function ListingExplorer({ cards, pageType, columns, anchorLabel }: { cards: CardData[]; pageType: ListPageType; columns: 3 | 4; anchorLabel?: string }) {
  const top = useRef<HTMLDivElement>(null);
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const params = new URLSearchParams(search);
  const por = params.get("por");
  const size = por === "todas" ? cards.length : (PAGE_SIZES.find((n) => String(n) === por) ?? DEFAULT_PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(cards.length / size));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(params.get("pagina"))) || 1));
  const from = (page - 1) * size;
  const shown = cards.slice(from, from + size);

  if (cards.length === 0)
    return <p className="rounded-xl border border-line bg-paper p-6 text-muted">Nenhuma hospedagem atende a estes critérios.</p>;

  function goTo(n: number) {
    navigate({ page: n });
    top.current?.scrollIntoView({ block: "start" });
  }

  return (
    <div ref={top} className="scroll-mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p aria-live="polite" className="text-muted">
          Mostrando {from + 1} a {from + shown.length} de {cards.length}
        </p>
        {cards.length > PAGE_SIZES[0] && (
          <label className="flex items-center gap-2">
            Por página
            <select
              value={por === "todas" ? "todas" : String(size)}
              onChange={(e) => navigate({ size: e.target.value })}
              className="rounded-lg border border-line bg-paper px-3 py-1.5"
            >
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              <option value="todas">Todas</option>
            </select>
          </label>
        )}
      </div>
      <ol start={from + 1} className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 ${columns === 4 ? "xl:grid-cols-4" : ""}`}>
        {shown.map((c, i) => (
          <li key={c.slug}><ListingCard card={c} pageType={pageType} anchorLabel={anchorLabel} eager={i < columns} /></li>
        ))}
      </ol>
      {pages > 1 && <Pagination page={page} pages={pages} onGo={goTo} />}
    </div>
  );
}

function Pagination({ page, pages, onGo }: { page: number; pages: number; onGo: (n: number) => void }) {
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages);
  const button = "min-w-10 rounded-lg border border-line bg-paper px-3 py-2 disabled:opacity-40";
  return (
    <nav aria-label="Páginas da lista" className="flex flex-wrap items-center justify-center gap-2 text-sm">
      <button type="button" className={button} disabled={page === 1} onClick={() => onGo(page - 1)}>Anterior</button>
      {numbers.map((n, i) => (
        <span key={n} className="flex items-center gap-2">
          {i > 0 && n - numbers[i - 1]! > 1 && <span aria-hidden>…</span>}
          <button
            type="button"
            aria-label={`Página ${n}`}
            aria-current={n === page ? "page" : undefined}
            onClick={() => onGo(n)}
            className={n === page ? "min-w-10 rounded-lg bg-accent px-3 py-2 font-medium text-accent-ink" : button}
          >
            {n}
          </button>
        </span>
      ))}
      <button type="button" className={button} disabled={page === pages} onClick={() => onGo(page + 1)}>Próxima</button>
    </nav>
  );
}

export function ListingCard({ card: c, pageType, anchorLabel, eager }: { card: CardData; pageType: ListPageType; anchorLabel?: string; eager: boolean }) {
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-paper" data-position={c.position}>
      <div className="relative aspect-[4/3] bg-accent-soft">
        {c.cover && <Image src={c.cover.src} alt={c.cover.alt} fill loading={eager ? "eager" : "lazy"} sizes="(min-width: 1280px) 270px, (min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw" className="object-cover" />}
        {c.sponsored && <span className="absolute top-2 left-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Patrocinado</span>}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <h3 className="leading-snug font-semibold text-ink">
          <Link href={`/hospedagem/${c.slug}`} className="hover:underline">{c.name}</Link>
        </h3>
        <p className="text-sm text-muted">{c.meta}</p>
        {c.walk && (
          <p className="text-sm">
            <span className="font-medium">{c.walk}</span>
            {anchorLabel && <span className="block text-xs text-muted">{anchorLabel}</span>}
          </p>
        )}
        {c.note && <p className="text-sm font-medium">{c.note}</p>}
        {c.ratings && (
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm">
            {c.ratings.items.map((r) => (
              <span key={r.key}>
                <span className="text-muted">{r.label}</span> <span className="font-semibold text-ink">{r.score}</span>
                <span className="text-muted">/{r.scale} ({r.reviews})</span>
              </span>
            ))}
            <span className="text-xs text-muted">notas de {c.ratings.readOn}</span>
          </p>
        )}
        {c.price && (
          <p className="text-sm">
            {c.price.level && (
              <span className="mr-2 font-semibold text-ink" title={`Nível de preço ${c.price.level} de 4, comparado com as outras hospedagens do guia no ${c.price.source}`}>
                {"$".repeat(c.price.level)}
                <span className="sr-only"> (nível de preço {c.price.level} de 4 no {c.price.source})</span>
              </span>
            )}
            <span className="text-muted">Fim de semana a partir de</span> <span className="font-semibold text-ink">{c.price.from}</span>
            <span className="text-muted">/noite no {c.price.source}</span>
            <span className="block text-xs text-muted">{c.price.occupancy} · coletado até {c.price.collectedUntil}</span>
          </p>
        )}
        {c.facts.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 text-xs">
            {c.facts.map((f) => <li key={f} className="rounded-full bg-accent-soft px-2 py-0.5">{f}</li>)}
          </ul>
        )}
        <div className="mt-auto flex flex-wrap gap-2 pt-2 text-sm font-medium">
          <Link href={`/hospedagem/${c.slug}`} className="flex-1 rounded-lg bg-accent px-3 py-2 text-center whitespace-nowrap text-accent-ink">Ver hospedagem</Link>
          {c.channels.map((l) => (
            <OutboundLink key={l.id} href={`/ir/${l.id}?p=${pageType}&pos=${c.position}`} className="flex-1 rounded-lg border border-line px-3 py-2 text-center text-ink">
              <span className="sr-only">Ver no </span>{l.label}
            </OutboundLink>
          ))}
        </div>
      </div>
    </article>
  );
}
