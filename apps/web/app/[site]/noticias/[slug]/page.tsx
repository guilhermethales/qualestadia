import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { LeadPhoto, SourceList } from "@/components/editorial";
import { Section } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { Mdx } from "@/components/mdx";
import { NewsBody, NewsByline, NewsCards, newsGraph } from "@/components/news";
import { StayPicksSection } from "@/components/stays";
import { getBundle, getGuideHome, getNews, publishedGuides, staysParams } from "@/lib/data";
import { cityEntity } from "@/lib/entities";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
export const instant = false;

/** As notícias do dia nascem depois do build: a página delas sai no primeiro acesso. */
export async function generateStaticParams() {
  const params = await Promise.all((await publishedGuides()).map(async (g) => (await getNews(g.destination)).map((n) => ({ site: g.slug, slug: n.slug }))));
  return staysParams(params.flat(), "slug");
}

export async function generateMetadata(props: PageProps<"/[site]/noticias/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const n = (await getNews(site.destination)).find((x) => x.slug === slug);
  if (!n) return {};
  const meta = pageMetadata(site, { title: n.title, description: n.description, path: `/noticias/${slug}`, photo: n.photo, updated: n.updated });
  return { ...meta, openGraph: { ...meta.openGraph, type: "article", publishedTime: n.date, modifiedTime: n.updated } };
}

export default async function NewsPage(props: PageProps<"/[site]/noticias/[slug]">) {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const [{ config }, all, home] = await Promise.all([getBundle(site.destination), getNews(site.destination), getGuideHome(site.destination)]);
  const n = all.find((x) => x.slug === slug);
  if (!n) notFound();
  const others = all.filter((x) => x.slug !== slug).slice(0, 3);
  return (
    <div className="space-y-12">
      <article className="space-y-8">
        <div className="space-y-6">
          <PageHeader title={n.title}>
            <Breadcrumbs items={[{ href: "/", label: config.name }, { href: "/noticias", label: "Notícias" }, { label: n.title }]} />
          </PageHeader>
          <div className="max-w-3xl space-y-3 text-lg">
            <p>{n.lead}</p>
            <NewsByline date={n.date} updated={n.updated} />
          </div>
          {n.photo && <LeadPhoto photo={n.photo} />}
        </div>
        {"mdx" in n.body ? <Mdx source={n.body.mdx} /> : <NewsBody sections={n.body.sections} />}
        <SourceList items={n.sources} checked={n.updated} />
        <p className="max-w-3xl text-sm text-muted">
          As notícias são escritas com apoio de inteligência artificial e conferidas com as fontes acima. <Link href="/sobre#noticias" className="underline">Como fazemos</Link>.
        </p>
      </article>
      <StayPicksSection dest={site.destination} />
      {others.length > 0 && <Section id="outras-noticias" title={`Outras notícias de ${config.name}`}><NewsCards items={others} /></Section>}
      <JsonLd data={{ "@context": "https://schema.org", "@graph": newsGraph(site, n, cityEntity(site, config.name, home?.frontmatter.mesmo_que)) }} />
    </div>
  );
}
