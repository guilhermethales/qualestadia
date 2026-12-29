/**
 * CLI do monorepo.
 *   pnpm qe validate                 valida data/, content/ e templates/ (rodado na CI). Com
 *                                    CATALOG_SOURCE=db, confere o conteúdo contra a versão publicada
 *                                    no banco de DATABASE_URL, não contra os JSON fictícios
 *   pnpm qe demo:generate <destino>  gera volume extra fictício (data/demo/<destino>.generated.json)
 *   pnpm qe demo:load [destino]      publica o catálogo fictício no banco de DATABASE_URL (só local);
 *                                    sem destino, publica todos
 *   pnpm qe curation:sync <sha> [destino] [--dry-run] [--existing] [--force]
 *                                    leva data/curadoria (com as decisões de junção do _juncoes.yaml),
 *                                    data/atributos.yaml e os critérios das seleções DO COMMIT <sha>
 *                                    (não da árvore de trabalho) para o banco de DATABASE_URL
 *                                    (qe_worker) e pede a publicação do que mudou; recusa commit que não
 *                                    descende do último sincronizado (--force pula, uma vez); --existing
 *                                    só destinos já no banco; --dry-run mostra o que mudaria e desfaz
 *   pnpm qe import <fonte> <destino> [--from <lote.json>] [--detail-limit n] [--dry-run]
 *                                    coleta a fonte (booking_coleta | airbnb_coleta) e importa no banco
 *                                    de DATABASE_URL (qe_worker); lote que falha nos portões fica retido
 *   pnpm qe import:promote <run>     promove um lote retido, a partir do bruto guardado
 *   pnpm qe import:undo-merge <id>   desfaz uma junção automática (ADR-0029)
 *   pnpm qe verify <destino> [booking_coleta|airbnb_coleta] [--limit n] [--all] [--dry-run]
 *                                    ota.verify (ADR-0017): relê os anúncios vinculados com checagem
 *                                    de 6 dias ou mais e importa; 404/410 deixa o link quebrado
 *   pnpm qe sources:retire <destino> [--apply | --undo | --release <slug,…>] [--json <arquivo>]
 *                                    limpa o que o Cadastur, o Overture e o site oficial deixaram no
 *                                    banco (ADR-0045); sem opção, só mostra o que faria (só lê)
 *   pnpm qe media:ingest <destino> [--limit n] [--all] [--dry-run]
 *                                    fotos dos anúncios vinculados → R2 e media_asset (ADR-0009)
 *   pnpm qe measure <destino> [--limit n] [--all] [--dry-run]
 *   pnpm qe reviews <destino> [--fast] [--dry-run]
 *   pnpm qe reviews:match <destino> [<slug> sim|nao]
 *                                    rota a pé com elevação (ORS) de cada hospedagem com localização
 *                                    exata até as âncoras do destino (ADR-0013); exige ORS_API_KEY
 *   pnpm qe describe <destino> [--limit n] [--slug s …] [--all] [--dry-run] [--plan] [--out amostra.md]
 *                                    descrição das hospedagens por IA pelo guia data/ia/descricao/
 *                                    (ADR-0036); exige OPENROUTER_API_KEY (MARITACA_API_KEY se a
 *                                    configuração usa a Maritaca); --dry-run não grava
 *   pnpm qe describe:compare <destino> --configs a.yaml,b.yaml [--limit 20] [--seed n] --out <pasta>  (ou --referencia r.yaml)
 *                                    teste comparativo dos modelos, às cegas, sem gravar
 *   pnpm qe geo:regions <destino>    gera data/destinos/<destino>/regioes.geojson (contornos das
 *                                    regiões) a partir dos bairros do OSM listados no geografia.yaml
 *   pnpm qe publish <destino> [--dry-run] [--force]
 *                                    monta a versão publicada a partir do banco de DATABASE_URL
 *                                    (qe_worker), aplica os portões e a põe no ar; revalida o site
 *                                    se REVALIDATE_URL e REVALIDATE_SECRET estiverem definidos
 *   pnpm qe publish:undo <destino> [versão]
 *                                    volta a versão no ar para a anterior (ou para a indicada)
 *   pnpm qe publish:withdraw <destino> [--confirm <destino>]
 *                                    tira as hospedagens do ar: o guia volta a ser só conteúdo até o
 *                                    próximo `publish` (ADR-0046); sem --confirm, só mostra a prévia
 *   pnpm qe publish:list <destino>   versões guardadas, a no ar e o estado da revalidação
 *   pnpm qe publish:revalidate       reenvia ao site as revalidações pendentes
 *   pnpm qe indexnow [--state <arquivo>] [--dry-run]
 *                                    avisa ao IndexNow (Bing e outros) as páginas que mudaram nos sites
 *                                    de produção, pelo sitemap no ar; --state guarda o último aviso
 *   pnpm qe warm [--concurrency n]   abre uma vez cada ficha dos sites de produção, pelo sitemap no ar
 *                                    (fim da promoção: o deploy começa com o cache vazio)
 *   pnpm qe ops:alert-test [--db]    confere o envio dos alertas ao Telegram (TELEGRAM_BOT_TOKEN e
 *                                    TELEGRAM_CHAT_ID); --db grava um alerta no banco de DATABASE_URL
 *                                    e envia os pendentes, como o worker
 *   pnpm qe amenities:survey <destino> [--md] [--min n]
 *                                    comodidades dos anúncios do Booking e do Airbnb no cache da coleta,
 *                                    com a frequência e o atributo do mapa (data/fontes/comodidades.yaml);
 *                                    --md grava docs/research/comodidades-<destino>.md
 *   pnpm qe proposals:render <destino> [--md <arquivo>]
 *                                    robô de PR de curadoria: reescreve data/curadoria/<destino>/_juncoes.yaml
 *                                    com as propostas de junção abertas no banco de DATABASE_URL
 *                                    (qe_readonly basta); --md grava o corpo do PR
 *   pnpm qe ops:check [destino]      o que o sweeper.reconcile abriria como alerta de estado agora e os
 *                                    pedidos de publicação sem atendimento, no banco de DATABASE_URL
 *                                    (só lê; qe_readonly serve). A fila parada só o worker confere
 *   pnpm qe backup:run               copia o banco de DATABASE_URL (qe_backup) para o bucket privado, confere
 *                                    restaurando num Postgres descartável e limpa as vencidas (ADR-0050);
 *                                    exige Docker, BACKUP_R2_* e QE_ENV (a pasta no bucket)
 *   pnpm qe backup:list | backup:verify [id] | backup:download <id> <pasta>
 *                                    cópias no bucket · restaura, confere e marca uma · baixa para recuperar
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import matter from "gray-matter";
import { parse as parseYaml } from "yaml";
import { catalogSource, DbCatalogReader } from "@qe/catalog";
import { createDb, publishDemoCatalog, schema } from "@qe/db";
import { syncCuration } from "@qe/curation";
import { syncMergeDecisions } from "@qe/ingest";
import { requestPublication } from "@qe/publish";
import { importCommand, pricesCommand, promoteCommand, resolveCommand, retireCommand, undoMergeCommand, verifyCommand } from "./ingest";
import { amenitiesSurveyCommand } from "./amenities";
import { backupDownloadCommand, backupListCommand, backupRunCommand, backupVerifyCommand } from "./backup";
import { mediaIngestCommand } from "./media";
import { describeCommand, describeCompareCommand } from "./describe";
import { indexNowCommand } from "./indexnow";
import { warmCommand } from "./warm";
import { measureCommand } from "./measure";
import { reviewsCommand, reviewsMatchCommand } from "./reviews";
import { newsCommand, newsWithdrawCommand } from "./news";
import { opsAlertTestCommand, opsCheckCommand } from "./ops";
import { proposalsRenderCommand } from "./proposals";
import { geoRegionsCommand } from "./geo";
import { publishCommand, publishListCommand, publishRevalidateCommand, publishUndoCommand, publishWithdrawCommand } from "./publish";
import {
  allMdxFiles,
  checkAmenityMap,
  checkCurationRecord,
  checkMergeDecisions,
  loadMergeDecisions,
  mergeDecisionsFileSchema,
  mergeDecisionsPath,
  toMergeDecisions,
  checkGeography,
  loadDestinationGeography,
  geographyFileSchema,
  loadAmenityMap,
  ContentError,
  curationFileSchema,
  curationFiles,
  loadCuration,
  loadCurationFile,
  toCurationRecord,
  demoCatalogPath,
  listArticles,
  listNews,
  MIN_SURVEY,
  listComparisons,
  listTours,
  readComparison,
  tourFrontmatter,
  listDestinationSlugs,
  listSelections,
  loadAttributeDefinitions,
  loadDemoCatalog,
  loadDestinationConfig,
  hasCityContent,
  loadGuideHome,
  loadArrival,
  loadItineraryHub,
  listItineraries,
  itineraryFrontmatter,
  itineraryHubFrontmatter,
  itinerarySlug,
  ITINERARY_DAYS,
  arrivalFrontmatter,
  loadSeason,
  loadQuiz,
  readQuiz,
  seasonFrontmatter,
  readGuideHome,
  loadPortalDestination,
  articleFrontmatter,
  newsFrontmatter,
  destinationFileSchema,
  parseCriteria,
  parseSort,
  propertySchema,
  readMdx,
  repoRoot,
  selectionFrontmatter,
  type StaysBlock,
  TOUR_SECTIONS,
} from "@qe/content";
import {
  applyCriteria,
  cityStays,
  beachFilter,
  isAttributeFilter,
  effectiveMeasurement,
  criteriaReferences,
  filterStateToCriteria,
  knownTokens,
  tokenToCriterion,
  publishGate,
  catalogAsOf,
  channelUrlProblem,
  withCurrentListingData,
  slopeClass,
  walkDurationS,
  type AttributeDefinition,
  type AttributeMap,
  type DestinationCatalog,
  type DestinationConfig,
  type Place,
  type Property,
  type Region,
} from "@qe/domain";

const errors: string[] = [];
const warnings: string[] = [];
const err = (where: string, msg: string) => errors.push(`✗ ${where}: ${msg}`);
const warn = (where: string, msg: string) => warnings.push(`! ${where}: ${msg}`);
const isProduction = process.env.QE_ENV === "production" || process.env.VERCEL_ENV === "production";

function attempt<T>(where: string, fn: () => T): T | undefined {
  try {
    return fn();
  } catch (e) {
    err(where, e instanceof ContentError || e instanceof Error ? e.message : String(e));
    return undefined;
  }
}

function checkAttributes(
  where: string,
  map: AttributeMap,
  allowedScopes: AttributeDefinition["scope"][],
  defs: Map<string, AttributeDefinition>,
) {
  for (const [key, v] of Object.entries(map)) {
    const d = defs.get(key);
    if (!d) {
      err(where, `atributo desconhecido "${key}" (cadastre em data/atributos.yaml)`);
      continue;
    }
    if (!allowedScopes.includes(d.scope)) err(where, `"${key}" tem escopo ${d.scope}, não ${allowedScopes.join("/")}`);
    if (v.state === "yes" && d.valueType === "enum") {
      if (v.value === undefined) err(where, `"${key}" é enum: informe value`);
      else if (!d.enumValues?.some((e) => e.value === v.value)) err(where, `"${key}": valor "${v.value}" não existe`);
    }
    if (v.state === "yes" && d.valueType === "number" && typeof v.value !== "number") err(where, `"${key}" exige número`);
  }
}

/**
 * O que o site vai exibir de um destino: regiões, lugares e hospedagens publicadas. No modo JSON,
 * vem do catálogo fictício; no modo banco, da versão no ar (ADR-0025: o conteúdo é conferido contra
 * a versão publicada do ambiente-alvo).
 */
interface PublishedView {
  /** Onde os dados estão, para as mensagens. */
  where: string;
  isDemo: boolean;
  regions: Region[];
  places: Place[];
  /** Sem versão publicada: o guia abre só com o conteúdo (`hasCityContent`). */
  contentOnly?: boolean;
  /** Todas as publicadas, inclusive sem link válido agora. */
  properties: Property[];
}

type ViewLoader = (slug: string, config: DestinationConfig | undefined) => Promise<PublishedView | null | undefined>;

/** Destino sem versão publicada (ou sem JSON fictício): o guia abre só com o conteúdo, se houver o bastante. */
function contentOnlyView(where: string, slug: string, config: DestinationConfig | undefined): PublishedView | null {
  if (!config || !attempt(`content/${slug}`, () => hasCityContent(slug))) {
    warn(where, "sem versão publicada nem conteúdo suficiente: o guia fica fora do ar e o conteúdo dele não foi conferido");
    return null;
  }
  warn(where, "sem versão publicada: o guia abre só com o conteúdo, com o aviso de hospedagens em breve");
  const geo = attempt(`data/destinos/${slug}/geografia.yaml`, () => loadDestinationGeography(slug));
  return { where, contentOnly: true, isDemo: false, regions: geo?.regions ?? [], places: geo?.places ?? [], properties: [] };
}

/** Modo JSON: o catálogo fictício também é conferido por inteiro (rascunhos, portão, ids). */
function jsonViews(defs: Map<string, AttributeDefinition>): ViewLoader {
  return async (slug, config) => {
    const where = path.relative(repoRoot(), demoCatalogPath(slug));
    if (!existsSync(demoCatalogPath(slug))) return contentOnlyView(where, slug, config);
    const catalog = attempt(where, () => loadDemoCatalog(slug));
    if (!catalog) return undefined;
    if (config) validateCatalog(slug, config, catalog, defs);
    return { where, ...catalog, properties: catalog.properties.filter((p) => p.status === "published") };
  };
}

/** Modo banco: versão no ar de DATABASE_URL. Os documentos já foram conferidos no `publish`. */
function dbViews(reader: DbCatalogReader): ViewLoader {
  return async (slug, config) => {
    const where = `banco › ${slug} (versão no ar)`;
    const bundle = await reader.destination(slug);
    if (!bundle) return contentOnlyView(where, slug, config);
    return { where, isDemo: bundle.isDemo, regions: bundle.regions, places: bundle.places, properties: await reader.allPublished(slug) };
  };
}

async function validateDestination(slug: string, defs: Map<string, AttributeDefinition>, load: ViewLoader) {
  const where = `data/destinos/${slug}/destino.yaml`;
  const config = attempt(where, () => loadDestinationConfig(slug));
  const view = await load(slug, config);
  if (!config) return view;

  for (const f of config.filters) {
    if (!isAttributeFilter(f)) continue; // tipo de hospedagem: o schema já confere as opções
    const d = defs.get(f.key);
    if (!d) err(where, `filtro "${f.slug}" usa atributo desconhecido "${f.key}"`);
    else if (d.scope !== f.scope) err(where, `filtro "${f.slug}": escopo ${f.scope} ≠ ${d.scope} do atributo`);
    for (const o of f.options ?? []) if (!d?.enumValues?.some((e) => e.value === o.value)) err(where, `filtro "${f.slug}": opção "${o.value}" inválida`);
  }
  const tokens = new Set(knownTokens(config));
  if (tokens.size !== knownTokens(config).length) err(where, "tokens de filtro (slug) repetidos");
  for (const l of config.landings) if (!tokens.has(l.filter)) err(where, `landing "${l.slug}" usa filtro desconhecido "${l.filter}"`);
  for (const r of config.rules)
    for (const c of r.conditions) if (!defs.has(c.attribute)) err(where, `regra "${r.key}" usa atributo desconhecido "${c.attribute}"`);
  const geoWhere = `data/destinos/${slug}/geografia.yaml`;
  const geography = attempt(geoWhere, () => loadDestinationGeography(slug));
  if (geography) for (const p of checkGeography(geography, config)) err(geoWhere, p);

  if (!view) return view;
  if (isProduction && view.isDemo) err(view.where, "dados fictícios não podem ser usados em produção");
  const places = new Set(view.places.map((p) => p.slug));
  // Só conteúdo: âncoras e lugares são conferidos quando existir geografia.yaml ou versão publicada.
  if (view.contentOnly && !geography) {
    validateContent(slug, config, view);
    return view;
  }
  for (const a of config.anchors) if (!places.has(a)) err(where, `âncora "${a}" não existe nos lugares`);
  for (const w of config.walkFilters) if (!places.has(w.anchor)) err(where, `filtro de tempo usa âncora inexistente "${w.anchor}"`);
  // As regiões reais vêm do geografia.yaml; sem ele, do catálogo.
  const regions = (geography ?? view).regions.map((r) => r.slug);
  for (const f of config.filters) {
    if (f.kind !== "region") continue;
    const options = (f.options ?? []).map((o) => o.value);
    for (const o of options) if (!regions.includes(o)) err(where, `filtro "${f.slug}": região desconhecida "${o}"`);
    // Destino sem âncora: o nome da praia no site é o rótulo da opção.
    if (f === beachFilter(config)) for (const r of regions) if (!options.includes(r)) err(where, `filtro "${f.slug}": falta a região "${r}"`);
  }
  validateContent(slug, config, view);
  return view;
}

function validateCatalog(slug: string, config: DestinationConfig, catalog: DestinationCatalog, defs: Map<string, AttributeDefinition>) {
  const where = `data/demo/${slug}.json`;
  const places = new Set(catalog.places.map((p) => p.slug));
  const regions = new Set(catalog.regions.map((r) => r.slug));
  const ruleKeys = new Set(config.rules.map((r) => r.key));
  for (const pl of catalog.places) {
    checkAttributes(`${where} › lugar ${pl.slug}`, pl.attributes, ["place"], defs);
    if (pl.isAnchor && pl.precision === "approx") err(`${where} › lugar ${pl.slug}`, "âncora com coordenada aproximada");
  }

  const slugs = new Set<string>();
  const propertyIds = new Set<string>();
  const linkIds = new Set<string>();
  for (const p of catalog.properties) {
    const w = `${where} › ${p.slug}`;
    if (slugs.has(p.slug)) err(w, "slug repetido");
    slugs.add(p.slug);
    if (propertyIds.has(p.id)) err(w, `id de hospedagem repetido ${p.id}`);
    propertyIds.add(p.id);
    if (catalog.isDemo && !p.isDemo) err(w, "hospedagem em catálogo demo precisa de isDemo: true");
    if (!regions.has(p.region)) err(w, `região desconhecida "${p.region}"`);
    checkAttributes(w, p.attributes, ["property", "location"], defs);
    for (const r of p.rooms) checkAttributes(`${w} › quarto ${r.slug}`, r.attributes, ["room_type"], defs);
    for (const s of p.services) {
      if (defs.get(s.service)?.scope !== "service") err(w, `serviço "${s.service}" não é atributo de escopo service`);
      if (s.place && !places.has(s.place)) err(w, `serviço em lugar desconhecido "${s.place}"`);
    }
    for (const m of p.measurements) {
      if (!places.has(m.target.place)) err(w, `medição para lugar desconhecido "${m.target.place}"`);
      if (m.target.rule && !ruleKeys.has(m.target.rule)) err(w, `medição com regra desconhecida "${m.target.rule}"`);
    }
    for (const l of p.links) {
      if (linkIds.has(l.id)) err(w, `id de link repetido ${l.id}`);
      linkIds.add(l.id);
      if (l.roomType && !p.rooms.some((r) => r.slug === l.roomType)) err(w, `link ${l.id} aponta para quarto inexistente`);
      const bad = channelUrlProblem(l.channel, l.url, { demo: p.isDemo });
      if (bad) err(w, `link ${l.id}: ${bad}`);
    }
    const gate = publishGate(withCurrentListingData(p, catalogAsOf(catalog)), config);
    if (p.status === "published" && gate.length) err(w, `publicada mas reprovada no portão: ${gate.map((g) => g.reason).join(", ")}`);
    if (p.status === "draft") warn(w, `rascunho (portão: ${gate.map((g) => g.reason).join(", ") || "ok"})`);
  }
}

/** Home do guia: critérios dos destaques, regiões citadas e arquivos das fotos. */
function validateGuideHome(
  slug: string,
  known: { places: Set<string>; regions: Set<string>; attrs: Set<string>; rules: Set<string> },
  published: PublishedView["properties"],
) {
  const w = `content/${slug}/home.mdx`;
  const home = attempt(w, () => loadGuideHome(slug));
  if (!home) return;
  for (const pick of home.picks ?? []) {
    const refs = criteriaReferences(pick.criteria);
    for (const a of refs.attributes) if (!known.attrs.has(a)) err(w, `destaque "${pick.label}": atributo desconhecido "${a}"`);
    for (const p of refs.places) if (!known.places.has(p)) err(w, `destaque "${pick.label}": lugar desconhecido "${p}"`);
    for (const r of refs.rules) if (!known.rules.has(r)) err(w, `destaque "${pick.label}": regra desconhecida "${r}"`);
    if (applyCriteria(published, pick.criteria).length === 0) warn(w, `destaque "${pick.label}" sem resultado: some da página`);
  }
  // As regiões reais vêm do geografia.yaml; o catálogo fictício pode ter outras.
  const geo = loadDestinationGeography(slug);
  const regions = geo ? new Set(geo.regions.map((r) => r.slug)) : known.regions;
  const { lugar } = home.frontmatter;
  if (lugar && !(geo ? geo.places.some((p) => p.slug === lugar) : known.places.has(lugar))) err(w, `lugar desconhecido "${lugar}"`);
  for (const r of home.frontmatter.regioes) if (!regions.has(r.slug)) err(w, `região desconhecida "${r.slug}"`);
  for (const f of home.frontmatter.fotos)
    if (!existsSync(path.join(repoRoot(), "apps/web/public", f.arquivo))) err(w, `foto não encontrada: apps/web/public${f.arquivo}`);
}

/** Lugares e regiões reais vêm do geografia.yaml; o catálogo fictício pode ter outros. */
function geographyOr(slug: string, known: { places: Set<string>; regions: Set<string> }) {
  const geo = loadDestinationGeography(slug);
  return {
    places: geo ? new Set([...known.places, ...geo.places.map((p) => p.slug)]) : known.places,
    regions: geo ? new Set([...known.regions, ...geo.regions.map((r) => r.slug)]) : known.regions,
  };
}

function checkPhoto(w: string, photo: { arquivo: string } | undefined) {
  if (photo && !existsSync(path.join(repoRoot(), "apps/web/public", photo.arquivo))) err(w, `foto não encontrada: apps/web/public${photo.arquivo}`);
}

function validateComparisons(
  slug: string,
  known: { places: Set<string>; regions: Set<string>; attrs: Set<string>; rules: Set<string> },
  published: PublishedView["properties"],
  config: DestinationConfig,
) {
  const { places, regions } = geographyOr(slug, known);
  for (const c of attempt(`content/${slug}/comparacoes`, () => listComparisons(slug)) ?? []) {
    const w = `content/${slug}/comparacoes/${c.slug}.mdx`;
    checkPhoto(w, c.frontmatter.foto);
    for (const side of c.sides) {
      if (!side.criteria) continue;
      const refs = criteriaReferences(side.criteria);
      for (const a of refs.attributes) if (!known.attrs.has(a)) err(w, `lado "${side.name}": atributo desconhecido "${a}"`);
      for (const p of refs.places) if (!places.has(p)) err(w, `lado "${side.name}": lugar desconhecido "${p}"`);
      for (const r of refs.rules) if (!known.rules.has(r)) err(w, `lado "${side.name}": regra desconhecida "${r}"`);
      for (const r of refs.regions) if (!regions.has(r)) err(w, `lado "${side.name}": região desconhecida "${r}"`);
      const n = applyCriteria(cityStays(published, config, side.criteria), side.criteria).length;
      if (n < c.frontmatter.min_results)
        warn(w, `lado "${side.name}": ${n} resultado(s) < min_results ${c.frontmatter.min_results}: a página sai como noindex e fora do sitemap`);
    }
  }
}

function validateTours(slug: string, knownPlaces: Set<string>) {
  const { places } = geographyOr(slug, { places: knownPlaces, regions: new Set() });
  for (const t of attempt(`content/${slug}/passeios`, () => listTours(slug)) ?? []) {
    const w = `content/${slug}/passeios/${t.slug}.mdx`;
    const { lugar, ponto_de_partida, pontos_no_mapa, foto, ficha, evento, updated } = t.frontmatter;
    checkPhoto(w, foto);
    for (const p of [lugar, ponto_de_partida, ...pontos_no_mapa]) if (p && !places.has(p)) err(w, `lugar desconhecido "${p}"`);
    if (ficha.conferido_em > updated) err(w, "ficha.conferido_em é depois de updated");
    if ((TOUR_SECTIONS as readonly string[]).includes(t.slug)) err(w, `"${t.slug}" é uma página de /o-que-fazer: use outro nome de arquivo`);
    if (evento && evento.ate < new Date().toISOString().slice(0, 10)) warn(w, `evento já passou (${evento.ate}): atualize com a próxima edição`);
    const age = (Date.now() - Date.parse(ficha.conferido_em)) / 86_400_000;
    if (age > 180) warn(w, `horário e acesso conferidos há ${Math.floor(age)} dias: confira de novo nas fontes`);
  }
}

function validateArticles(slug: string, places: Set<string>, published: Property[]) {
  const tours = new Set((attempt(`content/${slug}/passeios`, () => listTours(slug)) ?? []).map((t) => t.slug));
  for (const a of attempt(`content/${slug}/guia`, () => listArticles(slug)) ?? []) {
    const w = `content/${slug}/guia/${a.slug}.mdx`;
    const { foto, roteiro = [], levantamento } = a.frontmatter;
    checkPhoto(w, foto);
    for (const t of roteiro.flatMap((d) => d.periodos.flatMap((p) => p.passeios))) if (!tours.has(t)) err(w, `roteiro: passeio desconhecido "${t}"`);
    if (!levantamento) continue;
    if (!places.has(levantamento.lugar)) err(w, `levantamento: lugar desconhecido "${levantamento.lugar}"`);
    const n = published.filter((p) => effectiveMeasurement(p, { place: levantamento.lugar }, "walk")?.durationS !== undefined).length;
    if (n < MIN_SURVEY) warn(w, `levantamento: ${n} caminhada(s) medida(s) < ${MIN_SURVEY}: a página não é publicada`);
  }
}

/** Notícias com data marcada: uma por dia, porque o worker não escreve outra no mesmo dia. */
function validateNews(slug: string) {
  const days = new Map<string, string>();
  for (const n of attempt(`content/${slug}/noticias`, () => listNews(slug)) ?? []) {
    const w = `content/${slug}/noticias/${n.slug}.mdx`;
    const { foto, publicar_em, updated, fontes } = n.frontmatter;
    checkPhoto(w, foto);
    if (days.has(publicar_em)) err(w, `publicar_em ${publicar_em} já é o dia de ${days.get(publicar_em)}.mdx`);
    days.set(publicar_em, n.slug);
    if (new Set(fontes.map((f) => new URL(f.url).hostname)).size < 2) err(w, "as fontes precisam ser de 2 sites diferentes");
    const before = new Date(Date.parse(publicar_em) - 86_400_000).toISOString().slice(0, 10);
    const after = new Date(Date.parse(publicar_em) + 86_400_000).toISOString().slice(0, 10);
    const near = days.get(before) ?? days.get(after);
    if (near) err(w, `publicar_em ${publicar_em} fica colado em ${near}.mdx: as notícias saem dia sim, dia não`);
    const wait = (Date.parse(publicar_em) - Date.parse(updated)) / 86_400_000;
    if (wait > 21) warn(w, `sai ${wait} dias depois da última conferência: confira os fatos de novo antes`);
  }
}

/** Bloco "onde ficar" das páginas de conteúdo: filtros e minutos do destino, com resultados suficientes. */
function validateStaysBlocks(slug: string, config: DestinationConfig, published: Property[]) {
  const dir = `content/${slug}`;
  const docs: [string, StaysBlock | undefined][] = [
    ...(attempt(`${dir}/guia`, () => listArticles(slug)) ?? []).map((a): [string, StaysBlock | undefined] => [`guia/${a.slug}`, a.frontmatter.hospedagens]),
    ...(attempt(`${dir}/roteiros`, () => listItineraries(slug)) ?? []).map((i): [string, StaysBlock | undefined] => [`roteiros/${i.slug}`, i.frontmatter.hospedagens]),
    ["roteiros", attempt(`${dir}/roteiros.mdx`, () => loadItineraryHub(slug))?.frontmatter.hospedagens],
    ["como-chegar", attempt(`${dir}/como-chegar.mdx`, () => loadArrival(slug))?.frontmatter.hospedagens],
    ["quando-ir", attempt(`${dir}/quando-ir.mdx`, () => loadSeason(slug))?.frontmatter.hospedagens],
  ];
  const minutesAllowed = config.walkFilters[0]?.optionsMin ?? [];
  for (const [file, block] of docs) {
    if (!block) continue;
    const w = `${dir}/${file}.mdx`;
    for (const t of block.filtros) if (!tokenToCriterion(config, t)) err(w, `hospedagens: filtro desconhecido "${t}" (use os slugs de destino.yaml › filtros)`);
    if (block.ate_min && !minutesAllowed.includes(block.ate_min)) err(w, `hospedagens: ate_min ${block.ate_min} não está em filtros_tempo (${minutesAllowed.join(", ")})`);
    const n = applyCriteria(published, filterStateToCriteria(config, { tokens: block.filtros, walkMax: block.ate_min })).length;
    if (n < 3) warn(w, `hospedagens: ${n} resultado(s) < 3: a página mostra as mais perto da âncora principal`);
  }
}

function validateItineraries(slug: string) {
  const w = `content/${slug}/roteiros.mdx`;
  const hub = attempt(w, () => loadItineraryHub(slug));
  const items = attempt(`content/${slug}/roteiros`, () => listItineraries(slug)) ?? [];
  if (!hub && items.length === 0) return;
  if (hub === null) err(w, "há roteiros, mas falta a página de quantos dias ficar (modelo em templates/roteiros.mdx)");
  const missing = ITINERARY_DAYS.filter((d) => !items.some((i) => i.frontmatter.dias === d));
  if (missing.length > 0) warn(w, `faltam os roteiros padrão: ${missing.map(itinerarySlug).join(", ")}`);
  const tours = new Set((attempt(`content/${slug}/passeios`, () => listTours(slug)) ?? []).map((t) => t.slug));
  for (const i of items) {
    const f = `content/${slug}/roteiros/${i.slug}.mdx`;
    if (i.slug !== itinerarySlug(i.frontmatter.dias)) err(f, `o arquivo de ${i.frontmatter.dias} dia(s) precisa se chamar ${itinerarySlug(i.frontmatter.dias)}.mdx`);
    for (const t of i.frontmatter.roteiro.flatMap((d) => d.periodos.flatMap((p) => p.passeios))) if (!tours.has(t)) err(f, `passeio desconhecido "${t}"`);
  }
  for (const [file, d] of [...(hub ? [[w, hub] as const] : []), ...items.map((i) => [`content/${slug}/roteiros/${i.slug}.mdx`, i] as const)]) {
    const { foto, conferido_em, updated } = d.frontmatter;
    checkPhoto(file, foto);
    if (conferido_em > updated) err(file, "conferido_em é depois de updated");
    const age = (Date.now() - Date.parse(conferido_em)) / 86_400_000;
    if (age > 180) warn(file, `horários conferidos há ${Math.floor(age)} dias: confira de novo nas fontes`);
  }
}

function validateArrival(slug: string, config: DestinationConfig, knownPlaces: Set<string>) {
  const w = `content/${slug}/como-chegar.mdx`;
  const doc = attempt(w, () => loadArrival(slug));
  if (!doc) return;
  const { foto, onde_ficar, conferido_em, updated } = doc.frontmatter;
  checkPhoto(w, foto);
  for (const o of onde_ficar) {
    if (o.landing && !config.landings.some((l) => l.slug === o.landing)) err(w, `onde_ficar: landing desconhecida "${o.landing}"`);
    // As páginas /perto-de/ só existem para âncoras.
    if (o.perto_de && !(config.anchors.includes(o.perto_de) && knownPlaces.has(o.perto_de))) err(w, `onde_ficar: "${o.perto_de}" não é âncora do destino`);
  }
  if (conferido_em > updated) err(w, "conferido_em é depois de updated");
  const age = (Date.now() - Date.parse(conferido_em)) / 86_400_000;
  if (age > 180) warn(w, `rotas e horários conferidos há ${Math.floor(age)} dias: confira de novo nas fontes`);
}

function validateSeason(slug: string) {
  const w = `content/${slug}/quando-ir.mdx`;
  const doc = attempt(w, () => loadSeason(slug));
  if (!doc) return;
  const { foto, eventos, conferido_em, updated } = doc.frontmatter;
  checkPhoto(w, foto);
  if (conferido_em > updated) err(w, "conferido_em é depois de updated");
  const today = new Date().toISOString().slice(0, 10);
  for (const e of eventos) if (e.ate && e.ate < today) warn(w, `evento "${e.nome}" já passou (${e.ate}): atualize com a próxima edição`);
  for (const e of eventos) if (e.de && e.ate && e.de > e.ate) err(w, `evento "${e.nome}": começa (${e.de}) depois de terminar (${e.ate})`);
  const age = (Date.now() - Date.parse(conferido_em)) / 86_400_000;
  if (age > 180) warn(w, `calendário conferido há ${Math.floor(age)} dias: confira de novo nas fontes`);
}

/** Quiz de viagem: passeios, links, filtros e regiões citados precisam existir (ADR-0048). */
function validateQuiz(slug: string, config: DestinationConfig, regions: Set<string>) {
  const w = `data/destinos/${slug}/quiz.yaml`;
  const quiz = attempt(w, () => loadQuiz(slug));
  if (!quiz) return;
  const tours = new Map((attempt(`content/${slug}/passeios`, () => listTours(slug)) ?? []).map((t) => [t.slug, t]));
  const articles = new Set((attempt(`content/${slug}/guia`, () => listArticles(slug)) ?? []).map((a) => `/guia/${a.slug}`));
  checkPhoto(w, quiz.foto);
  for (const c of quiz.cartas) {
    checkPhoto(w, c.foto);
    if (c.foto_de && !tours.get(c.foto_de)?.frontmatter.foto) err(w, `carta ${c.id}: o passeio "${c.foto_de}" não existe ou não tem foto`);
  }
  for (const s of quiz.paradas) {
    if (s.passeio && !tours.has(s.passeio)) err(w, `parada ${s.id}: passeio desconhecido "${s.passeio}"`);
    if (s.link?.startsWith("/guia/") && !articles.has(s.link)) err(w, `parada ${s.id}: artigo desconhecido "${s.link}"`);
  }
  for (const h of quiz.hospedagem) {
    for (const t of h.aceita.filtros ?? []) if (!tokenToCriterion(config, t)) err(w, `hospedagem ${h.id}: filtro desconhecido "${t}" (use os slugs de destino.yaml › filtros)`);
    for (const r of h.aceita.regioes ?? []) if (!regions.has(r)) err(w, `hospedagem ${h.id}: região desconhecida "${r}"`);
  }
}

function validateContent(slug: string, config: DestinationConfig, view: PublishedView) {
  const published = view.properties;
  const places = new Set(view.places.map((p) => p.slug));
  const regions = new Set(view.regions.map((r) => r.slug));
  const attrs = new Set(loadAttributeDefinitions().map((a) => a.key));
  const rules = new Set(config.rules.map((r) => r.key));

  validateGuideHome(slug, { places, regions, attrs, rules }, published);
  attempt(`content/${slug}/destino.mdx`, () => loadPortalDestination(slug));
  validateArticles(slug, places, published);
  validateNews(slug);
  const selections = attempt(`content/${slug}/selecoes`, () => listSelections(slug)) ?? [];
  for (const s of selections) {
    const w = `content/${slug}/selecoes/${s.slug}.mdx`;
    const refs = criteriaReferences(s.criteria);
    for (const a of refs.attributes) if (!attrs.has(a)) err(w, `atributo desconhecido "${a}"`);
    for (const p of refs.places) if (!places.has(p)) err(w, `lugar desconhecido "${p}"`);
    for (const r of refs.rules) if (!rules.has(r)) err(w, `regra desconhecida "${r}"`);
    for (const r of refs.regions) if (!regions.has(r)) err(w, `região desconhecida "${r}"`);
    const n = applyCriteria(cityStays(published, config, s.criteria), s.criteria, s.sort).length;
    if (n < s.frontmatter.min_results)
      warn(w, `${n} resultado(s) < min_results ${s.frontmatter.min_results}: a página sai como noindex e fora do sitemap`);
  }
  validateComparisons(slug, { places, regions, attrs, rules }, published, config);
  validateTours(slug, places);
  validateItineraries(slug);
  validateStaysBlocks(slug, config, published);
  validateArrival(slug, config, places);
  validateSeason(slug);
  validateQuiz(slug, config, geographyOr(slug, { places, regions }).regions);
  for (const l of config.landings) {
    const n = cityStays(published, config).filter((p) => matchesToken(config, p, l.filter)).length;
    if (n < l.minResults) warn(`data/destinos/${slug}/destino.yaml › landing ${l.slug}`, `${n} resultado(s) < ${l.minResults}: noindex`);
  }
}

function matchesToken(config: DestinationConfig, p: Property, token: string) {
  const c = tokenToCriterion(config, token);
  return !!c && applyCriteria([p], c).length === 1;
}

/** <Hospedagem slug="…"/> só pode citar hospedagem publicada; em produção, nunca demo (ADR-0026). */
function validateMdxCitations(byDest: Map<string, PublishedView | null | undefined>) {
  for (const file of allMdxFiles()) {
    const rel = path.relative(repoRoot(), file);
    const dest = rel.split(path.sep)[1]!;
    const { content } = matter(readFileSync(file, "utf8"));
    const view = byDest.get(dest);
    if (view === null) continue; // destino sem versão publicada (já avisado)
    for (const m of content.matchAll(/<Hospedagem\s+slug="([^"]+)"/g)) {
      const p = view?.properties.find((x) => x.slug === m[1]);
      if (!p) err(rel, `<Hospedagem slug="${m[1]}"> não é uma hospedagem publicada`);
      else if (isProduction && p.isDemo) err(rel, `<Hospedagem slug="${m[1]}"> é fictícia e não pode ir para produção`);
    }
  }
}

/**
 * Curadoria (§5.10): schema, evidência por fato, atributos e escopos, quartos dos links. Só o
 * formato e as referências; a prévia do que muda no banco é o `curation:sync --dry-run`.
 */
function validateCuration(defs: Map<string, AttributeDefinition>, destinations: string[]) {
  const today = new Date().toISOString().slice(0, 10);
  const root = path.join(repoRoot(), "data/curadoria");
  if (existsSync(root))
    for (const d of readdirSync(root, { withFileTypes: true }))
      if (d.isDirectory() && !destinations.includes(d.name)) err(`data/curadoria/${d.name}`, "destino inexistente em data/destinos");
  for (const dest of destinations) {
    for (const file of curationFiles(dest)) {
      const where = path.relative(repoRoot(), file);
      const rec = attempt(where, () => loadCurationFile(dest, file));
      if (!rec) continue;
      const r = checkCurationRecord(rec, defs, today);
      for (const e of r.errors) err(where, e);
      for (const w of r.warnings) warn(where, w);
    }
    // Decisões de junção (`_juncoes.yaml`); outro arquivo com `_` não é lido por ninguém.
    const dir = path.join(root, dest);
    if (existsSync(dir))
      for (const f of readdirSync(dir))
        if (f.startsWith("_") && f !== path.basename(mergeDecisionsPath(dest))) err(`data/curadoria/${dest}/${f}`, "arquivo desconhecido (só _juncoes.yaml começa com _)");
    const file = mergeDecisionsPath(dest);
    if (!existsSync(file)) continue;
    const where = path.relative(repoRoot(), file);
    const decisions = attempt(where, () => loadMergeDecisions(dest));
    if (decisions) for (const e of checkMergeDecisions(decisions, today)) err(where, e);
  }
}

/**
 * Os modelos de templates/ seguem os mesmos schemas do conteúdo real; um modelo desatualizado quebra a CI.
 * Só o formato é conferido: slugs e lugares dos modelos são exemplos.
 */
function validateTemplates() {
  const dir = path.join(repoRoot(), "templates");
  const read = (name: string) => readFileSync(path.join(dir, name), "utf8");
  attempt("templates/hospedagem.yaml", () => propertySchema.parse(parseYaml(read("hospedagem.yaml"))));
  attempt("templates/destino.yaml", () => destinationFileSchema.parse(parseYaml(read("destino.yaml"))));
  attempt("templates/geografia.yaml", () => geographyFileSchema.parse(parseYaml(read("geografia.yaml"))));
  attempt("templates/curadoria.yaml", () => {
    const rec = toCurationRecord("modelo", curationFileSchema.parse(parseYaml(read("curadoria.yaml"))));
    const r = checkCurationRecord(rec, new Map(loadAttributeDefinitions().map((a) => [a.key, a])), "9999-12-31");
    if (r.errors.length || r.warnings.length) throw new Error([...r.errors, ...r.warnings].join("; "));
  });
  attempt("templates/juncoes.yaml", () => {
    const problems = checkMergeDecisions(toMergeDecisions(mergeDecisionsFileSchema.parse(parseYaml(read("juncoes.yaml")))), "9999-12-31");
    if (problems.length) throw new Error(problems.join("; "));
  });
  attempt("templates/selecao.mdx", () => {
    const { frontmatter } = readMdx(path.join(dir, "selecao.mdx"), selectionFrontmatter);
    parseCriteria(frontmatter.criteria);
    parseSort(frontmatter.sort);
  });
  attempt("templates/comparacao.mdx", () => readComparison(path.join(dir, "comparacao.mdx")));
  attempt("templates/passeio.mdx", () => readMdx(path.join(dir, "passeio.mdx"), tourFrontmatter));
  attempt("templates/como-chegar.mdx", () => readMdx(path.join(dir, "como-chegar.mdx"), arrivalFrontmatter));
  attempt("templates/roteiros.mdx", () => readMdx(path.join(dir, "roteiros.mdx"), itineraryHubFrontmatter));
  attempt("templates/roteiro.mdx", () => readMdx(path.join(dir, "roteiro.mdx"), itineraryFrontmatter));
  attempt("templates/quando-ir.mdx", () => readMdx(path.join(dir, "quando-ir.mdx"), seasonFrontmatter));
  attempt("templates/quiz.yaml", () => readQuiz(path.join(dir, "quiz.yaml")));
  attempt("templates/home.mdx", () => readGuideHome(path.join(dir, "home.mdx")));
  attempt("templates/noticia.mdx", () => readMdx(path.join(dir, "noticia.mdx"), newsFrontmatter));
  attempt("templates/artigo.mdx", () => readMdx(path.join(dir, "artigo.mdx"), articleFrontmatter));
}

async function validate() {
  const defs = attempt("data/atributos.yaml", () => new Map(loadAttributeDefinitions().map((a) => [a.key, a])));
  const views = new Map<string, PublishedView | null | undefined>();
  const source = catalogSource();
  let close = async () => {};
  if (defs) {
    let load: ViewLoader = jsonViews(defs);
    if (source === "db") {
      const url = process.env.DATABASE_URL;
      if (!url) throw new Error("validate com CATALOG_SOURCE=db exige DATABASE_URL (leitura de pub.*).");
      const { db, client } = createDb(url, { max: 1 });
      close = () => client.end();
      // allowDemo: a versão fictícia vira erro de validação em produção, não exceção de leitura.
      load = dbViews(new DbCatalogReader(db, { allowDemo: true }));
    }
    try {
      for (const d of listDestinationSlugs()) views.set(d, await validateDestination(d, defs, load));
    } finally {
      await close();
    }
  }
  validateMdxCitations(views);
  if (defs) validateCuration(defs, listDestinationSlugs());
  if (defs) {
    const map = attempt("data/fontes/comodidades.yaml", () => loadAmenityMap());
    if (map) for (const p of checkAmenityMap(map, [...defs.values()])) err("data/fontes/comodidades.yaml", p);
  }
  validateTemplates();
  for (const w of warnings) console.log(w);
  for (const e of errors) console.error(e);
  console.log(`\n${errors.length} erro(s), ${warnings.length} aviso(s).`);
  if (errors.length) process.exit(1);
}

/* ------------------------- demo:generate ------------------------- */

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * UUID v5 determinístico para os dados fictícios: o mesmo nome gera sempre o mesmo id, então
 * rodar o gerador de novo não troca ids. Nomes: `property:<destino>/<slug>` e
 * `link:<destino>/<slug>/<canal>[/<quarto>]` (os JSON de data/demo seguem a mesma regra).
 * Dados reais usam uuid aleatório, gerado no banco.
 */
const DEMO_NAMESPACE = "6852c263-a3d0-5a55-a4ce-23d374fce96e"; // uuid5(NAMESPACE_URL, "qualestadia:demo")
export function demoUuid(name: string): string {
  const ns = Buffer.from(DEMO_NAMESPACE.replace(/-/g, ""), "hex");
  const h = createHash("sha1").update(Buffer.concat([ns, Buffer.from(name, "utf8")])).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

function generate(dest: string, count: number, seed: number) {
  const rnd = mulberry32(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const catalog = loadDemoCatalog(dest);
  const config = loadDestinationConfig(dest);
  const anchor = config.walkFilters[0]?.anchor ?? catalog.places[0]!.slug;
  const a = catalog.places.find((p) => p.slug === anchor)!;
  const first = ["Casa", "Solar", "Recanto", "Vila", "Quinta", "Chalés", "Sobrado", "Pouso"];
  const second = ["das Pedras", "do Ipê", "da Ladeira", "do Vale", "das Flores", "do Sino", "da Ponte", "do Mirante", "das Águas"];
  const out: Property[] = [];
  for (let i = 0; i < count; i++) {
    const name = `Pousada ${pick(first)} ${pick(second)} ${i + 1} (gerada)`;
    const slug = `gerada-${dest}-${i + 1}`;
    const dist = Math.round(150 + rnd() * 2500);
    const grade = Math.round(rnd() * 160) / 10;
    const parking = pick(["na_propriedade", "rua_facil", "rua_dificil"] as const);
    out.push({
      id: demoUuid(`property:${dest}/${slug}`),
      slug,
      name,
      kind: "pousada",
      region: pick(catalog.regions).slug,
      status: "published",
      isDemo: true,
      lat: a.lat + (rnd() - 0.5) * 0.03,
      lng: a.lng + (rnd() - 0.5) * 0.03,
      locationPrecision: "entrance",
      summary: "Hospedagem gerada automaticamente para testar volume, filtros e paginação.",
      highlights: [],
      attributes: {
        estacionamento: { state: "yes", value: parking },
        piscina: { state: rnd() > 0.6 ? "yes" : "no" },
        cafe_da_manha_incluso: { state: rnd() > 0.2 ? "yes" : "unknown" },
      },
      rooms: [
        { slug: "standard", name: "Standard", capacityAdults: 2, attributes: { banheira_hidromassagem: { state: "no" } } },
        { slug: "luxo", name: "Luxo", capacityAdults: 2, attributes: { banheira_hidromassagem: { state: rnd() > 0.7 ? "yes" : "no" } } },
      ],
      services: [],
      measurements: [
        {
          target: { place: anchor },
          mode: "walk",
          method: "route_osm",
          state: "yes",
          distanceM: dist,
          durationS: walkDurationS(dist),
          maxGradePct: grade,
          slopeClass: slopeClass(grade, config.slope),
          computedAt: "2026-12-18",
          note: "gerada",
        },
      ],
      links: [{ id: demoUuid(`link:${dest}/${slug}/booking`), channel: "booking", url: `https://example.com/demo/booking/${slug}`, verifiedAt: "2026-12-18", status: "ok" }],
      media: ["/demo/casarao.svg", "/demo/jardim.svg", "/demo/quarto.svg"].map((src, k) => ({ src, alt: `${name} — imagem ilustrativa ${k + 1}`, width: 1200, height: 800, license: "demo" as const })),
      updatedAt: "2026-12-18",
    });
  }
  const file = path.join(repoRoot(), "data/demo", `${dest}.generated.json`);
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(`${count} hospedagens geradas em ${path.relative(repoRoot(), file)}. Use DEMO_VOLUME=1 para carregar.`);
}

/**
 * Publica `data/demo/<destino>.json` (com DEMO_VOLUME=1, também o volume gerado) no banco de
 * DATABASE_URL, para rodar o site com CATALOG_SOURCE=db localmente. Precisa das migrações
 * aplicadas (`pnpm --filter @qe/db db:migrate`) e de um usuário que escreva (não o qe_web).
 * Dados fictícios nunca entram no staging nem na produção (ADR-0025, ADR-0026).
 */
async function demoLoad(destinations: string[]) {
  if (isProduction || process.env.QE_ENV === "staging")
    throw new Error("demo:load recusado: dados fictícios não entram no staging nem na produção (ADR-0025).");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("demo:load exige DATABASE_URL (ex.: postgres://qe:qe@localhost:5433/qe do db:up).");
  const { db, client } = createDb(url, { max: 1 });
  try {
    for (const dest of destinations) {
      const catalog = loadDemoCatalog(dest);
      const { publicationId } = await publishDemoCatalog(db, catalog, loadDestinationConfig(dest).name);
      const n = catalog.properties.filter((p) => p.status === "published").length;
      console.log(`${dest}: versão ${publicationId} no ar com ${n} hospedagens fictícias publicadas.`);
    }
  } finally {
    await client.end();
  }
}

/**
 * Arquivos do commit pedido, não da árvore de trabalho: `data/` e `content/` extraídos com
 * `git archive` numa pasta temporária, que vira a raiz lida pelos loaders (`QE_REPO_ROOT`).
 * Devolve o SHA completo, que é a revisão gravada.
 */
function extractCommit(sha: string): { root: string; fullSha: string } {
  const git = (...a: string[]) => execFileSync("git", a, { cwd: repoRoot(), maxBuffer: 1 << 30 });
  let fullSha: string;
  try {
    fullSha = git("rev-parse", "--verify", `${sha}^{commit}`).toString().trim();
  } catch {
    throw new Error(`curation:sync: commit ${sha} não encontrado no repositório local`);
  }
  const root = mkdtempSync(path.join(tmpdir(), "qe-sync-"));
  execFileSync("tar", ["-x", "-C", root], { input: git("archive", "--format=tar", fullSha, "data", "content") });
  writeFileSync(path.join(root, "pnpm-workspace.yaml"), "");
  return { root, fullSha };
}

/** A revisão nova precisa descender da última sincronizada: commit antigo não volta a valer. */
function assertDescends(fullSha: string, gitRoot: string) {
  return (last: string) => {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", last, fullSha], { cwd: gitRoot, stdio: "ignore" });
    } catch (e) {
      const code = (e as { status?: number }).status;
      throw new Error(
        code === 1
          ? `curation:sync recusado: ${fullSha} não descende de ${last}, a última revisão sincronizada`
          : `curation:sync: não foi possível comparar ${fullSha} com ${last} (histórico incompleto? use fetch-depth: 0)`,
      );
    }
  };
}

/**
 * `curation.sync` (ADR-0011): roda depois do merge em `main`, com o SHA do commit. Lê a curadoria,
 * o catálogo de atributos e as seleções DESSE commit. Antes de gravar, confere a curadoria com as
 * mesmas regras do `validate`; arquivo com erro barra o destino inteiro.
 */
async function curationSync(sha: string, only: string | undefined, dryRun: boolean, opts: { force?: boolean; existing?: boolean } = {}) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("curation:sync exige DATABASE_URL (usuário qe_worker).");
  const { root, fullSha } = extractCommit(sha);
  // O git roda no repositório de verdade: depois daqui, repoRoot() aponta para a cópia do commit.
  const gitRoot = repoRoot();
  const prevRoot = process.env.QE_REPO_ROOT;
  process.env.QE_REPO_ROOT = root;
  // Conexão direta, sem PgBouncer: prepared statements ligados (pipelining; ver createDb).
  const { db, client } = createDb(url, { max: 1, prepare: true });
  try {
    // --existing: só os destinos que já estão no banco. Criar o destino faz o worker começar a coletar
    // a cidade; quem abre um destino é a primeira importação, à mão (Action do sync usa --existing).
    const inDb = new Set((await db.select({ slug: schema.destination.slug }).from(schema.destination)).map((d) => d.slug));
    const destinations = (only ? [only] : listDestinationSlugs()).filter((d) => {
      if (!opts.existing || inDb.has(d)) return true;
      console.log(`${d}: ainda não está no banco; fica para a primeira importação.`);
      return false;
    });
    const attributes = loadAttributeDefinitions();
    const defs = new Map(attributes.map((a) => [a.key, a]));
    const today = new Date().toISOString().slice(0, 10);
    for (const dest of destinations) {
      const records = loadCuration(dest);
      const config = loadDestinationConfig(dest);
      const geography = loadDestinationGeography(dest);
      const decisions = loadMergeDecisions(dest);
      const problems = records.flatMap((r) => checkCurationRecord(r, defs, today).errors.map((e) => `${r.slug}: ${e}`));
      if (geography) problems.push(...checkGeography(geography, config).map((e) => `geografia: ${e}`));
      problems.push(...checkMergeDecisions(decisions, today).map((e) => `_juncoes.yaml: ${e}`));
      if (problems.length) throw new Error(`${dest}: curadoria com erro, nada foi gravado:\n- ${problems.join("\n- ")}`);
      const report = await syncCuration(db, {
        destination: dest,
        destinationName: config.name,
        sha: fullSha,
        records,
        attributes,
        selections: listSelections(dest).map((s) => ({
          slug: s.slug,
          criteria: s.criteria,
          ...(s.sort ? { sort: s.sort } : {}),
          minResults: s.frontmatter.min_results,
        })),
        ...(geography ? { geography: { geography, config } } : {}),
        dryRun,
        // A prévia de um PR não grava nada: pode partir de um commit atrás da última revisão. --force
        // pula a conferência (uma vez, quando a última revisão não está na história da main).
        ...(dryRun || opts.force ? {} : { assertAfter: assertDescends(fullSha, gitRoot) }),
      });
      if (report.skipped) console.log(`${dest}: ${fullSha} já sincronizado.`);
      else {
        console.log(`${dest}${dryRun ? " (prévia, nada gravado)" : ""}: ${report.changes.length} mudança(s)`);
        for (const c of report.changes) console.log(`  ${c}`);
      }
      // Decisões de junção: sempre, mesmo com o SHA já sincronizado (é idempotente e cobre a rodada
      // que gravou a curadoria e caiu antes de aplicar as junções).
      const merges = await syncMergeDecisions(db, { destination: dest, sha: fullSha, decisions, dryRun, requireCurrentRevision: !dryRun });
      if (merges.skipped === "stale_revision") console.log(`${dest}: ${fullSha} não é a última revisão sincronizada; decisões de junção não aplicadas.`);
      if (merges.changes.length) {
        console.log(`${dest}${dryRun ? " (prévia, nada gravado)" : ""}: junções, ${merges.changes.length} mudança(s)`);
        for (const c of merges.changes) console.log(`  ${c}`);
      }
      // O sweeper.reconcile do worker pede a publicação (ver requestPublication).
      if (!dryRun && (report.changes.length || merges.changes.length)) {
        await requestPublication(db, dest);
        console.log(`${dest}: publicação pedida.`);
      }
    }
  } finally {
    await client.end();
    if (prevRoot === undefined) delete process.env.QE_REPO_ROOT;
    else process.env.QE_REPO_ROOT = prevRoot;
    rmSync(root, { recursive: true, force: true });
  }
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "validate") await validate();
else if (cmd === "demo:generate") {
  const dest = args[0];
  if (!dest) throw new Error("uso: pnpm qe demo:generate <destino> [quantidade] [seed]");
  generate(dest, Number(args[1] ?? 80), Number(args[2] ?? 42));
} else if (cmd === "demo:load") {
  await demoLoad(args[0] ? [args[0]] : listDestinationSlugs().filter((d) => existsSync(demoCatalogPath(d))));
} else if (cmd === "curation:sync") {
  const [sha, dest] = args.filter((a) => !a.startsWith("--"));
  if (!sha) throw new Error("uso: pnpm qe curation:sync <sha> [destino] [--dry-run] [--existing] [--force]");
  await curationSync(sha, dest, args.includes("--dry-run"), { force: args.includes("--force"), existing: args.includes("--existing") });
} else if (cmd === "import") await importCommand(args);
else if (cmd === "import:promote") await promoteCommand(args);
else if (cmd === "import:undo-merge") await undoMergeCommand(args);
else if (cmd === "verify") await verifyCommand(args);
else if (cmd === "resolve") await resolveCommand(args);
else if (cmd === "sources:retire") await retireCommand(args);
else if (cmd === "prices") await pricesCommand(args);
else if (cmd === "media:ingest") await mediaIngestCommand(args);
else if (cmd === "measure") await measureCommand(args);
else if (cmd === "describe") await describeCommand(args);
else if (cmd === "describe:compare") await describeCompareCommand(args);
else if (cmd === "reviews") await reviewsCommand(args);
else if (cmd === "reviews:match") await reviewsMatchCommand(args);
else if (cmd === "news") await newsCommand(args);
else if (cmd === "news:withdraw") await newsWithdrawCommand(args);
else if (cmd === "geo:regions") await geoRegionsCommand(args);
else if (cmd === "publish") await publishCommand(args);
else if (cmd === "publish:undo") await publishUndoCommand(args);
else if (cmd === "publish:withdraw") await publishWithdrawCommand(args);
else if (cmd === "publish:list") await publishListCommand(args);
else if (cmd === "publish:revalidate") await publishRevalidateCommand(args);
else if (cmd === "indexnow") await indexNowCommand(args);
else if (cmd === "warm") await warmCommand(args);
else if (cmd === "ops:alert-test") await opsAlertTestCommand(args);
else if (cmd === "ops:check") await opsCheckCommand(args);
else if (cmd === "backup:run") await backupRunCommand();
else if (cmd === "backup:list") await backupListCommand();
else if (cmd === "backup:verify") await backupVerifyCommand(args);
else if (cmd === "backup:download") await backupDownloadCommand(args);
else if (cmd === "amenities:survey") await amenitiesSurveyCommand(args);
else if (cmd === "proposals:render") await proposalsRenderCommand(args);
else {
  console.log(
    "comandos: validate | demo:generate <destino> [quantidade] [seed] | demo:load [destino] | curation:sync <sha> [destino] [--dry-run] [--existing] [--force] | import <fonte> <destino> [--from <lote.json>] [--detail-limit n] [--dry-run] | import:promote <run> | import:undo-merge <id> | verify <destino> [fonte] [--limit n] [--all] [--dry-run] | sources:retire <destino> [--apply | --undo | --release <slug,…>] [--json <arquivo>] | prices <destino> [fonte] [--dry-run] | media:ingest <destino> [--limit n] [--all] [--dry-run] | measure <destino> [--limit n] [--all] [--dry-run] | describe <destino> [--limit n] [--slug s] [--all] [--dry-run] [--plan] [--out arquivo] | describe:compare <destino> --configs a.yaml,b.yaml [--referencia r.yaml] --out <pasta> | reviews <destino> [--fast] [--dry-run] | reviews:match <destino> [<slug> sim|nao] | news <destino> [--dry-run] | news:withdraw <destino> <slug> | geo:regions <destino> | publish <destino> [--dry-run] [--force] | publish:undo <destino> [versão] | publish:withdraw <destino> [--confirm <destino>] | publish:list <destino> | publish:revalidate | ops:alert-test [--db] | ops:check [destino] | backup:run | backup:list | backup:verify [id] | backup:download <id> <pasta> | amenities:survey <destino> [--md] [--min n] | proposals:render <destino> [--md <arquivo>]",
  );
  process.exit(cmd ? 1 : 0);
}
