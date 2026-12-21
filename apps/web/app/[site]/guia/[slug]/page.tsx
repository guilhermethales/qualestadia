import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { listArticles } from "@qe/content";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { Mdx } from "@/components/mdx";
import { selectionComponents } from "@/components/selection-mdx";
import { getArticle, getBundle, listProperties, publishedGuides } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { absoluteUrl, requireGuide } from "@/lib/site";

export async function generateStaticParams() {
  return (await publishedGuides()).flatMap((g) => listArticles(g.destination).map((a) => ({ site: g.slug, slug: a.slug })));
}

export async function generateMetadata(props: PageProps<"/[site]/guia/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const a = await getArticle(site.destination, slug);
  if (!a) return {};
  return { title: a.frontmatter.title, description: a.frontmatter.description, alternates: { canonical: `/guia/${slug}` } };
}

export default function ArticlePage(props: PageProps<"/[site]/guia/[slug]">) {
  return (
    <Suspense fallback={<p className="text-muted">Carregando…</p>}>
      <Article params={props.params} />
    </Suspense>
  );
}

async function Article({ params }: { params: Promise<{ slug: string }> }) {
  const site = requireGuide(await siteParam());
  const { slug } = await params;
  const [a, bundle, published] = await Promise.all([getArticle(site.destination, slug), getBundle(site.destination), listProperties(site.destination)]);
  if (!a) notFound();
  const { Hospedagem } = selectionComponents({ properties: [], published, regions: bundle.regions, attributes: bundle.attributes });
  return (
    <article className="space-y-6">
      <PageHeader title={a.frontmatter.title} intro={a.frontmatter.description}>
        <Breadcrumbs items={[{ href: "/", label: bundle.config.name }, { label: a.frontmatter.title }]} />
      </PageHeader>
      <Mdx source={a.body} components={{ Hospedagem }} />
      <p className="text-xs text-muted">Atualizado em {formatDate(a.frontmatter.updated)}.</p>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Article",
          headline: a.frontmatter.title,
          description: a.frontmatter.description,
          inLanguage: "pt-BR",
          dateModified: a.frontmatter.updated,
          url: absoluteUrl(site, `/guia/${slug}`),
          mainEntityOfPage: absoluteUrl(site, `/guia/${slug}`),
          about: { "@type": "Place", name: bundle.config.name },
          publisher: { "@type": "Organization", name: "Qual Estadia" },
        }}
      />
    </article>
  );
}
