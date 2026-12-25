import { sites } from "@qe/sites";
import { indexResponse, sitemapIndex } from "@/lib/sitemap";
import { originOf, requireSite } from "@/lib/site";

export function generateStaticParams() {
  return sites.map((s) => ({ site: s.slug }));
}

/** Índice dos sitemaps do host (§5.2). Sem domínio público no ambiente → índice vazio (guia ainda não abriu). */
export async function GET(_req: Request, ctx: RouteContext<"/[site]/sitemap-index.xml">) {
  const site = requireSite((await ctx.params).site);
  return indexResponse(site, originOf(site) ? await sitemapIndex(site.slug) : []);
}
