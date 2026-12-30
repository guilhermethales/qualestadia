import type { Metadata } from "next";
import { site as siteParam } from "next/root-params";
import { beachFilter, defaultSort, mainAnchor } from "@qe/domain";
import { FilterAside, FilterBar } from "@/components/filters";
import { Section } from "@/components/guide-home";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { ListingInsights, ListingMetrics, PropertyGrid } from "@/components/listing";
import { SelectionCards } from "@/components/selection-mdx";
import { getSelectionsIndex, getStaysBundle, listCityStays } from "@/lib/data";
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
    description: mainAnchor(config)
      ? `Hospedagens em ${config.name} com filtros por caminhada, estacionamento e estrutura, da mais perto para a mais longe.`
      : `Hospedagens em ${config.name} com filtros por ${beachFilter(config) ? "praia mais próxima, " : ""}estacionamento e estrutura, e onde reservar.`,
    path: "/hospedagens",
  });
}

export default async function Catalog() {
  const site = requireGuide(await siteParam());
  const bundle = await getStaysBundle(site.destination);
  const { config } = bundle;
  const anchorSlug = mainAnchor(config);
  const anchor = bundle.places.find((p) => p.slug === anchorSlug);
  const sort = defaultSort(config, bundle.regions);
  const properties = await listCityStays(site.destination, undefined, sort);
  const selections = (await getSelectionsIndex(site.destination)).filter((s) => s.indexable);
  const title = `Todas as hospedagens em ${config.name}`;
  const subject = `em ${config.name}`;
  return (
    <div className="space-y-12">
      <div className="space-y-5">
        <PageHeader title={title}>
          <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Hospedagens" }]} />
        </PageHeader>
        <FilterBar all={properties} config={config} state={NO_FILTERS} />
        <div className="grid gap-6 md:grid-cols-[240px_1fr]">
          <FilterAside config={config} state={NO_FILTERS} anchorPlace={anchor} />
          <PropertyGrid properties={properties} bundle={bundle} anchor={anchor} pageType="catalog" columns={3} sort={sort} />
        </div>
      </div>
      <ListingMetrics properties={properties} anchor={anchor} summary={{ subject, bundle }} />
      {selections.length > 0 && (
        <Section id="selecoes" title="Seleções" intro="Listas prontas para buscas específicas."><SelectionCards items={selections} /></Section>
      )}
      <ListingInsights site={site} bundle={bundle} path="/hospedagens" title={title} subject={subject} properties={properties} all={properties} anchor={anchor} />
    </div>
  );
}

const NO_FILTERS = { tokens: [] };
