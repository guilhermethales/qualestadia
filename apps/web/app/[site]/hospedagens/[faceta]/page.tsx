import type { Metadata } from "next";
import { defaultSort, mainAnchor } from "@qe/domain";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { loadDestinationConfig } from "@qe/content";
import { Track } from "@/components/analytics";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { ListingAnswer, ListingInsights, ListingMetrics, PropertyGrid } from "@/components/listing";
import { getLanding, getStaysBundle, guidesWithStays, listProperties, staysParams } from "@/lib/data";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

/** Facetas únicas indexáveis (ADR-0020). Abaixo do mínimo → noindex automático. */
export async function generateStaticParams() {
  return staysParams((await guidesWithStays()).flatMap((g) => loadDestinationConfig(g.destination).landings.map((l) => ({ site: g.slug, faceta: l.slug }))), "faceta");
}

export async function generateMetadata(props: PageProps<"/[site]/hospedagens/[faceta]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { faceta } = await props.params;
  const data = await getLanding(site.destination, faceta);
  if (!data) return {};
  return pageMetadata(site, { title: data.landing.title, description: data.landing.description, path: `/hospedagens/${faceta}`, indexable: data.indexable });
}

export default async function FacetPage(props: PageProps<"/[site]/hospedagens/[faceta]">) {
  const site = requireGuide(await siteParam());
  const { faceta } = await props.params;
  const [data, bundle, all] = await Promise.all([getLanding(site.destination, faceta), getStaysBundle(site.destination), listProperties(site.destination)]);
  if (!data) notFound();
  const anchorSlug = mainAnchor(bundle.config);
  const anchor = bundle.places.find((p) => p.slug === anchorSlug);
  const { title, description } = data.landing;
  // "Hospedagens com piscina em X" → "com piscina em X".
  const subject = title.replace(/^(Hospedagens|Pousadas|Hotéis|Chalés|Casas)\s+/, "");
  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={title} intro={description}>
          <Breadcrumbs items={[{ href: "/", label: bundle.config.name }, { href: "/hospedagens", label: "Hospedagens" }, { label: title }]} />
        </PageHeader>
        <ListingAnswer properties={data.properties} subject={subject} anchor={anchor} bundle={bundle} />
      </div>
      <PropertyGrid properties={data.properties} bundle={bundle} anchor={anchor} pageType="facet" sort={defaultSort(bundle.config, bundle.regions)} />
      <ListingMetrics properties={data.properties} anchor={anchor} />
      <ListingInsights site={site} bundle={bundle} path={`/hospedagens/${faceta}`} title={title} subject={subject} properties={data.properties} all={all} anchor={anchor} />
      <Track event="collection_viewed" props={{ page_type: "facet", page_slug: faceta, result_count: data.properties.length }} />
    </div>
  );
}
