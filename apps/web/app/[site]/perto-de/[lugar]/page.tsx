import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { deLugar, effectiveMeasurement, minutes } from "@qe/domain";
import { Track } from "@/components/analytics";
import { Breadcrumbs, JsonLd, PageHeader } from "@/components/layout";
import { PropertyList } from "@/components/property";
import { getAnchorsIndex, getBundle, publishedGuides, rankByWalk } from "@/lib/data";
import { absoluteUrl, requireGuide } from "@/lib/site";

/** Páginas de ponto-âncora: "Hospedagens perto de X", ordenadas por tempo a pé (ADR-0020). */
export async function generateStaticParams() {
  const all = await Promise.all(
    (await publishedGuides()).map(async (g) =>
      (await getBundle(g.destination)).places.filter((p) => p.isAnchor).map((p) => ({ site: g.slug, lugar: p.slug })),
    ),
  );
  return all.flat();
}

export async function generateMetadata(props: PageProps<"/[site]/perto-de/[lugar]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { lugar } = await props.params;
  const [b, index] = await Promise.all([getBundle(site.destination), getAnchorsIndex(site.destination)]);
  const place = b.places.find((p) => p.slug === lugar && p.isAnchor);
  if (!place) return {};
  return {
    title: `Hospedagens perto ${deLugar(place)}`,
    description: `Hospedagens em ${b.config.name} da mais perto para a mais longe ${deLugar(place)}, com o tempo a pé medido pelo trajeto.`,
    alternates: { canonical: `/perto-de/${lugar}` },
    // Portão por lista (§4.7): menos de 3 com tempo a pé medido → fora do índice e do sitemap.
    ...(index.find((x) => x.slug === lugar)?.indexable ? {} : { robots: { index: false, follow: true } }),
  };
}

export default function NearPage(props: PageProps<"/[site]/perto-de/[lugar]">) {
  return (
    <Suspense fallback={<p className="text-muted">Carregando…</p>}>
      <Near params={props.params} />
    </Suspense>
  );
}

async function Near({ params }: { params: Promise<{ lugar: string }> }) {
  const site = requireGuide(await siteParam());
  const { lugar } = await params;
  const b = await getBundle(site.destination);
  const place = b.places.find((p) => p.slug === lugar && p.isAnchor);
  if (!place) notFound();
  const ranked = await rankByWalk(site.destination, lugar);
  const times = ranked
    .map((p) => effectiveMeasurement(p, { place: lugar }, "walk")?.durationS)
    .filter((x): x is number => x !== undefined);
  const within10 = times.filter((t) => t <= 600).length;
  return (
    <div className="space-y-6">
      <PageHeader title={`Hospedagens perto ${deLugar(place)}`} intro={place.description}>
        <Breadcrumbs items={[{ href: "/", label: b.config.name }, { label: `Perto ${deLugar(place)}` }]} />
      </PageHeader>
      {times.length > 0 && (
        <p className="text-lg">
          {within10} de {ranked.length} hospedagens ficam a até 10 min a pé {deLugar(place)}; a mais perto, a{" "}
          {minutes(Math.min(...times))} min.
        </p>
      )}
      <PropertyList properties={ranked} regions={b.regions} anchor={lugar} anchorPlace={place} pageType="poi" />
      <Track event="collection_viewed" props={{ page_type: "poi", page_slug: lugar, result_count: ranked.length }} />
      <JsonLd
        data={[
          { "@context": "https://schema.org", "@type": "Place", name: place.name, geo: { "@type": "GeoCoordinates", latitude: place.lat, longitude: place.lng } },
          {
            "@context": "https://schema.org",
            "@type": "ItemList",
            name: `Hospedagens perto de ${place.name}`,
            itemListElement: ranked.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/hospedagem/${p.slug}`), name: p.name })),
          },
        ]}
      />
    </div>
  );
}
