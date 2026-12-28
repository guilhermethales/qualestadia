import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { Section } from "@/components/guide-home";
import { TourCards, TrailTable } from "@/components/tour";
import { TourSectionPage } from "@/components/tour-sections";
import { getBundle, getOpenSections, getToursIndex, latest } from "@/lib/data";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";
import { isTrail, trailQuestions, trailsAnswer } from "@/lib/tours";

export const ensureStatic = "navigation";

const titleFor = (city: string) => `Trilhas em ${city}: distância, dificuldade e acesso`;

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const [{ config }, open] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination)]);
  if (!open.trilhas) return {};
  return pageMetadata(site, {
    title: titleFor(config.name),
    description: `Trilhas em ${config.name} comparadas: distância, dificuldade, tempo de caminhada e a situação do acesso, com a fonte de cada dado.`,
    path: "/o-que-fazer/trilhas",
  });
}

export default async function TrailsPage() {
  const site = requireGuide(await siteParam());
  const [{ config }, open, tours] = await Promise.all([getBundle(site.destination), getOpenSections(site.destination), getToursIndex(site.destination)]);
  if (!open.trilhas) notFound();
  const items = tours.filter(isTrail);
  return (
    <TourSectionPage site={site} section="trilhas" title={titleFor(config.name)} answer={trailsAnswer(items, config.name)} updated={latest(...items.map((t) => t.updated))!} items={items} questions={trailQuestions(items, config.name)}>
      <Section id="comparar" title="Compare as trilhas" intro="Distância e dificuldade vêm da fonte citada em cada página.">
        <TrailTable items={items} caption={`Trilhas em ${config.name} comparadas`} />
      </Section>
      <Section id="trilhas" title={`Todas as trilhas em ${config.name}`}><TourCards items={items} /></Section>
    </TourSectionPage>
  );
}
