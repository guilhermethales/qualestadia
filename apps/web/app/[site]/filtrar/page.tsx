import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { defaultSort, filterStateToCriteria, mainAnchor, parseFilterParams } from "@qe/domain";
import { Track } from "@/components/analytics";
import { FilterAside, FilterBar } from "@/components/filters";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { ListingMetrics, PropertyGrid } from "@/components/listing";
import { getStaysBundle, listProperties } from "@/lib/data";
import { requireGuide } from "@/lib/site";

/** Combinação de filtros: o visitante vê `/hospedagens?f=…&ate=…`; o proxy traz para cá (ADR-0020). */
export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { config } = await getStaysBundle(site.destination);
  return {
    title: `Hospedagens em ${config.name}: resultado dos filtros`,
    alternates: { canonical: "/hospedagens" },
    robots: { index: false, follow: true },
  };
}

export default async function FilteredPage(props: PageProps<"/[site]/filtrar">) {
  const site = requireGuide(await siteParam());
  const { config } = await getStaysBundle(site.destination);
  return (
    <div className="space-y-5">
      <PageHeader title={`Hospedagens em ${config.name}`}>
        <Breadcrumbs items={[{ href: "/", label: config.name }, { href: "/hospedagens", label: "Hospedagens" }, { label: "Filtros" }]} />
      </PageHeader>
      <Suspense fallback={<p className="text-muted">Carregando hospedagens…</p>}>
        <Results dest={site.destination} searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function Results({ dest, searchParams }: { dest: string; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const bundle = await getStaysBundle(dest);
  const sort = defaultSort(bundle.config, bundle.regions);
  const state = parseFilterParams(bundle.config, { f: sp.f, ate: sp.ate });
  const anchorSlug = mainAnchor(bundle.config);
  const anchor = bundle.places.find((p) => p.slug === anchorSlug);
  const [properties, all] = await Promise.all([
    listProperties(dest, filterStateToCriteria(bundle.config, state), sort),
    listProperties(dest),
  ]);
  return (
    <div className="space-y-10">
      <div className="space-y-5">
        <FilterBar all={all} config={bundle.config} state={state} />
        <div className="grid gap-6 md:grid-cols-[240px_1fr]">
          <FilterAside config={bundle.config} state={state} anchorPlace={anchor} />
          <section className="space-y-3">
            <PropertyGrid properties={properties} bundle={bundle} anchor={anchor} pageType="catalog" columns={3} sort={sort} />
            {properties.length === 0 && <Link href="/hospedagens" className="underline">Ver todas</Link>}
          </section>
        </div>
      </div>
      <ListingMetrics properties={properties} anchor={anchor} />
      <Track
        event="filter_applied"
        props={{ page_type: "catalog", filters: state.tokens, walk_max: state.walkMax ?? null, result_count: properties.length, zero_results: properties.length === 0 }}
      />
    </div>
  );
}
