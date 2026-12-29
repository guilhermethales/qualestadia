"use client";

import { Check, Link2, MessageCircle, Share2 } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { capture } from "../analytics";

const pageUrl = () => window.location.href.split(/[?#]/)[0]!;
const noop = () => () => {};

/** WhatsApp em um toque e, ao lado, o painel do sistema (ou copiar o link, onde ele não existe). */
export function ShareTrip({ text, slug, sticky = false }: { text: string; slug: string; sticky?: boolean }) {
  const [copied, setCopied] = useState(false);
  // No servidor não dá para saber: começa como "copiar".
  const native = useSyncExternalStore(noop, () => typeof navigator.share === "function", () => false);
  const track = (method: "whatsapp" | "native" | "copy") => capture("quiz_trip_shared", { method, page_type: "quiz_trip", page_slug: slug });

  async function other() {
    if (native) {
      try {
        await navigator.share({ title: document.title, text, url: pageUrl() });
        track("native");
        return;
      } catch (e) {
        // Desistiu no painel do sistema: nada a fazer. Outro erro: copia o link.
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(pageUrl());
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
      track("copy");
    } catch {
      // Sem acesso à área de transferência: o endereço continua na barra do navegador.
    }
  }

  const Icon = copied ? Check : native ? Share2 : Link2;
  return (
    <div className={sticky ? "fixed inset-x-0 bottom-0 z-30 flex gap-3 border-t border-line bg-paper px-4 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] md:hidden" : "flex flex-wrap gap-3"}>
      <button
        type="button"
        onClick={() => {
          track("whatsapp");
          window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${pageUrl()}`)}`, "_blank", "noopener");
        }}
        className="flex flex-1 items-center justify-center gap-2 rounded-full bg-emerald-700 px-5 py-3.5 font-semibold whitespace-nowrap text-white active:scale-[0.98] sm:flex-none"
      >
        <MessageCircle aria-hidden className="size-5" /> Mandar no WhatsApp
      </button>
      <button type="button" onClick={other} className={`flex items-center justify-center gap-2 rounded-full px-5 py-3.5 font-semibold ${sticky ? "border border-line text-ink" : "bg-white/95 text-ink"}`}>
        <Icon aria-hidden className="size-5" />
        <span aria-live="polite">{copied ? "Copiado" : native ? "Outros" : "Copiar link"}</span>
      </button>
    </div>
  );
}
