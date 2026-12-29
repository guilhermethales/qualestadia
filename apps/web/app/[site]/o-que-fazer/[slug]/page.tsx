import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { listTours } from "@qe/content";
import { deLugar, mainAnchor } from "@qe/domain";
import { Track } from "@/components/analytics";
import { Answer, articleGraph, FactSheet, LeadPhoto, SourceList } from "@/components/editorial";
import { QuestionList, Section, toQuestions } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { RelatedPages } from "@/components/listing";
import { Mdx } from "@/components/mdx";
import { PropertyMap } from "@/components/property-map";
import { selectionComponents } from "@/components/selection-mdx";
import { StayPicksSection, StayRow } from "@/components/stays";
import { TourCards, TourSheetList, TrailFacts } from "@/components/tour";
import { getBundle, getGuideHome, getTour, getMentionedStays, getNearbyPreview, getToursIndex, publishedGuides } from "@/lib/data";
import { NEAR_MIN } from "@/lib/listing";
import { cityEntity, freeAccess } from "@/lib/entities";
import { pageMetadata } from "@/lib/metadata";
import { photoUrl } from "@/lib/photos";
import { eventEntity } from "@/lib/season";
import { absoluteUrl, requireGuide } from "@/lib/site";
import { STAY_CARDS } from "@/lib/stays";
import { isEvent, nextEvents, TOUR_KIND_LABEL } from "@/lib/tours";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

export async function generateStaticParams() {
  return (await publishedGuides()).flatMap((g) => listTours(g.destination).map((t) => ({ site: g.slug, slug: t.slug })));
}

export async function generateMetadata(props: PageProps<"/[site]/o-que-fazer/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const t = await getTour(site.destination, slug);
  if (!t) return {};
  const { title, description, foto, updated } = t.frontmatter;
  return pageMetadata(site, { title, description, path: `/o-que-fazer/${slug}`, photo: foto, updated });
}

export default async function TourPage(props: PageProps<"/[site]/o-que-fazer/[slug]">) {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const [t, bundle, tours, home] = await Promise.all([getTour(site.destination, slug), getBundle(site.destination), getToursIndex(site.destination), getGuideHome(site.destination)]);
  if (!t) notFound();
  const { config, places } = bundle;
  const fm = t.frontmatter;
  const path = `/o-que-fazer/${slug}`;
  const spot = places.find((p) => p.slug === fm.lugar);
  // Caminhada só é medida até âncora: passeio fora delas sugere hospedagem pelo ponto de partida.
  const anchorSlug = spot?.isAnchor ? spot.slug : (fm.ponto_de_partida ?? mainAnchor(config));
  const anchor = places.find((p) => p.slug === anchorSlug && p.isAnchor);
  const [near, published] = await Promise.all([anchor ? getNearbyPreview(site.destination, anchor.slug, STAY_CARDS) : { count: 0, items: [], points: [] }, getMentionedStays(site.destination, t.body)]);
  // A âncora só entra com hospedagem perto dela; sozinha, seria um ponto que não é o passeio.
  const mapPlaces = [...new Set([near.count > 0 ? anchor : undefined, spot, ...fm.pontos_no_mapa.map((s) => places.find((p) => p.slug === s))])].filter((p) => p !== undefined);
  const questions = toQuestions(fm.perguntas);
  // Evento sugere os próximos do calendário; o resto, só o que existe em qualquer data.
  const others = isEvent(fm) ? nextEvents(tours, slug) : tours.filter((x) => x.slug !== slug && !isEvent(x)).slice(0, 3);
  const { Hospedagem } = selectionComponents({ properties: [], published, bundle, attributes: bundle.attributes });

  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={fm.title}>
          <Breadcrumbs items={[{ href: "/", label: config.name }, { href: "/o-que-fazer", label: "O que fazer" }, { label: fm.nome }]} />
          <p className="text-sm text-brand">{TOUR_KIND_LABEL[fm.tipo]}</p>
        </PageHeader>
        <Answer text={fm.resposta} updated={fm.updated} />
        {fm.foto && <LeadPhoto photo={fm.foto} />}
      </div>

      <Section id="ficha" title={`${fm.nome}: tempo, horário e entrada`}><TourSheetList sheet={fm.ficha} /></Section>
      {fm.trilha && <Section id="trilha" title={`${fm.nome}: distância e dificuldade`}><TrailFacts trail={fm.trilha} /></Section>}
      {anchor && near.count > 0 && (
        <Section
          id="onde-ficar"
          title={`Onde ficar perto ${deLugar(anchor)}`}
          intro={anchor === spot ? `Hospedagens a até ${NEAR_MIN} minutos a pé do passeio, medidos pelo trajeto na rua.` : `Hospedagens a até ${NEAR_MIN} minutos a pé ${deLugar(anchor)}, um bom ponto de partida para este passeio.`}
        >
          <StayRow properties={near.items} bundle={bundle} anchor={anchor} pageType="collection" />
          {near.count > STAY_CARDS && <p><Link href={`/perto-de/${anchor.slug}`} className="underline">Ver as {near.count} hospedagens perto {deLugar(anchor)}</Link></p>}
        </Section>
      )}

      {near.count === 0 && <StayPicksSection dest={site.destination} />}

      {fm.dados.length > 0 && <Section id="dados" title={`${fm.nome} em dados`}><FactSheet caption={`${fm.nome} em dados`} items={fm.dados} /></Section>}
      {t.body.trim() && <Mdx source={t.body} components={{ Hospedagem }} />}
      {questions.length > 0 && <Section id="perguntas" title={`Perguntas sobre ${fm.nome}`}><QuestionList items={questions} /></Section>}

      {mapPlaces.length > 0 && (
        <Section id="mapa" title={`${fm.nome} no mapa`}>
          <PropertyMap points={near.points} anchors={mapPlaces.map((p) => ({ name: p.name, kind: p.kind, lat: p.lat, lng: p.lng }))} label={`Mapa: ${fm.nome}`} />
        </Section>
      )}

      {others.length > 0 && <Section id="outros" title={`Outros ${isEvent(fm) ? "eventos" : "passeios"} em ${config.name}`}><TourCards items={others} /></Section>}
      <SourceList items={fm.fontes} checked={fm.ficha.conferido_em} />
      <RelatedPages bundle={bundle} dest={site.destination} path={path} />

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": articleGraph(site, path, {
            title: fm.title, description: fm.description, updated: fm.updated, photo: fm.foto, sources: fm.fontes, questions,
            about: fm.evento ? {
              ...eventEntity({ name: fm.nome, from: fm.evento.de, to: fm.evento.ate, description: fm.description, sameAs: fm.evento.site }, config.name),
              url: absoluteUrl(site, path),
              ...(fm.evento.organizador ? { organizer: { "@type": "Organization", name: fm.evento.organizador, ...(fm.evento.site ? { url: fm.evento.site } : {}) } } : {}),
              ...(fm.foto ? { image: absoluteUrl(site, photoUrl(fm.foto.arquivo)) } : {}),
              ...(freeAccess(fm.ficha.entrada) === undefined ? {} : { isAccessibleForFree: freeAccess(fm.ficha.entrada) }),
            } : {
              "@type": "TouristAttraction",
              name: fm.nome,
              description: fm.description,
              url: absoluteUrl(site, path),
              ...(fm.mesmo_que.length > 0 ? { sameAs: fm.mesmo_que } : {}),
              ...(fm.foto ? { image: absoluteUrl(site, photoUrl(fm.foto.arquivo)) } : {}),
              ...(freeAccess(fm.ficha.entrada) === undefined ? {} : { isAccessibleForFree: freeAccess(fm.ficha.entrada) }),
              // Bate-volta é em outra cidade: dizer que fica aqui seria erro.
              ...(fm.tipo === "bate_volta" ? {} : { containedInPlace: cityEntity(site, config.name, home?.frontmatter.mesmo_que) }),
              ...(spot ? { geo: { "@type": "GeoCoordinates", latitude: spot.lat, longitude: spot.lng } } : {}),
            },
          }),
        }}
      />
      <Track event="tour_viewed" props={{ page_type: "tour", page_slug: slug }} />
    </div>
  );
}
