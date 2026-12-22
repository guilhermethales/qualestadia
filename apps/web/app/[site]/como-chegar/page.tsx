import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { deLugar, mainAnchor } from "@qe/domain";
import { Track } from "@/components/analytics";
import { AirportTable, LastLegTable, OriginGuide, OriginTable, StayByArrival } from "@/components/arrival";
import { Answer, articleGraph, LeadPhoto, SourceList } from "@/components/editorial";
import { QuestionList, Section } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { RelatedPages } from "@/components/listing";
import { Mdx } from "@/components/mdx";
import { arrivalQuestions } from "@/lib/arrival";
import { getArrival, getBundle, getLanding, listNearby } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";

const PATH = "/como-chegar";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const doc = await getArrival(site.destination);
  if (!doc) return {};
  const { title, description, foto } = doc.frontmatter;
  return {
    title,
    description,
    alternates: { canonical: PATH },
    ...(foto ? { openGraph: { images: [{ url: foto.arquivo, alt: foto.alt }] } } : {}),
  };
}

export default async function ArrivalPage() {
  const site = requireGuide(await siteParam());
  const dest = site.destination;
  const [doc, bundle] = await Promise.all([getArrival(dest), getBundle(dest)]);
  if (!doc) notFound();
  const { config, places } = bundle;
  const fm = doc.frontmatter;
  const anchor = places.find((p) => p.slug === mainAnchor(config));
  const questions = [...fm.perguntas.map((q) => ({ question: q.pergunta, answer: q.resposta })), ...arrivalQuestions(fm.origens, config.name)];

  // Só entra o que leva a uma lista com hospedagens suficientes.
  const stays = (
    await Promise.all(
      fm.onde_ficar.map(async (o) => {
        const base = { arrival: o.chegada, reason: o.motivo };
        if (o.landing) {
          const l = await getLanding(dest, o.landing);
          return l?.indexable ? { ...base, href: `/hospedagens/${o.landing}`, label: l.landing.title, count: l.properties.length } : undefined;
        }
        const place = places.find((p) => p.slug === o.perto_de && p.isAnchor);
        const near = place ? await listNearby(dest, place.slug) : [];
        return place && near.length > 0 ? { ...base, href: `/perto-de/${place.slug}`, label: `Hospedagens perto ${deLugar(place)}`, count: near.length } : undefined;
      }),
    )
  ).filter((s) => s !== undefined);

  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={fm.title}>
          <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Como chegar" }]} />
        </PageHeader>
        <Answer text={fm.resposta} updated={fm.updated} />
        {fm.foto && <LeadPhoto photo={fm.foto} />}
      </div>

      <Section id="distancias" title={`Distância e tempo até ${config.name}`} intro="Tempo de carro sem trânsito nem paradas.">
        <OriginTable items={fm.origens} city={config.name} />
        <p className="text-xs text-muted">Conferido nas fontes em {formatDate(fm.conferido_em)}. Horários e obras mudam: confirme antes de sair.</p>
      </Section>

      {fm.trecho_final && (
        <Section id="trecho-final" title={`De ${fm.trecho_final.de} a ${config.name}`} intro={fm.trecho_final.texto}>
          <LastLegTable leg={fm.trecho_final} city={config.name} />
        </Section>
      )}

      <Section id="origens" title="O caminho, cidade por cidade">
        <div className="space-y-4">{fm.origens.map((o) => <OriginGuide key={o.cidade} origin={o} city={config.name} />)}</div>
      </Section>

      {fm.aeroportos.length > 0 && (
        <Section id="aviao" title={`Dá para ir de avião a ${config.name}?`}><AirportTable items={fm.aeroportos} city={config.name} /></Section>
      )}

      {doc.body.trim() && <Mdx source={doc.body} />}

      {stays.length > 0 && (
        <Section id="onde-ficar" title="Onde ficar, conforme você chega"><StayByArrival items={stays} /></Section>
      )}

      <Section id="perguntas" title={`Perguntas sobre como chegar a ${config.name}`}><QuestionList items={questions} /></Section>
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
      <Track event="arrival_viewed" props={{ page_type: "arrival" }} />
    </div>
  );
}
