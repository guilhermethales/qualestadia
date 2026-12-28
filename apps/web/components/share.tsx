"use client";

import { Check, Link2, MessageCircle, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { capture } from "./analytics";

type ShareMethod = "native" | "copy" | "whatsapp";

/** Endereço da página sem o `#…`; as datas escolhidas (`?entrada=&saida=`) vão junto. */
const pageUrl = () => window.location.href.split("#")[0]!;

/**
 * "Compartilhar" da ficha: o painel do sistema (`navigator.share`) onde existe; sem ele, um menu com
 * copiar o link e abrir o WhatsApp. É a página do guia que se compartilha, não um link de reserva
 * (regra 5).
 */
export function ShareButton({ title, propertyId, slug }: { title: string; propertyId: string; slug: string }) {
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const track = (method: ShareMethod) => capture("property_shared", { method, page_type: "property", page_slug: slug, property_id: propertyId });

  // Menu aberto: fecha com Esc ou clique fora.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenu(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url: pageUrl() });
        track("native");
        return;
      } catch (e) {
        // Desistiu no painel do sistema: nada a fazer. Outro erro (sem permissão): cai no menu.
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    setCopied(false);
    setMenu((m) => !m);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(pageUrl());
      setCopied(true);
      track("copy");
    } catch {
      // Sem acesso à área de transferência: o endereço continua na barra do navegador.
    }
  }

  const item = "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-ink hover:bg-accent-soft";
  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        onClick={share}
        aria-expanded={menu}
        className="flex items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2.5 text-sm font-medium text-ink hover:bg-accent-soft sm:py-2"
      >
        <Share2 aria-hidden className="size-4" strokeWidth={1.75} />
        <span className="max-sm:sr-only">Compartilhar</span>
      </button>
      {menu && (
        <div role="group" aria-label="Compartilhar esta hospedagem" className="absolute top-full right-0 z-30 mt-2 w-60 rounded-xl border border-line bg-paper p-1.5 shadow-[0_12px_40px_-12px_rgb(0_0_0/0.25)]">
          <button type="button" autoFocus onClick={copy} className={item}>
            {copied ? <Check aria-hidden className="size-4 text-accent" strokeWidth={2} /> : <Link2 aria-hidden className="size-4 text-accent" strokeWidth={1.75} />}
            {copied ? "Link copiado" : "Copiar o link"}
          </button>
          <a
            // O menu só existe no navegador, depois do clique: dá para ler o endereço com as datas.
            href={`https://wa.me/?text=${encodeURIComponent(`${title} ${pageUrl()}`)}`}
            target="_blank"
            rel="noopener"
            onClick={() => {
              track("whatsapp");
              setMenu(false);
            }}
            className={item}
          >
            <MessageCircle aria-hidden className="size-4 text-accent" strokeWidth={1.75} />
            Enviar pelo WhatsApp
          </a>
          <p className="sr-only" aria-live="polite">
            {copied ? "Link copiado" : ""}
          </p>
        </div>
      )}
    </div>
  );
}
