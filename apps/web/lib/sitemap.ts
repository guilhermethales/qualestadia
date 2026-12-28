import { cacheLife, cacheTag } from "next/cache";
import { getSite, guides, type Site } from "@qe/sites";
import {
  findBundle,
  getAnchorsIndex,
  getArrival,
  getSeason,
  getArticles,
  getComparisonsIndex,
  getGuideHome,
  getItinerariesIndex,
  getItineraryHub,
  getLanding,
  getNews,
  getPortalDestination,
  getRegionsIndex,
  getOpenSections,
  getSelectionsIndex,
  getToursIndex,
  latest,
  listProperties,
  publishedGuides,
} from "./data";
import { brasiliaDay, isRecentNews } from "./news";
import { absoluteUrl } from "./site";
import { isAttraction, isEvent, isTrail } from "./tours";

/**
 * Sitemaps por host (§5.2): `sitemap.xml` (rota `sitemap-index.xml`, reescrita pelo proxy) é o índice e aponta para `sitemap-paginas.xml`,
 * `sitemap-hospedagens.xml`, `sitemap-selecoes.xml` e `sitemap-noticias.xml` (o portal só tem páginas).
 *
 * Só entram páginas indexáveis que passaram nos portões (ADR-0019/0020): fichas reserváveis agora,
 * facetas, seleções, regiões e pontos-âncora com o mínimo de resultados. `lastmod` = última mudança
 * publicada que afeta o conteúdo visível (data da ficha; nas listas, a mais recente das fichas
 * listadas e, nas seleções e artigos, a do texto).
 */
export const SITEMAP_KINDS = ["paginas", "hospedagens", "selecoes", "noticias"] as const;
export type SitemapKind = (typeof SITEMAP_KINDS)[number];

export interface SitemapEntry {
  path: string;
  lastmod?: string;
  /** Notícia dos últimos 2 dias: leva as marcas do sitemap do Google Notícias. */
  news?: { title: string; date: string };
}

export async function sitemapEntries(siteSlug: string, kind: SitemapKind): Promise<SitemapEntry[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`sitemap:${siteSlug}`);
  const site = getSite(siteSlug) as Site;
  if (site.kind === "portal") {
    if (kind !== "paginas") return [];
    for (const g of guides) tagDest(g.destination); // um guia que entra no ar muda o sitemap do portal
    const live = await publishedGuides();
    const pages = await Promise.all(live.map(async (g) => ({ path: `/destinos/${g.destination}`, lastmod: (await getPortalDestination(g.destination))?.frontmatter.updated })));
    return [{ path: "/", lastmod: latest(...pages.map((p) => p.lastmod)) }, ...pages, { path: "/sobre" }];
  }
  const dest = site.destination;
  tagDest(dest);
  const bundle = await findBundle(dest);
  if (!bundle) return []; // guia fora do ar

  if (kind === "noticias") {
    cacheTag(`news:${dest}`);
    const today = brasiliaDay(new Date());
    return (await getNews(dest)).map((n) => ({ path: `/noticias/${n.slug}`, lastmod: n.updated, ...(isRecentNews(n.date, today) ? { news: { title: n.title, date: n.date } } : {}) }));
  }
  if (kind === "hospedagens") {
    const props = await listProperties(dest);
    return props.map((p) => ({ path: `/hospedagem/${p.slug}`, lastmod: p.updatedAt }));
  }
  if (kind === "selecoes") {
    const selections = await getSelectionsIndex(dest);
    return selections.filter((s) => s.indexable).map((s) => ({ path: `/selecoes/${s.slug}`, lastmod: s.lastmod }));
  }
  const [props, selections, articles, regions, anchors, landings, tours, comparisons, open, arrival, season, home, itineraries, itineraryHub, news] = await Promise.all([
    listProperties(dest),
    getSelectionsIndex(dest),
    getArticles(dest),
    getRegionsIndex(dest),
    getAnchorsIndex(dest),
    Promise.all(bundle.config.landings.map((l) => getLanding(dest, l.slug))),
    getToursIndex(dest),
    getComparisonsIndex(dest).then((cs) => cs.filter((c) => c.indexable)),
    getOpenSections(dest),
    getArrival(dest),
    getSeason(dest),
    getGuideHome(dest),
    getItinerariesIndex(dest),
    getItineraryHub(dest),
    getNews(dest),
  ]);
  const catalog = latest(...props.map((p) => p.updatedAt));
  return [
    { path: "/", lastmod: latest(home?.frontmatter.updated, catalog) },
    ...(open.stays
      ? [
          { path: "/hospedagens", lastmod: catalog },
          ...(open.ranking ? [{ path: "/ranking", lastmod: catalog }] : []),
          { path: "/selecoes", lastmod: latest(...selections.filter((s) => s.indexable).map((s) => s.lastmod)) },
        ]
      : []),
    { path: "/como-medimos" },
    { path: "/sobre" },
    ...landings.filter((l) => l?.indexable).map((l) => ({ path: `/hospedagens/${l!.landing.slug}`, lastmod: l!.lastmod })),
    ...regions.filter((r) => r.indexable).map((r) => ({ path: `/regioes/${r.slug}`, lastmod: r.lastmod })),
    ...anchors.filter((a) => a.indexable).map((a) => ({ path: `/perto-de/${a.slug}`, lastmod: a.lastmod })),
    ...(season ? [{ path: "/quando-ir", lastmod: season.frontmatter.updated }] : []),
    ...(arrival ? [{ path: "/como-chegar", lastmod: arrival.frontmatter.updated }] : []),
    ...(open.tours ? [{ path: "/o-que-fazer", lastmod: latest(...tours.map((t) => t.updated)) }] : []),
    ...tours.map((t) => ({ path: `/o-que-fazer/${t.slug}`, lastmod: t.updated })),
    ...(open.eventos ? [{ path: "/o-que-fazer/eventos", lastmod: latest(season?.frontmatter.updated, ...tours.filter(isEvent).map((t) => t.updated)) }] : []),
    ...(open.passeios ? [{ path: "/o-que-fazer/passeios", lastmod: latest(...tours.filter(isAttraction).map((t) => t.updated)) }] : []),
    ...(open.trilhas ? [{ path: "/o-que-fazer/trilhas", lastmod: latest(...tours.filter(isTrail).map((t) => t.updated)) }] : []),
    ...(open.roteiros ? [{ path: "/o-que-fazer/roteiros", lastmod: latest(itineraryHub?.frontmatter.updated, ...itineraries.map((i) => i.updated)) }] : []),
    ...itineraries.map((i) => ({ path: `/o-que-fazer/roteiros/${i.slug}`, lastmod: i.updated })),
    ...(open.news ? [{ path: "/noticias", lastmod: latest(...news.map((n) => n.updated)) }] : []),
    ...(open.comparisons ? [{ path: "/comparacoes", lastmod: latest(...comparisons.map((c) => c.lastmod), ...articles.filter((a) => a.opiniao).map((a) => a.lastmod)) }] : []),
    ...comparisons.map((c) => ({ path: `/comparacoes/${c.slug}`, lastmod: c.lastmod })),
    ...articles.map((a) => ({ path: `/guia/${a.slug}`, lastmod: a.lastmod })),
  ];
}

/** Sitemaps do índice: os que têm alguma página, com a data mais recente de cada um. */
export async function sitemapIndex(siteSlug: string): Promise<{ kind: SitemapKind; lastmod?: string }[]> {
  const all = await Promise.all(SITEMAP_KINDS.map(async (kind) => ({ kind, entries: await sitemapEntries(siteSlug, kind) })));
  return all.filter((s) => s.entries.length > 0).map((s) => ({ kind: s.kind, lastmod: latest(...s.entries.map((e) => e.lastmod)) }));
}

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const xmlResponse = (body: string) => new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });

export function urlsetResponse(site: Site, entries: SitemapEntry[]): Response {
  const newsTags = (n: NonNullable<SitemapEntry["news"]>) =>
    `<news:news><news:publication><news:name>${xmlEscape(site.name)}</news:name><news:language>pt</news:language></news:publication><news:publication_date>${n.date}</news:publication_date><news:title>${xmlEscape(n.title)}</news:title></news:news>`;
  const urls = entries.map((p) => `  <url><loc>${xmlEscape(absoluteUrl(site, p.path))}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ""}${p.news ? newsTags(p.news) : ""}</url>`);
  const newsNs = entries.some((p) => p.news) ? ` xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"` : "";
  return xmlResponse(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${newsNs}>\n${urls.join("\n")}\n</urlset>\n`);
}

export function indexResponse(site: Site, items: { kind: SitemapKind; lastmod?: string }[]): Response {
  const maps = items.map(
    (s) => `  <sitemap><loc>${xmlEscape(absoluteUrl(site, `/sitemap-${s.kind}.xml`))}</loc>${s.lastmod ? `<lastmod>${s.lastmod}</lastmod>` : ""}</sitemap>`,
  );
  return xmlResponse(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${maps.join("\n")}\n</sitemapindex>\n`);
}

function tagDest(dest: string) {
  cacheTag(`destination:${dest}`);
}
