import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { site as siteParam } from "next/root-params";
import { getCatalogReader } from "@qe/catalog";
import {
  describeRoomAttribute,
  effectiveMeasurement,
  formatWalk,
  hasExactLocation,
  isAirbnbOnly,
  isBookable,
  isNotApplicable,
  type AttributeDefinition,
  type AttributeValue,
  type Property,
} from "@qe/domain";
import { Track } from "@/components/analytics";
import { Breadcrumbs, JsonLd } from "@/components/layout";
import { ChannelButtons, PriceSection, RatingsSection } from "@/components/property";
import { type Bundle, getProperty, getStaysBundle, guidesWithStays } from "@/lib/data";
import { formatDate, KIND_LABEL, plural } from "@/lib/format";
import { absoluteUrl, requireGuide } from "@/lib/site";

export async function generateStaticParams() {
  const reader = getCatalogReader();
  const perGuide = await Promise.all(
    (await guidesWithStays()).map(async (g) => (await reader.listProperties(g.destination)).map((p) => ({ site: g.slug, slug: p.slug }))),
  );
  return perGuide.flat();
}

export async function generateMetadata(props: PageProps<"/[site]/hospedagem/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const [p, bundle] = await Promise.all([getProperty(site.destination, slug), getStaysBundle(site.destination)]);
  if (!p) return {};
  return {
    title: p.name,
    description: (p.summary ?? fallbackDescription(p, bundle)).slice(0, 160),
    alternates: { canonical: `/hospedagem/${slug}` },
    // Sem link válido agora: a ficha fica no ar, mas fora do índice até o link voltar (ADR-0020).
    ...(isBookable(p) ? {} : { robots: { index: false, follow: true } }),
  };
}

export default function PropertyPage(props: PageProps<"/[site]/hospedagem/[slug]">) {
  return (
    <Suspense fallback={<p className="text-muted">Carregando hospedagem…</p>}>
      <PropertyDetail params={props.params} />
    </Suspense>
  );
}

function valueLabel(def: AttributeDefinition | undefined, v: AttributeValue): string {
  if (v.state === "no") return "Não";
  if (v.state === "not_applicable") return "Não se aplica";
  if (v.state === "unknown") return "Não informado";
  if (def?.valueType === "enum") return def.enumValues?.find((e) => e.value === v.value)?.label ?? String(v.value);
  return "Sim";
}

async function PropertyDetail({ params }: { params: Promise<{ slug: string }> }) {
  const site = requireGuide(await siteParam());
  const { slug } = await params;
  const [p, bundle] = await Promise.all([getProperty(site.destination, slug), getStaysBundle(site.destination)]);
  if (!p) notFound();
  const defs = new Map(bundle.attributes.map((a) => [a.key, a]));
  const region = bundle.regions.find((r) => r.slug === p.region);
  const anchors = bundle.places.filter((pl) => pl.isAnchor);
  const enabled = new Set(bundle.config.filters.map((f) => f.key));
  const exact = hasExactLocation(p);
  const roomAttrKeys = [...new Set(p.rooms.flatMap((r) => Object.keys(r.attributes)))];
  // Fatos exibidos: atributos de propriedade/entorno; "não informado" só para os habilitados no destino.
  const facts = Object.entries(p.attributes).filter(([k, v]) => v.state !== "unknown" || enabled.has(k));

  return (
    <article className="space-y-8">
      <div className="space-y-2">
        <Breadcrumbs
          items={[
            { href: "/", label: bundle.config.name },
            { href: "/hospedagens", label: "Hospedagens" },
            ...(region ? [{ href: `/regioes/${region.slug}`, label: region.name }] : []),
            { label: p.name },
          ]}
        />
        <h1 className="font-serif text-4xl font-semibold">{p.name}</h1>
        <p className="text-muted">
          {region?.name} · {bundle.config.name}
          {!hasExactLocation(p) && " · localização aproximada"}
          {p.sponsored && <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Patrocinado</span>}
        </p>
      </div>

      <div className="grid gap-2 md:grid-cols-3">
        {p.media.slice(0, 3).map((m, i) => (
          <div key={i} className="relative aspect-[3/2] overflow-hidden rounded-xl">
            <Image src={m.src} alt={m.alt} fill sizes="(min-width: 768px) 33vw, 100vw" className="object-cover" priority={i === 0} />
          </div>
        ))}
      </div>

      <div className="grid gap-8 md:grid-cols-[1fr_320px]">
        <div className="space-y-8">
          {p.summary && <p className="text-lg">{p.summary}</p>}
          {p.editorialNote && (
            <section className="rounded-xl bg-accent-soft p-5">
              <h2 className="font-semibold">Nossa opinião</h2>
              <p className="mt-1">{p.editorialNote}</p>
            </section>
          )}

          <section className="space-y-3">
            <h2 className="font-serif text-2xl font-semibold">Caminhada</h2>
            <ul className="space-y-2">
              {anchors.map((a) => {
                const m = effectiveMeasurement(p, { place: a.slug }, "walk");
                const na = isNotApplicable(p, { place: a.slug }, "walk");
                return (
                  <li key={a.slug} className="flex flex-wrap justify-between gap-2 border-b border-line pb-2">
                    <Link href={`/perto-de/${a.slug}`} className="underline">{a.name}</Link>
                    <span>{na ? "Não se aplica" : (formatWalk(m) ?? (exact ? "Não medido" : "A confirmar"))}</span>
                  </li>
                );
              })}
            </ul>
            {!exact && (
              <p className="text-sm text-muted">
                {isAirbnbOnly(p)
                  ? "Esta hospedagem só está no Airbnb, que mostra o endereço exato apenas depois da reserva. Por isso o tempo a pé fica a confirmar."
                  : "A localização desta hospedagem é aproximada. Por isso o tempo a pé fica a confirmar."}
              </p>
            )}
            <p className="text-xs text-muted">
              Tempo pelo trajeto a pé nas ruas, não em linha reta, a 4,5 km/h. <Link href="/como-medimos" className="underline">Como medimos</Link>
            </p>
          </section>

          <RatingsSection property={p} />

          <section className="space-y-3">
            <h2 className="font-serif text-2xl font-semibold">Estrutura e entorno</h2>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {facts.map(([k, v]) => (
                <div key={k} className="border-b border-line pb-2">
                  <dt className="text-sm text-muted">{defs.get(k)?.label ?? k}</dt>
                  <dd>
                    {valueLabel(defs.get(k), v)}
                    {v.evidence && <span className="block text-xs text-muted">{v.evidence}{v.verifiedAt ? ` · ${formatDate(v.verifiedAt)}` : ""}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="space-y-3">
            <h2 className="font-serif text-2xl font-semibold">Quartos</h2>
            {roomAttrKeys.map((k) => {
              const text = describeRoomAttribute(p, k, defs.get(k)?.label ?? k);
              return text ? <p key={k} className="font-medium">{text}.</p> : null;
            })}
            <ul className="grid gap-3 sm:grid-cols-2">
              {p.rooms.map((r) => (
                <li key={r.slug} className="rounded-xl border border-line bg-paper p-4">
                  <p className="font-semibold">{r.name}</p>
                  {(r.capacityAdults || r.beds) && (
                    <p className="text-sm text-muted">{[r.capacityAdults ? plural(r.capacityAdults, "adulto", "adultos") : undefined, r.beds].filter(Boolean).join(" · ")}</p>
                  )}
                  {r.access && <p className="text-sm text-muted">Acesso: {r.access}</p>}
                  <ul className="mt-2 text-sm">
                    {Object.entries(r.attributes).map(([k, v]) => (
                      <li key={k}>{defs.get(k)?.label ?? k}: {valueLabel(defs.get(k), v)}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </section>

          {p.services.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-serif text-2xl font-semibold">Serviços</h2>
              <ul className="space-y-1">
                {p.services.map((s) => (
                  <li key={s.service}>
                    {defs.get(s.service)?.label ?? s.service}
                    {s.providedBy === "third_party" ? ` — oferecido por ${s.providerName}` : " — da própria hospedagem"}
                    {s.included === "yes" ? " · incluso" : s.included === "no" ? " · pago à parte" : ""}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="space-y-4 md:sticky md:top-6 md:self-start">
          <div className="rounded-xl border border-line bg-paper p-4">
            <h2 className="mb-3 font-semibold">Onde reservar</h2>
            {isBookable(p) ? (
              <div className="space-y-4">
                <ChannelButtons property={p} pageType="property" />
                <PriceSection property={p} destinationName={bundle.config.name} pageType="property" />
              </div>
            ) : (
              <p className="text-sm text-muted">Reserva indisponível no momento.</p>
            )}
          </div>
          <p className="text-xs text-muted">Atualizado em {formatDate(p.updatedAt)}.</p>
        </aside>
      </div>

      <Track event="property_viewed" props={{ page_type: "property", page_slug: p.slug, property_id: p.id }} />
      <JsonLd data={lodgingJsonLd(p, bundle, (path) => absoluteUrl(site, path), defs)} />
    </article>
  );
}

/** Descrição da ficha sem texto editorial: só o que os dados dizem (tipo, região e destino). */
function fallbackDescription(p: Property, bundle: Bundle): string {
  const region = bundle.regions.find((r) => r.slug === p.region);
  const where = region && region.kind !== "municipio" ? `${region.name}, ${bundle.config.name}` : bundle.config.name;
  return `${KIND_LABEL[p.kind]} em ${where}: localização, estrutura, quartos e onde reservar.`;
}

/**
 * LodgingBusiness (§5.3): o mesmo nome e endereço da página; `amenityFeature` só para atributos
 * "sim" com evidência; sem AggregateRating e sem Offer (ADR-0020/0027).
 */
function lodgingJsonLd(p: Property, bundle: Bundle, abs: (path: string) => string, defs: Map<string, AttributeDefinition>) {
  const towns = bundle.config.municipalities;
  const ufs = [...new Set(towns.map((m) => m.uf))];
  return {
    "@context": "https://schema.org",
    "@type": "LodgingBusiness",
    name: p.name,
    url: abs(`/hospedagem/${p.slug}`),
    ...(p.summary ? { description: p.summary } : {}),
    address: {
      "@type": "PostalAddress",
      // Destino com mais de um município: a hospedagem não guarda o seu, então fica só a UF.
      ...(towns.length === 1 ? { addressLocality: towns[0]!.name } : {}),
      ...(ufs.length === 1 ? { addressRegion: ufs[0] } : {}),
      addressCountry: "BR",
    },
    // Coordenada aproximada (só Airbnb) não vai para o JSON-LD (ADR-0019).
    ...(hasExactLocation(p) ? { geo: { "@type": "GeoCoordinates", latitude: p.lat, longitude: p.lng } } : {}),
    ...(p.media.length ? { image: p.media.map((m) => (m.src.startsWith("/") ? abs(m.src) : m.src)) } : {}),
    amenityFeature: Object.entries(p.attributes)
      .filter(([, v]) => v.state === "yes" && v.evidence)
      .map(([k]) => ({ "@type": "LocationFeatureSpecification", name: defs.get(k)?.label ?? k, value: true })),
  };
}
