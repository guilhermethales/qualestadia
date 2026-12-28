"use client";

import Image from "next/image";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { skipOptimizer } from "@/lib/images";
import type { GalleryPhoto } from "./gallery";

/**
 * Visualizador de fotos da ficha, carregado só quando a pessoa abre uma foto. Tela cheia em fundo
 * escuro: uma trilha com `scroll-snap` (desliza no celular), setas e teclas ← → no computador, contador
 * e miniaturas. A foto aberta e as vizinhas carregam antes; as outras, quando chegam perto.
 */
export interface PhotoViewerProps {
  photos: GalleryPhoto[];
  name: string;
  start: number;
  /** `fromHistory`: fechou pelo "voltar" do navegador, e a entrada `#fotos` já saiu do histórico. */
  onClose(fromHistory: boolean): void;
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function PhotoViewer({ photos, name, start, onClose }: PhotoViewerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const track = useRef<HTMLUListElement>(null);
  const thumbs = useRef<HTMLUListElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const byHistory = useRef(false);
  const [index, setIndex] = useState(start);
  const n = photos.length;

  useEffect(() => {
    const d = dialog.current;
    const t = track.current;
    if (!d || !t) return;
    // Sem fechar na limpeza: o React de desenvolvimento roda o efeito duas vezes, e o `close` dispararia
    // o `onClose`. Ao desmontar, o <dialog> sai da página e o modal acaba junto.
    if (!d.open) d.showModal();
    t.scrollTo({ left: start * t.clientWidth, behavior: "instant" });
    closeButton.current?.focus();
    // "Voltar" do navegador (ou do celular) com o visualizador aberto: fecha, sem voltar outra vez.
    const onPop = () => {
      if (window.location.hash === "#fotos" || !d.open) return;
      byHistory.current = true;
      d.close();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [start]);

  // Miniatura da foto aberta sempre à vista na faixa.
  useEffect(() => {
    thumbs.current?.children[index]?.scrollIntoView({ block: "nearest", inline: "center", behavior: "instant" });
  }, [index]);

  function go(i: number, smooth = true) {
    const t = track.current;
    if (!t) return;
    const to = Math.max(0, Math.min(n - 1, i));
    t.scrollTo({ left: to * t.clientWidth, behavior: smooth && !reducedMotion() ? "smooth" : "instant" });
    setIndex(to);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDialogElement>) {
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: n - 1 }[e.key];
    if (target === undefined) return;
    e.preventDefault();
    go(target, e.key.startsWith("Arrow"));
  }

  function onScroll() {
    const t = track.current;
    if (!t || !t.clientWidth) return;
    const i = Math.round(t.scrollLeft / t.clientWidth);
    if (i !== index && i >= 0 && i < n) setIndex(i);
  }

  const arrow = "absolute top-1/2 z-10 hidden size-12 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 disabled:pointer-events-none disabled:opacity-0 md:grid";
  return (
    <dialog
      ref={dialog}
      aria-label={`Fotos de ${name}`}
      onClose={() => onClose(byHistory.current)}
      onKeyDown={onKeyDown}
      className="qe-viewer m-0 h-dvh max-h-none w-screen max-w-none flex-col overflow-hidden overscroll-contain bg-neutral-950 p-0 text-white backdrop:bg-neutral-950 open:flex"
    >
      <div className="flex shrink-0 items-center justify-between gap-4 px-4 py-3 md:px-6">
        <p className="text-sm tabular-nums text-white/80" aria-live="polite" aria-atomic="true">
          <span className="sr-only">Foto </span>
          {index + 1}/{n}
        </p>
        <p className="hidden min-w-0 flex-1 truncate text-center text-sm font-medium md:block">{name}</p>
        <button ref={closeButton} type="button" onClick={() => dialog.current?.close()} aria-label="Fechar as fotos" className="grid size-10 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white">
          <X aria-hidden className="size-6" strokeWidth={1.75} />
        </button>
      </div>

      <div className="relative min-h-0 flex-1">
        <ul ref={track} onScroll={onScroll} aria-label="Fotos" className="flex h-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {photos.map((p, i) => (
            <li key={p.src} aria-label={`Foto ${i + 1} de ${n}`} aria-hidden={i !== index} className="flex h-full w-full shrink-0 snap-center snap-always flex-col px-0 pb-3 md:px-20">
              <div className="relative min-h-0 flex-1">
                <Image
                  src={p.src}
                  unoptimized={skipOptimizer(p.src)}
                  alt={p.alt}
                  fill
                  sizes="100vw"
                  loading={Math.abs(i - index) <= 1 ? "eager" : "lazy"}
                  fetchPriority={i === index ? "high" : "auto"}
                  className="object-contain"
                />
              </div>
              {p.credit && <p className="shrink-0 px-4 pt-2 text-center text-xs text-white/70">{p.credit}</p>}
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Foto anterior" className={`${arrow} left-4`}>
          <ChevronLeft aria-hidden className="size-7" strokeWidth={1.75} />
        </button>
        <button type="button" onClick={() => go(index + 1)} disabled={index === n - 1} aria-label="Próxima foto" className={`${arrow} right-4`}>
          <ChevronRight aria-hidden className="size-7" strokeWidth={1.75} />
        </button>
      </div>

      {n > 1 && (
        <ul ref={thumbs} aria-label="Miniaturas" className="hidden shrink-0 justify-center-safe gap-2 overflow-x-auto px-6 py-3 [scrollbar-width:none] md:flex">
          {photos.map((p, i) => (
            <li key={p.src} className="shrink-0">
              <button
                type="button"
                onClick={() => go(i, false)}
                aria-label={`Ver a foto ${i + 1} de ${n}`}
                aria-current={i === index ? "true" : undefined}
                className={`relative block h-14 w-20 overflow-hidden rounded-md transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${i === index ? "opacity-100 ring-2 ring-white" : "opacity-50 hover:opacity-90"}`}
              >
                <Image src={p.src} unoptimized={skipOptimizer(p.src)} alt="" fill sizes="80px" className="object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}
