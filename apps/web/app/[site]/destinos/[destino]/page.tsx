import type { Metadata } from "next";
import { deLugar } from "@qe/domain";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { getGuideByDestination, type GuideSite } from "@qe/sites";
import type { ReactNode } from "react";
import { PortalToGuideLink } from "@/components/analytics";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { Mdx } from "@/components/mdx";
import { getBundle, getGuideHome, getPortalDestination, getRaioX, publishedGuides } from "@/lib/data";
import { Byline } from "@/components/editorial";
import { cityEntity, publisherEntity, websiteEntity } from "@/lib/entities";
import { staysSoonText } from "@/lib/format";
import { pageMetadata } from "@/lib/metadata";
import { absoluteUrl, crossSiteUrl, requireSite } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

/** O texto usa caminhos do guia ("/quando-ir"). No portal eles precisam do domínio do guia; sem domínio no ambiente, viram texto. */
function guideLink(guide: GuideSite) {
  return function GuideLink({ href = "", children }: { href?: string; children?: ReactNode }) {
    if (!href.startsWith("/")) return <a href={href}>{children}</a>;
    const url = crossSiteUrl(guide, href);
    if (!url) return <>{children}</>;
    return (
      <PortalToGuideLink href={url} destination={guide.destination} position="text">
        {children}
      </PortalToGuideLink>
    );
  };
}

/**
 * Visão geral do destino NO PORTAL (ADR-0002): escolher o destino. Não repete catálogo, fichas nem seleções.
 */
export async function generateStaticParams() {
  return (await publishedGuides()).map((g) => ({ site: "portal", destino: g.destination }));
}

export async function generateMetadata(props: PageProps<"/[site]/destinos/[destino]">): Promise<Metadata> {
  const site = requireSite(await siteParam());
  const { destino } = await props.params;
  const doc = await getPortalDestination(destino);
  if (!doc || !getGuideByDestination(destino)) notFound();
  await getBundle(destino); // destino fora do ar: 404
  const { title, description, updated } = doc.frontmatter;
  return pageMetadata(site, { title, description, path: `/destinos/${destino}`, updated, photo: (await getGuideHome(destino))?.frontmatter.fotos[0] });
}

export default async function DestinationOverviewPage(props: PageProps<"/[site]/destinos/[destino]">) {
  const site = requireSite(await siteParam());
  if (site.kind !== "portal") notFound();
  const { destino } = await props.params;
  const guide = getGuideByDestination(destino);
  const doc = await getPortalDestination(destino);
  if (!guide || !doc) notFound();
  const [bundle, raio, home] = await Promise.all([getBundle(destino), getRaioX(destino), getGuideHome(destino)]);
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
      <Mdx source={doc.body} components={{ a: guideLink(guide) }} />
      {guideHome ? (
        <PortalToGuideLink href={guideHome} destination={destino} position="overview" className="inline-block rounded-lg bg-accent px-5 py-3 font-medium text-accent-ink">
          {bundle.hasStays ? "Ver hospedagens no guia" : "Abrir o guia"} {guide.name}
        </PortalToGuideLink>
      ) : (
        <p className="text-muted">O guia {guide.name} abre em breve.</p>
      )}
      <Byline updated={fm.updated} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            publisherEntity(site),
            websiteEntity(site),
            {
              "@type": "WebPage",
              name: fm.title,
              description: fm.description,
              url: absoluteUrl(site, `/destinos/${destino}`),
              inLanguage: "pt-BR",
              dateModified: fm.updated,
              isPartOf: { "@id": websiteEntity(site)["@id"] },
              about: cityEntity(guide, bundle.config.name, home?.frontmatter.mesmo_que),
            },
          ],
        }}
      />
    </div>
  );
}
