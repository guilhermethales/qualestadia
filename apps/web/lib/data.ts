import { cacheLife, cacheTag } from "next/cache";
import { notFound } from "next/navigation";
import { getCatalogReader } from "@qe/catalog";
import { guides, type GuideSite, type NavItem } from "@qe/sites";
import {
  beachLine,
  hasCityContent,
  listArticles,
  listComparisons,
  listItineraries,
  listNews,
  listSelections,
  listTours,
  loadArrival,
  loadSeason,
  loadArticle,
  loadAttributeDefinitions,
  loadComparison,
  loadDestinationConfig,
  loadDestinationGeography,
  loadGuideHome,
  loadItinerary,
  loadItineraryHub,
  loadPortalDestination,
  loadQuiz,
  loadSelection,
  loadTour,
  MIN_SECTION_PAGES,
  type StaysBlock,
  type TourSection,
} from "@qe/content";
import {
  applyCriteria,
  beachFilter,
  cityStays,
  criteriaReferences,
  DEFAULT_MIN_RESULTS,
  defaultSort,
  effectiveMeasurement,
  isBookable,
  mainAnchor,
  neighborMunicipality,
  tokenToCriterion,
  type AttributeDefinition,
  type Criterion,
  type DestinationConfig,
  type Place,
  type Property,
  type Region,
  type SortSpec,
} from "@qe/domain";

import { beachGuide, coastOrder, type BeachGuide } from "./beach";
import { amenityBars, bestPicks, defaultPicks, kindBars, type MapPoint, mapPoints, regionOverview, walkBands, walkSeconds } from "./guide-overview";
import { comparisonLabel } from "./comparison";
import { brasiliaDay, mergeNews, type NewsItem } from "./news";
import { rankingGroups, type RankingGroup } from "./guide-score";
import { priceBenchmarks } from "./price-comparison";
import { walkSurvey } from "./survey";
import { cityEvents, isAttraction, isTrail } from "./tours";
import { extraCardPhotos, nearby } from "./listing";
import type { CardPhotos } from "./cards";
import { decodeTrip } from "./quiz";
import { matchStays, stayRows, type StayMatch } from "./quiz-stays";
import { similarIndex, stayPicks, type SimilarStay, type StayPicks } from "./stays";

/** Data mais recente (AAAA-MM-DD) entre as dadas; `undefined` se nenhuma. */
export function latest(...dates: (string | undefined)[]): string | undefined {
  return dates.reduce<string | undefined>((a, d) => (d && (!a || d > a) ? d : a), undefined);
}

/**
 * Camada de leitura do web. Toda leitura passa por aqui com `use cache` + tags,
 * para que o worker (F1) revalide só o que mudou: POST /api/revalidate {tags}.
 * Tags: destination:<d> · property:<d>/<slug> · collection:<d>/<slug> · poi:<d>/<slug> · facet:<d>/<slug>
 */

export interface Bundle {
  config: DestinationConfig;
  /** Tem versão publicada. `false` = guia só com conteúdo ("hospedagens em breve"). */
  hasStays: boolean;
  isDemo: boolean;
  regions: Region[];
  places: Place[];
  attributes: AttributeDefinition[];
  /** Destino sem âncora a pé: a praia mais próxima no lugar da caminhada (`lib/beach.ts`). */
  beach?: BeachGuide;
}

/**
 * Bundle do destino. Sem versão publicada, a cidade que já tem conteúdo (`hasCityContent`) abre só
 * com ele, e regiões e lugares vêm do `geografia.yaml`, se houver; sem conteúdo, `null` (fora do ar).
 * Quando a primeira versão é publicada, a tag do destino revalida e as hospedagens entram sozinhas.
 */
export async function findBundle(dest: string): Promise<Bundle | null> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await getCatalogReader().destination(dest);
  if (b) return { ...b, hasStays: true, attributes: [...b.attributes.values()], ...beachOf(b.config, b.regions) };
  if (!hasCityContent(dest)) return null;
  const geo = loadDestinationGeography(dest);
  const config = loadDestinationConfig(dest);
  return {
    config,
    hasStays: false,
    isDemo: false,
    regions: geo?.regions ?? [],
    ...beachOf(config, geo?.regions ?? []),
    places: geo?.places ?? [],
    attributes: loadAttributeDefinitions(),
  };
}

/** Destino de praia: as praias e as regiões na ordem da costa, em todo lugar que as lista. */
function beachOf(config: DestinationConfig, regions: Region[]): Partial<Pick<Bundle, "beach" | "regions">> {
  // Destino com âncora não lê o `geografia.yaml` aqui: nada nele depende das praias.
  const geo = beachFilter(config) && loadDestinationGeography(config.slug);
  const beach = geo && beachGuide(config, beachLine(geo));
  return beach ? { beach, regions: coastOrder(regions, beach) } : {};
}

/**
 * Para as páginas de um guia: destino sem versão publicada nem conteúdo não existe para o site (404).
 * Fora do `use cache`, porque o `notFound()` é uma exceção de controle.
 */
export async function getBundle(dest: string): Promise<Bundle> {
  const b = await findBundle(dest);
  if (!b) notFound();
  return b;
}

/** Para as páginas de hospedagem (listas, seleções, fichas): 404 enquanto o destino não tem versão publicada. */
export async function getStaysBundle(dest: string): Promise<Bundle> {
  const b = await getBundle(dest);
  if (!b.hasStays) notFound();
  return b;
}

/**
 * Guias no ar, na ordem do registro (`sites/`): com versão publicada ou só com conteúdo. Os destinos
 * entram um de cada vez: os outros ficam fora do portal, dos sitemaps e das páginas geradas.
 */
export async function publishedGuides(): Promise<GuideSite[]> {
  const live = await Promise.all(guides.map(async (g) => (await findBundle(g.destination)) !== null));
  return guides.filter((_, i) => live[i]);
}

/** Guias com hospedagens publicadas: só eles geram páginas de lista, seleção e ficha. */
export async function guidesWithStays(): Promise<GuideSite[]> {
  const stays = await Promise.all(guides.map(async (g) => (await findBundle(g.destination))?.hasStays));
  return guides.filter((_, i) => stays[i]);
}

/**
 * Parâmetros de rota que dependem de hospedagens publicadas. Com Cache Components, o Next recusa o build
 * se `generateStaticParams` devolve lista vazia, e é o que acontece num banco sem nenhuma versão no ar
 * (ambiente novo, antes da primeira publicação). Sem parâmetros, devolve um só, do portal: as páginas de
 * guia respondem 404 para ele (`requireGuide`), e as reais continuam saindo sob demanda.
 */
export function staysParams<K extends string>(params: ({ site: string } & Record<K, string>)[], key: K): ({ site: string } & Record<K, string>)[] {
  return params.length > 0 ? params : [{ site: "portal", [key]: "_" } as { site: string } & Record<K, string>];
}

/** A região numa frase, com a preposição ("no Centro Histórico de X"): o `na_frase` do `geografia.yaml`. */
export async function getRegionPhrase(dest: string, region: string): Promise<string | undefined> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return loadDestinationGeography(dest)?.regions.find((r) => r.slug === region)?.phrase;
}

/** Fotos depois da capa, para os cartões das listas (`lib/cards.ts`). */
export async function getCardPhotos(dest: string): Promise<CardPhotos> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return extraCardPhotos(await getCatalogReader().listProperties(dest));
}

export async function listProperties(dest: string, criteria?: Criterion, sort?: SortSpec): Promise<Property[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return getCatalogReader().listProperties(dest, { criteria, sort });
}

/**
 * Hospedagens das listas "em <cidade>": sem as das regiões vizinhas (`cityStays`), que têm a página da
 * região e a ficha. `listProperties` continua com todas.
 */
export async function listCityStays(dest: string, criteria?: Criterion, sort?: SortSpec): Promise<Property[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const all = await getCatalogReader().listProperties(dest, { criteria, sort });
  const b = await findBundle(dest);
  return b ? cityStays(all, b.config, criteria) : all;
}

export async function getProperty(dest: string, slug: string): Promise<Property | null> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `property:${dest}/${slug}`);
  return getCatalogReader().getProperty(dest, slug);
}

/**
 * Cálculos em andamento, por destino. O build gera dezenas de fichas ao mesmo tempo com o cache ainda
 * vazio: sem isto, cada uma compararia o catálogo inteiro. Nada fica guardado aqui depois da resposta.
 */
const similarInFlight = new Map<string, Promise<Record<string, SimilarStay[]>>>();

function readSimilarIndex(dest: string, b: Bundle) {
  const running = similarInFlight.get(dest);
  if (running) return running;
  const started = getCatalogReader()
    .listProperties(dest, { sort: defaultSort(b.config, b.regions) })
    .then((all) => similarIndex(all, b))
    .finally(() => similarInFlight.delete(dest));
  similarInFlight.set(dest, started);
  return started;
}

/** Parecidas de todas as hospedagens do destino, para cada ficha ler só a sua linha. */
async function getSimilarIndex(dest: string): Promise<Record<string, SimilarStay[]>> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await findBundle(dest);
  return b ? readSimilarIndex(dest, b) : {};
}

/** Preços da cidade por fonte, ocupação e tipo de dia: a régua dos gráficos de preço da ficha. */
export async function getPriceBenchmarks(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const [all, b] = await Promise.all([getCatalogReader().listProperties(dest), findBundle(dest)]);
  return b ? priceBenchmarks(all, b.config) : {};
}

/** Parecidas com uma hospedagem, para o fim da ficha. */
export async function getSimilarStays(dest: string, slug: string): Promise<{ property: Property; shared: string[] }[]> {
  const similar = (await getSimilarIndex(dest))[slug] ?? [];
  const found = await Promise.all(similar.map(async (s) => ({ property: await getProperty(dest, s.slug), shared: s.shared })));
  return found.flatMap(({ property, shared }) => (property && isBookable(property) ? [{ property, shared }] : []));
}

/**
 * As até 4 hospedagens do "Onde ficar" das páginas de conteúdo (`StayPicksSection`). Em cache só as
 * escolhidas: com o catálogo inteiro em cache, cada página levava todas as hospedagens no build.
 */
export async function getStayPicks(dest: string, spec?: StaysBlock): Promise<StayPicks | null> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await findBundle(dest);
  if (!b?.hasStays) return null;
  const all = await getCatalogReader().listProperties(dest, { sort: defaultSort(b.config, b.regions) });
  return stayPicks(all, b.config, b.places, spec) ?? null;
}

/** Hospedagens a até `NEAR_MIN` minutos a pé de um ponto, da mais perto para a mais longe (páginas /perto-de/). */
export async function listNearby(dest: string, place: string): Promise<Property[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `poi:${dest}/${place}`);
  return nearby(await getCatalogReader().listProperties(dest, { sort: { walkTime: place } }), place);
}

/**
 * Prévia de `listNearby` para as páginas de conteúdo: quantas são, os primeiros cartões e os pontos do
 * mapa. Cada página guarda no build as entradas de cache que leu; a lista inteira pesava megabytes em cada uma.
 */
export async function getNearbyPreview(dest: string, place: string, cards: number): Promise<{ count: number; items: Property[]; points: MapPoint[] }> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `poi:${dest}/${place}`);
  const near = nearby(await getCatalogReader().listProperties(dest, { sort: { walkTime: place } }), place);
  return { count: near.length, items: near.slice(0, cards), points: mapPoints(near, place) };
}

/**
 * Só o slug e o nome das hospedagens citadas com `<Hospedagem slug="…">` num texto, para os links dele.
 * Nunca o catálogo inteiro (ver `getNearbyPreview`).
 */
export async function getMentionedStays(dest: string, body: string): Promise<{ slug: string; name: string }[]> {
  const slugs = [...new Set([...body.matchAll(/<Hospedagem\b[^>]*?\bslug="([^"]+)"/g)].map((m) => m[1]!))].sort();
  return slugs.length > 0 ? readMentionedStays(dest, slugs) : [];
}

async function readMentionedStays(dest: string, slugs: string[]): Promise<{ slug: string; name: string }[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return (await getCatalogReader().listProperties(dest)).filter((p) => slugs.includes(p.slug)).map((p) => ({ slug: p.slug, name: p.name }));
}

/** As landings do destino sem as hospedagens: para links, contagens e sitemap. A lista fica em `getLanding`. */
export async function getLandingsIndex(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await findBundle(dest);
  if (!b) return [];
  const all = cityStays(await getCatalogReader().listProperties(dest), b.config);
  return b.config.landings.map((landing) => {
    const matched = applyCriteria(all, tokenToCriterion(b.config, landing.filter));
    return { landing, count: matched.length, indexable: matched.length >= landing.minResults, lastmod: latest(...matched.map((p) => p.updatedAt)) };
  });
}

export async function getLanding(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `facet:${dest}/${slug}`);
  const b = await findBundle(dest);
  if (!b) return null;
  const { config } = b;
  const landing = config.landings.find((l) => l.slug === slug);
  if (!landing) return null;
  const criterion = tokenToCriterion(config, landing.filter);
  const properties = cityStays(await getCatalogReader().listProperties(dest, { criteria: criterion, sort: defaultSort(config, b.regions) }), config);
  return { landing, properties, indexable: properties.length >= landing.minResults, lastmod: latest(...properties.map((p) => p.updatedAt)) };
}

export async function getSelection(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `collection:${dest}/${slug}`);
  const doc = loadSelection(dest, slug);
  const b = await findBundle(dest);
  if (!doc || !b) return null;
  const { config } = b;
  const sort = doc.sort ?? defaultSort(config, b.regions);
  const all = cityStays(await getCatalogReader().listProperties(dest), config, doc.criteria);
  const properties = applyCriteria(all, doc.criteria, sort);
  return {
    slug: doc.slug,
    frontmatter: doc.frontmatter,
    body: doc.body,
    criteria: doc.criteria,
    sort,
    properties,
    indexable: properties.length >= doc.frontmatter.min_results,
  };
}

export async function getSelectionsIndex(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await findBundle(dest);
  if (!b) return [];
  const all = await getCatalogReader().listProperties(dest);
  return listSelections(dest).map((s) => {
    const matched = applyCriteria(cityStays(all, b.config, s.criteria), s.criteria, s.sort);
    return {
      slug: s.slug,
      title: s.frontmatter.title,
      description: s.frontmatter.description,
      count: matched.length,
      indexable: matched.length >= s.frontmatter.min_results,
      lastmod: latest(s.frontmatter.updated, ...matched.map((p) => p.updatedAt)),
    };
  });
}

/**
 * Portão por lista das regiões e dos pontos-âncora (§4.7): abaixo de 3 reserváveis (nos pontos,
 * a até `NEAR_MIN` minutos a pé) a página fica `noindex` e fora do sitemap.
 */
export async function getRegionsIndex(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await findBundle(dest);
  if (!b) return [];
  const all = await getCatalogReader().listProperties(dest);
  return b.regions.map((r) => {
    const inRegion = all.filter((p) => p.region === r.slug);
    return { slug: r.slug, count: inRegion.length, indexable: inRegion.length >= DEFAULT_MIN_RESULTS, lastmod: latest(...inRegion.map((p) => p.updatedAt)) };
  });
}

export async function getAnchorsIndex(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await findBundle(dest);
  if (!b) return [];
  const all = await getCatalogReader().listProperties(dest);
  return b.places
    .filter((pl) => pl.isAnchor)
    .map((pl) => {
      const near = nearby(all, pl.slug);
      return { slug: pl.slug, count: near.length, indexable: near.length >= DEFAULT_MIN_RESULTS, lastmod: latest(...near.map((p) => p.updatedAt)) };
    });
}

/** Comparação com as hospedagens de cada lado na ordem padrão do destino (tempo a pé até a âncora principal). */
export async function getComparison(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `comparison:${dest}/${slug}`);
  const doc = loadComparison(dest, slug);
  const b = await findBundle(dest);
  if (!doc || !b) return null;
  const all = await getCatalogReader().listProperties(dest);
  const sides = doc.sides.map((s) => ({
    ...s,
    neighbor: !!s.criteria && criteriaReferences(s.criteria).regions.some((r) => neighborMunicipality(b.config, r)),
    properties: s.criteria && applyCriteria(cityStays(all, b.config, s.criteria), s.criteria, sideSort(s.criteria) ?? defaultSort(b.config, b.regions)),
  }));
  return { slug: doc.slug, frontmatter: doc.frontmatter, body: doc.body, sides, indexable: enoughOnEachSide(sides, doc.frontmatter.min_results) };
}

/** Lado definido por tempo a pé até um ponto: da mais perto desse ponto para a mais longe. */
function sideSort(criteria: Criterion): SortSpec | undefined {
  const [place] = criteriaReferences(criteria).places;
  return place ? { walkTime: place } : undefined;
}

function enoughOnEachSide(sides: { properties?: Property[] }[], min: number): boolean {
  return sides.every((s) => !s.properties || s.properties.length >= min);
}

export async function getComparisonsIndex(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const [all, b] = await Promise.all([getCatalogReader().listProperties(dest), findBundle(dest)]);
  return listComparisons(dest).map((c) => {
    const sides = c.sides.map((s) => ({ name: s.name, criteria: s.criteria, properties: s.criteria && applyCriteria(b ? cityStays(all, b.config, s.criteria) : all, s.criteria) }));
    return {
      slug: c.slug,
      title: c.frontmatter.title,
      description: c.frontmatter.description,
      answer: c.frontmatter.resposta,
      photo: c.frontmatter.foto,
      label: comparisonLabel(sides.map((s) => s.name), c.frontmatter.assunto),
      places: sides.flatMap((s) => (s.criteria ? criteriaReferences(s.criteria).places : [])),
      sides: sides.map((s) => ({ name: s.name, count: s.properties?.length })),
      indexable: enoughOnEachSide(sides, c.frontmatter.min_results),
      lastmod: latest(c.frontmatter.updated, ...sides.flatMap((s) => (s.properties ?? []).map((p) => p.updatedAt))),
    };
  });
}

export async function getTour(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `tour:${dest}/${slug}`);
  return loadTour(dest, slug);
}

export async function getToursIndex(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return listTours(dest).map((t) => ({ slug: t.slug, ...t.frontmatter }));
}

export async function getArrival(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return loadArrival(dest);
}

export async function getSeason(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return loadSeason(dest);
}

/** Quiz de viagem do destino; `null` = a cidade ainda não tem `quiz.yaml`. */
export async function getQuiz(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return loadQuiz(dest);
}

/** Uma linha por hospedagem: o catálogo inteiro não entra no cache de cada roteiro. */
async function getQuizRows(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const [quiz, b] = await Promise.all([getQuiz(dest), findBundle(dest)]);
  if (!quiz || !b?.hasStays) return [];
  return stayRows(cityStays(await getCatalogReader().listProperties(dest), b.config), quiz.hospedagem, b.config);
}

/** As hospedagens que mais atendem às respostas de um roteiro do quiz. */
export async function getQuizStays(dest: string, code: string): Promise<{ property: Property; wishes: StayMatch["wishes"] }[]> {
  const quiz = await getQuiz(dest);
  const trip = quiz && decodeTrip(code, quiz.cartas);
  if (!trip) return [];
  const found = matchStays(await getQuizRows(dest), quiz.hospedagem, trip.setup, trip.likes);
  const stays = await Promise.all(found.map(async (m) => ({ property: await getProperty(dest, m.slug), wishes: m.wishes })));
  return stays.flatMap(({ property, wishes }) => (property && isBookable(property) ? [{ property, wishes }] : []));
}

/** Página "Roteiros" (quantos dias ficar). Só existe se houver algum roteiro para mostrar. */
export async function getItineraryHub(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return listItineraries(dest).length > 0 ? loadItineraryHub(dest) : null;
}

export async function getItinerary(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return loadItinerary(dest, slug);
}

export async function getItinerariesIndex(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return listItineraries(dest).map((i) => ({ slug: i.slug, ...i.frontmatter }));
}

/** Ranking da nota do guia (ADR-0034): um por tipo de estadia; vazio com poucas notas. */
export async function getRanking(dest: string): Promise<RankingGroup[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return rankingGroups(await getCatalogReader().listProperties(dest));
}

/**
 * Se o destino tem ranking, para o menu. Não chama `getRanking`: cada página guarda no próprio cache
 * as entradas de `use cache` que leu, e o ranking leva as hospedagens inteiras. No menu, isso punha
 * duas cópias do catálogo em todas as páginas do guia e estourava o build de produção.
 */
async function hasRanking(dest: string): Promise<boolean> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return rankingGroups(await getCatalogReader().listProperties(dest)).length > 0;
}

/**
 * Notícias no ar, da mais nova para a mais antiga: as do dia (banco) e as com data marcada que já
 * chegaram. A data vale na hora em que o cache é refeito: o `news.daily` do worker revalida
 * `news:<destino>` toda manhã (ADR-0038).
 */
export async function getNews(dest: string): Promise<NewsItem[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `news:${dest}`);
  return mergeNews(listNews(dest), await getCatalogReader().news(dest), brasiliaDay(new Date()));
}

/** Seções do menu, mais as páginas de /o-que-fazer. */
export type OpenSection = NonNullable<NavItem["section"]> | TourSection;

/** Seções opcionais do menu (`sites/index.ts › guideNav`) e de /o-que-fazer que o destino já tem. "Quando ir" e "Como chegar" são uma página só. */
export async function getOpenSections(dest: string): Promise<Record<OpenSection, boolean>> {
  const [bundle, tours, comparisons, arrival, season, itineraryHub, itineraries, news, opinions] = await Promise.all([findBundle(dest), getToursIndex(dest), getComparisonsIndex(dest), getArrival(dest), getSeason(dest), getItineraryHub(dest), getItinerariesIndex(dest), getNews(dest), getOpinions(dest)]);
  return {
    news: news.length >= MIN_SECTION_PAGES,
    roteiros: itineraryHub !== null && itineraries.length >= MIN_SECTION_PAGES,
    eventos: cityEvents(tours, season?.frontmatter.eventos ?? []).length >= MIN_SECTION_PAGES,
    passeios: tours.filter(isAttraction).length >= MIN_SECTION_PAGES,
    trilhas: tours.filter(isTrail).length >= MIN_SECTION_PAGES,
    stays: !!bundle?.hasStays,
    ranking: !!bundle?.hasStays && (await hasRanking(dest)),
    arrival: arrival !== null,
    season: season !== null,
    tours: tours.length >= MIN_SECTION_PAGES,
    comparisons: comparisons.filter((c) => c.indexable).length + opinions.length >= MIN_SECTION_PAGES,
  };
}

/** Hospedagem encerrada da versão no ar (página 410), com as reserváveis mais perto. */
export async function getClosedProperty(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return getCatalogReader().closedProperty(dest, slug);
}

export async function getArticle(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const a = loadArticle(dest, slug);
  const place = a?.frontmatter.levantamento?.lugar;
  return place && !(await getWalkSurvey(dest, place)) ? null : a;
}

export async function getArticles(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const all = await Promise.all(
    listArticles(dest).map(async ({ slug, frontmatter: f }) => {
      const survey = f.levantamento && (await getWalkSurvey(dest, f.levantamento.lugar));
      // Levantamento sem medidas suficientes: a página não existe, e nada aponta para ela.
      return f.levantamento && !survey ? [] : [{ slug, ...f, lastmod: latest(f.updated, survey?.updated)! }];
    }),
  );
  return all.flat();
}

/** Artigos de opinião: ficam na seção "Comparações". */
export async function getOpinions(dest: string) {
  return (await getArticles(dest)).filter((a) => a.opiniao);
}

/** Levantamento da caminhada até um lugar, com a data do dado mais novo; `null` se há poucas medidas. */
export async function getWalkSurvey(dest: string, place: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await findBundle(dest);
  if (!b?.hasStays) return null;
  const props = cityStays(await getCatalogReader().listProperties(dest), b.config);
  const anchors = b.config.anchors.flatMap((a) => b.places.find((p) => p.slug === a) ?? []);
  const target = b.places.find((p) => p.slug === place);
  const survey = target && walkSurvey(props, b.regions, anchors, place);
  return survey ? { ...survey, place: target, updated: latest(...props.map((p) => p.updatedAt)) } : null;
}

export async function getGuideHome(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return loadGuideHome(dest);
}

export async function getPortalDestination(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return loadPortalDestination(dest);
}

/** Números, gráficos, mapa e destaques da home do guia (ver `guide-overview.ts`). */
export async function getGuideOverview(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await findBundle(dest);
  if (!b) return null;
  const all = await getCatalogReader().listProperties(dest, { sort: defaultSort(b.config, b.regions) });
  // Números, mapa e destaques são da cidade; a região vizinha aparece na lista de regiões.
  const props = cityStays(all, b.config);
  const anchor = mainAnchor(b.config);
  const walks = anchor ? props.flatMap((p) => walkSeconds(p, anchor) ?? []) : [];
  const picks = loadGuideHome(dest)?.picks ?? defaultPicks(b.config, b.places.find((p) => p.slug === anchor)?.name);
  return {
    total: props.length,
    measured: walks.length,
    within10: walks.filter((s) => s <= 600).length,
    nearest: anchor && walks.length > 0 ? { slug: props[0]!.slug, name: props[0]!.name.trim(), seconds: walks[0]! } : undefined,
    walkBands: walkBands(walks),
    kinds: kindBars(props),
    amenities: amenityBars(props, b.config),
    regions: regionOverview(all, b.regions, anchor),
    points: mapPoints(props, anchor),
    picks: bestPicks(props, b.config, picks),
    updated: latest(...props.map((p) => p.updatedAt)),
  };
}

/** Números do Raio-X calculados dos dados (home do guia e portal). */
export async function getRaioX(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await findBundle(dest);
  const all = await getCatalogReader().listProperties(dest);
  const props = b ? cityStays(all, b.config) : all;
  const anchor = b ? mainAnchor(b.config) : undefined;
  const near = anchor
    ? props.filter((p) => (effectiveMeasurement(p, { place: anchor }, "walk")?.durationS ?? Infinity) <= 600)
    : [];
  const parking = props.filter(
    (p) => p.attributes.estacionamento?.state === "yes" && p.attributes.estacionamento.value === "na_propriedade",
  );
  return {
    total: props.length,
    anchor,
    nearCount: near.length,
    parkingCount: parking.length,
    nearWithParking: near.filter((p) => parking.includes(p)).length,
  };
}
