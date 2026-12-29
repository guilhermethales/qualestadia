import type { Metadata } from "next";
import { ateLugar, deLugar, mainAnchor } from "@qe/domain";
import Link from "next/link";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import type { GuideSite, Site } from "@qe/sites";
import { faqGraph, FactSheet } from "@/components/editorial";
import { JsonLd, PageHeader } from "@/components/layout";
import { BarTable, BestStays, CityGallery, dataQuestions, GuideHero, QuestionList, RegionGuide, Section, Shortcuts, toQuestions } from "@/components/guide-home";
import { ComparisonCards } from "@/components/comparison";
import { ItineraryCards } from "@/components/itinerary";
import { Mdx } from "@/components/mdx";
import { PropertyMap } from "@/components/property-map";
import { SelectionCards } from "@/components/selection-mdx";
import { YearChart } from "@/components/season";
import { TourCards } from "@/components/tour";
import { getArrival, getArticles, getBundle, getComparisonsIndex, getGuideHome, getGuideOverview, getItinerariesIndex, getItineraryHub, getLanding, getOpenSections, getRaioX, getSeason, getSelectionsIndex, getToursIndex, latest, publishedGuides } from "@/lib/data";
import { formatDate, plural, staysSoonText } from "@/lib/format";
import { cityEntity, cityPlace, imageEntity, publisherEntity, websiteEntity } from "@/lib/entities";
import { pageMetadata } from "@/lib/metadata";
import { absoluteUrl, requireSite } from "@/lib/site";
import { isEvent } from "@/lib/tours";

const PORTAL_TITLE = "guias de onde ficar no Brasil";
const PORTAL_INTRO = "Guias locais de hospedagem com dados verificáveis: caminhada medida pelo trajeto, estrutura confirmada e links diretos para reservar.";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireSite(await siteParam());
  if (site.kind === "portal") return pageMetadata(site, { title: `${site.name}: ${PORTAL_TITLE}`, description: PORTAL_INTRO, path: "/", absoluteTitle: true });
  const fm = (await getGuideHome(site.destination))?.frontmatter;
  return pageMetadata(site, { title: fm?.title ?? site.name, description: fm?.description ?? site.tagline, path: "/", photo: fm?.fotos[0], absoluteTitle: true });
}

export default async function Home() {
  const site = requireSite(await siteParam());
  return site.kind === "portal" ? <PortalHome site={site} /> : <GuideHome site={site} />;
}

async function PortalHome({ site }: { site: Site }) {
  const cards = await Promise.all(
    (await publishedGuides()).map(async (g) => ({ guide: g, raio: await getRaioX(g.destination), bundle: await getBundle(g.destination) })),
  );
  return (
    <div className="space-y-12">
      <PageHeader
        title="Escolha o destino. Depois, a hospedagem certa."
        intro={PORTAL_INTRO}
      />
      <form action="/busca" method="get" className="flex max-w-xl gap-2" role="search">
        <label htmlFor="q" className="sr-only">Buscar destino</label>
        <input id="q" name="q" placeholder="Buscar destino" className="flex-1 rounded-lg border border-line bg-paper px-4 py-2" />
        <button className="rounded-lg bg-accent px-4 py-2 text-accent-ink">Buscar</button>
      </form>
      <section id="destinos" className="space-y-4">
        <h2 className="font-serif text-2xl font-semibold">Destinos</h2>
        <ul className="grid gap-4 md:grid-cols-2">
          {cards.map(({ guide, raio, bundle }) => (
            <li key={guide.slug} className="rounded-xl border border-line bg-paper p-5">
              <h3 className="font-serif text-xl font-semibold">
                <Link href={`/destinos/${guide.destination}`} className="hover:underline">
                  {bundle.config.name}
                </Link>
              </h3>
              <p className="mt-1 text-sm text-muted">{guide.tagline}</p>
              <p className="mt-3 text-sm">{bundle.hasStays ? `${raio.total} hospedagens no guia` : "Hospedagens em breve"}</p>
            </li>
          ))}
        </ul>
      </section>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            publisherEntity(site),
            websiteEntity(site),
            {
              "@type": "ItemList",
              name: "Destinos com guia",
              numberOfItems: cards.length,
              itemListElement: cards.map(({ guide, bundle }, i) => ({ "@type": "ListItem", position: i + 1, name: bundle.config.name, url: absoluteUrl(site, `/destinos/${guide.destination}`) })),
            },
          ],
        }}
      />
    </div>
  );
}

async function GuideHome({ site }: { site: GuideSite }) {
  const dest = site.destination;
  const [home, bundle, overview, selections, articles, comparisons, tours, open, arrival, season, itineraries, itineraryHub] = await Promise.all([
    getGuideHome(dest),
    getBundle(dest),
    getGuideOverview(dest),
    getSelectionsIndex(dest),
    getArticles(dest),
    getComparisonsIndex(dest),
    getToursIndex(dest),
    getOpenSections(dest),
    getArrival(dest),
    getSeason(dest),
    getItinerariesIndex(dest),
    getItineraryHub(dest),
  ]);
  if (!overview) notFound();
  const { config, beach } = bundle;
  const fm = home?.frontmatter;
  const anchors = bundle.places.filter((p) => p.isAnchor);
  const anchor = bundle.places.find((p) => p.slug === mainAnchor(config));
  const orderedAnchors = [...anchors].sort((a, b) => Number(b.slug === anchor?.slug) - Number(a.slug === anchor?.slug));
  const landings = (await Promise.all(config.landings.map((l) => getLanding(dest, l.slug)))).filter((l) => l?.indexable).map((l) => l!);
  const combined = selections.filter((s) => s.indexable);
  const [heroPhoto, ...cityPhotos] = fm?.fotos ?? [];
  const timed = overview.regions.filter((r) => r.medianMin !== undefined);
  const updated = latest(fm?.updated, overview.updated);
  const questions = [
    ...toQuestions(fm?.perguntas ?? []),
    ...dataQuestions(
      overview,
      config,
      anchor,
      landings.map((l) => ({ title: l.landing.title, count: l.properties.length, nearest: l.properties[0]?.name.trim() })),
    ),
  ];

  return (
    <div className="space-y-14">
      <GuideHero title={fm?.headline ?? site.name} intro={fm?.intro} photo={heroPhoto} />

      <section aria-label="Resposta rápida" className="max-w-3xl space-y-3 text-lg">
        {fm?.resposta && <p>{fm.resposta}</p>}
        {bundle.hasStays && <p>
          O guia reúne {plural(overview.total, "hospedagem", "hospedagens")} em {config.name}.
          {anchor && overview.measured > 0 && (
            <>
              {" "}Das {overview.measured} com trajeto medido, <strong>{overview.within10} ficam a até 10 minutos a pé {deLugar(anchor)}</strong>.
            </>
          )}
        </p>}
        <p className="text-sm text-muted">
          {updated && <>Atualizado em <time dateTime={updated}>{formatDate(updated)}</time>. </>}
          <Link href="/como-medimos" className="underline">Como medimos</Link>
        </p>
      </section>

      {!bundle.hasStays && (
        <section aria-labelledby="em-breve" className="max-w-3xl space-y-1 rounded-xl bg-accent-soft p-5">
          <h2 id="em-breve" className="font-semibold">Hospedagens em breve</h2>
          <p>{staysSoonText(config.name)}</p>
        </section>
      )}

      {bundle.hasStays && <Section id="encontre" title="Encontre uma hospedagem para sua viagem">
        <Shortcuts config={config} anchors={orderedAnchors} landings={landings.map((l) => l.landing)} beaches={beach && overview.regions.flatMap((r) => (beach.regions[r.slug] ? [{ slug: r.slug, phrase: beach.regions[r.slug]!.phrase }] : []))} />
        {combined.length > 0 && (
          <div className="space-y-3 pt-2">
            <h3 className="font-semibold">Combinações mais procuradas</h3>
            <SelectionCards items={combined} />
          </div>
        )}
      </Section>}

      {overview.picks.length > 0 && (
        <Section
          id="melhores"
          title={`Melhores hospedagens em ${config.name} para cada viagem`}
          intro={`Para cada perfil, a que atende ao critério com ${anchor ? `a menor caminhada ${ateLugar(anchor)}` : "os dados confirmados"}. Pagamento não muda a escolha.`}
        >
          <BestStays picks={overview.picks} regions={bundle.regions} anchor={anchor} beach={beach} />
        </Section>
      )}

      {(home?.body.trim() || cityPhotos.length > 0) && (
        <div className="space-y-6">
          {home?.body.trim() && <Mdx source={home.body} />}
          {cityPhotos.length > 0 && <CityGallery photos={cityPhotos} />}
          {cityPhotos.length > 0 && <p className="text-xs text-muted">Fotos reduzidas e recortadas para a web.</p>}
        </div>
      )}

      {fm && fm.dados.length > 0 && (
        <Section id="dados" title={`${config.name} em dados`} intro="Cada linha traz a fonte de onde o dado saiu.">
          <FactSheet caption={`${config.name} em dados`} items={fm.dados} />
        </Section>
      )}

      {bundle.hasStays && overview.regions.length > 0 && (
        <Section id="regioes" title={beach ? `Em qual praia ficar em ${config.name}?` : `Qual é a melhor região para ficar em ${config.name}?`} intro={beach ? "De norte a sul. Cada hospedagem conta na praia mais próxima dela." : anchor && timed.length > 0 ? `Da mais perto para a mais longe ${deLugar(anchor)}. O tempo é o do meio entre as hospedagens medidas em cada região.` : undefined}>
          <RegionGuide regions={overview.regions} notes={fm?.regioes ?? []} published={bundle.regions} anchor={anchor} beach={beach} />
        </Section>
      )}

      {overview.points.length > 0 && (
        <Section
          id="mapa"
          title={`Mapa das hospedagens em ${config.name}`}
          intro={
            overview.points.length === overview.total
              ? "Todas têm localização exata."
              : `${overview.points.length} de ${overview.total} hospedagens têm localização exata e aparecem no mapa. As outras têm só a localização aproximada; a ficha de cada uma mostra a ${beach ? "praia mais próxima" : "região"}.`
          }
        >
          <PropertyMap points={overview.points} anchors={orderedAnchors.map((a) => ({ name: a.name, kind: a.kind, lat: a.lat, lng: a.lng }))} label={`Mapa das hospedagens em ${config.name}`} />
        </Section>
      )}

      {bundle.hasStays && <Section id="numeros" title={`As hospedagens de ${config.name} em números`}>
        <div className="grid gap-4 md:grid-cols-2">
          {anchor && overview.measured > 0 && (
            <BarTable title={`Tempo a pé ${ateLugar(anchor)}`} note={`${overview.measured} hospedagens com trajeto medido`} unit="Hospedagens" bars={overview.walkBands} />
          )}
          {anchor && timed.length > 1 && (
            <BarTable
              title={`Minutos a pé ${ateLugar(anchor)}, por região`}
              note="Mediana das hospedagens medidas em cada região"
              unit="Minutos"
              bars={timed.map((r) => ({ label: r.name, value: r.medianMin! }))}
            />
          )}
          <BarTable title="Tipo de hospedagem" note={`${overview.total} hospedagens no guia`} unit="Hospedagens" bars={overview.kinds} />
          {overview.amenities.length > 0 && (
            <BarTable title="O que elas têm" note="Só o que está confirmado; quem não informou fica de fora" unit="Hospedagens" bars={overview.amenities} />
          )}
        </div>
      </Section>}

      {open.comparisons && comparisons.some((c) => c.indexable) && (
        <Section id="comparacoes" title={`Em dúvida sobre onde ficar em ${config.name}?`} intro="As dúvidas mais comuns, com os dois lados comparados.">
          <ComparisonCards items={comparisons.filter((c) => c.indexable).slice(0, 4)} />
          <p><Link href="/comparacoes" className="underline">Ver todas as comparações em {config.name}</Link></p>
        </Section>
      )}

      {season && (
        <Section id="quando-ir" title={`Quando ir a ${config.name}`}>
          <p className="max-w-3xl">{season.frontmatter.resposta}</p>
          <YearChart season={season.frontmatter} city={config.name} />
          <p><Link href="/quando-ir" className="underline">Ver {config.name} mês a mês, com os eventos do ano</Link></p>
        </Section>
      )}

      {open.tours && (
        <Section id="o-que-fazer" title={`O que fazer em ${config.name}`}>
          <TourCards items={tours.filter((t) => !isEvent(t)).slice(0, 3)} />
          <p><Link href="/o-que-fazer" className="underline">Ver todos os passeios em {config.name}</Link></p>
        </Section>
      )}

      {open.roteiros && itineraryHub && (
        <Section id="roteiros" title={`Quantos dias ficar em ${config.name}`}>
          <p className="max-w-3xl">{itineraryHub.frontmatter.resposta}</p>
          <ItineraryCards items={itineraries} />
          <p><Link href="/o-que-fazer/roteiros" className="underline">Comparar os roteiros em {config.name}</Link></p>
        </Section>
      )}

      {arrival && (
        <Section id="como-chegar" title={`Como chegar a ${config.name}`}>
          <p className="max-w-3xl">{arrival.frontmatter.resposta}</p>
          <p><Link href="/como-chegar" className="underline">Ver rotas de carro, ônibus e avião</Link></p>
        </Section>
      )}

      {questions.length > 0 && (
        <Section id="perguntas" title={`Perguntas sobre onde ficar em ${config.name}`}>
          <QuestionList items={questions} />
        </Section>
      )}

      {articles.length > 0 && (
        <Section id="guia" title={`Leia também sobre ${config.name}`}>
          <ul className="space-y-2">
            {articles.map((a) => (
              <li key={a.slug}><Link href={`/guia/${a.slug}`} className="underline">{a.title}</Link></li>
            ))}
          </ul>
        </Section>
      )}

      {fm && fm.fontes.length > 0 && (
        <p className="text-xs text-muted">
          Fontes sobre a cidade:{" "}
          {fm.fontes.map((f, i) => (
            <span key={f.url}>{i > 0 && " · "}<a href={f.url} className="underline">{f.titulo}</a></span>
          ))}
        </p>
      )}

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            publisherEntity(site),
            websiteEntity(site),
            {
              "@type": "WebPage",
              name: fm?.title ?? site.name,
              description: fm?.description ?? site.tagline,
              url: absoluteUrl(site, "/"),
              inLanguage: "pt-BR",
              isPartOf: { "@id": websiteEntity(site)["@id"] },
              publisher: { "@id": publisherEntity(site)["@id"] },
              ...(fm && fm.fontes.length > 0 ? { citation: fm.fontes.map((f) => f.url) } : {}),
              ...(updated ? { dateModified: updated } : {}),
              ...(heroPhoto ? { primaryImageOfPage: imageEntity(site, heroPhoto) } : {}),
              about: {
                ...cityEntity(site, config.name, fm?.mesmo_que, cityPlace(bundle.places, config, home)),
                // Bate-volta fica em outra cidade.
                ...(tours.length > 0
                  ? { includesAttraction: tours.filter((t) => t.tipo !== "bate_volta" && !isEvent(t)).map((t) => ({ "@type": "TouristAttraction", name: t.nome, url: absoluteUrl(site, `/o-que-fazer/${t.slug}`), ...(t.mesmo_que.length > 0 ? { sameAs: t.mesmo_que } : {}) })) }
                  : {}),
              },
            },
            ...(overview.picks.length > 0
              ? [
                  {
                    "@type": "ItemList",
                    name: `Melhores hospedagens em ${config.name} para cada viagem`,
                    itemListElement: overview.picks.map((p, i) => ({
                      "@type": "ListItem",
                      position: i + 1,
                      url: absoluteUrl(site, `/hospedagem/${p.property.slug}`),
                      name: p.property.name,
                    })),
                  },
                ]
              : []),
            ...faqGraph(questions),
          ],
        }}
      />
    </div>
  );
}
