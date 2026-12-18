import { sites } from "@qe/sites";
import { qeEnv } from "@/lib/env";
import { originOf, requireSite } from "@/lib/site";

export function generateStaticParams() {
  return sites.map((s) => ({ site: s.slug }));
}

/** Produção com domínio: libera e aponta o sitemap. Qualquer outro caso: bloqueia (staging também tem senha). */
export async function GET(_req: Request, ctx: RouteContext<"/[site]/robots.txt">) {
  const site = requireSite((await ctx.params).site);
  const origin = originOf(site);
  // Não bloqueamos /hospedagens?f= : o noindex precisa ser lido (ADR-0020). Só /ir/ fica fora.
  const body =
    qeEnv() === "production" && origin
      ? `User-agent: *\nDisallow: /ir/\n\nSitemap: ${origin}/sitemap.xml\n`
      : `User-agent: *\nDisallow: /\n`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
