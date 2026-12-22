import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { ComparisonCards } from "@/components/comparison";
import { QuestionList, Section } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { getBundle, getComparisonsIndex, getOpenSections } from "@/lib/data";
import { absoluteUrl, requireGuide } from "@/lib/site";

export const ensureStatic = "navigation";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [{ config, hasStays }, open] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination)]);
  return {
    title: `Comparações: onde ficar em ${config.name}`,
    description: `Dúvidas comuns de quem vai se hospedar em ${config.name}, com os dois lados comparados: ${hasStays ? "caminhada, estrutura e " : ""}para quem cada um serve.`,
    alternates: { canonical: "/comparacoes" },
    ...(open.comparisons ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function ComparisonsIndex() {
  const site = requireGuide(await siteParam());
  const [{ config, hasStays }, all] = await Promise.all([getBundle(site.destination), getComparisonsIndex(site.destination)]);
  const items = all.filter((c) => c.indexable);
  if (items.length === 0) notFound();
  const questions = items.map((c) => ({ question: c.title, answer: c.answer }));
  return (
    <div className="space-y-12">
      <PageHeader title={`Comparações em ${config.name}`} intro={`Duas opções lado a lado, com a resposta direta${hasStays ? " e os números das hospedagens de cada uma" : " e para quem cada uma serve"}.`}>
        <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Comparações" }]} />
      </PageHeader>
      <ComparisonCards items={items} />
      <Section id="respostas" title="Respostas rápidas"><QuestionList items={questions} /></Section>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: `Comparações em ${config.name}`,
          url: absoluteUrl(site, "/comparacoes"),
          inLanguage: "pt-BR",
          about: { "@type": "Place", name: config.name },
          mainEntity: { "@type": "ItemList", itemListElement: items.map((c, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/comparacoes/${c.slug}`), name: c.title })) },
        }}
      />
    </div>
  );
}
