import { sites } from "@qe/sites";
import { sitemapPaths } from "@/lib/sitemap";
import { absoluteUrl, originOf, requireSite } from "@/lib/site";

export function generateStaticParams() {
  return sites.map((s) => ({ site: s.slug }));
}

export async function GET(_req: Request, ctx: RouteContext<"/[site]/sitemap.xml">) {
  const site = requireSite((await ctx.params).site);
  // Sem domínio público no ambiente → sitemap vazio (guia ainda não abriu).
  const paths = originOf(site) ? await sitemapPaths(site.slug) : [];
  const body =
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    paths
      .map((p) => `  <url><loc>${absoluteUrl(site, p.path)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ""}</url>`)
      .join("\n") +
    `\n</urlset>\n`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
