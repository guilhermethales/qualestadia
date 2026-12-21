import type { Metadata } from "next";
import { mainAnchor } from "@qe/domain";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { loadDestinationConfig } from "@qe/content";
import { Track } from "@/components/analytics";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { PropertyList } from "@/components/property";
import { getBundle, getLanding, publishedGuides } from "@/lib/data";
import { plural } from "@/lib/format";
import { absoluteUrl, requireGuide } from "@/lib/site";

/** Facetas únicas indexáveis (ADR-0020). Abaixo do mínimo → noindex automático. */
export async function generateStaticParams() {
  return (await publishedGuides()).flatMap((g) => loadDestinationConfig(g.destination).landings.map((l) => ({ site: g.slug, faceta: l.slug })));
}

export async function generateMetadata(props: PageProps<"/[site]/hospedagens/[faceta]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { faceta } = await props.params;
  const data = await getLanding(site.destination, faceta);
  if (!data) return {};
  return {
    title: data.landing.title,
    description: data.landing.description,
    alternates: { canonical: `/hospedagens/${faceta}` },
    robots: data.indexable ? undefined : { index: false, follow: true },
  };
}

export default function FacetPage(props: PageProps<"/[site]/hospedagens/[faceta]">) {
  return (
    <Suspense fallback={<p className="text-muted">Carregando…</p>}>
      <Facet params={props.params} />
    </Suspense>
  );
}

async function Facet({ params }: { params: Promise<{ faceta: string }> }) {
  const site = requireGuide(await siteParam());
  const { faceta } = await params;
  const [data, bundle] = await Promise.all([getLanding(site.destination, faceta), getBundle(site.destination)]);
  if (!data) notFound();
  const anchor = mainAnchor(bundle.config);
  const anchorPlace = bundle.places.find((p) => p.slug === anchor);
  return (
    <div className="space-y-6">
      <PageHeader title={data.landing.title} intro={data.landing.description}>
        <Breadcrumbs items={[{ href: "/", label: bundle.config.name }, { href: "/hospedagens", label: "Hospedagens" }, { label: data.landing.title }]} />
      </PageHeader>
      <p className="font-medium">{plural(data.properties.length, "hospedagem", "hospedagens")}</p>
      <PropertyList properties={data.properties} regions={bundle.regions} anchor={anchor} anchorPlace={anchorPlace} pageType="facet" />
      <Track event="collection_viewed" props={{ page_type: "facet", page_slug: faceta, result_count: data.properties.length }} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: data.landing.title,
          itemListElement: data.properties.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/hospedagem/${p.slug}`), name: p.name })),
        }}
      />
    </div>
  );
}
