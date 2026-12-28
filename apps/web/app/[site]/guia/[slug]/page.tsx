import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { Answer, articleGraph, AuthorCard, Byline, FactSheet, LeadPhoto, SourceList } from "@/components/editorial";
import { QuestionList, Section, toQuestions } from "@/components/guide-home";
import { Itinerary } from "@/components/itinerary";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { RelatedPages } from "@/components/listing";
import { Mdx } from "@/components/mdx";
import { selectionComponents } from "@/components/selection-mdx";
import { StayPicksSection } from "@/components/stays";
import { WalkSurveyReport } from "@/components/survey";
import { getArticle, getArticles, getBundle, getGuideHome, getOpenSections, getToursIndex, getWalkSurvey, getMentionedStays, latest, publishedGuides } from "@/lib/data";
import { cityEntity } from "@/lib/entities";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";
import { surveyAnswer, surveyQuestions } from "@/lib/survey";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

export async function generateStaticParams() {
  const params = await Promise.all((await publishedGuides()).map(async (g) => (await getArticles(g.destination)).map((a) => ({ site: g.slug, slug: a.slug }))));
  return params.flat();
}

export async function generateMetadata(props: PageProps<"/[site]/guia/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const a = await getArticle(site.destination, slug);
  if (!a) return {};
  const { title, description, foto, updated } = a.frontmatter;
  return pageMetadata(site, { title, description, path: `/guia/${slug}`, photo: foto, updated });
}

export default async function ArticlePage(props: PageProps<"/[site]/guia/[slug]">) {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const [a, bundle, home] = await Promise.all([getArticle(site.destination, slug), getBundle(site.destination), getGuideHome(site.destination)]);
  if (!a) notFound();
  const fm = a.frontmatter;
  const path = `/guia/${slug}`;
  const [published, survey, tours, open] = await Promise.all([
    getMentionedStays(site.destination, a.body),
    fm.levantamento ? getWalkSurvey(site.destination, fm.levantamento.lugar) : null,
    fm.roteiro ? getToursIndex(site.destination) : [],
    getOpenSections(site.destination),
  ]);
  const city = bundle.config.name;
  const answer = survey ? surveyAnswer(survey, city, survey.place) : fm.resposta;
  const updated = latest(fm.updated, survey?.updated)!;
  const questions = [...(survey ? surveyQuestions(survey, city, survey.place) : []), ...toQuestions(fm.perguntas)];
  const { Hospedagem } = selectionComponents({ properties: [], published, bundle, attributes: bundle.attributes });
  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={fm.title} intro={answer ? undefined : fm.description}>
          <Breadcrumbs items={[{ href: "/", label: bundle.config.name }, ...(fm.opiniao && open.comparisons ? [{ href: "/comparacoes", label: "Comparações" }] : []), { label: fm.title }]} />
        </PageHeader>
        {answer ? <Answer text={answer} updated={updated} opinion={fm.opiniao} /> : <Byline updated={fm.updated} />}
        {fm.foto && <LeadPhoto photo={fm.foto} />}
      </div>
      <StayPicksSection dest={site.destination} spec={fm.hospedagens} />
      {fm.roteiro && <Itinerary days={fm.roteiro} tours={tours} city={city} />}
      {survey && <WalkSurveyReport survey={survey} place={survey.place} city={city} />}
      {fm.dados.length > 0 && <Section id="em-dados" title="Em dados"><FactSheet caption={fm.title} items={fm.dados} /></Section>}
      <Mdx source={a.body} components={{ Hospedagem }} />
      {questions.length > 0 && <Section id="perguntas" title={`Perguntas sobre ${bundle.config.name}`}><QuestionList items={questions} /></Section>}
      {fm.opiniao && <AuthorCard dest={site.destination} />}
      {fm.fontes.length > 0 && <SourceList items={fm.fontes} checked={fm.updated} />}
      <RelatedPages bundle={bundle} dest={site.destination} path={path} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": articleGraph(site, path, {
            title: fm.title, description: fm.description, updated, photo: fm.foto, sources: fm.fontes, questions, opinion: fm.opiniao,
            about: cityEntity(site, bundle.config.name, home?.frontmatter.mesmo_que),
          }),
        }}
      />
    </div>
  );
}
