"use client";

import Image from "next/image";
import { skipOptimizer } from "@/lib/images";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ListPageType } from "./property";
import type { CardData } from "@/lib/listing";
import { formatBRL, formatDate, plural } from "@/lib/format";
import { formatScore, SOURCE_NAME } from "@/lib/listing-facts";
import { byRating, CARD_PHOTOS_PATH, CARDS_STEP, ratingOf, type CardPhotos as CardPhotosData } from "@/lib/cards";
import { OutboundLink } from "./analytics";

const STEP = CARDS_STEP;
const CHANGE = "qe:listing";

/** Fotos depois da capa, buscadas uma vez por página (ver `lib/cards.ts`). */
let extraPhotos: Promise<Record<string, string[]>> | undefined;
function loadExtraPhotos(): Promise<Record<string, string[]>> {
  extraPhotos ??= fetch(CARD_PHOTOS_PATH)
    .then(async (r): Promise<CardPhotosData> => {
      if (!r.ok) throw new Error(`card photos: ${r.status}`);
      return r.json();
    })
    .then((d) => Object.fromEntries(Object.entries(d.photos).map(([slug, xs]) => [slug, xs.map((s) => d.base + s)])))
    .catch(() => {
      extraPhotos = undefined; // a próxima lista tenta de novo
      return {};
    });
  return extraPhotos;
}

/** Ordens que o visitante escolhe. A padrão é a do guia (servidor); as outras usam a nota de um canal só. */
const SORTS = { "nota-booking": "booking", "nota-airbnb": "airbnb" } as const;
type SortParam = keyof typeof SORTS;

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

/** Troca um parâmetro na URL sem nova entrada no histórico: "voltar" sai da lista, e a volta restaura. */
function setParam(key: string, value: string | undefined) {
  const url = new URL(window.location.href);
  if (value === undefined) url.searchParams.delete(key);
  else url.searchParams.set(key, value);
  // Estado `null`, como na documentação do Next: assim o roteador acompanha a troca da consulta.
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new Event(CHANGE));
}

/**
 * Lista em cartões: o HTML do servidor traz os primeiros 24, na ordem do guia; "Mostrar mais" e a ordem
 * escolhida acontecem no navegador e ficam na URL (`?mostrar=48`, `?ordem=nota-booking`), com o canonical
 * na página sem parâmetros.
 */
export function ListingExplorer({ cards, photoBase, pageType, columns, anchorLabel, defaultSortLabel, note, divider, updated }: {
  cards: CardData[];
  /** Endereço comum das fotos (`stripPhotoBase`). */
  photoBase: string;
  pageType: ListPageType;
  columns: 3 | 4;
  anchorLabel?: string;
  /** "Mais perto do Largo das Forras". */
  defaultSortLabel: string;
  /** Fonte, ocupação e data das notas e dos preços (`sourcesNote`), uma vez no topo da lista (ADR-0027). */
  note?: string;
  /** Antes do cartão `at`, na ordem do guia: daqui em diante, sem tempo a pé medido. */
  divider?: { at: number; text: string };
  /** Última atualização dos dados da lista (AAAA-MM-DD…). */
  updated?: string;
}) {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const params = new URLSearchParams(search);
  const channels = (Object.keys(SORTS) as SortParam[]).filter((k) => cards.some((c) => ratingOf(c, SORTS[k])));
  const ordem = channels.find((k) => k === params.get("ordem"));
  const sorted = ordem ? byRating(cards, SORTS[ordem]) : cards;
  const asked = Math.trunc(Number(params.get("mostrar")));
  const count = Math.min(cards.length, Math.max(STEP, Number.isFinite(asked) ? asked : STEP));
  const shown = sorted.slice(0, count);
  const list = useRef<HTMLOListElement>(null);
  const focusFrom = useRef<number | undefined>(undefined);
  const [extra, setExtra] = useState<Record<string, string[]>>();
  // Algum cartão na tela só com a capa (passou dos primeiros ou mudou a ordem): busca as outras fotos.
  const needsExtra = !extra && shown.some((c) => c.photos.length === 1) && (ordem !== undefined || shown.length > STEP);
  useEffect(() => {
    if (needsExtra) void loadExtraPhotos().then(setExtra);
  }, [needsExtra]);

  // Depois de "Mostrar mais", o foco vai para o primeiro cartão novo (teclado e leitor de tela).
  useEffect(() => {
    if (focusFrom.current === undefined) return;
    list.current?.querySelectorAll<HTMLAnchorElement>("[data-card-link]")[focusFrom.current]?.focus();
    focusFrom.current = undefined;
  }, [count]);

  if (cards.length === 0)
    return <p className="rounded-xl border border-line bg-paper p-6 text-muted">Nenhuma hospedagem atende a estes critérios.</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <h2 className="text-base font-semibold text-ink">{plural(cards.length, "hospedagem", "hospedagens")}</h2>
        {channels.length > 0 && (
          <label className="flex items-center gap-2 text-muted">
            Ordenar
            <select
              value={ordem ?? ""}
              onChange={(e) => setParam("ordem", e.target.value || undefined)}
              className="rounded-lg border border-line bg-paper px-3 py-1.5 text-ink"
            >
              <option value="">{defaultSortLabel}</option>
              {channels.map((k) => <option key={k} value={k}>Nota no {SOURCE_NAME[SORTS[k]]}</option>)}
            </select>
          </label>
        )}
      </div>
      {note && <p className="text-xs text-muted">{note}</p>}
      <ol ref={list} className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 ${columns === 4 ? "xl:grid-cols-4" : ""}`}>
        {shown.map((c, i) => (
          <Fragment key={c.slug}>
            {!ordem && divider?.at === i && (
              <li className="col-span-full border-t border-line pt-4 text-sm text-muted">{divider.text}</li>
            )}
            <li>
              <ListingCard card={c} photoBase={photoBase} extraPhotos={extra?.[c.slug]} position={i + 1} pageType={pageType} anchorLabel={anchorLabel} eager={i < columns} />
            </li>
          </Fragment>
        ))}
      </ol>
      <div className="flex flex-col items-center gap-3 pt-2 text-sm">
        <p aria-live="polite" className="text-muted">Você viu {shown.length} de {cards.length}</p>
        {shown.length < cards.length && (
          <button
            type="button"
            onClick={() => {
              focusFrom.current = shown.length;
              setParam("mostrar", String(Math.min(cards.length, shown.length + STEP)));
            }}
            className="rounded-lg border border-ink px-5 py-2.5 font-medium text-ink hover:bg-accent-soft"
          >
            Mostrar mais {Math.min(STEP, cards.length - shown.length)}
          </button>
        )}
      </div>
      <p className="text-xs text-muted">
        {updated && <>Dados de <time dateTime={updated}>{formatDate(updated)}</time>. </>}
        <Link href="/como-medimos" className="underline">Como medimos</Link>
      </p>
    </div>
  );
}

const noSubscribe = () => () => {};

/**
 * Fotos do cartão: passam de lado (toque ou setas), com pontinhos. O HTML do servidor leva só a capa;
 * as outras entram depois de carregar a página, e só baixam quando aparecem.
 */
function CardPhotos({ card: c, srcs: all, eager }: { card: CardData; srcs: string[]; eager: boolean }) {
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const srcs = hydrated ? all : all.slice(0, 1);
  const strip = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const go = (delta: number) => {
    const el = strip.current;
    if (el) el.scrollTo({ left: (current + delta) * el.clientWidth, behavior: "smooth" });
  };
  const arrow = "absolute top-1/2 z-10 hidden size-8 -translate-y-1/2 place-items-center rounded-full bg-paper/90 text-ink shadow opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 md:grid";
  return (
    <div className="relative z-10 aspect-[4/3] overflow-hidden bg-accent-soft">
      <div
        ref={strip}
        onScroll={(e) => setCurrent(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
        className="flex h-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {srcs.map((src, i) => (
          <Link key={src} href={`/hospedagem/${c.slug}`} tabIndex={-1} aria-hidden className="relative h-full w-full shrink-0 snap-start">
            <Image
              src={src}
              unoptimized={skipOptimizer(src)}
              alt={i === 0 ? (c.alt ?? "") : ""}
              fill
              loading={eager && i === 0 ? "eager" : "lazy"}
              sizes="(min-width: 1280px) 270px, (min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw"
              className="object-cover"
            />
          </Link>
        ))}
      </div>
      {c.sponsored && <SponsoredBadge />}
      {srcs.length > 1 && (
        <>
          {/* As setas ficam sempre no lugar (o foco não se perde no fim); na ponta, não fazem nada. */}
          {([[-1, "Foto anterior", "left-2", "‹"], [1, "Próxima foto", "right-2", "›"]] as const).map(([delta, label, side, glyph]) => {
            const end = delta < 0 ? current === 0 : current === srcs.length - 1;
            return (
              <button
                key={label}
                type="button"
                aria-label={label}
                aria-disabled={end}
                onClick={() => !end && go(delta)}
                className={`${arrow} ${side} ${end ? "cursor-default group-hover:opacity-40" : ""}`}
              >
                {glyph}
              </button>
            );
          })}
          <span aria-hidden className="pointer-events-none absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1">
            {srcs.map((src, i) => <span key={src} className={`size-1.5 rounded-full ${i === current ? "bg-white" : "bg-white/60"}`} />)}
          </span>
        </>
      )}
    </div>
  );
}

function SponsoredBadge() {
  return <span className="absolute top-2 left-2 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-900">Patrocinado</span>;
}

const RATING_COLOR = { booking: "text-[#003b95]", airbnb: "text-[#d0285c]" } as const;

export function ListingCard({ card: c, photoBase = "", extraPhotos: more, position, pageType, anchorLabel, eager }: {
  card: CardData;
  photoBase?: string;
  /** Fotos depois da capa, quando o cartão veio só com ela (endereços completos). */
  extraPhotos?: string[];
  /** Posição do cartão na lista, enviada ao /ir/. */
  position: number;
  pageType: ListPageType;
  anchorLabel?: string;
  eager: boolean;
}) {
  const srcs = [...c.photos.map((s) => photoBase + s), ...(c.photos.length === 1 ? (more ?? []) : [])];
  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-line bg-paper" data-position={position}>
      {srcs.length > 0 ? (
        <CardPhotos card={c} srcs={srcs} eager={eager} />
      ) : (
        <div className="relative aspect-[4/3] bg-accent-soft">{c.sponsored && <SponsoredBadge />}</div>
      )}
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="leading-snug font-semibold text-ink">
              <Link href={`/hospedagem/${c.slug}`} data-card-link className="after:absolute after:inset-0 hover:underline">{c.name}</Link>
            </h3>
            <p className="text-sm text-muted">{c.meta}</p>
          </div>
          {c.ratings && (
            <ul className="flex shrink-0 flex-col items-end gap-1" aria-label="Notas dos anúncios">
              {c.ratings.map((r) => (
                <li key={r.channel} className="rounded-md bg-accent-soft px-1.5 py-0.5 text-xs whitespace-nowrap" title={plural(r.reviews, "avaliação", "avaliações")}>
                  {SOURCE_NAME[r.channel]} <span className={`text-sm font-semibold ${RATING_COLOR[r.channel]}`}>{formatScore(r)}</span>
                  <span className="sr-only">de {r.scale}, {plural(r.reviews, "avaliação", "avaliações")}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {c.beach ? (
          <p className="text-sm">
            <span className="font-semibold">{c.beach}</span>
            {c.approx && <span className="text-muted" title="O anúncio não mostra o endereço exato."> · localização aproximada</span>}
          </p>
        ) : c.approx ? (
          <p className="text-sm text-muted" title="O anúncio não mostra o endereço exato: sem tempo a pé medido.">Localização aproximada</p>
        ) : (
          c.walk && (
            <p className="text-sm">
              <span className="font-semibold">{c.walk}</span>
              {anchorLabel && c.walk.endsWith("a pé") && <span className="text-muted"> {anchorLabel}</span>}
              {c.slope && <span className="text-muted"> · {c.slope}</span>}
            </p>
          )
        )}
        {c.note && <p className="text-sm font-medium">{c.note}</p>}
        {c.common && (
          <div className="text-sm">
            <p className="text-muted">Em comum</p>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {c.common.map((x) => <li key={x} className="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs text-ink">{x}</li>)}
            </ul>
          </div>
        )}
        {c.facts && <p className="text-sm text-muted">{c.facts.join(" · ")}</p>}
        <div className="mt-auto flex items-end justify-between gap-3 border-t border-line pt-2.5">
          {c.price ? (
            <p className="min-w-0 text-sm leading-tight">
              <span className="block text-xs text-muted">A partir de</span>
              <span className="whitespace-nowrap">
                <span className="text-base font-semibold text-ink">{formatBRL(c.price.from)}</span>
                <span className="text-muted"> /noite</span>
              </span>
              <span className="block text-xs text-muted">fim de semana · {SOURCE_NAME[c.price.channel]}</span>
            </p>
          ) : (
            <span />
          )}
          <span className="relative z-10 flex shrink-0 flex-col items-end gap-0.5">
            {c.channels.map((l) => (
              <OutboundLink key={l.id} href={`/ir/${l.id}?p=${pageType}&pos=${position}`} className="max-w-44 truncate text-sm font-medium text-accent underline">
                Ver no {l.label}
              </OutboundLink>
            ))}
          </span>
        </div>
      </div>
    </article>
  );
}
