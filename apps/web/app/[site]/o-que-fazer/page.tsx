import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { QuestionList, Section } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { RelatedPages } from "@/components/listing";
import { TourCards, TourTable } from "@/components/tour";
import { getBundle, getOpenSections, getToursIndex, latest } from "@/lib/data";
import { formatDate, plural } from "@/lib/format";
import { absoluteUrl, requireGuide } from "@/lib/site";
import { tourQuestions } from "@/lib/tours";

export const ensureStatic = "navigation";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [{ config }, open] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination)]);
  return {
    title: `O que fazer em ${config.name}: principais passeios`,
    description: `Os principais passeios em ${config.name}, com tempo de visita, horário, como chegar, o que fazer com chuva e as fontes de cada informação.`,
    alternates: { canonical: "/o-que-fazer" },
    ...(open.tours ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function ToursIndex() {
  const site = requireGuide(await siteParam());
  const [bundle, tours] = await Promise.all([getBundle(site.destination), getToursIndex(site.destination)]);
  if (tours.length === 0) notFound();
  const { config } = bundle;
  const main = tours.filter((t) => t.tipo !== "trilha");
  const trails = tours.filter((t) => t.tipo === "trilha");
  const questions = tourQuestions(tours, config.name);
  const updated = latest(...tours.map((t) => t.updated))!;
  const title = `O que fazer em ${config.name}`;
  return (
    <div className="space-y-12">
      <div className="space-y-4">
        <PageHeader title={title} intro={`${plural(tours.length, "passeio conferido", "passeios conferidos")} em mais de uma fonte, com o tempo que cada um pede e o que confirmar antes de sair.`}>
          <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "O que fazer" }]} />
        </PageHeader>
        <p className="text-sm text-muted">Atualizado em <time dateTime={updated}>{formatDate(updated)}</time>.</p>
      </div>
      {main.length > 0 && <Section id="passeios" title={`Principais passeios em ${config.name}`}><TourCards items={main} /></Section>}
      <Section id="comparar" title="Compare os passeios" intro="Para montar o roteiro: quanto tempo reservar, como ir e o que funciona com chuva.">
        <TourTable items={tours} caption={`Passeios em ${config.name} comparados`} />
      </Section>
      {trails.length > 0 && (
        <Section id="trilhas" title={`Trilhas em ${config.name}`} intro="Distância e dificuldade vêm da fonte citada em cada página. Confirme a situação do acesso antes de ir."><TourCards items={trails} /></Section>
      )}
      <Section id="perguntas" title={`Perguntas sobre o que fazer em ${config.name}`}><QuestionList items={questions} /></Section>
      <RelatedPages bundle={bundle} dest={site.destination} path="/o-que-fazer" />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "CollectionPage",
              name: title,
              url: absoluteUrl(site, "/o-que-fazer"),
              inLanguage: "pt-BR",
              dateModified: updated,
              about: { "@type": "TouristDestination", name: config.name },
              mainEntity: { "@type": "ItemList", name: `Principais passeios em ${config.name}`, numberOfItems: tours.length, itemListElement: tours.map((t, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/o-que-fazer/${t.slug}`), name: t.nome })) },
            },
            { "@type": "FAQPage", mainEntity: questions.map((q) => ({ "@type": "Question", name: q.question, acceptedAnswer: { "@type": "Answer", text: q.answer } })) },
          ],
        }}
      />
    </div>
  );
}
