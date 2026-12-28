import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { QuestionList, Section, toQuestions } from "@/components/guide-home";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { StayPicksSection } from "@/components/stays";
import { RelatedPages } from "@/components/listing";
import { PropertyMap } from "@/components/property-map";
import { ItineraryCards } from "@/components/itinerary";
import { TourCards, TourTable } from "@/components/tour";
import { TourMenu } from "@/components/tour-sections";
import { getBundle, getGuideHome, getItinerariesIndex, getOpenSections, getToursIndex, latest } from "@/lib/data";
import { formatDate, plural } from "@/lib/format";
import { pageMetadata } from "@/lib/metadata";
import { absoluteUrl, requireGuide } from "@/lib/site";
import { isAttraction, isEvent, isTrail, tourQuestions } from "@/lib/tours";

export const ensureStatic = "navigation";

/** Cartões por bloco quando a página da seção existe; sem ela, todos aparecem aqui. */
const ATTRACTION_CARDS = 6;
const SECTION_CARDS = 3;

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [{ config }, open] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination)]);
  return pageMetadata(site, {
    title: `O que fazer em ${config.name}: principais passeios`,
    description: `Os principais passeios em ${config.name}, com tempo de visita, horário, como chegar, o que fazer com chuva e as fontes de cada informação.`,
    path: "/o-que-fazer",
    indexable: open.tours,
  });
}

export default async function ToursIndex() {
  const site = requireGuide(await siteParam());
  const dest = site.destination;
  const [bundle, tours, home, itineraries, open] = await Promise.all([getBundle(dest), getToursIndex(dest), getGuideHome(dest), getItinerariesIndex(dest), getOpenSections(dest)]);
  if (tours.length === 0) notFound();
  const { config } = bundle;
  const main = tours.filter(isAttraction);
  const events = tours.filter(isEvent);
  const anytime = tours.filter((t) => !isEvent(t));
  const trails = tours.filter(isTrail);
  const spots = anytime.flatMap((t) => {
    const p = bundle.places.find((x) => x.slug === t.lugar);
    return p ? [{ name: t.nome, kind: p.kind, lat: p.lat, lng: p.lng, href: `/o-que-fazer/${t.slug}` }] : [];
  });
  const written = home?.frontmatter.perguntas_passeios ?? [];
  const questions = [...tourQuestions(tours, config.name), ...toQuestions(written)];
  const updated = latest(...tours.map((t) => t.updated), ...(written.length > 0 ? [home?.frontmatter.updated] : []))!;
  const title = `O que fazer em ${config.name}`;
  return (
    <div className="space-y-12">
      <div className="space-y-4">
        <PageHeader title={title} intro={`${plural(anytime.length, "passeio conferido", "passeios conferidos")} em mais de uma fonte, com o tempo que cada um pede e o que confirmar antes de sair.`}>
          <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "O que fazer" }]} />
        </PageHeader>
        <TourMenu dest={dest} />
        <p className="text-sm text-muted">Atualizado em <time dateTime={updated}>{formatDate(updated)}</time>.</p>
      </div>
      {main.length > 0 && (
        <Section id="passeios" title={`Principais passeios em ${config.name}`}>
          <TourCards items={open.passeios ? main.slice(0, ATTRACTION_CARDS) : main} />
          {open.passeios && <p><Link href="/o-que-fazer/passeios" className="underline">Ver todos os passeios em {config.name}</Link></p>}
        </Section>
      )}
      <StayPicksSection dest={site.destination} />
      <Section id="comparar" title="Compare os passeios" intro="Para montar o roteiro: quanto tempo reservar, como ir e o que funciona com chuva.">
        <TourTable items={anytime} caption={`Passeios em ${config.name} comparados`} />
      </Section>
      {spots.length > 1 && (
        <Section id="mapa" title="Os passeios no mapa" intro={spots.length < anytime.length ? "Só os passeios com um ponto exato aparecem aqui." : undefined}>
          <PropertyMap points={[]} anchors={spots} label={`Mapa dos passeios em ${config.name}`} />
        </Section>
      )}
      {trails.length > 0 && (
        <Section id="trilhas" title={`Trilhas em ${config.name}`} intro="Distância e dificuldade vêm da fonte citada em cada página. Confirme a situação do acesso antes de ir.">
          <TourCards items={open.trilhas ? trails.slice(0, SECTION_CARDS) : trails} />
          {open.trilhas && <p><Link href="/o-que-fazer/trilhas" className="underline">Comparar as trilhas em {config.name}</Link></p>}
        </Section>
      )}
      {events.length > 0 && (
        <Section id="eventos" title={`Eventos em ${config.name}`} intro="Só nas datas de cada edição. Confirme a programação com quem organiza.">
          <TourCards items={open.eventos ? events.slice(0, SECTION_CARDS) : events} />
          {open.eventos && <p><Link href="/o-que-fazer/eventos" className="underline">Ver o calendário de eventos em {config.name}</Link></p>}
        </Section>
      )}
      {open.roteiros && (
        <Section id="roteiros" title={`Roteiros em ${config.name}`} intro="Os passeios na ordem certa, conforme o tempo que você tem.">
          <ItineraryCards items={itineraries} />
          <p><Link href="/o-que-fazer/roteiros" className="underline">Ver quantos dias ficar em {config.name}</Link></p>
        </Section>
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
