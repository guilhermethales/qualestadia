import { sites } from "@qe/sites";
import { sitemapResponse } from "@/lib/sitemap-route";

export function generateStaticParams() {
  return sites.map((s) => ({ site: s.slug }));
}

export async function GET(_req: Request, ctx: RouteContext<"/[site]/sitemap-hospedagens.xml">) {
  return sitemapResponse((await ctx.params).site, "hospedagens");
}
