import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { listSelections } from "@qe/content";
import { criteriaReferences } from "@qe/domain";
import { Track } from "@/components/analytics";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { ListingInsights, ListingMetrics } from "@/components/listing";
import { Mdx } from "@/components/mdx";
import { selectionComponents } from "@/components/selection-mdx";
import { getSelection, getStaysBundle, guidesWithStays, listProperties, staysParams } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

export async function generateStaticParams() {
  return staysParams((await guidesWithStays()).flatMap((g) => listSelections(g.destination).map((s) => ({ site: g.slug, slug: s.slug }))), "slug");
}

export async function generateMetadata(props: PageProps<"/[site]/selecoes/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const s = await getSelection(site.destination, slug);
  if (!s) return {};
  return pageMetadata(site, { title: s.frontmatter.title, description: s.frontmatter.description, path: `/selecoes/${slug}`, indexable: s.indexable });
}

export default async function SelectionPage(props: PageProps<"/[site]/selecoes/[slug]">) {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const [s, bundle, published] = await Promise.all([
    getSelection(site.destination, slug),
    getStaysBundle(site.destination),
    listProperties(site.destination),
  ]);
  if (!s) notFound();
  // Âncora exibida no cartão: a do critério; senão, a da ordenação (padrão: âncora principal do destino).
  const anchor =
    criteriaReferences(s.criteria).places[0] ?? (typeof s.sort === "object" && "walkTime" in s.sort ? s.sort.walkTime : typeof s.sort === "object" && "guide" in s.sort ? s.sort.guide : undefined);
  const anchorPlace = bundle.places.find((p) => p.slug === anchor);
  const { title } = s.frontmatter;
  const components = selectionComponents({
    properties: s.properties,
    published,
    bundle,
    criteria: s.criteria,
    anchor,
    anchorPlace,
    attributes: bundle.attributes,
    sort: s.sort,
  });
  return (
    <div className="space-y-12">
      <div className="space-y-6">
      <PageHeader title={s.frontmatter.title}>
        <Breadcrumbs items={[{ href: "/", label: bundle.config.name }, { href: "/selecoes", label: "Seleções" }, { label: s.frontmatter.title }]} />
      </PageHeader>
      <Mdx source={s.body} components={components} />
      <p className="text-xs text-muted">Seleção atualizada automaticamente a partir dos dados publicados · texto revisado em {formatDate(s.frontmatter.updated)}.</p>
      </div>
      <ListingMetrics properties={s.properties} anchor={anchorPlace} />
      <ListingInsights site={site} bundle={bundle} path={`/selecoes/${slug}`} title={title} subject={`da seleção “${title}”`} properties={s.properties} all={published} anchor={anchorPlace} fitMap />
      <Track event="collection_viewed" props={{ page_type: "collection", page_slug: slug, result_count: s.properties.length }} />
    </div>
  );
}
