import { sites } from "@qe/sites";
import { qeEnv } from "@/lib/env";
import { originOf, requireSite } from "@/lib/site";

export function generateStaticParams() {
  return sites.map((s) => ({ site: s.slug }));
}

/**
 * `/ir/` e as combinações de filtro (`f` ou `ate`, em qualquer ordem): infinitas para um robô, sem nada
 * que as listas com endereço próprio não tenham (ADR-0052). `/hospedagens` sem filtro continua liberada.
 */
const DISALLOWED = ["/ir/", "/hospedagens?f=", "/hospedagens?ate=", "/hospedagens?*&f=", "/hospedagens?*&ate="];

/** Produção com domínio: libera e aponta o sitemap. Qualquer outro caso: bloqueia (staging também tem senha). */
export async function GET(_req: Request, ctx: RouteContext<"/[site]/robots.txt">) {
  const site = requireSite((await ctx.params).site);
  const origin = originOf(site);
  const body =
    qeEnv() === "production" && origin
      ? `User-agent: *\n${DISALLOWED.map((path) => `Disallow: ${path}\n`).join("")}\nSitemap: ${origin}/sitemap.xml\n`
      : `User-agent: *\nDisallow: /\n`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
