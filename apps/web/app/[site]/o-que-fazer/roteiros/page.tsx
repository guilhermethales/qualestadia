import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { Track } from "@/components/analytics";
import { Answer, articleGraph, LeadPhoto, SourceList } from "@/components/editorial";
import { QuestionList, Section, toQuestions } from "@/components/guide-home";
import { ItineraryCards, ItineraryTable } from "@/components/itinerary";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { StayPicksSection } from "@/components/stays";
import { SectionArticles, TourMenu } from "@/components/tour-sections";
import { RelatedPages } from "@/components/listing";
import { Mdx } from "@/components/mdx";
import { getBundle, getGuideHome, getItinerariesIndex, getItineraryHub, getOpenSections, latest } from "@/lib/data";
import { cityEntity } from "@/lib/entities";
import { daysLabel } from "@/lib/itinerary";
import { pageMetadata } from "@/lib/metadata";
import { absoluteUrl, requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";

const PATH = "/o-que-fazer/roteiros";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [doc, open] = await Promise.all([getItineraryHub(site.destination), getOpenSections(site.destination)]);
  if (!doc) return {};
  const { title, description, foto, updated } = doc.frontmatter;
  return pageMetadata(site, { title, description, path: PATH, photo: foto, updated, indexable: open.roteiros });
}

export default async function ItinerariesIndex() {
  const site = requireGuide(await siteParam());
  const dest = site.destination;
  const [doc, items, bundle, home] = await Promise.all([getItineraryHub(dest), getItinerariesIndex(dest), getBundle(dest), getGuideHome(dest)]);
  if (!doc) notFound();
  const { config } = bundle;
  const fm = doc.frontmatter;
  const updated = latest(fm.updated, ...items.map((i) => i.updated))!;
  const questions = toQuestions(fm.perguntas);
  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={fm.title}>
          <Breadcrumbs items={[{ href: "/", label: config.name }, { href: "/o-que-fazer", label: "O que fazer" }, { label: "Roteiros" }]} />
        </PageHeader>
        <TourMenu dest={dest} current="roteiros" />
        <Answer text={fm.resposta} updated={fm.updated} />
        {fm.foto && <LeadPhoto photo={fm.foto} />}
      </div>
      <StayPicksSection dest={site.destination} spec={fm.hospedagens} />
      <Section id="duracoes" title={`O que cabe em cada viagem a ${config.name}`}><ItineraryTable items={items} city={config.name} /></Section>
      <Section id="roteiros" title={`Roteiros em ${config.name}`} intro="Cada um traz o plano por período, os deslocamentos e o que fazer se o dia não sair como planejado."><ItineraryCards items={items} /></Section>
      {doc.body.trim() && <Mdx source={doc.body} />}
      {questions.length > 0 && <Section id="perguntas" title={`Perguntas sobre quantos dias ficar em ${config.name}`}><QuestionList items={questions} /></Section>}
      <SectionArticles dest={dest} section="roteiros" city={config.name} />
      <SourceList items={fm.fontes} checked={fm.conferido_em} />
      <RelatedPages bundle={bundle} dest={dest} path={PATH} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            { "@type": "ItemList", name: `Roteiros em ${config.name}`, numberOfItems: items.length, itemListElement: items.map((i, n) => ({ "@type": "ListItem", position: n + 1, url: absoluteUrl(site, `${PATH}/${i.slug}`), name: `Roteiro de ${daysLabel(i.dias)}` })) },
            ...articleGraph(site, PATH, {
              title: fm.title, description: fm.description, updated, photo: fm.foto, sources: fm.fontes, questions,
              about: cityEntity(site, config.name, home?.frontmatter.mesmo_que),
            }),
          ],
        }}
      />
      <Track event="itineraries_viewed" props={{ page_type: "itineraries" }} />
    </div>
  );
}
