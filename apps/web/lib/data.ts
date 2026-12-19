import { cacheLife, cacheTag } from "next/cache";
import { getCatalogReader } from "@qe/catalog";
import {
  listArticles,
  listSelections,
  loadArticle,
  loadGuideHome,
  loadPortalDestination,
  loadSelection,
} from "@qe/content";
import {
  applyCriteria,
  defaultSort,
  effectiveMeasurement,
  mainAnchor,
  tokenToCriterion,
  type AttributeDefinition,
  type Criterion,
  type DestinationConfig,
  type Place,
  type Property,
  type Region,
  type SortSpec,
} from "@qe/domain";

/**
 * Camada de leitura do web. Toda leitura passa por aqui com `use cache` + tags,
 * para que o worker (F1) revalide só o que mudou: POST /api/revalidate {tags}.
 * Tags: destination:<d> · property:<d>/<slug> · collection:<d>/<slug> · poi:<d>/<slug> · facet:<d>/<slug>
 */

export interface Bundle {
  config: DestinationConfig;
  isDemo: boolean;
  regions: Region[];
  places: Place[];
  attributes: AttributeDefinition[];
}

export async function getBundle(dest: string): Promise<Bundle> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const b = await getCatalogReader().destination(dest);
  return { ...b, attributes: [...b.attributes.values()] };
}

export async function listProperties(dest: string, criteria?: Criterion, sort?: SortSpec): Promise<Property[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return getCatalogReader().listProperties(dest, { criteria, sort });
}

export async function getProperty(dest: string, slug: string): Promise<Property | null> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `property:${dest}/${slug}`);
  return getCatalogReader().getProperty(dest, slug);
}

/** Lista ordenada por tempo a pé até um ponto (páginas /perto-de/). */
export async function rankByWalk(dest: string, place: string): Promise<Property[]> {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `poi:${dest}/${place}`);
  return getCatalogReader().listProperties(dest, { sort: { walkTime: place } });
}

export async function getLanding(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `facet:${dest}/${slug}`);
  const { config } = await getBundle(dest);
  const landing = config.landings.find((l) => l.slug === slug);
  if (!landing) return null;
  const criterion = tokenToCriterion(config, landing.filter);
  const properties = await getCatalogReader().listProperties(dest, { criteria: criterion, sort: defaultSort(config) });
  return { landing, properties, indexable: properties.length >= landing.minResults };
}

export async function getSelection(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`, `collection:${dest}/${slug}`);
  const doc = loadSelection(dest, slug);
  if (!doc) return null;
  const { config } = await getBundle(dest);
  const sort = doc.sort ?? defaultSort(config);
  const all = await getCatalogReader().listProperties(dest);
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
  const all = await getCatalogReader().listProperties(dest);
  return listSelections(dest).map((s) => {
    const count = applyCriteria(all, s.criteria, s.sort).length;
    return {
      slug: s.slug,
      title: s.frontmatter.title,
      description: s.frontmatter.description,
      count,
      indexable: count >= s.frontmatter.min_results,
    };
  });
}

export async function getArticle(dest: string, slug: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return loadArticle(dest, slug);
}

export async function getArticles(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  return listArticles(dest).map((a) => ({ slug: a.slug, ...a.frontmatter }));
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

/** Números do Raio-X calculados dos dados (home do guia e portal). */
export async function getRaioX(dest: string) {
  "use cache";
  cacheLife("catalog");
  cacheTag(`destination:${dest}`);
  const { config } = await getBundle(dest);
  const props = await getCatalogReader().listProperties(dest);
  const anchor = mainAnchor(config);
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
