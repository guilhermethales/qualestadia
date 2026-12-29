"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { skipOptimizer } from "@/lib/images";
import { useRef, useState } from "react";

export interface GalleryPhoto {
  src: string;
  alt: string;
  /** "Foto: Booking.com": mostrado embaixo da foto no visualizador. */
  credit?: string;
}

/** Quantas fotos o mosaico do computador mostra. */
const MOSAIC = 5;

/** O visualizador só baixa quando a pessoa abre uma foto (ou chega perto do botão). */
const loadViewer = () => import("./photo-viewer");
const PhotoViewer = dynamic(loadViewer, { ssr: false });

/**
 * Fotos da ficha. No celular, uma linha que rola para o lado com todas; no computador, um mosaico.
 * Cada foto abre o visualizador nela; o botão abre na primeira. Ao abrir, a página ganha `#fotos` no
 * histórico, para o "voltar" do celular fechar o visualizador em vez de sair da ficha.
 */
export function PhotoGallery({ photos, name }: { photos: GalleryPhoto[]; name: string }) {
  const [start, setStart] = useState<number | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const pushed = useRef(false);
  if (photos.length === 0) return null;
  const mosaic = photos.length >= MOSAIC;
  const n = photos.length;

  function open(i: number, from: HTMLElement) {
    trigger.current = from;
    if (window.location.hash !== "#fotos") {
      window.history.pushState(window.history.state, "", "#fotos");
      pushed.current = true;
    }
    setStart(i);
  }

  function close(fromHistory: boolean) {
    setStart(null);
    if (pushed.current) {
      pushed.current = false;
      if (!fromHistory && window.location.hash === "#fotos") window.history.back();
    }
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div className="relative" onPointerEnter={loadViewer} onFocus={loadViewer}>
      <ul
        aria-label={`Fotos de ${name}`}
        className={`-mx-5 flex snap-x scroll-px-5 gap-2 overflow-x-auto px-5 md:mx-0 md:grid md:overflow-hidden md:rounded-xl md:px-0 ${mosaic ? "md:h-[420px] md:grid-cols-4 md:grid-rows-2" : "md:grid-cols-3"}`}
      >
        {photos.map((p, i) => (
          <li
            key={p.src}
            className={`relative aspect-[4/3] w-[85%] shrink-0 snap-start overflow-hidden rounded-xl bg-accent-soft md:w-auto md:rounded-none ${mosaic ? "md:aspect-auto" : "md:aspect-[3/2]"} ${mosaic && i === 0 ? "md:col-span-2 md:row-span-2" : ""} ${i >= (mosaic ? MOSAIC : 3) ? "md:hidden" : ""}`}
          >
            <button
              type="button"
              aria-label={`Ampliar a foto ${i + 1} de ${n}`}
              aria-haspopup="dialog"
              onClick={(e) => open(i, e.currentTarget)}
              className="group absolute inset-0 block size-full focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-accent"
            >
              <Image
                src={p.src}
                unoptimized={skipOptimizer(p.src)}
                alt={p.alt}
                fill
                preload={i === 0}
                sizes={i === 0 ? "(min-width: 768px) 560px, 85vw" : "(min-width: 768px) 280px, 85vw"}
                className="object-cover transition-[filter] md:group-hover:brightness-90"
              />
            </button>
            {n > 1 && i === 0 && (
              <span aria-hidden className="pointer-events-none absolute bottom-3 left-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white tabular-nums md:hidden">
                1/{n}
              </span>
            )}
          </li>
        ))}
      </ul>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={(e) => open(0, e.currentTarget)}
        className="absolute right-3 bottom-3 rounded-lg border border-line bg-paper px-3 py-2 text-sm font-medium text-ink"
      >
        {n === 1 ? "Ampliar a foto" : `Ver as ${n} fotos`}
      </button>
      {start !== null && <PhotoViewer photos={photos} name={name} start={start} onClose={close} />}
    </div>
  );
}
