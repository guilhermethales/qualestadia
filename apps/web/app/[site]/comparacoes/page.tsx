import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { ComparisonCards, OpinionCards } from "@/components/comparison";
import { QuestionList, Section } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { StayPicksSection } from "@/components/stays";
import { comparisonsDescription, comparisonsTitle } from "@/lib/comparison";
import { getBundle, getComparisonsIndex, getOpenSections, getOpinions } from "@/lib/data";
import { pageMetadata } from "@/lib/metadata";
import { absoluteUrl, requireGuide } from "@/lib/site";

export const ensureStatic = "navigation";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [{ config }, open, all] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination), getComparisonsIndex(site.destination)]);
  const items = all.filter((c) => c.indexable);
  return pageMetadata(site, {
    title: comparisonsTitle(items.length, config.name),
    description: comparisonsDescription(items.map((c) => c.label), config.name),
    path: "/comparacoes",
    indexable: open.comparisons,
  });
}

export default async function ComparisonsIndex() {
  const site = requireGuide(await siteParam());
  const [{ config, hasStays }, all, opinions] = await Promise.all([getBundle(site.destination), getComparisonsIndex(site.destination), getOpinions(site.destination)]);
  const items = all.filter((c) => c.indexable);
  if (items.length + opinions.length === 0) notFound();
  const title = comparisonsTitle(items.length, config.name);
  const pages = [...items.map((c) => ({ path: `/comparacoes/${c.slug}`, title: c.title, answer: c.answer })), ...opinions.map((a) => ({ path: `/guia/${a.slug}`, title: a.title, answer: a.resposta! }))];
  const questions = pages.map((p) => ({ question: p.title, answer: p.answer }));
  return (
    <div className="space-y-12">
      <PageHeader title={title} intro={`Para cada dúvida, a resposta direta, ${items.length > 0 ? `a tabela com os dois lados${hasStays ? ", os números das hospedagens" : ""} e para quem cada opção serve` : "com as fontes"}${opinions.length > 0 ? ". São artigos de opinião do guia, com os fatos ligados às fontes" : ""}.`}>
        <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Comparações" }]} />
      </PageHeader>
      {items.length > 0 && (opinions.length > 0 ? <Section id="onde-ficar" title={"As opções lado a lado"}><ComparisonCards items={items} /></Section> : <ComparisonCards items={items} />)}
      {opinions.length > 0 && <Section id="opinioes" title={`O que vale a pena em ${config.name}`}><OpinionCards items={opinions} /></Section>}
      <StayPicksSection dest={site.destination} />
      <Section id="respostas" title="Respostas rápidas"><QuestionList items={questions} /></Section>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: title,
          url: absoluteUrl(site, "/comparacoes"),
          inLanguage: "pt-BR",
          about: { "@type": "Place", name: config.name },
          mainEntity: { "@type": "ItemList", itemListElement: pages.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, p.path), name: p.title })) },
        }}
      />
    </div>
  );
}
