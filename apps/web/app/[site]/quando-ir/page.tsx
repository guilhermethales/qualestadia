import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { mainAnchor } from "@qe/domain";
import { Track } from "@/components/analytics";
import { Answer, articleGraph, LeadPhoto, SourceList } from "@/components/editorial";
import { QuestionList, Section } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { RelatedPages } from "@/components/listing";
import { Mdx } from "@/components/mdx";
import { BestFor, EventTable, MonthCards, MonthTable, YearChart } from "@/components/season";
import { getBundle, getSeason } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { seasonQuestions } from "@/lib/season";
import { requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";

const PATH = "/quando-ir";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const doc = await getSeason(site.destination);
  if (!doc) return {};
  const { title, description, foto } = doc.frontmatter;
  return {
    title,
    description,
    alternates: { canonical: PATH },
    ...(foto ? { openGraph: { images: [{ url: foto.arquivo, alt: foto.alt }] } } : {}),
  };
}

export default async function SeasonPage() {
  const site = requireGuide(await siteParam());
  const dest = site.destination;
  const [doc, bundle] = await Promise.all([getSeason(dest), getBundle(dest)]);
  if (!doc) notFound();
  const { config, places } = bundle;
  const fm = doc.frontmatter;
  const anchor = places.find((p) => p.slug === mainAnchor(config));
  const questions = [...fm.perguntas.map((q) => ({ question: q.pergunta, answer: q.resposta })), ...seasonQuestions(fm.meses, config.name)];

  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={fm.title}>
          <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Quando ir" }]} />
        </PageHeader>
        <Answer text={fm.resposta} updated={fm.updated} />
        {fm.foto && <LeadPhoto photo={fm.foto} />}
      </div>

      <Section id="ano" title="O ano em um gráfico" intro="Chuva, temperatura, movimento e diárias, com os meses na mesma coluna.">
        <YearChart season={fm} city={config.name} />
      </Section>

      {fm.melhor_para.length > 0 && <Section id="melhor-para" title="Quando ir, conforme o que você quer"><BestFor items={fm.melhor_para} /></Section>}

      <Section id="mes-a-mes" title={`${config.name} mês a mês`}>
        <MonthTable season={fm} city={config.name} />
        <div className="max-w-3xl space-y-2 text-sm text-muted">
          <p>Dia com chuva é o que soma 1 mm ou mais. {fm.estacao.observacao}</p>
          <p>{fm.movimento_nota}</p>
        </div>
        <MonthCards season={fm} city={config.name} />
      </Section>

      {fm.eventos.length > 0 && (
        <Section id="eventos" title={`Eventos e feriados em ${config.name}`} intro={`Datas conferidas em ${formatDate(fm.conferido_em)}. Organizadores mudam datas: confirme antes de reservar.`}>
          <EventTable items={fm.eventos} city={config.name} />
        </Section>
      )}

      {doc.body.trim() && <Mdx source={doc.body} />}

      <Section id="perguntas" title={`Perguntas sobre quando ir a ${config.name}`}><QuestionList items={questions} /></Section>
      <SourceList items={fm.fontes} checked={fm.conferido_em} />
      <RelatedPages bundle={bundle} dest={dest} path={PATH} />

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": articleGraph(site, PATH, {
            title: fm.title, description: fm.description, updated: fm.updated, photo: fm.foto, sources: fm.fontes, questions,
            about: { "@type": "TouristDestination", name: config.name, ...(anchor ? { geo: { "@type": "GeoCoordinates", latitude: anchor.lat, longitude: anchor.lng } } : {}) },
          }),
        }}
      />
      <Track event="season_viewed" props={{ page_type: "season" }} />
    </div>
  );
}
