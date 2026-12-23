import type { Metadata } from "next";
import { site as siteParam } from "next/root-params";
import { defaultSort, mainAnchor } from "@qe/domain";
import { FilterPanel } from "@/components/filters";
import { Section } from "@/components/guide-home";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { ListingAnswer, ListingInsights, ListingMetrics, PropertyGrid } from "@/components/listing";
import { SelectionCards } from "@/components/selection-mdx";
import { getSelectionsIndex, getStaysBundle, listProperties } from "@/lib/data";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

/**
 * Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>.
 * Com filtro (?f=, ?ate=), o proxy leva para `/filtrar`, que lê a URL a cada pedido.
 */
export const ensureStatic = "navigation";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { config } = await getStaysBundle(site.destination);
  return pageMetadata(site, {
    title: `Todas as hospedagens em ${config.name}`,
    description: `Hospedagens em ${config.name} com filtros por caminhada, estacionamento e estrutura, da mais perto para a mais longe.`,
    path: "/hospedagens",
  });
}

export default async function Catalog() {
  const site = requireGuide(await siteParam());
  const bundle = await getStaysBundle(site.destination);
  const { config } = bundle;
  const anchorSlug = mainAnchor(config);
  const anchor = bundle.places.find((p) => p.slug === anchorSlug);
  const properties = await listProperties(site.destination, undefined, defaultSort(config));
  const selections = (await getSelectionsIndex(site.destination)).filter((s) => s.indexable);
  const title = `Todas as hospedagens em ${config.name}`;
  const subject = `em ${config.name}`;
  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={title} intro="Use os filtros para recortar por caminhada, estacionamento e estrutura. A lista vem da mais perto para a mais longe.">
          <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Hospedagens" }]} />
        </PageHeader>
        <ListingAnswer properties={properties} subject={subject} anchor={anchor} bundle={bundle} />
        <ListingMetrics properties={properties} anchor={anchor} />
      </div>
      <div className="grid gap-6 md:grid-cols-[240px_1fr]">
        <aside><FilterPanel config={config} state={{ tokens: [] }} anchorPlace={anchor} /></aside>
        <PropertyGrid properties={properties} bundle={bundle} anchor={anchor} pageType="catalog" columns={3} />
      </div>
      {selections.length > 0 && (
        <Section id="selecoes" title="Seleções" intro="Listas prontas para buscas específicas."><SelectionCards items={selections} /></Section>
      )}
      <ListingInsights site={site} bundle={bundle} path="/hospedagens" title={title} subject={subject} properties={properties} all={properties} anchor={anchor} />
    </div>
  );
}
