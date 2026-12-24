"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Menu do celular: um <details> (abre sem JavaScript). O cabeçalho não recarrega entre páginas, então
 * fecha sozinho quando a página muda.
 */
export function MobileMenu({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);
  return (
    <details
      ref={ref}
      className="group relative md:hidden"
      // Fecha também quando o link não muda o caminho (mesma página, só o #fragmento).
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a") && ref.current) ref.current.open = false;
      }}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-line bg-paper px-3 py-1.5 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-base leading-none">☰</span>
        Menu
      </summary>
      <div className="absolute right-0 z-50 mt-2 w-60 rounded-xl border border-line bg-paper p-2 shadow-lg">{children}</div>
    </details>
  );
}
