import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { parse as parseYaml } from "yaml";
import type { z } from "zod";
import type { AttributeDefinition, DestinationCatalog, DestinationConfig, GuideScoreConfig } from "@qe/domain";
import {
  arrivalFrontmatter,
  seasonFrontmatter,
  articleFrontmatter,
  attributesFileSchema,
  catalogSchema,
  comparisonFrontmatter,
  ContentError,
  destinationFileSchema,
  guideHomeFrontmatter,
  guideScoreFileSchema,
  itineraryFrontmatter,
  itineraryHubFrontmatter,
  newsFrontmatter,
  parseCriteria,
  parseSort,
  portalDestinationFrontmatter,
  selectionFrontmatter,
  toDestinationConfig,
  toGuideScoreConfig,
  tourFrontmatter,
} from "./schemas";
import { curationFileSchema, toCurationRecord, type CurationRecord } from "./curation";
import { quizFileSchema, type Quiz } from "./quiz";
import { mergeDecisionsFileSchema, toMergeDecisions, type MergeDecision } from "./merge-decisions";
import { amenityMapFileSchema, toAmenityMap, type AmenityMap } from "./amenities";
import {
  geographyFileSchema,
  regionAreasFileSchema,
  toGeography,
  type DestinationGeography,
  type RegionAreasFile,
} from "./geography";

/** Raiz do monorepo: QE_REPO_ROOT ou o primeiro diretório acima que tenha pnpm-workspace.yaml. */
export function repoRoot(): string {
  if (process.env.QE_REPO_ROOT) return process.env.QE_REPO_ROOT;
  let dir = process.cwd();
  for (;;) {
    if (existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) throw new Error("repoRoot: pnpm-workspace.yaml não encontrado; defina QE_REPO_ROOT");
    dir = up;
  }
}

const memo = new Map<string, unknown>();
function cached<T>(key: string, load: () => T): T {
  if (process.env.NODE_ENV === "development") return load(); // edição ao vivo no dev
  if (!memo.has(key)) memo.set(key, load());
  return memo.get(key) as T;
}

function readYaml(file: string): unknown {
  return parseYaml(readFileSync(file, "utf8"));
}

function fail(file: string, err: unknown): never {
  const msg =
    err && typeof err === "object" && "issues" in err
      ? (err as { issues: { path: PropertyKey[]; message: string }[] }).issues
          .slice(0, 5)
          .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
          .join("\n")
      : String(err instanceof Error ? err.message : err);
  throw new ContentError(`${path.relative(repoRoot(), file)}\n${msg}`);
}

/* ---------------------------- dados -------------------------------- */

export function loadAttributeDefinitions(): AttributeDefinition[] {
  return cached("attrs", () => {
    const file = path.join(repoRoot(), "data/atributos.yaml");
    const r = attributesFileSchema.safeParse(readYaml(file));
    if (!r.success) fail(file, r.error);
    return r.data.atributos.map((a) => ({
      key: a.chave,
      scope: a.escopo,
      valueType: a.tipo,
      label: a.rotulo,
      unit: a.unidade,
      enumValues: a.valores?.map((v) => ({ value: v.valor, label: v.rotulo, ...(v.na_descricao ? { writing: v.na_descricao } : {}) })),
      evidenceRequired: a.evidencia_obrigatoria,
      reverifyMonths: a.reverificar_meses,
      ...(a.na_descricao
        ? {
            writing: {
              name: a.na_descricao.nome,
              yes: a.na_descricao.sim,
              no: a.na_descricao.nao,
              ...(a.na_descricao.um_quarto ? { singleRoom: { yes: a.na_descricao.um_quarto.sim, no: a.na_descricao.um_quarto.nao } } : {}),
            },
          }
        : {}),
    }));
  });
}

/** Mapa de comodidades das plataformas para atributos (`data/fontes/comodidades.yaml`). */
export function loadAmenityMap(): AmenityMap {
  return cached("amenities", () => {
    const file = path.join(repoRoot(), "data/fontes/comodidades.yaml");
    const r = amenityMapFileSchema.safeParse(readYaml(file));
    if (!r.success) fail(file, r.error);
    return toAmenityMap(r.data);
  });
}

export function listDestinationSlugs(): string[] {
  const dir = path.join(repoRoot(), "data/destinos");
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

/** Nota do guia (`data/nota.yaml`): os pesos e as comodidades, conferidos contra o catálogo de atributos. */
function loadGuideScoreConfig(scope: GuideScoreConfig["scope"]): GuideScoreConfig {
  const file = path.join(repoRoot(), "data/nota.yaml");
  const r = guideScoreFileSchema.safeParse(readYaml(file));
  if (!r.success) fail(file, r.error);
  checkGuideScoreAmenities(r.data.comodidades, loadAttributeDefinitions(), file);
  return toGuideScoreConfig(r.data, scope);
}

/** Comodidades da nota conferidas contra o catálogo: atributo que existe e, num atributo de lista, os valores que contam. */
export function checkGuideScoreAmenities(amenities: z.infer<typeof guideScoreFileSchema>["comodidades"], definitions: AttributeDefinition[], file = "data/nota.yaml"): void {
  const known = new Map(definitions.map((a) => [a.key, a]));
  for (const c of amenities) {
    const def = c.atributo ? known.get(c.atributo) : undefined;
    if (c.atributo && !def) throw new ContentError(`${file}: atributo ${c.atributo} não existe em data/atributos.yaml`);
    // Atributo de lista precisa dizer quais valores contam: "na rua" não é vaga.
    if (def?.valueType === "enum" && !c.valores) throw new ContentError(`${file}: ${c.chave}: ${def.key} é de lista; informe valores`);
    if (def && def.valueType !== "enum" && c.valores) throw new ContentError(`${file}: ${c.chave}: valores só para atributo de lista (${def.key} é ${def.valueType})`);
    for (const v of c.valores ?? [])
      if (!def?.enumValues?.some((e) => e.value === v)) throw new ContentError(`${file}: ${c.chave}: valor ${v} não existe em ${c.atributo}`);
    if (c.expressao) new RegExp(c.expressao);
  }
}

export function loadDestinationConfig(slug: string): DestinationConfig {
  return cached(`dest:${slug}`, () => {
    const file = path.join(repoRoot(), "data/destinos", slug, "destino.yaml");
    const r = destinationFileSchema.safeParse(readYaml(file));
    if (!r.success) fail(file, r.error);
    const config = toDestinationConfig(r.data);
    if (r.data.nota_do_guia) config.guideScore = loadGuideScoreConfig(r.data.nota_do_guia.alcance === "todas" ? "all" : "reviews");
    return config;
  });
}

/**
 * Geografia do destino (`geografia.yaml` + `regioes.geojson`), ou `null` se o destino ainda não tem
 * `geografia.yaml` (só dados fictícios).
 */
export function loadDestinationGeography(slug: string): DestinationGeography | null {
  return cached(`geo:${slug}`, () => {
    const dir = path.join(repoRoot(), "data/destinos", slug);
    const file = path.join(dir, "geografia.yaml");
    if (!existsSync(file)) return null;
    const r = geographyFileSchema.safeParse(readYaml(file));
    if (!r.success) fail(file, r.error);
    const areasFile = path.join(dir, "regioes.geojson");
    let areas: RegionAreasFile | null = null;
    if (existsSync(areasFile)) {
      const a = regionAreasFileSchema.safeParse(JSON.parse(readFileSync(areasFile, "utf8")));
      if (!a.success) fail(areasFile, a.error);
      areas = a.data;
    }
    return toGeography(slug, r.data, areas);
  });
}

/** Quiz de viagem do destino (`quiz.yaml`); `null` = a cidade ainda não tem. */
export function loadQuiz(slug: string): Quiz | null {
  const file = path.join(repoRoot(), "data/destinos", slug, "quiz.yaml");
  return existsSync(file) ? cached(`quiz:${slug}`, () => readQuiz(file)) : null;
}

export function readQuiz(file: string): Quiz {
  const r = quizFileSchema.safeParse(readYaml(file));
  if (!r.success) fail(file, r.error);
  return r.data;
}

export function demoCatalogPath(slug: string): string {
  return path.join(repoRoot(), "data/demo", `${slug}.json`);
}

export function loadDemoCatalog(slug: string): DestinationCatalog {
  return cached(`demo:${slug}:${process.env.DEMO_VOLUME ?? ""}`, () => {
    const file = demoCatalogPath(slug);
    const r = catalogSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    if (!r.success) fail(file, r.error);
    const catalog = r.data as DestinationCatalog;
    // Volume extra gerado (opcional): pnpm qe demo:generate <slug>
    const extra = path.join(repoRoot(), "data/demo", `${slug}.generated.json`);
    if (process.env.DEMO_VOLUME === "1" && existsSync(extra)) {
      const g = catalogSchema.shape.properties.safeParse(JSON.parse(readFileSync(extra, "utf8")));
      if (!g.success) fail(extra, g.error);
      catalog.properties = [...catalog.properties, ...(g.data as DestinationCatalog["properties"])];
    }
    return catalog;
  });
}

/* -------------------------- curadoria ------------------------------ */

/**
 * Arquivos de curadoria das hospedagens do destino (`data/curadoria/<destino>/*.yaml`), em ordem.
 * Arquivos que começam com `_` não são de hospedagem (`_juncoes.yaml`).
 */
export function curationFiles(destination: string): string[] {
  const dir = path.join(repoRoot(), "data/curadoria", destination);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") && !f.startsWith("_"))
    .map((f) => path.join(dir, f))
    .sort();
}

/** Lê e normaliza um arquivo de curadoria. O nome do arquivo precisa ser o slug da hospedagem. */
export function loadCurationFile(destination: string, file: string): CurationRecord {
  const r = curationFileSchema.safeParse(readYaml(file));
  if (!r.success) fail(file, r.error);
  if (path.basename(file, ".yaml") !== r.data.hospedagem)
    fail(file, `hospedagem "${r.data.hospedagem}" diferente do nome do arquivo`);
  return toCurationRecord(destination, r.data);
}

/** Todas as hospedagens curadas do destino. Sem cache: o sync lê o estado do commit. */
export function loadCuration(destination: string): CurationRecord[] {
  return curationFiles(destination).map((f) => loadCurationFile(destination, f));
}

/** Decisões de junção do destino (`data/curadoria/<destino>/_juncoes.yaml`). */
export function mergeDecisionsPath(destination: string): string {
  return path.join(repoRoot(), "data/curadoria", destination, "_juncoes.yaml");
}

/** Decisões de junção do destino, normalizadas; sem arquivo, nenhuma. Sem cache, como a curadoria. */
export function loadMergeDecisions(destination: string): MergeDecision[] {
  const file = mergeDecisionsPath(destination);
  if (!existsSync(file)) return [];
  const r = mergeDecisionsFileSchema.safeParse(readYaml(file) ?? {});
  if (!r.success) fail(file, r.error);
  return toMergeDecisions(r.data);
}

/* ---------------------------- MDX ---------------------------------- */

export interface MdxDoc<F> {
  slug: string;
  file: string;
  frontmatter: F;
  body: string;
}

function contentDir(site: string, ...parts: string[]) {
  return path.join(repoRoot(), "content", site, ...parts);
}

/** gray-matter converte datas YAML em Date, em qualquer nível; volta para string ISO (AAAA-MM-DD). */
function isoDates(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (Array.isArray(v)) return v.map(isoDates);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, isoDates(x)]));
  return v;
}

export function readMdx<F>(file: string, schema: { safeParse(x: unknown): { success: boolean; data?: F; error?: unknown } }): MdxDoc<F> {
  const { data, content } = matter(readFileSync(file, "utf8"));
  const r = schema.safeParse(isoDates(data));
  if (!r.success) fail(file, r.error);
  return { slug: path.basename(file, ".mdx"), file, frontmatter: r.data as F, body: content };
}

function listMdx(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".mdx"))
    .map((f) => path.join(dir, f))
    .sort();
}

export function loadSelection(site: string, slug: string) {
  const file = contentDir(site, "selecoes", `${slug}.mdx`);
  if (!existsSync(file)) return null;
  const doc = readMdx(file, selectionFrontmatter);
  try {
    return {
      ...doc,
      criteria: parseCriteria(doc.frontmatter.criteria),
      sort: parseSort(doc.frontmatter.sort),
    };
  } catch (e) {
    fail(file, e);
  }
}

export function listSelections(site: string) {
  return listMdx(contentDir(site, "selecoes")).map((f) => loadSelection(site, path.basename(f, ".mdx"))!);
}

/** Lê uma comparação e converte os critérios de cada lado (`undefined` = lado fora do guia). */
export function readComparison(file: string) {
  const doc = readMdx(file, comparisonFrontmatter);
  try {
    return {
      ...doc,
      sides: doc.frontmatter.lados.map((l, i) => ({
        name: l.nome,
        chooseIf: l.escolha_se,
        criteria: l.criterios === undefined ? undefined : parseCriteria(l.criterios, `lados[${i}].criterios`),
      })),
    };
  } catch (e) {
    fail(file, e);
  }
}

export function loadComparison(site: string, slug: string) {
  const file = contentDir(site, "comparacoes", `${slug}.mdx`);
  return existsSync(file) ? readComparison(file) : null;
}

export function listComparisons(site: string) {
  return listMdx(contentDir(site, "comparacoes")).map(readComparison);
}

export function loadTour(site: string, slug: string) {
  const file = contentDir(site, "passeios", `${slug}.mdx`);
  return existsSync(file) ? readMdx(file, tourFrontmatter) : null;
}

/** Passeios na ordem do campo `ordem`; empate, por nome. */
export function listTours(site: string) {
  return listMdx(contentDir(site, "passeios"))
    .map((f) => readMdx(f, tourFrontmatter))
    .sort((a, b) => a.frontmatter.ordem - b.frontmatter.ordem || a.frontmatter.nome.localeCompare(b.frontmatter.nome, "pt-BR"));
}

/** Página "Como chegar" do destino; `null` = a cidade ainda não tem. */
export function loadArrival(site: string) {
  const file = contentDir(site, "como-chegar.mdx");
  return existsSync(file) ? readMdx(file, arrivalFrontmatter) : null;
}

/** Página "Quando ir" do destino; `null` = a cidade ainda não tem. */
export function loadSeason(site: string) {
  const file = contentDir(site, "quando-ir.mdx");
  return existsSync(file) ? readMdx(file, seasonFrontmatter) : null;
}

/** Página "Roteiros" do destino (quantos dias ficar); `null` = a cidade ainda não tem. */
export function loadItineraryHub(site: string) {
  const file = contentDir(site, "roteiros.mdx");
  return existsSync(file) ? readMdx(file, itineraryHubFrontmatter) : null;
}

export function loadItinerary(site: string, slug: string) {
  const file = contentDir(site, "roteiros", `${slug}.mdx`);
  return existsSync(file) ? readMdx(file, itineraryFrontmatter) : null;
}

/** Roteiros da viagem mais curta para a mais longa. */
export function listItineraries(site: string) {
  return listMdx(contentDir(site, "roteiros"))
    .map((f) => readMdx(f, itineraryFrontmatter))
    .sort((a, b) => a.frontmatter.dias - b.frontmatter.dias);
}

export function loadArticle(site: string, slug: string) {
  const file = contentDir(site, "guia", `${slug}.mdx`);
  return existsSync(file) ? readMdx(file, articleFrontmatter) : null;
}

export function listArticles(site: string) {
  return listMdx(contentDir(site, "guia")).map((f) => readMdx(f, articleFrontmatter));
}

/** Notícias com data marcada, da mais nova para a mais antiga, inclusive as que ainda não saíram. */
export function listNews(site: string) {
  return listMdx(contentDir(site, "noticias"))
    .map((f) => readMdx(f, newsFrontmatter))
    .sort((a, b) => b.frontmatter.publicar_em.localeCompare(a.frontmatter.publicar_em));
}

export function loadGuideHome(site: string) {
  const file = contentDir(site, "home.mdx");
  return existsSync(file) ? readGuideHome(file) : null;
}

/** Lê uma home de guia e converte os critérios dos destaques (`undefined` = usar os destaques padrão). */
export function readGuideHome(file: string) {
  const doc = readMdx(file, guideHomeFrontmatter);
  try {
    return {
      ...doc,
      picks: doc.frontmatter.destaques?.map((d, i) => ({
        label: d.rotulo,
        reason: d.motivo,
        criteria: parseCriteria(d.criterios, `destaques[${i}].criterios`),
      })),
    };
  } catch (e) {
    fail(file, e);
  }
}

/** Visão geral do destino exibida no PORTAL (não no guia). */
export function loadPortalDestination(site: string) {
  const file = contentDir(site, "destino.mdx");
  return existsSync(file) ? readMdx(file, portalDestinationFrontmatter) : null;
}

/** Com menos páginas que isto, a seção do guia fica fora do menu e a página de índice sai como noindex. */
export const MIN_SECTION_PAGES = 3;

/** Levantamento com menos caminhadas medidas do que isto não vira página: a amostra seria pequena demais para citar. */
export const MIN_SURVEY = 20;

/**
 * A cidade tem conteúdo para abrir o guia antes das hospedagens: `home.mdx`, `destino.mdx` e os
 * passeios (no mínimo da seção) ou o "Como chegar". Vale para o site e para o `pnpm validate`.
 */
export function hasCityContent(site: string): boolean {
  if (!loadGuideHome(site) || !loadPortalDestination(site)) return false;
  return loadArrival(site) !== null || listTours(site).length >= MIN_SECTION_PAGES;
}

/** Todos os arquivos MDX do repo (para a validação de CI). */
export function allMdxFiles(): string[] {
  const root = path.join(repoRoot(), "content");
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".mdx")) out.push(p);
    }
  };
  walk(root);
  return out.sort();
}
