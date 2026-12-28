import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { NewsCards } from "@/components/news";
import { StayPicksSection } from "@/components/stays";
import { getBundle, getNews, getOpenSections } from "@/lib/data";
import { pageMetadata } from "@/lib/metadata";
import { absoluteUrl, requireGuide } from "@/lib/site";

export const ensureStatic = "navigation";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [{ config }, open] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination)]);
  return pageMetadata(site, {
    title: `Notícias de ${config.name} para quem vai viajar`,
    description: `O que mudou em ${config.name} e interessa a quem vai viajar: eventos, inscrições, transporte e atrações, com as fontes de cada notícia.`,
    path: "/noticias",
    indexable: open.news,
  });
}

export default async function NewsIndex() {
  const site = requireGuide(await siteParam());
  const [{ config }, items] = await Promise.all([getBundle(site.destination), getNews(site.destination)]);
  if (items.length === 0) notFound();
  return (
    <div className="space-y-12">
      <PageHeader title={`Notícias de ${config.name}`} intro="O que mudou na cidade e interessa a quem vai viajar, sempre com as fontes.">
        <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Notícias" }]} />
      </PageHeader>
      <NewsCards items={items} />
      <StayPicksSection dest={site.destination} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: `Notícias de ${config.name}`,
          url: absoluteUrl(site, "/noticias"),
          inLanguage: "pt-BR",
          about: { "@type": "Place", name: config.name },
          mainEntity: { "@type": "ItemList", itemListElement: items.map((n, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/noticias/${n.slug}`), name: n.title })) },
        }}
      />
    </div>
  );
}
