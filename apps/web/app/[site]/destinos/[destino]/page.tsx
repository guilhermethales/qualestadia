import type { Metadata } from "next";
import { deLugar } from "@qe/domain";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { getGuideByDestination } from "@qe/sites";
import { PortalToGuideLink } from "@/components/analytics";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { Mdx } from "@/components/mdx";
import { getBundle, getPortalDestination, getRaioX, publishedGuides } from "@/lib/data";
import { staysSoonText } from "@/lib/format";
import { crossSiteUrl, requireSite } from "@/lib/site";

/**
 * Visão geral do destino NO PORTAL (ADR-0002): escolher o destino. Não repete catálogo, fichas nem seleções.
 */
export async function generateStaticParams() {
  return (await publishedGuides()).map((g) => ({ site: "portal", destino: g.destination }));
}

export async function generateMetadata(props: PageProps<"/[site]/destinos/[destino]">): Promise<Metadata> {
  const { destino } = await props.params;
  const doc = await getPortalDestination(destino);
  // Antes do Suspense: o 404 sai com status 404, não como página "não encontrada" com 200.
  if (!doc || !getGuideByDestination(destino)) notFound();
  await getBundle(destino); // destino fora do ar: 404
  return { title: doc.frontmatter.title, description: doc.frontmatter.description, alternates: { canonical: `/destinos/${destino}` } };
}

export default function DestinationOverviewPage(props: PageProps<"/[site]/destinos/[destino]">) {
  return (
    <Suspense fallback={<p className="text-muted">Carregando…</p>}>
      <Overview params={props.params} />
    </Suspense>
  );
}

async function Overview({ params }: { params: Promise<{ destino: string }> }) {
  const site = requireSite(await siteParam());
  if (site.kind !== "portal") notFound();
  const { destino } = await params;
  const guide = getGuideByDestination(destino);
  const doc = await getPortalDestination(destino);
  if (!guide || !doc) notFound();
  const [bundle, raio] = await Promise.all([getBundle(destino), getRaioX(destino)]);
  const guideHome = crossSiteUrl(guide);
  const anchorPlace = bundle.places.find((p) => p.slug === raio.anchor);
  const fm = doc.frontmatter;
  return (
    <div className="space-y-8">
      <PageHeader title={fm.headline} intro={fm.description}>
        <Breadcrumbs items={[{ href: "/", label: "Destinos" }, { label: bundle.config.name }]} />
      </PageHeader>
      <div className="grid gap-6 md:grid-cols-3">
        <section className="rounded-xl border border-line bg-paper p-5">
          <h2 className="font-semibold">Para quem é</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{fm.para_quem.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>
        <section className="rounded-xl border border-line bg-paper p-5">
          <h2 className="font-semibold">Quando ir</h2>
          <p className="mt-2 text-sm">{fm.quando_ir}</p>
        </section>
        <section className="rounded-xl bg-accent-soft p-5">
          {bundle.hasStays ? (
            <>
              <h2 className="font-semibold">Raio-X</h2>
              <p className="mt-2 text-sm">{raio.total} hospedagens no guia{anchorPlace ? `; ${raio.nearCount} a até 10 min a pé ${deLugar(anchorPlace)}` : ""}.</p>
            </>
          ) : (
            <>
              <h2 className="font-semibold">Hospedagens em breve</h2>
              <p className="mt-2 text-sm">{staysSoonText(bundle.config.name)}</p>
            </>
          )}
        </section>
      </div>
      <Mdx source={doc.body} />
      {guideHome ? (
        <PortalToGuideLink href={guideHome} destination={destino} position="overview" className="inline-block rounded-lg bg-accent px-5 py-3 font-medium text-accent-ink">
          {bundle.hasStays ? "Ver hospedagens no guia" : "Abrir o guia"} {guide.name}
        </PortalToGuideLink>
      ) : (
        <p className="text-muted">O guia {guide.name} abre em breve.</p>
      )}
    </div>
  );
}
