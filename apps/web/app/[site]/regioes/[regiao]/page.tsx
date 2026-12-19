import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { defaultSort, mainAnchor } from "@qe/domain";
import { guides } from "@qe/sites";
import { getCatalogReader } from "@qe/catalog";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { PropertyList } from "@/components/property";
import { getBundle, listProperties } from "@/lib/data";
import { plural } from "@/lib/format";
import { requireGuide } from "@/lib/site";

export async function generateStaticParams() {
  const reader = getCatalogReader();
  const all = await Promise.all(
    guides.map(async (g) => (await reader.destination(g.destination)).regions.map((r) => ({ site: g.slug, regiao: r.slug }))),
  );
  return all.flat();
}

export async function generateMetadata(props: PageProps<"/[site]/regioes/[regiao]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { regiao } = await props.params;
  const b = await getBundle(site.destination);
  const r = b.regions.find((x) => x.slug === regiao);
  if (!r) return {};
  return {
    title: `Onde ficar: ${r.name}, ${b.config.name}`,
    description: r.description ?? `Hospedagens na região ${r.name} em ${b.config.name}.`,
    alternates: { canonical: `/regioes/${regiao}` },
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
    </div>
  );
}
