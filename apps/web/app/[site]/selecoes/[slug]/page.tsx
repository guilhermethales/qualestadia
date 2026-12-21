import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { listSelections } from "@qe/content";
import { criteriaReferences } from "@qe/domain";
import { Track } from "@/components/analytics";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { Mdx } from "@/components/mdx";
import { selectionComponents } from "@/components/selection-mdx";
import { getBundle, getSelection, listProperties, publishedGuides } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { absoluteUrl, requireGuide } from "@/lib/site";

export async function generateStaticParams() {
  return (await publishedGuides()).flatMap((g) => listSelections(g.destination).map((s) => ({ site: g.slug, slug: s.slug })));
}

export async function generateMetadata(props: PageProps<"/[site]/selecoes/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const s = await getSelection(site.destination, slug);
  if (!s) return {};
  return {
    title: s.frontmatter.title,
    description: s.frontmatter.description,
    alternates: { canonical: `/selecoes/${slug}` },
    robots: s.indexable ? undefined : { index: false, follow: true },
  };
}

export default function SelectionPage(props: PageProps<"/[site]/selecoes/[slug]">) {
  return (
    <Suspense fallback={<p className="text-muted">Carregando seleção…</p>}>
      <Selection params={props.params} />
    </Suspense>
  );
}

async function Selection({ params }: { params: Promise<{ slug: string }> }) {
  const site = requireGuide(await siteParam());
  const { slug } = await params;
  const [s, bundle, published] = await Promise.all([
    getSelection(site.destination, slug),
    getBundle(site.destination),
    listProperties(site.destination),
  ]);
  if (!s) notFound();
  // Âncora exibida no cartão: a do critério; senão, a da ordenação (padrão: âncora principal do destino).
  const anchor =
    criteriaReferences(s.criteria).places[0] ?? (typeof s.sort === "object" && "walkTime" in s.sort ? s.sort.walkTime : undefined);
  const components = selectionComponents({
    properties: s.properties,
    published,
    regions: bundle.regions,
    criteria: s.criteria,
    anchor,
    anchorPlace: bundle.places.find((p) => p.slug === anchor),
    attributes: bundle.attributes,
  });
  return (
    <div className="space-y-6">
      <PageHeader title={s.frontmatter.title}>
        <Breadcrumbs items={[{ href: "/", label: bundle.config.name }, { href: "/selecoes", label: "Seleções" }, { label: s.frontmatter.title }]} />
      </PageHeader>
      <Mdx source={s.body} components={components} />
      <p className="text-xs text-muted">Seleção atualizada automaticamente a partir dos dados publicados · texto revisado em {formatDate(s.frontmatter.updated)}.</p>
      <Track event="collection_viewed" props={{ page_type: "collection", page_slug: slug, result_count: s.properties.length }} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: s.frontmatter.title,
          itemListElement: s.properties.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/hospedagem/${p.slug}`), name: p.name })),
        }}
      />
    </div>
  );
}
