import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { deLugar } from "@qe/domain";
import { Track } from "@/components/analytics";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { ListingAnswer, ListingInsights, ListingMetrics, PropertyGrid } from "@/components/listing";
import { getAnchorsIndex, getStaysBundle, guidesWithStays, listNearby, listProperties, staysParams } from "@/lib/data";
import { NEAR_MIN } from "@/lib/listing";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

/** Páginas de ponto-âncora: "Hospedagens perto de X", só as a até 10 min a pé, da mais perto para a mais longe (ADR-0020). */
/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

export async function generateStaticParams() {
  const all = await Promise.all(
    (await guidesWithStays()).map(async (g) =>
      (await getStaysBundle(g.destination)).places.filter((p) => p.isAnchor).map((p) => ({ site: g.slug, lugar: p.slug })),
    ),
  );
  return staysParams(all.flat(), "lugar");
}

export async function generateMetadata(props: PageProps<"/[site]/perto-de/[lugar]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { lugar } = await props.params;
  const [b, index] = await Promise.all([getStaysBundle(site.destination), getAnchorsIndex(site.destination)]);
  const place = b.places.find((p) => p.slug === lugar && p.isAnchor);
  if (!place) return {};
  return pageMetadata(site, {
    title: `Hospedagens perto ${deLugar(place)}, ${b.config.name}`,
    description: `Hospedagens a até ${NEAR_MIN} min a pé ${deLugar(place)}, em ${b.config.name}: tempo a pé medido na rua, mapa, estacionamento e para quem cada uma serve.`,
    path: `/perto-de/${lugar}`,
    // Portão por lista (§4.7): menos de 3 a até 10 min a pé → fora do índice e do sitemap.
    indexable: !!index.find((x) => x.slug === lugar)?.indexable,
  });
}

export default async function NearPage(props: PageProps<"/[site]/perto-de/[lugar]">) {
  const site = requireGuide(await siteParam());
  const { lugar } = await props.params;
  const b = await getStaysBundle(site.destination);
  const place = b.places.find((p) => p.slug === lugar && p.isAnchor);
  if (!place) notFound();
  const [near, all] = await Promise.all([listNearby(site.destination, lugar), listProperties(site.destination)]);
  const title = `Hospedagens perto ${deLugar(place)}`;
  const subject = `perto ${deLugar(place)}`;
  return (
    <div className="space-y-12">
      <div className="space-y-6">
        <PageHeader title={title} intro={place.description}>
          <Breadcrumbs items={[{ href: "/", label: b.config.name }, { label: `Perto ${deLugar(place)}` }]} />
        </PageHeader>
        <ListingAnswer properties={near} subject={subject} anchor={place} bundle={b} nearMin={NEAR_MIN} />
        <ListingMetrics properties={near} anchor={place} />
      </div>
      <PropertyGrid properties={near} bundle={b} anchor={place} pageType="poi" />
      <ListingInsights
        site={site}
        bundle={b}
        path={`/perto-de/${lugar}`}
        title={title}
        subject={subject}
        properties={near}
        all={all}
        anchor={place}
      />
      <Track event="collection_viewed" props={{ page_type: "poi", page_slug: lugar, result_count: near.length }} />
    </div>
  );
}
