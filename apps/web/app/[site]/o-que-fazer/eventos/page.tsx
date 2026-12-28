import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { SourceList } from "@/components/editorial";
import { Section } from "@/components/guide-home";
import { EventTable } from "@/components/season";
import { TourCards } from "@/components/tour";
import { TourSectionPage } from "@/components/tour-sections";
import { getBundle, getOpenSections, getSeason, getToursIndex, latest } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";
import { cityEvents, eventQuestions, eventsAnswer, isEvent } from "@/lib/tours";

export const ensureStatic = "navigation";

const titleFor = (city: string) => `Eventos em ${city}: festivais, feriados e datas`;

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [{ config }, open] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination)]);
  if (!open.eventos) return {};
  return pageMetadata(site, {
    title: titleFor(config.name),
    description: `Calendário de eventos em ${config.name}: festivais, festas e feriados, com as datas e o que cada um muda no movimento da cidade.`,
    path: "/o-que-fazer/eventos",
  });
}

export default async function EventsPage() {
  const site = requireGuide(await siteParam());
  const [{ config }, open, tours, season] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination), getToursIndex(site.destination), getSeason(site.destination)]);
  if (!open.eventos) notFound();
  const pages = tours.filter(isEvent);
  const events = cityEvents(tours, season?.frontmatter.eventos ?? []);
  const checked = season?.frontmatter.conferido_em;
  return (
    <TourSectionPage
      site={site}
      section="eventos"
      title={titleFor(config.name)}
      answer={eventsAnswer(events, config.name)}
      updated={latest(season?.frontmatter.updated, ...pages.map((t) => t.updated))!}
      items={pages}
      questions={eventQuestions(events)}
    >
      <Section id="calendario" title={`Calendário de ${config.name}`} intro={`${checked ? `Datas conferidas em ${formatDate(checked)}. ` : ""}Organizadores mudam datas: confirme antes de reservar.`}>
        <EventTable items={events} city={config.name} />
        {season && <p><Link href="/quando-ir" className="underline">Ver clima e movimento em {config.name}, mês a mês</Link></p>}
      </Section>
      {pages.length > 0 && <Section id="eventos" title="Eventos com guia próprio"><TourCards items={pages} /></Section>}
      {season && <SourceList items={season.frontmatter.fontes} checked={checked} />}
    </TourSectionPage>
  );
}
