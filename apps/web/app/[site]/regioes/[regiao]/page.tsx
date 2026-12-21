import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { defaultSort, mainAnchor } from "@qe/domain";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { PropertyList } from "@/components/property";
import { getBundle, getRegionsIndex, listProperties, publishedGuides } from "@/lib/data";
import { plural } from "@/lib/format";
import { absoluteUrl, requireGuide } from "@/lib/site";

export async function generateStaticParams() {
  const all = await Promise.all(
    (await publishedGuides()).map(async (g) => (await getBundle(g.destination)).regions.map((r) => ({ site: g.slug, regiao: r.slug }))),
  );
  return all.flat();
}

export async function generateMetadata(props: PageProps<"/[site]/regioes/[regiao]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { regiao } = await props.params;
  const [b, index] = await Promise.all([getBundle(site.destination), getRegionsIndex(site.destination)]);
  const r = b.regions.find((x) => x.slug === regiao);
  if (!r) return {};
  return {
    title: `Onde ficar: ${r.name}, ${b.config.name}`,
    description: r.description ?? `Hospedagens na região ${r.name} em ${b.config.name}.`,
    alternates: { canonical: `/regioes/${regiao}` },
    // Portão por lista (§4.7): menos de 3 reserváveis → fora do índice e do sitemap.
    ...(index.find((x) => x.slug === regiao)?.indexable ? {} : { robots: { index: false, follow: true } }),
  };
}

export default function RegionPage(props: PageProps<"/[site]/regioes/[regiao]">) {
  return (
    <Suspense fallback={<p className="text-muted">Carregando…</p>}>
      <Region params={props.params} />
    </Suspense>
  );
}

async function Region({ params }: { params: Promise<{ regiao: string }> }) {
  const site = requireGuide(await siteParam());
  const { regiao } = await params;
  const b = await getBundle(site.destination);
  const r = b.regions.find((x) => x.slug === regiao);
  if (!r) notFound();
  const anchor = mainAnchor(b.config);
  const props = await listProperties(site.destination, { region: regiao }, defaultSort(b.config));
  return (
    <div className="space-y-6">
      <PageHeader title={`${r.name}`} intro={r.description}>
        <Breadcrumbs items={[{ href: "/", label: b.config.name }, { label: r.name }]} />
      </PageHeader>
      <p className="font-medium">{plural(props.length, "hospedagem", "hospedagens")}</p>
      <PropertyList properties={props} regions={b.regions} anchor={anchor} anchorPlace={b.places.find((p) => p.slug === anchor)} pageType="region" />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: `Hospedagens: ${r.name}, ${b.config.name}`,
          itemListElement: props.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/hospedagem/${p.slug}`), name: p.name })),
        }}
      />
    </div>
  );
}
