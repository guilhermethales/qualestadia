import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { Section } from "@/components/guide-home";
import { TourCards, TourTable } from "@/components/tour";
import { TourSectionPage } from "@/components/tour-sections";
import { getBundle, getOpenSections, getToursIndex, latest } from "@/lib/data";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";
import { attractionsAnswer, isAttraction, tourQuestions } from "@/lib/tours";

export const ensureStatic = "navigation";

const titleFor = (city: string) => `Passeios em ${city}: o que visitar, horário e entrada`;

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [{ config }, open] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination)]);
  if (!open.passeios) return {};
  return pageMetadata(site, {
    title: titleFor(config.name),
    description: `Passeios em ${config.name} comparados: quanto tempo leva cada um, horário, entrada, como chegar e quais funcionam com chuva.`,
    path: "/o-que-fazer/passeios",
  });
}

export default async function AttractionsPage() {
  const site = requireGuide(await siteParam());
  const [{ config }, open, tours] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination), getToursIndex(site.destination)]);
  if (!open.passeios) notFound();
  const items = tours.filter(isAttraction);
  return (
    <TourSectionPage site={site} section="passeios" title={titleFor(config.name)} answer={attractionsAnswer(items, config.name)} updated={latest(...items.map((t) => t.updated))!} items={items} questions={tourQuestions(items, config.name)}>
      <Section id="passeios" title={`Todos os passeios em ${config.name}`}><TourCards items={items} /></Section>
      <Section id="comparar" title="Compare os passeios" intro="Quanto tempo reservar, como ir e o que funciona com chuva.">
        <TourTable items={items} caption={`Passeios em ${config.name} comparados`} />
      </Section>
    </TourSectionPage>
  );
}
