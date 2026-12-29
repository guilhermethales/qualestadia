import { Fragment, type ReactNode } from "react";
import { prerender } from "react-dom/static";

/** Página inteira (com componentes assíncronos do servidor) em HTML, como o visitante recebe. */
export async function renderHtml(node: ReactNode): Promise<string> {
  const { prelude } = await prerender(<Fragment>{node}</Fragment>, {
    onError: (e) => {
      throw e;
    },
  });
  return (await new Response(prelude).text()).replace(/<!--.*?-->/g, "");
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#x27;": "'", "&lt;": "<", "&gt;": ">" };
const decode = (s: string) => s.replace(/&(?:amp|quot|lt|gt|#x27);/g, (m) => ENTITIES[m]!);

/** Só o que se lê: um trecho por linha, com o destino dos links e os rótulos de acessibilidade. Sem JSON-LD. */
export function visibleText(html: string): string {
  return decode(
    html
      .replace(/<(script|style|svg)\b[^]*?<\/\1>/g, "")
      .replace(/<link\b[^>]*>/g, "")
      .replace(/<a\b[^>]*?\bhref="([^"]*)"[^>]*>/g, "\n[$1] ")
      .replace(/<[^>]*?\b(?:aria-label|title|alt)="([^"]+)"[^>]*>/g, "\n($1)\n")
      // Marcação dentro da frase não a quebra em linhas.
      .replace(/<\/?(?:span|strong|em|b|time)\b[^>]*>/g, " ")
      .replace(/<[^>]+>/g, "\n"),
  )
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}
