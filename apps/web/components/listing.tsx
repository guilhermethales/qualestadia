import Link from "next/link";
import {
  ateLugar,
  deLugar,
  effectiveMeasurement,
  type Place,
  type Property,
  type SortSpec,
} from "@qe/domain";
import { getAnchorsIndex, getArticles, getComparisonsIndex, getLandingsIndex, getOpenSections, getRegionsIndex, latest, type Bundle } from "@/lib/data";
import { plural } from "@/lib/format";
import { amenityBars, kindBars, mapPoints, regionOverview, walkBands, type Bar } from "@/lib/guide-overview";
import { cardData, compareTable, listingQuestions, metrics, profileScores, stripPhotoBase, type CompareTable, type Metric, type ProfileScore } from "@/lib/listing";
import { TOUR_SECTIONS } from "@qe/content";
import { TOUR_SECTION_LABEL } from "@/lib/tours";
import { sourcesNote } from "@/lib/listing-facts";
import { CARDS_STEP } from "@/lib/cards";
import { absoluteUrl } from "@/lib/site";
import type { GuideSite } from "@qe/sites";
import { BarTable, QuestionList, Section } from "./guide-home";
import { JsonLd } from "./layout";
import { ListingExplorer } from "./listing-explorer";
import type { ListPageType } from "./property";
import { PropertyMap } from "./property-map";

/**
 * Template das páginas de lista (perto de um ponto, faceta, região, seleção e catálogo). Tudo sai dos
 * dados publicados; página nova ganha os blocos sem código.
 */

/** Lista em cartões, com a mesma aparência em todas as páginas. */
export function PropertyGrid({ properties, bundle, anchor, pageType, columns = 4, note, sort }: {
  properties: Property[];
  bundle: Pick<Bundle, "regions" | "config" | "beach">;
  anchor?: Place;
  pageType: ListPageType;
  columns?: 3 | 4;
  note?: (p: Property) => string | undefined;
  /** Ordem da lista: na ordem do guia, o divisor diz que as sem medição seguem por região. */
  sort?: SortSpec;
}) {
  // Só os primeiros cartões levam as 3 fotos no HTML; os outros, a capa (ver `lib/cards.ts`).
  const { base, cards } = stripPhotoBase(
    properties.map((p, i) => {
      const c = cardData(p, { anchor: anchor?.slug, regions: bundle.regions, config: bundle.config, beach: bundle.beach, note: note?.(p) });
      return i < CARDS_STEP ? c : { ...c, photos: c.photos.slice(0, 1) };
    }),
  );
  return (
    <ListingExplorer
      cards={cards}
      photoBase={base}
      pageType={pageType}
      columns={columns}
      anchorLabel={anchor && ateLugar(anchor)}
      defaultSortLabel={sortLabel(sort, anchor)}
      note={sourcesNote(properties)}
      divider={unmeasuredDivider(properties, anchor, sort)}
      updated={latest(...properties.map((p) => p.updatedAt))}
    />
  );
}

/** Nome da ordem que a lista já tem, no seletor "Ordenar". */
function sortLabel(sort: SortSpec | undefined, anchor: Place | undefined): string {
  if (sort === "name") return "Ordem alfabética";
  if (sort === "complete") return "Fichas mais completas";
  if (typeof sort === "object" && "nearest" in sort) return "Ordem da seleção";
  return anchor ? `Mais perto ${deLugar(anchor)}` : "Ordem do guia";
}

/**
 * Onde acabam as hospedagens com tempo a pé medido. Só quando a lista começa por elas (ordem do guia,
 * por tempo a pé) e há outras depois.
 */
function unmeasuredDivider(properties: Property[], anchor: Place | undefined, sort: SortSpec | undefined) {
  if (!anchor) return undefined;
  const measured = (p: Property) => effectiveMeasurement(p, { place: anchor.slug }, "walk")?.durationS !== undefined;
  const at = properties.findIndex((p) => !measured(p));
  if (at <= 0 || properties.slice(at).some(measured)) return undefined;
  const byRegion = typeof sort === "object" && "guide" in sort && new Set(properties.slice(at).map((p) => p.region)).size > 1;
  return {
    at,
    text: `Daqui em diante, sem tempo a pé medido ${ateLugar(anchor)}: localização aproximada ou ainda não medida${byRegion ? `, das regiões mais perto ${deLugar(anchor)} para as mais longe` : ""}.`,
  };
}

export function Metrics({ items }: { items: Metric[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      {items.map((m) => (
        <div key={m.label} className="flex flex-col-reverse justify-end rounded-xl border border-line bg-paper p-4">
          <dt className="text-sm text-muted">{m.label}</dt>
          <dd className="font-serif text-2xl font-semibold whitespace-nowrap">{m.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "Super trunfo": nota de 0 a 10 por perfil de viajante, com o critério e a conta à vista. */
export function ProfileTable({ rows, city }: { rows: ProfileScore[]; city: string }) {
  const compare = rows.some((r) => r.cityScore !== undefined);
  return (
    <Scroll label="Para quem é">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="border-b border-line text-muted">
          <tr>
            <th scope="col" className="p-3 font-medium">Perfil</th>
            <th scope="col" className="p-3 font-medium">Nota</th>
            {compare && <th scope="col" className="p-3 font-medium">Em {city}</th>}
            <th scope="col" className="p-3 font-medium">O que conta</th>
            <th scope="col" className="p-3 font-medium">Quantas atendem</th>
            <th scope="col" className="p-3 font-medium">Comece por</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.profile} className="border-b border-line last:border-0">
              <th scope="row" className="p-3 font-semibold whitespace-nowrap">{r.profile}</th>
              <td className="p-3">
                {r.score === undefined ? (
                  <span className="whitespace-nowrap text-muted">Sem nota</span>
                ) : (
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <span className="w-10 font-semibold tabular-nums">{r.score}/10</span>
                    <span aria-hidden className="h-2 w-20 overflow-hidden rounded-r bg-accent-soft">
                      <span className="block h-full rounded-r bg-accent" style={{ width: `${r.score * 10}%` }} />
                    </span>
                  </span>
                )}
              </td>
              {compare && <td className="p-3 tabular-nums text-muted">{r.cityScore === undefined ? "—" : `${r.cityScore}/10`}</td>}
              <td className="p-3">{r.criterion}</td>
              <td className="p-3 text-muted">{r.evidence}</td>
              <td className="p-3">
                {r.pick ? (
                  <>
                    <Link href={`/hospedagem/${r.pick.slug}`} className="underline">{r.pick.name}</Link>
                    {r.pick.detail && <span className="block text-xs text-muted">{r.pick.detail}</span>}
                  </>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

export function ComparisonTable({ table, caption }: { table: CompareTable; caption: string }) {
  return (
    <Scroll label={caption} tall>
      <table className="w-full min-w-[960px] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="sticky top-0 left-0 z-20 border-b border-line bg-paper p-3 font-medium">Hospedagem</th>
            {table.columns.map((c) => <th key={c} scope="col" className="sticky top-0 z-10 border-b border-line bg-paper p-3 font-medium">{c}</th>)}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r) => (
            <tr key={r.slug}>
              <th scope="row" className="sticky left-0 max-w-52 border-b border-line bg-paper p-3 font-semibold">
                <Link href={`/hospedagem/${r.slug}`} className="hover:underline">{r.name}</Link>
              </th>
              {r.cells.map((c, i) => (
                <td key={table.columns[i]} className={`border-b border-line p-3 ${c === "A confirmar" ? "text-muted" : ""}`}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

function Scroll({ label, tall, children }: { label: string; tall?: boolean; children: React.ReactNode }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className={`relative isolate overflow-auto rounded-xl border border-line bg-paper ${tall ? "max-h-[560px]" : ""}`}>
      {children}
    </div>
  );
}

export interface ListingProps {
  site: GuideSite;
  bundle: Bundle;
  /** Caminho da página, sem parâmetros. */
  path: string;
  title: string;
  /** Completa "hospedagens …": "perto do Largo das Forras", "com piscina em Tiradentes". */
  subject: string;
  properties: Property[];
  /** Todas as do destino, para comparar as notas. */
  all: Property[];
  anchor?: Place;
  /** Enquadra o mapa nas hospedagens, e não na âncora. */
  fitMap?: boolean;
}

/** Resposta curta no topo das páginas de faceta, região e "perto de": a frase que a busca e as IAs citam. */
export function ListingAnswer({ properties, subject, anchor, bundle, nearMin }: Pick<ListingProps, "properties" | "subject" | "anchor" | "bundle"> & { /** Páginas "perto de": a lista só tem as que ficam a até tantos minutos a pé. */ nearMin?: number }) {
  if (properties.length === 0) return null;
  return (
    <div className="max-w-3xl space-y-2 text-lg">
      <p><ListingSummary properties={properties} subject={subject} anchor={anchor} bundle={bundle} nearMin={nearMin} /></p>
      {anchor && nearMin && (
        <p className="text-base text-muted">
          Só entra quem tem localização exata e trajeto medido. Para ver as outras, abra <Link href="/hospedagens" className="underline">todas as hospedagens</Link>.
        </p>
      )}
    </div>
  );
}

/** Quantas são e quantas ficam a até 10 min a pé da âncora. Sem citar hospedagem: o primeiro cartão já mostra a mais perto. */
function ListingSummary({ properties, subject, anchor, bundle, nearMin }: Pick<ListingProps, "properties" | "subject" | "anchor" | "bundle"> & { nearMin?: number }) {
  const n = properties.length;
  if (anchor && nearMin)
    return <>{plural(n, "hospedagem", "hospedagens")} de {bundle.config.name} {n === 1 ? "fica" : "ficam"} a até {nearMin} minutos a pé {deLugar(anchor)}.</>;
  const near = anchor ? properties.filter((p) => (effectiveMeasurement(p, { place: anchor.slug }, "walk")?.durationS ?? Infinity) <= 600).length : 0;
  return (
    <>
      O guia reúne {plural(n, "hospedagem", "hospedagens")} {subject}.
      {anchor && near > 0 && <> {near === n ? (n === 1 ? "Ela fica" : "Todas ficam") : <>{near} {near === 1 ? "fica" : "ficam"}</>} a até 10 minutos a pé {deLugar(anchor)}, pelo trajeto medido.</>}
    </>
  );
}

/** Blocos depois da lista: para quem é, comparação, mapa, gráficos, perguntas e páginas vizinhas. */
export async function ListingInsights(props: ListingProps) {
  const { site, bundle, path, title, subject, properties, all, anchor } = props;
  const { config } = bundle;
  if (properties.length === 0) return null;
  const base = `${plural(properties.length, "hospedagem", "hospedagens")} ${subject}`;
  const walks = anchor ? properties.flatMap((p) => effectiveMeasurement(p, { place: anchor.slug }, "walk")?.durationS ?? []) : [];
  const points = mapPoints(properties, anchor?.slug);
  const regions = anchor ? regionOverview(properties, bundle.regions, anchor.slug).filter((r) => r.medianMin !== undefined) : [];
  const amenities = amenityBars(properties, config);
  const table = compareTable(properties, { anchor, regions: bundle.regions, config, beach: bundle.beach, attributes: bundle.attributes });
  const questions = listingQuestions(properties, subject, anchor);
  const orderedAnchors = bundle.places.filter((p) => p.isAnchor).sort((a, b) => Number(b.slug === anchor?.slug) - Number(a.slug === anchor?.slug));
  const updated = latest(...properties.map((p) => p.updatedAt));

  return (
    <>
      {properties.length >= 3 && (
        <Section
          id="para-quem"
          title={`Para quem são as hospedagens ${subject}?`}
          intro={`A nota diz quantas, de cada 10, atendem ao perfil. Conta: ${base}. Só vale o que está confirmado.`}
        >
          <ProfileTable rows={profileScores(properties, all, anchor?.slug)} city={config.name} />
        </Section>
      )}

      {table.rows.length > 1 && (
        <Section
          id="comparar"
          title={`Compare as hospedagens ${subject}`}
          intro={`${table.total > table.rows.length ? `As ${table.rows.length} primeiras da lista, lado a lado.` : "Todas, lado a lado."} “A confirmar” quer dizer que o anúncio não informa, não que falta.`}
        >
          <ComparisonTable table={table} caption={`Comparação das hospedagens ${subject}`} />
        </Section>
      )}

      {points.length > 0 && (
        <Section
          id="mapa"
          title={`Mapa das hospedagens ${subject}`}
          intro={points.length === properties.length ? undefined : `${points.length} de ${properties.length} têm localização exata e aparecem no mapa.`}
        >
          <PropertyMap points={points} anchors={orderedAnchors.map((a) => ({ name: a.name, kind: a.kind, lat: a.lat, lng: a.lng }))} label={`Mapa das hospedagens ${subject}`} fit={props.fitMap} />
        </Section>
      )}

      {properties.length >= 3 && (
        <Section id="numeros" title={`Hospedagens ${subject} em números`}>
          <div className="grid gap-4 md:grid-cols-2">
            {anchor && walks.length > 0 && <BarTable title={`Tempo a pé ${ateLugar(anchor)}`} note={plural(walks.length, "hospedagem com trajeto medido", "hospedagens com trajeto medido")} unit="Hospedagens" bars={trimEmptyTail(walkBands(walks))} />}
            {anchor && regions.length > 1 && <BarTable title={`Minutos a pé ${ateLugar(anchor)}, por região`} note="Mediana das hospedagens medidas em cada região" unit="Minutos" bars={regions.map((r) => ({ label: r.name, value: r.medianMin! }))} />}
            <BarTable title="Tipo de hospedagem" note={base} unit="Hospedagens" bars={kindBars(properties)} />
            {amenities.length > 0 && <BarTable title="O que elas têm" note={`${base}. Só o confirmado`} unit="Hospedagens" bars={amenities} />}
          </div>
        </Section>
      )}

      {questions.length > 0 && (
        <Section id="perguntas" title="Perguntas frequentes"><QuestionList items={questions} /></Section>
      )}

      <RelatedPages bundle={bundle} dest={site.destination} path={path} />

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "CollectionPage",
              name: title,
              url: absoluteUrl(site, path),
              inLanguage: "pt-BR",
              ...(updated ? { dateModified: updated } : {}),
              about: anchor
                ? { "@type": "Place", name: anchor.name, geo: { "@type": "GeoCoordinates", latitude: anchor.lat, longitude: anchor.lng } }
                : { "@type": "Place", name: config.name },
              mainEntity: {
                "@type": "ItemList",
                name: title,
                numberOfItems: properties.length,
                itemListElement: properties.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(site, `/hospedagem/${p.slug}`), name: p.name.trim() })),
              },
            },
            ...(questions.length > 0
              ? [{ "@type": "FAQPage", mainEntity: questions.map((q) => ({ "@type": "Question", name: q.question, acceptedAnswer: { "@type": "Answer", text: q.answer } })) }]
              : []),
          ],
        }}
      />
    </>
  );
}

/** Faixas vazias depois da última com hospedagem só ocupam espaço ("perto de" acaba em 10 min). */
function trimEmptyTail(bars: Bar[]): Bar[] {
  return bars.slice(0, bars.findLastIndex((b) => b.value > 0) + 1);
}

/** Links para as outras listas do guia: só as que passam do mínimo de resultados. */
export async function RelatedPages({ bundle, dest, path }: { bundle: Bundle; dest: string; path: string }) {
  const { config } = bundle;
  const [anchors, regions, landings, comparisons, open, articles] = await Promise.all([
    getAnchorsIndex(dest),
    getRegionsIndex(dest),
    getLandingsIndex(dest),
    getComparisonsIndex(dest),
    getOpenSections(dest),
    getArticles(dest),
  ]);
  const links = [
    ...bundle.places.filter((p) => anchors.some((a) => a.slug === p.slug && a.indexable)).map((p) => ({ href: `/perto-de/${p.slug}`, label: `Hospedagens perto ${deLugar(p)}` })),
    ...landings.flatMap((l) => (l.indexable ? [{ href: `/hospedagens/${l.landing.slug}`, label: l.landing.title }] : [])),
    ...bundle.regions.filter((r) => regions.some((x) => x.slug === r.slug && x.indexable)).map((r) => ({ href: `/regioes/${r.slug}`, label: bundle.beach?.regions[r.slug] ? `Hospedagens ${bundle.beach.regions[r.slug]!.phrase}` : `Região ${r.name}` })),
    ...comparisons.filter((c) => c.indexable).map((c) => ({ href: `/comparacoes/${c.slug}`, label: c.label })),
    ...articles.map((a) => ({ href: `/guia/${a.slug}`, label: a.title })),
    ...(open.season ? [{ href: "/quando-ir", label: `Quando ir a ${config.name}` }] : []),
    ...(open.tours ? [{ href: "/o-que-fazer", label: `O que fazer em ${config.name}` }] : []),
    ...TOUR_SECTIONS.filter((s) => open[s]).map((s) => ({ href: `/o-que-fazer/${s}`, label: `${TOUR_SECTION_LABEL[s]} em ${config.name}` })),
    ...(open.arrival ? [{ href: "/como-chegar", label: `Como chegar a ${config.name}` }] : []),
    { href: "/", label: `Onde ficar em ${config.name}` },
  ].filter((l) => l.href !== path);
  return (
    <Section id="veja-tambem" title="Veja também">
      <ul className="flex flex-wrap gap-2 text-sm">
        {links.map((l) => (
          <li key={l.href}><Link href={l.href} className="block rounded-full border border-line bg-paper px-4 py-2 hover:border-accent">{l.label}</Link></li>
        ))}
      </ul>
    </Section>
  );
}

/** Os números da lista. Com `summary` (páginas sem a resposta no topo), abre com a frase que a busca e as IAs citam. */
export function ListingMetrics({ properties, anchor, summary }: {
  properties: Property[];
  anchor?: Place;
  summary?: Pick<ListingProps, "subject" | "bundle">;
}) {
  if (properties.length === 0) return null;
  if (!summary) return <Metrics items={metrics(properties, anchor)} />;
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-lg"><ListingSummary properties={properties} anchor={anchor} {...summary} /></p>
      <Metrics items={metrics(properties, anchor)} />
    </div>
  );
}
