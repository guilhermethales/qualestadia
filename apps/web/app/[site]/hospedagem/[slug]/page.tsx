import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { getCatalogReader } from "@qe/catalog";
import { loadDestinationGeography, regionAreas } from "@qe/content";
import {
  describeRoomAttribute,
  effectiveMeasurement,
  formatWalk,
  hasExactLocation,
  isAirbnbOnly,
  isBookable,
  isNotApplicable,
  mainAnchor,
  type AttributeDefinition,
  type AttributeValue,
  type Property,
  neighborMunicipality,
} from "@qe/domain";
import { Track } from "@/components/analytics";
import { BeachSection } from "@/components/beach";
import { PhotoGallery } from "@/components/gallery";
import { Section } from "@/components/guide-home";
import { Breadcrumbs, JsonLd } from "@/components/layout";
import { BookingBar, ChannelButtons, FacilitiesSection, GuideScoreSection, PriceNotes, PriceSummary, PropertyDescription, RatingsSection, ReviewSummarySection, StaySummary, staySources } from "@/components/property";
import { PriceSection } from "@/components/price-section";
import { StayDates } from "@/components/stay-dates";
import { HouseRulesSection } from "@/components/house-rules";
import { highlightsOf, PARKING_KEY, StayOverview } from "@/components/property-overview";
import { PropertyMap } from "@/components/property-map";
import { ShareButton } from "@/components/share";
import { StayRow } from "@/components/stays";
import { beachCrumb, beachText } from "@/lib/beach";
import { type Bundle, getGuideHome, getPriceBenchmarks, getProperty, getSimilarStays, getStaysBundle, guidesWithStays, staysParams } from "@/lib/data";
import { descriptionParagraphs, metaDescription } from "@/lib/description";
import { coverPhoto } from "@/lib/guide-overview";
import { rangesOf } from "@/lib/listing-facts";
import { formatDate, kindLabel, plural } from "@/lib/format";
import { pageMetadata } from "@/lib/metadata";
import { absoluteUrl, requireGuide } from "@/lib/site";

/** Página inteira no HTML: sem isto, buscador e IA recebem só o "Carregando…" dentro do <main>. */
export const ensureStatic = "navigation";
/** De propósito: a troca de página espera o conteúdo, em vez de mostrar um aviso de carregamento. */
export const instant = false;

/**
 * Ficha é ISR sob demanda (arquitetura §5.4): o build gera só uma por guia, porque o `ensureStatic`
 * exige ao menos um parâmetro. As outras saem inteiras no primeiro acesso (o Next espera a página
 * estática ficar pronta) e ficam em cache até a próxima revalidação. Gerar as centenas de fichas no
 * build dobrava o tempo do deploy.
 */
export async function generateStaticParams() {
  const reader = getCatalogReader();
  const perGuide = await Promise.all(
    (await guidesWithStays()).map(async (g) => (await reader.listProperties(g.destination)).slice(0, 1).map((p) => ({ site: g.slug, slug: p.slug }))),
  );
  return staysParams(perGuide.flat(), "slug");
}

export async function generateMetadata(props: PageProps<"/[site]/hospedagem/[slug]">): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const [p, bundle] = await Promise.all([getProperty(site.destination, slug), getStaysBundle(site.destination)]);
  if (!p) return {};
  // Sem link válido agora: a ficha fica no ar, mas fora do índice até o link voltar (ADR-0020).
  return pageMetadata(site, {
    title: p.name,
    description: metaDescription(p.summary ?? p.description?.text ?? fallbackDescription(p, bundle)),
    path: `/hospedagem/${slug}`,
    indexable: isBookable(p),
  });
}

function valueLabel(def: AttributeDefinition | undefined, v: AttributeValue): string {
  if (v.state === "no") return "Não";
  if (v.state === "not_applicable") return "Não se aplica";
  if (v.state === "unknown") return "Não informado";
  if (def?.valueType === "enum") return def.enumValues?.find((e) => e.value === v.value)?.label ?? String(v.value);
  if (def?.valueType === "number" && typeof v.value === "number") return v.value.toLocaleString("pt-BR");
  return "Sim";
}

export default async function PropertyPage(props: PageProps<"/[site]/hospedagem/[slug]">) {
  const site = requireGuide(await siteParam());
  const { slug } = await props.params;
  const [p, bundle] = await Promise.all([getProperty(site.destination, slug), getStaysBundle(site.destination)]);
  if (!p) notFound();
  const defs = new Map(bundle.attributes.map((a) => [a.key, a]));
  const [similar, benchmarks] = await Promise.all([getSimilarStays(site.destination, slug), getPriceBenchmarks(site.destination)]);
  const mainPlace = bundle.places.find((pl) => pl.slug === mainAnchor(bundle.config));
  const region = bundle.regions.find((r) => r.slug === p.region);
  const neighbor = neighborMunicipality(bundle.config, p.region);
  const anchors = bundle.places.filter((pl) => pl.isAnchor);
  // Destino sem âncora a pé: a praia mais próxima situa a hospedagem, no lugar da região e da caminhada.
  const { beach } = bundle;
  const beachRegion = beach?.regions[p.region];
  const beachPoint = beach?.line.find((b) => b.region === p.region);
  const beachNotes = beach ? ((await getGuideHome(site.destination))?.frontmatter.regioes ?? []) : [];
  const enabled = new Set(bundle.config.filters.map((f) => f.key));
  const exact = hasExactLocation(p);
  // Localização aproximada: o mapa mostra só o contorno da região (sem ponto, ADR-0019).
  const geo = exact ? null : loadDestinationGeography(site.destination);
  const area = geo ? regionAreas(geo).get(p.region) : undefined;
  const cover = coverPhoto(p);
  const photos = cover ? [cover, ...p.media.filter((m) => m !== cover)] : p.media;
  const credits = [...new Set(p.media.flatMap((m) => m.credit ?? []))];
  const roomAttrKeys = [...new Set(p.rooms.flatMap((r) => Object.keys(r.attributes)))];
  // Fatos exibidos: atributos de propriedade/entorno; "não informado" só para os habilitados no destino.
  // Números (hóspedes, quartos, banheiros, área) ficam na linha do resumo, não na lista.
  const facts = Object.entries(p.attributes).filter(([k, v]) => defs.get(k)?.valueType !== "number" && (v.state !== "unknown" || enabled.has(k)));
  // Estacionamento que nenhum anúncio informa aparece como "A confirmar", onde o destino não o exige para publicar.
  if (enabled.has(PARKING_KEY) && !p.attributes[PARKING_KEY]) facts.push([PARKING_KEY, { state: "unknown" }]);
  // O que os destaques do topo já mostram não se repete na linha "Principais".
  const shown = highlightsOf(p, { anchor: mainPlace, config: bundle.config, attributes: bundle.attributes }).flatMap((h) => [h.label, h.detail ?? ""]);

  return (
    <article className="space-y-8">
      <div className="space-y-2">
        <Breadcrumbs
          items={[
            { href: "/", label: bundle.config.name },
            { href: "/hospedagens", label: "Hospedagens" },
            ...(region ? [{ href: `/regioes/${region.slug}`, label: beachCrumb(p, beach) ?? region.name }] : []),
            { label: p.name },
          ]}
        />
        <div className="flex items-start justify-between gap-4">
          <h1 className="font-serif text-4xl font-semibold">{p.name}</h1>
          <ShareButton title={p.name.trim()} propertyId={p.id} slug={p.slug} />
        </div>
        <p className="text-muted">
          {beachText(p, beach) ?? <>{region?.name} · {neighbor?.name ?? bundle.config.name}</>}
          {!hasExactLocation(p) && " · localização aproximada"}
          {p.sponsored && <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Patrocinado</span>}
        </p>
        {isBookable(p) && <StaySummary property={p} />}
      </div>

      <div className="space-y-2">
        <PhotoGallery photos={photos.map((m) => ({ src: m.src, alt: m.alt, ...(m.credit ? { credit: m.credit } : {}) }))} name={p.name} />
        {credits.length > 0 && <p className="text-xs text-muted">{credits.join(" · ")}</p>}
      </div>

      {/*
        Uma grade só, na ordem de leitura do celular: resumo, "Onde reservar" e o resto da ficha. No
        computador, o card vai para a coluna da direita e acompanha a rolagem. Um card só na página: as
        datas e os botões de saída não se repetem.
      */}
      <div className="grid grid-cols-1 gap-8 wrap-anywhere lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="lg:col-start-1 lg:row-start-1">
          <StayOverview property={p} region={beach ? undefined : region} anchor={mainPlace} config={bundle.config} attributes={bundle.attributes} />
        </div>

        <aside className="space-y-4 lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
          <div className="rounded-xl border border-line bg-paper p-4">
            <h2 className="mb-3 font-semibold">Onde reservar</h2>
            {isBookable(p) ? (
              <div className="space-y-4">
                <PriceSummary property={p} destinationName={bundle.config.name} neighbor={!!neighbor} />
                {rangesOf(p).length > 0 && <p><a href="#quanto-custa" className="text-sm underline">Ver por data e comparar</a></p>}
                {staySources(p) && <StayDates />}
                <ChannelButtons property={p} pageType="property" />
                <PriceNotes property={p} sources={staySources(p)} />
              </div>
            ) : (
              <p className="text-sm text-muted">Reserva indisponível no momento.</p>
            )}
          </div>
          <p className="text-xs text-muted">Atualizado em {formatDate(p.updatedAt)}.</p>
        </aside>

        <div className="space-y-8 lg:col-start-1 lg:row-start-2">
          {isBookable(p) && <PriceSection property={p} benchmarks={benchmarks} destinationName={bundle.config.name} neighbor={!!neighbor} regionLabel={beachCrumb(p, beach) ?? (region && `Região ${region.name}`)} pageType="property" />}
          <PropertyDescription property={p} />
          {p.editorialNote && (
            <section className="rounded-xl bg-accent-soft p-5">
              <h2 className="font-semibold">Nossa opinião</h2>
              <p className="mt-1">{p.editorialNote}</p>
            </section>
          )}

          {neighbor ? region?.description && (
            <section className="space-y-3">
              <h2 className="font-serif text-2xl font-semibold">Distância até {bundle.config.name}</h2>
              <p>{region.description}</p>
              <p className="text-sm"><Link href={`/regioes/${region.slug}`} className="underline">Hospedagens em {region.name}</Link></p>
            </section>
          ) : beach ? <BeachSection property={p} beach={beach} notes={beachNotes} /> : <section className="space-y-3">
            <h2 className="font-serif text-2xl font-semibold">Caminhada</h2>
            {exact ? (
              <ul className="space-y-2">
                {anchors.map((a) => {
                  const m = effectiveMeasurement(p, { place: a.slug }, "walk");
                  const na = isNotApplicable(p, { place: a.slug }, "walk");
                  return (
                    <li key={a.slug} className="flex flex-wrap justify-between gap-2 border-b border-line pb-2">
                      <Link href={`/perto-de/${a.slug}`} className="underline">{a.name}</Link>
                      <span>{na ? "Não se aplica" : (formatWalk(m) ?? "Não medido")}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>
                {isAirbnbOnly(p)
                  ? "Esta hospedagem só está no Airbnb, que mostra o endereço exato apenas depois da reserva. Por isso não medimos o tempo a pé."
                  : "A localização desta hospedagem é aproximada. Por isso não medimos o tempo a pé."}
                {region && area && ` O mapa abaixo mostra a região ${region.name}, onde ela fica.`}
              </p>
            )}
            <p className="text-xs text-muted">
              Tempo pelo trajeto a pé nas ruas, não em linha reta, a 4,5 km/h. <Link href="/como-medimos" className="underline">Como medimos</Link>
            </p>
          </section>}

          {(exact || area) && (
            <section className="space-y-3">
              <h2 className="font-serif text-2xl font-semibold">Onde fica</h2>
              <PropertyMap
                points={[]}
                anchors={beachPoint ? [{ name: beachPoint.name, kind: beachPoint.kind, lat: beachPoint.lat, lng: beachPoint.lng, href: `/regioes/${p.region}` }] : anchors.map((a) => ({ name: a.name, kind: a.kind, lat: a.lat, lng: a.lng, href: `/perto-de/${a.slug}` }))}
                label={`Mapa: onde fica ${p.name}`}
                height={360}
                {...(exact ? { highlight: { name: p.name.trim(), lat: p.lat, lng: p.lng } } : { area, areaLabel: beachRegion ? `Área mais ${beachRegion.phrase}: o endereço exato sai na reserva` : `Região ${region?.name ?? ""}: o endereço exato sai na reserva` })}
              />
            </section>
          )}

          {isBookable(p) && <GuideScoreSection property={p} destinationName={bundle.config.name} />}
          <RatingsSection property={p} />
          <ReviewSummarySection property={p} />

          <FacilitiesSection
            property={p}
            shown={shown}
            facts={facts.map(([k, v]) => ({
              key: k,
              label: defs.get(k)?.label ?? k,
              state: v.state,
              ...(v.state === "yes" && defs.get(k)?.valueType === "enum" ? { value: valueLabel(defs.get(k), v) } : {}),
            }))}
          />
          <HouseRulesSection property={p} />

          {p.rooms.length > 0 && <section className="space-y-3">
            <h2 className="font-serif text-2xl font-semibold">Quartos</h2>
            {roomAttrKeys.map((k) => {
              const text = describeRoomAttribute(p, k, defs.get(k)?.label ?? k);
              return text ? <p key={k} className="font-medium">{text}.</p> : null;
            })}
            <ul className="grid gap-3 sm:grid-cols-2">
              {p.rooms.map((r) => (
                <li key={r.slug} className="rounded-xl border border-line bg-paper p-4">
                  <p className="font-semibold">{r.name}</p>
                  {r.capacityAdults ? <p className="text-sm text-muted">{plural(r.capacityAdults, "adulto", "adultos")}</p> : null}
                  {/* Camas: um quarto por trecho ("Quarto 1: 2 camas de solteiro; Quarto 2: …"). */}
                  {r.beds && (
                    <ul className="mt-1 text-sm text-muted">
                      {r.beds.split("; ").map((b) => (
                        <li key={b}>{b}</li>
                      ))}
                    </ul>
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
          </section>}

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
      </div>

      {similar.length > 0 && (
        <Section id="parecidas" title="Parecidas com esta" intro="As que têm mais pontos confirmados em comum com esta hospedagem. Pagamento não muda a escolha.">
          <StayRow properties={similar.map((s) => s.property)} bundle={bundle} anchor={mainPlace} pageType="collection" common={(x) => similar.find((s) => s.property.id === x.id)!.shared} />
        </Section>
      )}

      {isBookable(p) && <BookingBar property={p} pageType="property" />}
      <Track event="property_viewed" props={{ page_type: "property", page_slug: p.slug, property_id: p.id }} />
      <JsonLd data={lodgingJsonLd(p, bundle, (path) => absoluteUrl(site, path), defs)} />
    </article>
  );
}

/** Metadados da ficha sem resumo nem descrição: tipo, região e destino. */
function fallbackDescription(p: Property, bundle: Bundle): string {
  const nearest = beachText(p, bundle.beach);
  if (nearest) return `${kindLabel(p)} na região de ${bundle.config.name}. ${nearest}. Estrutura, quartos e onde reservar.`;
  const region = bundle.regions.find((r) => r.slug === p.region);
  const neighbor = neighborMunicipality(bundle.config, p.region);
  const where = region && neighbor ? `${region.name}, ${neighbor.name}, perto de ${bundle.config.name}` : region && region.kind !== "municipio" ? `${region.name}, ${bundle.config.name}` : bundle.config.name;
  return `${kindLabel(p)} em ${where}: localização, estrutura, quartos e onde reservar.`;
}

/**
 * LodgingBusiness (§5.3): o mesmo nome e endereço da página; `amenityFeature` só para atributos
 * "sim" com evidência; sem AggregateRating e sem Offer (ADR-0020/0027).
 */
function lodgingJsonLd(p: Property, bundle: Bundle, abs: (path: string) => string, defs: Map<string, AttributeDefinition>) {
  const neighbor = neighborMunicipality(bundle.config, p.region);
  const towns = neighbor ? [neighbor] : bundle.config.municipalities.filter((m) => !m.region);
  const ufs = [...new Set(towns.map((m) => m.uf))];
  const description = p.summary ?? (p.description && descriptionParagraphs(p.description.text).join(" "));
  return {
    "@context": "https://schema.org",
    "@type": "LodgingBusiness",
    name: p.name,
    url: abs(`/hospedagem/${p.slug}`),
    ...(description ? { description } : {}),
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
      .map(([k, v]) => ({ "@type": "LocationFeatureSpecification", name: defs.get(k)?.label ?? k, value: defs.get(k)?.valueType === "number" && typeof v.value === "number" ? v.value : true })),
  };
}
