import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { deLugar, mainAnchor } from "@qe/domain";
import { Track } from "@/components/analytics";
import { AirportTable, LastLegTable, OriginGuide, OriginTable, StayByArrival } from "@/components/arrival";
import { Answer, articleGraph, LeadPhoto, SourceList } from "@/components/editorial";
import { QuestionList, Section, toQuestions } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { StayPicksSection } from "@/components/stays";
import { RelatedPages } from "@/components/listing";
import { Mdx } from "@/components/mdx";
import { arrivalQuestions } from "@/lib/arrival";
import { getArrival, getBundle, getGuideHome, getLandingsIndex, getNearbyPreview } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { cityEntity } from "@/lib/entities";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";

const PATH = "/como-chegar";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const doc = await getArrival(site.destination);
  if (!doc) return {};
  const { title, description, foto, updated } = doc.frontmatter;
  return pageMetadata(site, { title, description, path: PATH, photo: foto, updated });
}

export default async function ArrivalPage() {
  const site = requireGuide(await siteParam());
  const dest = site.destination;
  const [doc, bundle, home] = await Promise.all([getArrival(dest), getBundle(dest), getGuideHome(dest)]);
  if (!doc) notFound();
  const { config, places } = bundle;
  const fm = doc.frontmatter;
  const anchor = places.find((p) => p.slug === mainAnchor(config));
  const questions = [...toQuestions(fm.perguntas), ...arrivalQuestions(fm.origens, config.name)];

  // Só entra o que leva a uma lista com hospedagens suficientes.
  const stays = (
    await Promise.all(
      fm.onde_ficar.map(async (o) => {
        const base = { arrival: o.chegada, reason: o.motivo };
        if (o.landing) {
          const l = (await getLandingsIndex(dest)).find((x) => x.landing.slug === o.landing);
          return l?.indexable ? { ...base, href: `/hospedagens/${o.landing}`, label: l.landing.title, count: l.count } : undefined;
        }
        const place = places.find((p) => p.slug === o.perto_de && p.isAnchor);
        const near = place ? (await getNearbyPreview(dest, place.slug, 0)).count : 0;
        return place && near > 0 ? { ...base, href: `/perto-de/${place.slug}`, label: `Hospedagens perto ${deLugar(place)}`, count: near } : undefined;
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

      <StayPicksSection dest={site.destination} spec={fm.hospedagens} />

      <Section id="distancias" title={`Distância e tempo até ${config.name}`} intro="Tempo de carro sem trânsito nem paradas.">
        <OriginTable items={fm.origens} city={config.name} />
        <p className="text-xs text-muted">Conferido nas fontes em {formatDate(fm.conferido_em)}. Horários e obras mudam: confirme antes de sair.</p>
      </Section>

      {fm.trecho_final && (
        <Section id="trecho-final" title={`De ${fm.trecho_final.de} a ${config.name}`} intro={fm.trecho_final.texto}>
          <LastLegTable leg={fm.trecho_final} city={config.name} />
        </Section>
      )}

      <Section id="origens" title={`Como ir a ${config.name}, cidade por cidade`}>
        <div className="space-y-4">{fm.origens.map((o) => <OriginGuide key={o.cidade} origin={o} city={config.name} />)}</div>
      </Section>

      {fm.aeroportos.length > 0 && (
        <Section id="aviao" title={`Dá para ir de avião a ${config.name}?`}><AirportTable items={fm.aeroportos} city={config.name} /></Section>
      )}

      {doc.body.trim() && <Mdx source={doc.body} />}

      {stays.length > 0 && (
        <Section id="onde-ficar" title={`Onde ficar em ${config.name}, conforme você chega`}><StayByArrival items={stays} /></Section>
      )}

      <Section id="perguntas" title={`Perguntas sobre como chegar a ${config.name}`}><QuestionList items={questions} /></Section>
      <SourceList items={fm.fontes} checked={fm.conferido_em} />
      <RelatedPages bundle={bundle} dest={dest} path={PATH} />

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": articleGraph(site, PATH, {
            title: fm.title, description: fm.description, updated: fm.updated, photo: fm.foto, sources: fm.fontes, questions,
            about: cityEntity(site, config.name, home?.frontmatter.mesmo_que, anchor),
          }),
        }}
      />
      <Track event="arrival_viewed" props={{ page_type: "arrival" }} />
    </div>
  );
}
