import { notFound } from "next/navigation";
import { sitemapEntries, urlsetResponse, type SitemapKind } from "./sitemap";
import { originOf, requireSite } from "./site";

/**
 * Um dos sitemaps do índice. Sem domínio público no ambiente → 404 (o índice fica vazio). Sem
 * página (ex.: hospedagens no portal) → lista vazia: o índice não aponta para ele, mas um endereço
 * que já apontou continua respondendo XML válido.
 */
export async function sitemapResponse(siteSlug: string, kind: SitemapKind): Promise<Response> {
  const site = requireSite(siteSlug);
  if (!originOf(site)) notFound();
  return urlsetResponse(site, await sitemapEntries(site.slug, kind));
}
