import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { defaultSort, filterStateToCriteria, mainAnchor, parseFilterParams } from "@qe/domain";
import { Track } from "@/components/analytics";
import { FilterPanel } from "@/components/filters";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { PropertyList } from "@/components/property";
import { getBundle, listProperties } from "@/lib/data";
import { plural } from "@/lib/format";
import { requireGuide } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { config } = await getBundle(site.destination);
  // Combinações (?f=, ?ate=) recebem X-Robots-Tag: noindex,follow no proxy; canonical sempre aponta para cá.
  return {
    title: `Todas as hospedagens em ${config.name}`,
    description: `Hospedagens em ${config.name} com filtros por caminhada, estacionamento e estrutura, da mais perto para a mais longe.`,
    alternates: { canonical: "/hospedagens" },
  };
}

export default async function Catalog(props: PageProps<"/[site]/hospedagens">) {
  const site = requireGuide(await siteParam());
  const bundle = await getBundle(site.destination);
  return (
    <div className="space-y-8">
      <PageHeader
        title={`Todas as hospedagens em ${bundle.config.name}`}
        intro="Use os filtros para recortar por caminhada, estacionamento e estrutura. A lista vem da mais perto para a mais longe."
      >
        <Breadcrumbs items={[{ href: "/", label: bundle.config.name }, { label: "Hospedagens" }]} />
      </PageHeader>
      <Suspense fallback={<p className="text-muted">Carregando hospedagens…</p>}>
        <FilteredCatalog dest={site.destination} searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function FilteredCatalog({
  dest,
  searchParams,
}: {
  dest: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const bundle = await getBundle(dest);
  const state = parseFilterParams(bundle.config, { f: sp.f, ate: sp.ate });
  const criteria = filterStateToCriteria(bundle.config, state);
  const anchor = mainAnchor(bundle.config);
  const anchorPlace = bundle.places.find((p) => p.slug === anchor);
  const properties = await listProperties(dest, criteria, defaultSort(bundle.config));
  const active = state.tokens.length > 0 || state.walkMax;
  return (
    <div className="grid gap-6 md:grid-cols-[260px_1fr]">
      <aside><FilterPanel config={bundle.config} state={state} anchorPlace={anchorPlace} /></aside>
      <section className="space-y-3">
        <p className="font-medium">{plural(properties.length, "hospedagem", "hospedagens")}</p>
        {active && (
          <Track
            event="filter_applied"
            props={{ page_type: "catalog", filters: state.tokens, walk_max: state.walkMax ?? null, result_count: properties.length, zero_results: properties.length === 0 }}
          />
        )}
        <PropertyList properties={properties} regions={bundle.regions} anchor={anchor} anchorPlace={anchorPlace} pageType="catalog" />
        {properties.length === 0 && <Link href="/hospedagens" className="underline">Ver todas</Link>}
      </section>
    </div>
  );
}
