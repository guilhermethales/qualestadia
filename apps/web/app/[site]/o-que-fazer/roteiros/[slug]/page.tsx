import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { listItineraries } from "@qe/content";
import { Track } from "@/components/analytics";
import { Answer, articleGraph, LeadPhoto, SourceList } from "@/components/editorial";
import { QuestionList, Section, toQuestions } from "@/components/guide-home";
import { Itinerary, ItineraryCards } from "@/components/itinerary";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { RelatedPages } from "@/components/listing";
import { Mdx } from "@/components/mdx";
import { PropertyMap } from "@/components/property-map";
import { StayPicksSection } from "@/components/stays";
import { getBundle, getGuideHome, getItinerariesIndex, getItinerary, getItineraryHub, getToursIndex, publishedGuides } from "@/lib/data";
import { cityEntity } from "@/lib/entities";
import { daysLabel, itinerarySpots, tripEntity } from "@/lib/itinerary";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

export async function generateStaticParams() {
  return (await publishedGuides()).flatMap((g) => listItineraries(g.destination).map((i) => ({ site: g.slug, slug: i.slug })));
}

export async function generateMetadata(props: PageProps<"/[site]/o-que-fazer/roteiros/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const it = await getItinerary(site.destination, slug);
  if (!it) return {};
  const { title, description, foto, updated } = it.frontmatter;
  return pageMetadata(site, { title, description, path: `/o-que-fazer/roteiros/${slug}`, photo: foto, updated });
}

export default async function ItineraryPage(props: PageProps<"/[site]/o-que-fazer/roteiros/[slug]">) {
  const site = requireGuide(await siteParam());
  const dest = site.destination;
  const { slug } = await props.params;
  const [it, items, hub, bundle, tours, home] = await Promise.all([getItinerary(dest, slug), getItinerariesIndex(dest), getItineraryHub(dest), getBundle(dest), getToursIndex(dest), getGuideHome(dest)]);
  if (!it) notFound();
  const { config } = bundle;
  const fm = it.frontmatter;
  const path = `/o-que-fazer/roteiros/${slug}`;
  const label = `Roteiro de ${daysLabel(fm.dias)}`;
  const spots = itinerarySpots(fm.roteiro, tours, bundle.places);
  const others = items.filter((i) => i.slug !== slug);
  const questions = toQuestions(fm.perguntas);
  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={fm.title}>
          <Breadcrumbs items={[{ href: "/", label: config.name }, { href: "/o-que-fazer", label: "O que fazer" }, ...(hub ? [{ href: "/o-que-fazer/roteiros", label: "Roteiros" }] : []), { label }]} />
        </PageHeader>
        <Answer text={fm.resposta} updated={fm.updated}><p className="text-base"><strong>Para quem:</strong> {fm.para_quem}</p></Answer>
        {fm.foto && <LeadPhoto photo={fm.foto} />}
      </div>
      <StayPicksSection dest={site.destination} spec={fm.hospedagens} />
      <Itinerary days={fm.roteiro} tours={tours} city={config.name} />
      {spots.length > 1 && (
        <Section id="mapa" title="O roteiro no mapa" intro="Só os passeios com um ponto exato aparecem aqui.">
          <PropertyMap points={[]} anchors={spots} label={`Mapa: ${label} em ${config.name}`} />
        </Section>
      )}
      {it.body.trim() && <Mdx source={it.body} />}
      {questions.length > 0 && <Section id="perguntas" title={`Perguntas sobre ${daysLabel(fm.dias)} em ${config.name}`}><QuestionList items={questions} /></Section>}
      {others.length > 0 && <Section id="outros" title="Tem mais ou menos tempo?"><ItineraryCards items={others} /></Section>}
      <SourceList items={fm.fontes} checked={fm.conferido_em} />
      <RelatedPages bundle={bundle} dest={dest} path={path} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            tripEntity(site, path, fm, tours),
            ...articleGraph(site, path, {
              title: fm.title, description: fm.description, updated: fm.updated, photo: fm.foto, sources: fm.fontes, questions,
              about: cityEntity(site, config.name, home?.frontmatter.mesmo_que),
            }),
          ],
        }}
      />
      <Track event="itinerary_viewed" props={{ page_type: "itinerary", page_slug: slug }} />
    </div>
  );
}
