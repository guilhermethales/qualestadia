"use client";

import Image from "next/image";
import { skipOptimizer } from "@/lib/images";
import { useRef, useState } from "react";

export interface GalleryPhoto {
  src: string;
  alt: string;
}

/** Quantas fotos o mosaico do computador mostra. */
const MOSAIC = 5;

/**
 * Fotos da ficha. No celular, uma linha que rola para o lado com todas; no computador, um mosaico, e o
 * botão abre as outras. As fotos fora da tela só carregam quando aparecem.
 */
export function PhotoGallery({ photos, name }: { photos: GalleryPhoto[]; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  if (photos.length === 0) return null;
  const mosaic = photos.length >= MOSAIC;

  function show() {
    setOpen(true);
    dialog.current?.showModal();
  }

  return (
    <div className="relative">
      <ul
        aria-label={`Fotos de ${name}`}
        className={`-mx-5 flex snap-x scroll-px-5 gap-2 overflow-x-auto px-5 md:mx-0 md:grid md:overflow-hidden md:rounded-xl md:px-0 ${mosaic ? "md:h-[420px] md:grid-cols-4 md:grid-rows-2" : "md:grid-cols-3"}`}
      >
        {photos.map((p, i) => (
          <li
            key={p.src}
            className={`relative aspect-[4/3] w-[85%] shrink-0 snap-start overflow-hidden rounded-xl bg-accent-soft md:w-auto md:rounded-none ${mosaic ? "md:aspect-auto" : "md:aspect-[3/2]"} ${mosaic && i === 0 ? "md:col-span-2 md:row-span-2" : ""} ${i >= (mosaic ? MOSAIC : 3) ? "md:hidden" : ""}`}
          >
            <Image src={p.src} unoptimized={skipOptimizer(p.src)} alt={p.alt} fill preload={i === 0} sizes={i === 0 ? "(min-width: 768px) 560px, 85vw" : "(min-width: 768px) 280px, 85vw"} className="object-cover" />
          </li>
        ))}
      </ul>
      <button type="button" onClick={show} className="absolute right-3 bottom-3 rounded-lg border border-line bg-paper px-3 py-2 text-sm font-medium text-ink">
        {photos.length === 1 ? "Ampliar a foto" : `Ver as ${photos.length} fotos`}
      </button>
      <dialog ref={dialog} aria-label={`Fotos de ${name}`} onClose={() => setOpen(false)} className="m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto overscroll-contain bg-surface p-0 text-ink">
        {open && (
          <div className="mx-auto max-w-3xl px-5 pb-10">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-4 bg-surface py-4">
              <p className="font-semibold">{name}</p>
              <button type="button" autoFocus onClick={() => dialog.current?.close()} className="shrink-0 rounded-lg border border-line bg-paper px-4 py-2 text-sm font-medium">Fechar</button>
            </div>
            <ul className="space-y-3">
              {photos.map((p) => (
                <li key={p.src} className="relative aspect-[4/3] overflow-hidden rounded-xl bg-accent-soft">
                  <Image src={p.src} unoptimized={skipOptimizer(p.src)} alt={p.alt} fill sizes="(min-width: 768px) 728px, 100vw" className="object-contain" />
                </li>
              ))}
            </ul>
          </div>
        )}
      </dialog>
    </div>
  );
}
