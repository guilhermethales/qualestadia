import { cacheLife, cacheTag } from "next/cache";
import { getSite, guides, type Site } from "@qe/sites";
import { findBundle, getArticles, getLanding, getSelectionsIndex, listProperties, publishedGuides } from "./data";

/** Só entram páginas indexáveis que passaram nos portões (ADR-0019/0020). */
export async function sitemapPaths(siteSlug: string): Promise<{ path: string; lastmod?: string }[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`sitemap:${siteSlug}`);
  const site = getSite(siteSlug) as Site;
  if (site.kind === "portal") {
    for (const g of guides) tagDest(g.destination); // um guia que entra no ar muda o sitemap do portal
    return [{ path: "/" }, ...(await publishedGuides()).map((g) => ({ path: `/destinos/${g.destination}` }))];
  }
  const dest = site.destination;
  tagDest(dest);
  const [bundle, props, selections, articles] = await Promise.all([
    findBundle(dest),
    listProperties(dest),
    getSelectionsIndex(dest),
    getArticles(dest),
  ]);
  if (!bundle) return []; // guia sem versão publicada: fora do ar
  const landings = await Promise.all(bundle.config.landings.map((l) => getLanding(dest, l.slug)));
  return [
    { path: "/" },
    { path: "/hospedagens" },
    { path: "/selecoes" },
    { path: "/como-medimos" },
    ...landings.filter((l) => l?.indexable).map((l) => ({ path: `/hospedagens/${l!.landing.slug}` })),
    ...bundle.regions.map((r) => ({ path: `/regioes/${r.slug}` })),
    ...bundle.places.filter((p) => p.isAnchor).map((p) => ({ path: `/perto-de/${p.slug}` })),
    ...props.map((p) => ({ path: `/hospedagem/${p.slug}`, lastmod: p.updatedAt })),
    ...selections.filter((s) => s.indexable).map((s) => ({ path: `/selecoes/${s.slug}` })),
    ...articles.map((a) => ({ path: `/guia/${a.slug}`, lastmod: a.updated })),
  ];
}

function tagDest(dest: string) {
  cacheTag(`destination:${dest}`);
}
