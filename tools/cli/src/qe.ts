/**
 * CLI do monorepo.
 *   pnpm qe validate                 valida data/, content/ e templates/ (rodado na CI)
 *   pnpm qe demo:generate <destino>  gera volume extra fictício (data/demo/<destino>.generated.json)
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { parse as parseYaml } from "yaml";
import {
  allMdxFiles,
  ContentError,
  demoCatalogPath,
  listArticles,
  listDestinationSlugs,
  listSelections,
  loadAttributeDefinitions,
  loadDemoCatalog,
  loadDestinationConfig,
  loadGuideHome,
  loadPortalDestination,
  articleFrontmatter,
  destinationFileSchema,
  parseCriteria,
  parseSort,
  propertySchema,
  readMdx,
  repoRoot,
  selectionFrontmatter,
} from "@qe/content";
import {
  applyCriteria,
  criteriaReferences,
  knownTokens,
  tokenToCriterion,
  publishGate,
  catalogAsOf,
  withCurrentLinks,
  type AttributeDefinition,
  type AttributeMap,
  type DestinationCatalog,
  type DestinationConfig,
  type Property,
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

function validateDestination(slug: string, defs: Map<string, AttributeDefinition>) {
  const where = `data/destinos/${slug}/destino.yaml`;
  const config = attempt(where, () => loadDestinationConfig(slug));
  const catalog = attempt(path.relative(repoRoot(), demoCatalogPath(slug)), () => loadDemoCatalog(slug));
  if (!config) return;

  for (const f of config.filters) {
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

  if (!catalog) return;
  validateCatalog(slug, config, catalog, defs);
  validateContent(slug, config, catalog);
}

function validateCatalog(slug: string, config: DestinationConfig, catalog: DestinationCatalog, defs: Map<string, AttributeDefinition>) {
  const where = `data/demo/${slug}.json`;
  if (isProduction && catalog.isDemo) err(where, "catálogo fictício não pode ser usado em produção");
  const places = new Set(catalog.places.map((p) => p.slug));
  const regions = new Set(catalog.regions.map((r) => r.slug));
  const ruleKeys = new Set(config.rules.map((r) => r.key));
  for (const a of config.anchors) if (!places.has(a)) err(`data/destinos/${slug}/destino.yaml`, `âncora "${a}" não existe nos lugares`);
  for (const w of config.walkFilters) if (!places.has(w.anchor)) err(`data/destinos/${slug}/destino.yaml`, `filtro de tempo usa âncora inexistente "${w.anchor}"`);
  for (const pl of catalog.places) {
    checkAttributes(`${where} › lugar ${pl.slug}`, pl.attributes, ["place"], defs);
    if (pl.isAnchor && pl.precision === "approx") err(`${where} › lugar ${pl.slug}`, "âncora com coordenada aproximada");
  }

  const slugs = new Set<string>();
  const linkIds = new Set<string>();
  for (const p of catalog.properties) {
    const w = `${where} › ${p.slug}`;
    if (slugs.has(p.slug)) err(w, "slug repetido");
    slugs.add(p.slug);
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
    }
    const gate = publishGate(withCurrentLinks(p, catalogAsOf(catalog)), config);
    if (p.status === "published" && gate.length) err(w, `publicada mas reprovada no portão: ${gate.map((g) => g.reason).join(", ")}`);
    if (p.status === "draft") warn(w, `rascunho (portão: ${gate.map((g) => g.reason).join(", ") || "ok"})`);
  }
}

function validateContent(slug: string, config: DestinationConfig, catalog: DestinationCatalog) {
  const published = catalog.properties.filter((p) => p.status === "published");
  const places = new Set(catalog.places.map((p) => p.slug));
  const regions = new Set(catalog.regions.map((r) => r.slug));
  const attrs = new Set(loadAttributeDefinitions().map((a) => a.key));
  const rules = new Set(config.rules.map((r) => r.key));

  attempt(`content/${slug}/home.mdx`, () => loadGuideHome(slug));
  attempt(`content/${slug}/destino.mdx`, () => loadPortalDestination(slug));
  attempt(`content/${slug}/guia`, () => listArticles(slug));
  const selections = attempt(`content/${slug}/selecoes`, () => listSelections(slug)) ?? [];
  for (const s of selections) {
    const w = `content/${slug}/selecoes/${s.slug}.mdx`;
    const refs = criteriaReferences(s.criteria);
    for (const a of refs.attributes) if (!attrs.has(a)) err(w, `atributo desconhecido "${a}"`);
    for (const p of refs.places) if (!places.has(p)) err(w, `lugar desconhecido "${p}"`);
    for (const r of refs.rules) if (!rules.has(r)) err(w, `regra desconhecida "${r}"`);
    for (const r of refs.regions) if (!regions.has(r)) err(w, `região desconhecida "${r}"`);
    const n = applyCriteria(published, s.criteria, s.sort).length;
    if (n < s.frontmatter.min_results)
      warn(w, `${n} resultado(s) < min_results ${s.frontmatter.min_results}: a página sai como noindex e fora do sitemap`);
  }
  for (const l of config.landings) {
    const n = published.filter((p) => matchesToken(config, p, l.filter)).length;
    if (n < l.minResults) warn(`data/destinos/${slug}/destino.yaml › landing ${l.slug}`, `${n} resultado(s) < ${l.minResults}: noindex`);
  }
}

function matchesToken(config: DestinationConfig, p: Property, token: string) {
  const c = tokenToCriterion(config, token);
  return !!c && applyCriteria([p], c).length === 1;
}

/** <Hospedagem slug="…"/> só pode citar hospedagem publicada; em produção, nunca demo (ADR-0026). */
function validateMdxCitations() {
  const destinations = listDestinationSlugs();
  const byDest = new Map(destinations.map((d) => [d, attempt(`data/demo/${d}.json`, () => loadDemoCatalog(d))]));
  for (const file of allMdxFiles()) {
    const rel = path.relative(repoRoot(), file);
    const dest = rel.split(path.sep)[1]!;
    const { content } = matter(readFileSync(file, "utf8"));
    for (const m of content.matchAll(/<Hospedagem\s+slug="([^"]+)"/g)) {
      const p = byDest.get(dest)?.properties.find((x) => x.slug === m[1]);
      if (!p || p.status !== "published") err(rel, `<Hospedagem slug="${m[1]}"> não é uma hospedagem publicada`);
      else if (isProduction && p.isDemo) err(rel, `<Hospedagem slug="${m[1]}"> é fictícia e não pode ir para produção`);
    }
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
  attempt("templates/selecao.mdx", () => {
    const { frontmatter } = readMdx(path.join(dir, "selecao.mdx"), selectionFrontmatter);
    parseCriteria(frontmatter.criteria);
    parseSort(frontmatter.sort);
  });
  attempt("templates/artigo.mdx", () => readMdx(path.join(dir, "artigo.mdx"), articleFrontmatter));
}

function validate() {
  const defs = attempt("data/atributos.yaml", () => new Map(loadAttributeDefinitions().map((a) => [a.key, a])));
  if (defs) for (const d of listDestinationSlugs()) validateDestination(d, defs);
  validateMdxCitations();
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
          durationS: Math.round(dist / 1.25),
          maxGradePct: grade,
          slopeClass: grade <= config.slope.flatMaxPct ? "flat" : grade <= config.slope.gentleMaxPct ? "gentle" : "steep",
          computedAt: "2026-12-18",
          note: "gerada",
        },
      ],
      links: [{ id: `lnk_${slug.replace(/-/g, "_")}_booking`, channel: "booking", url: `https://example.com/demo/booking/${slug}`, verifiedAt: "2026-12-18", status: "ok" }],
      media: ["/demo/casarao.svg", "/demo/jardim.svg", "/demo/quarto.svg"].map((src, k) => ({ src, alt: `${name} — imagem ilustrativa ${k + 1}`, width: 1200, height: 800, license: "demo" as const })),
      updatedAt: "2026-12-18",
    });
  }
  const file = path.join(repoRoot(), "data/demo", `${dest}.generated.json`);
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(`${count} hospedagens geradas em ${path.relative(repoRoot(), file)}. Use DEMO_VOLUME=1 para carregar.`);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "validate") validate();
else if (cmd === "demo:generate") {
  const dest = args[0];
  if (!dest) throw new Error("uso: pnpm qe demo:generate <destino> [quantidade] [seed]");
  generate(dest, Number(args[1] ?? 80), Number(args[2] ?? 42));
} else {
  console.log("comandos: validate | demo:generate <destino> [quantidade] [seed]");
  process.exit(cmd ? 1 : 0);
}
