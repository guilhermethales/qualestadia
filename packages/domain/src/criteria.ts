import type { DestinationConfig } from "./destination";
import { effectiveMeasurement } from "./measurements";
import type { AttributeValue, Property, LodgingType, TriState } from "./types";

/**
 * Árvore de critérios declarativa. A mesma árvore é avaliada em memória (modo JSON, aqui)
 * e traduzida para SQL (modo banco, F1). Testes de equivalência garantem o mesmo resultado.
 *
 * Regra central: `unknown` e `not_applicable` NUNCA satisfazem um critério de atributo.
 */
export type Criterion =
  | { all: Criterion[] }
  | { any: Criterion[] }
  | { propertyKind: string }
  | { lodgingType: LodgingType }
  | { region: string }
  | { attribute: string; state?: Exclude<TriState, "unknown" | "not_applicable">; value?: string }
  | { roomAttribute: string; state?: Exclude<TriState, "unknown" | "not_applicable">; value?: string }
  | { walkTime: { anchor: string; maxMin: number } }
  | { nearest: { rule: string; maxMin: number } };

/**
 * `guide`: ordem padrão do guia (`guideOrder`), pela âncora principal; `regions` é a ordem publicada
 * das regiões, só para desempatar as que não têm nenhuma hospedagem medida. `complete`: ordem padrão do
 * destino sem âncora, a ficha mais completa primeiro (`completenessScore`).
 */
export type SortSpec = { walkTime: string } | { nearest: string } | { guide: string; regions?: string[] } | "complete" | "name";

/** Casa ou chalé com todos os anúncios presos a um quarto: o hóspede reserva um quarto, não a casa. */
export function isPrivateRoomOnly(p: Pick<Property, "kind" | "links">): boolean {
  return (p.kind === "casa" || p.kind === "chale") && p.links.length > 0 && p.links.every((l) => !!l.roomType);
}

/** Tipo de estadia (`LodgingType`): o do filtro "Tipo" e do rótulo do cartão. */
export function lodgingType(p: Pick<Property, "kind" | "links">): LodgingType {
  return isPrivateRoomOnly(p) ? "quarto_privativo" : p.kind;
}

function matchesValue(
  v: AttributeValue | undefined,
  want: { state?: "yes" | "no"; value?: string },
): boolean {
  if (!v) return false;
  const state = want.state ?? "yes";
  if (v.state !== state) return false;
  if (want.value !== undefined) return state === "yes" && String(v.value) === want.value;
  return true;
}

export function evaluate(property: Property, c: Criterion): boolean {
  if ("all" in c) return c.all.every((x) => evaluate(property, x));
  if ("any" in c) return c.any.some((x) => evaluate(property, x));
  if ("propertyKind" in c) return property.kind === c.propertyKind;
  if ("lodgingType" in c) return lodgingType(property) === c.lodgingType;
  if ("region" in c) return property.region === c.region;
  if ("attribute" in c) return matchesValue(property.attributes[c.attribute], c);
  if ("roomAttribute" in c)
    return property.rooms.some((r) => matchesValue(r.attributes[c.roomAttribute], c));
  if ("walkTime" in c) {
    const m = effectiveMeasurement(property, { place: c.walkTime.anchor }, "walk");
    return m?.durationS !== undefined && m.durationS <= c.walkTime.maxMin * 60;
  }
  if ("nearest" in c) {
    const m = effectiveMeasurement(property, { rule: c.nearest.rule });
    return m?.durationS !== undefined && m.durationS <= c.nearest.maxMin * 60;
  }
  return false;
}

export function sortKey(property: Property, sort: Exclude<SortSpec, { guide: string }>): number | string {
  if (sort === "name") return property.name;
  if (sort === "complete") return -completenessScore(property);
  if ("walkTime" in sort)
    return effectiveMeasurement(property, { place: sort.walkTime }, "walk")?.durationS ?? Infinity;
  return effectiveMeasurement(property, { rule: sort.nearest })?.durationS ?? Infinity;
}

const byName = (a: Property, b: Property) => a.name.localeCompare(b.name, "pt-BR");

/**
 * Pontos de "ficha completa" (ordem das sem medição dentro da região e do destino sem âncora): fotos (até 6), comodidades do
 * anúncio (3) e atributos confirmados como sim ou não (até 6). Não usa nota nem preço.
 */
export function completenessScore(p: Property): number {
  const answered = Object.values(p.attributes).filter((v) => v.state === "yes" || v.state === "no").length;
  return Math.min(p.media.length, 6) + (p.listingAmenities?.length ? 3 : 0) + Math.min(answered, 6);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Ordem do guia sobre `universe` (a lista inteira, antes do filtro: a ordem das regiões não muda com o
 * filtro). Devolve a posição de cada hospedagem:
 * 1. com tempo a pé medido até a âncora: pela duração;
 * 2. sem medição: pela região, da mediana de caminhada mais curta para a mais longa (as medidas da
 *    região); região sem nenhuma medida vem depois, na ordem publicada das regiões;
 * 3. dentro da região, a ficha mais completa primeiro (`completenessScore`);
 * 4. empate: nome.
 */
export function guideOrder(universe: Property[], sort: { guide: string; regions?: string[] }): Map<Property, number> {
  const walk = (p: Property) => effectiveMeasurement(p, { place: sort.guide }, "walk")?.durationS;
  const measured: { p: Property; s: number }[] = [];
  const unmeasured: Property[] = [];
  const byRegion = new Map<string, number[]>();
  for (const p of universe) {
    const s = walk(p);
    if (s === undefined) unmeasured.push(p);
    else {
      measured.push({ p, s });
      byRegion.set(p.region, [...(byRegion.get(p.region) ?? []), s]);
    }
  }
  const published = new Map((sort.regions ?? []).map((r, i) => [r, i]));
  const regionMedian = new Map([...byRegion].map(([r, xs]) => [r, median(xs)]));
  const regionRank = (r: string): [number, number] => [regionMedian.get(r) ?? Infinity, published.get(r) ?? Infinity];
  const score = new Map(unmeasured.map((p) => [p, completenessScore(p)]));
  measured.sort((a, b) => a.s - b.s || byName(a.p, b.p));
  unmeasured.sort((a, b) => {
    const [ma, pa] = regionRank(a.region);
    const [mb, pb] = regionRank(b.region);
    if (ma !== mb) return ma - mb;
    if (pa !== pb) return pa - pb;
    if (a.region !== b.region) return a.region.localeCompare(b.region);
    return score.get(b)! - score.get(a)! || byName(a, b);
  });
  return new Map([...measured.map((m) => m.p), ...unmeasured].map((p, i) => [p, i]));
}

export function applyCriteria(
  properties: Property[],
  criteria: Criterion | undefined,
  sort: SortSpec = "name",
): Property[] {
  const filtered = criteria ? properties.filter((p) => evaluate(p, criteria)) : [...properties];
  if (typeof sort === "object" && "guide" in sort) {
    const pos = guideOrder(properties, sort);
    return filtered.sort((a, b) => pos.get(a)! - pos.get(b)!);
  }
  return filtered.sort((a, b) => {
    const ka = sortKey(a, sort);
    const kb = sortKey(b, sort);
    if (ka === kb) return byName(a, b);
    if (typeof ka === "number" && typeof kb === "number") return ka - kb;
    return String(ka).localeCompare(String(kb), "pt-BR");
  });
}

/** Todas as chaves de atributo e âncoras citadas (para validação de referências na CI). */
export function criteriaReferences(c: Criterion): {
  attributes: string[];
  places: string[];
  rules: string[];
  regions: string[];
} {
  const out = { attributes: [] as string[], places: [] as string[], rules: [] as string[], regions: [] as string[] };
  const walk = (x: Criterion) => {
    if ("all" in x) x.all.forEach(walk);
    else if ("any" in x) x.any.forEach(walk);
    else if ("attribute" in x) out.attributes.push(x.attribute);
    else if ("roomAttribute" in x) out.attributes.push(x.roomAttribute);
    else if ("walkTime" in x) out.places.push(x.walkTime.anchor);
    else if ("nearest" in x) out.rules.push(x.nearest.rule);
    else if ("region" in x) out.regions.push(x.region);
  };
  walk(c);
  return out;
}

/* ------------------------------------------------------------------ */
/* Filtros de URL (?f=hidro,vaga-no-local&ate=10) ↔ critérios          */
/* ------------------------------------------------------------------ */

export interface FilterState {
  tokens: string[];
  walkMax?: number;
}

/** Normaliza a query (ordem fixa, só tokens conhecidos) — melhora acerto de cache e canonical. */
export function parseFilterParams(
  config: DestinationConfig,
  params: { f?: string | string[]; ate?: string | string[] },
): FilterState {
  const raw = ([] as string[]).concat(params.f ?? []).flatMap((s) => s.split(","));
  const known = new Set(knownTokens(config));
  const tokens = [...new Set(raw.map((t) => t.trim()).filter((t) => known.has(t)))].sort();
  const ateRaw = Number(([] as string[]).concat(params.ate ?? [])[0]);
  const allowed = config.walkFilters[0]?.optionsMin ?? [];
  const walkMax = allowed.includes(ateRaw) ? ateRaw : undefined;
  return { tokens, walkMax };
}

export function knownTokens(config: DestinationConfig): string[] {
  return config.filters.flatMap((f) => (f.kind === "toggle" ? [f.slug] : (f.options ?? []).map((o) => o.slug)));
}

export function tokenToCriterion(config: DestinationConfig, token: string): Criterion | undefined {
  for (const f of config.filters) {
    if (f.kind === "property_kind") {
      const opt = f.options?.find((o) => o.slug === token);
      if (opt) return { lodgingType: opt.value as LodgingType };
      continue;
    }
    if (f.kind === "region") {
      const opt = f.options?.find((o) => o.slug === token);
      if (opt) return { region: opt.value };
      continue;
    }
    const attr = f.scope === "room_type" ? "roomAttribute" : "attribute";
    if (f.kind === "toggle" && f.slug === token)
      return { [attr]: f.key, state: "yes", ...(f.value ? { value: f.value } : {}) } as Criterion;
    const opt = f.options?.find((o) => o.slug === token);
    if (opt) return { [attr]: f.key, state: "yes", value: opt.value } as Criterion;
  }
  return undefined;
}

export function filterStateToCriteria(
  config: DestinationConfig,
  state: FilterState,
): Criterion | undefined {
  const parts: Criterion[] = [];
  // Opções do mesmo filtro (enum, tipo, região) combinam com OU; filtros diferentes com E.
  const byFilter = new Map<string, Criterion[]>();
  for (const t of state.tokens) {
    const c = tokenToCriterion(config, t);
    if (!c) continue;
    const owner = config.filters.find((f) => f.slug === t || f.options?.some((o) => o.slug === t));
    const k = owner?.key ?? t;
    byFilter.set(k, [...(byFilter.get(k) ?? []), c]);
  }
  for (const cs of byFilter.values()) parts.push(cs.length === 1 ? cs[0]! : { any: cs });
  const anchor = config.walkFilters[0]?.anchor;
  if (state.walkMax && anchor) parts.push({ walkTime: { anchor, maxMin: state.walkMax } });
  if (parts.length === 0) return undefined;
  return parts.length === 1 ? parts[0] : { all: parts };
}

export function filterStateToQuery(state: FilterState): string {
  const q = new URLSearchParams();
  if (state.tokens.length) q.set("f", state.tokens.join(","));
  if (state.walkMax) q.set("ate", String(state.walkMax));
  const s = q.toString();
  return s ? `?${s}` : "";
}
