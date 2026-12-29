import { nightlyPrice, stayKind, PRICE_RANGE_MIN_SAMPLES, type Occupancy } from "./prices";
import { isPartialListing } from "./rules";
import type { GuideScore, GuideScorePart, GuideScorePartKey, ListingChannel, Property } from "./types";

/**
 * Nota do guia (ADR-0034): posição da hospedagem entre as da mesma cidade e do mesmo tipo de estadia.
 * Regra pura, calculada na publicação com o destino inteiro (como `priceLevels`).
 *
 * Cada parte é a posição (0 a 1) da hospedagem entre as comparáveis, então a régua é sempre a da
 * cidade. A nota é a média ponderada das partes que existem, levada para a escala de 5 a 10: o meio da
 * cidade fica em 7,5. Parte sem dado não vira zero: sai da conta e o peso dela vai para as outras.
 */

export interface GuideAmenity {
  key: string;
  label: string;
  /** Chave do atributo (hospedagem ou quarto) que responde pela comodidade. */
  attribute?: string;
  /** Atributo de lista (`enum`): os valores que contam como ter a comodidade. Sem a lista, conta o `yes`. */
  values?: string[];
  /** Expressão aplicada às comodidades listadas no anúncio (minúsculas, sem acento). */
  pattern?: string;
}

export interface GuideScoreConfig {
  weights: Record<GuideScorePartKey, number>;
  amenities: GuideAmenity[];
  /** `reviews`: só as hospedagens já procuradas no Google Maps (piloto); `all`: todas. */
  scope: "reviews" | "all";
}

/** Grupo (tipo de estadia) com menos hospedagens que isto se compara com a cidade inteira. */
export const GUIDE_SCORE_MIN_GROUP = 20;
/** Parte com menos valores que isto na régua não entra: a posição não diria nada. */
export const GUIDE_SCORE_MIN_VALUES = 10;
/** Partes presentes precisam somar ao menos esta fração do peso. */
export const GUIDE_SCORE_MIN_WEIGHT = 0.5;
/** Avaliações "emprestadas" da média da cidade: nota com poucas avaliações pesa menos. */
export const GUIDE_SCORE_PRIOR_REVIEWS = 20;
/** Peso mínimo de uma comodidade rara. O resto do peso é a fração das hospedagens que a tem. */
const RARE_AMENITY_WEIGHT = 0.25;
/** "A maioria tem" e "poucas têm", para a explicação da ficha. */
const COMMON_FROM = 0.5;
const UNCOMMON_UNTIL = 0.25;

const isInn = (p: Pick<Property, "kind">) => p.kind === "pousada" || p.kind === "hotel" || p.kind === "hostel";

const normalize = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Posição de `v` em `all` (0 a 1), com empate no meio. */
export function positionIn(v: number, all: number[]): number {
  let below = 0;
  let equal = 0;
  for (const x of all) {
    if (x < v) below++;
    else if (x === v) equal++;
  }
  return (below + equal / 2) / all.length;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

interface Rated {
  score: number;
  reviews: number;
}

/**
 * Várias casas com anúncio próprio (`unit`, ADR-0029): o que é de uma só não conta para a hospedagem
 * quando ela tem um anúncio da hospedagem toda. Sem ele, valem todos, como nos anúncios por quarto.
 */
function ofWhole<T extends { linkId: string }>(p: Property, items: T[] | undefined): T[] {
  if (!items || !p.links.some((l) => !isPartialListing(l))) return items ?? [];
  const units = new Set(p.links.filter((l) => l.unit).map((l) => l.id));
  return items.filter((x) => !units.has(x.linkId));
}

/** Nota da plataforma: a do Booking; sem Booking, a do Airbnb. Vários anúncios: média pelas avaliações. */
function platformRating(p: Property): (Rated & { channel: ListingChannel }) | undefined {
  for (const channel of ["booking", "airbnb"] as const) {
    const rs = ofWhole(p, p.ratings).filter((r) => r.channel === channel);
    const reviews = rs.reduce((a, r) => a + r.reviewCount, 0);
    if (reviews > 0) return { channel, reviews, score: rs.reduce((a, r) => a + r.score * r.reviewCount, 0) / reviews };
  }
  return undefined;
}

/** Mediana do preço por noite no fim de semana, no canal da nota (Booking antes do Airbnb). */
function weekendPrice(p: Property, occupancy: Occupancy): { channel: ListingChannel; price: number } | undefined {
  for (const channel of ["booking", "airbnb"] as const) {
    const nightly = ofWhole(p, p.priceSamples)
      .filter((s) => s.channel === channel && s.adults === occupancy.adults && (s.children ?? 0) === occupancy.children && stayKind(s.checkin, s.checkout) === "weekend")
      .map(nightlyPrice);
    if (nightly.length >= PRICE_RANGE_MIN_SAMPLES) return { channel, price: median(nightly) };
  }
  return undefined;
}

/** Posições de cada hospedagem que tem valor; vazio quando a régua tem valores de menos. */
function rank(values: Map<string, number>): Map<string, number> {
  const all = [...values.values()];
  if (all.length < GUIDE_SCORE_MIN_VALUES) return new Map();
  return new Map([...values].map(([id, v]) => [id, positionIn(v, all)]));
}

/** Notas com poucas avaliações puxadas para a média da cidade, e a posição de cada uma. */
function rankRatings(rated: Map<string, Rated>): Map<string, number> {
  if (rated.size < GUIDE_SCORE_MIN_VALUES) return new Map();
  const avg = mean([...rated.values()].map((r) => r.score));
  return rank(
    new Map([...rated].map(([id, r]) => [id, (r.score * r.reviews + avg * GUIDE_SCORE_PRIOR_REVIEWS) / (r.reviews + GUIDE_SCORE_PRIOR_REVIEWS)])),
  );
}

/** O mesmo, por canal: o Booking só se compara com o Booking, o Airbnb só com o Airbnb. */
function rankByChannel<T extends { channel: ListingChannel }>(values: Map<string, T>, rankOne: (m: Map<string, T>) => Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const channel of ["booking", "airbnb"] as const)
    for (const [id, v] of rankOne(new Map([...values].filter(([, x]) => x.channel === channel)))) out.set(id, v);
  return out;
}

/** O atributo diz que tem: `yes` e, num atributo de lista, um dos valores aceitos. */
function hasAttribute(v: Property["attributes"][string] | undefined, values: string[] | undefined): boolean {
  if (v?.state !== "yes") return false;
  return !values || (v.value !== undefined && values.includes(String(v.value)));
}

interface AmenityView {
  position: Map<string, number>;
  missing: Map<string, string[]>;
  uncommon: Map<string, string[]>;
}

/**
 * Comodidades: quanto mais hospedagens da cidade têm a comodidade, mais ela pesa. Faltar piscina onde
 * 90% têm custa muito; onde 10% têm, quase nada. Só entra quem tem a lista do anúncio lida: o atributo
 * sozinho não basta, porque sem a lista não se sabe o que mais falta, e a parte sai da conta. O que o
 * anúncio não lista conta como não oferecido só aqui: na ficha continua "não informa" (regra 2).
 */
function rankAmenities(group: Property[], amenities: GuideAmenity[]): AmenityView {
  const view: AmenityView = { position: new Map(), missing: new Map(), uncommon: new Map() };
  const read = group.filter((p) => ofWhole(p, p.listingAmenities).length);
  if (read.length < GUIDE_SCORE_MIN_VALUES) return view;
  const compiled = amenities.map((a) => ({ ...a, re: a.pattern ? new RegExp(a.pattern) : undefined }));
  const has = new Map(
    read.map((p) => {
      const items = ofWhole(p, p.listingAmenities).flatMap((l) => l.groups.flatMap((g) => g.items.map(normalize)));
      const yes = (a: GuideAmenity) => [p.attributes, ...p.rooms.map((r) => r.attributes)].some((m) => hasAttribute(m[a.attribute!], a.values));
      return [p.id, new Set(compiled.filter((a) => (a.attribute && yes(a)) || (a.re && items.some((i) => a.re!.test(i)))).map((a) => a.key))];
    }),
  );
  const share = compiled
    .map((a) => ({ key: a.key, label: a.label, share: read.filter((p) => has.get(p.id)!.has(a.key)).length / read.length }))
    .filter((a) => a.share > 0)
    .sort((a, b) => b.share - a.share || a.key.localeCompare(b.key));
  if (!share.length) return view;
  const weight = (s: number) => RARE_AMENITY_WEIGHT + (1 - RARE_AMENITY_WEIGHT) * s;
  view.position = rank(new Map(read.map((p) => [p.id, share.reduce((sum, a) => sum + (has.get(p.id)!.has(a.key) ? weight(a.share) : 0), 0)])));
  for (const p of read) {
    const own = has.get(p.id)!;
    view.missing.set(p.id, share.filter((a) => a.share >= COMMON_FROM && !own.has(a.key)).map((a) => a.label));
    view.uncommon.set(p.id, share.filter((a) => a.share <= UNCOMMON_UNTIL && own.has(a.key)).map((a) => a.label).reverse());
  }
  return view;
}

/** Posição (0 a 1) na escala da nota: 5 a 10, com uma casa. */
const toScale = (position: number) => Math.round((5 + 5 * position) * 10) / 10;

const PART_ORDER: GuideScorePartKey[] = ["platform", "google", "reviews", "amenities", "value", "price"];

/**
 * Nota de cada hospedagem que tem dados suficientes: nota de hóspedes em ao menos uma fonte e metade
 * do peso coberta. `sentiment`: saldo dos comentários lidos por hospedagem (0 a 1, ver `@qe/reviews`).
 */
export function guideScores(
  properties: Property[],
  opts: { config: Pick<GuideScoreConfig, "weights" | "amenities">; occupancy: Occupancy; sentiment: ReadonlyMap<string, number> },
): Map<string, GuideScore> {
  const out = new Map<string, GuideScore>();
  /** Nota sem arredondar, para a colocação: 7,94 fica à frente de 7,91. */
  const exact = new Map<string, number>();
  const { weights, amenities } = opts.config;
  const total = PART_ORDER.reduce((a, k) => a + weights[k], 0);
  const groups = [properties.filter(isInn), properties.filter((p) => !isInn(p))];
  for (const [i, members] of groups.entries()) {
    const wide = members.length < GUIDE_SCORE_MIN_GROUP;
    const group = wide ? properties : members;
    const pick = <T>(f: (p: Property) => T | undefined) => {
      const m = new Map<string, T>();
      for (const p of group) {
        const v = f(p);
        if (v !== undefined) m.set(p.id, v);
      }
      return m;
    };
    const platform = pick(platformRating);
    const platformPos = rankByChannel(platform, rankRatings);
    const googlePos = rankRatings(pick((p) => (p.google ? { score: p.google.score, reviews: p.google.reviewCount } : undefined)));
    const sentimentPos = rank(pick((p) => opts.sentiment.get(p.id)));
    const amenity = rankAmenities(group, amenities);
    const dearness = rankByChannel(
      pick((p) => weekendPrice(p, opts.occupancy)),
      (m) => rank(new Map([...m].map(([id, v]) => [id, v.price]))),
    );

    for (const p of members) {
      const pos: Partial<Record<GuideScorePartKey, number>> = {
        platform: platformPos.get(p.id),
        google: googlePos.get(p.id),
        reviews: sentimentPos.get(p.id),
        amenities: amenity.position.get(p.id),
      };
      if (pos.platform === undefined && pos.google === undefined) continue;
      const dear = dearness.get(p.id);
      if (dear !== undefined) {
        pos.price = 1 - dear;
        // Custo-benefício: a posição em qualidade contra a posição em preço. Iguais = meio da régua.
        const quality = (["platform", "google", "reviews", "amenities"] as const).filter((k) => pos[k] !== undefined);
        const q = quality.reduce((a, k) => a + weights[k] * pos[k]!, 0) / quality.reduce((a, k) => a + weights[k], 0);
        if (Number.isFinite(q)) pos.value = Math.min(1, Math.max(0, 0.5 + q - dear));
      }
      const present = PART_ORDER.filter((k) => pos[k] !== undefined && weights[k] > 0);
      const covered = present.reduce((a, k) => a + weights[k], 0);
      if (covered / total < GUIDE_SCORE_MIN_WEIGHT) continue;
      const parts: GuideScorePart[] = present.map((k) => ({
        key: k,
        score: toScale(pos[k]!),
        weight: Math.round((weights[k] / covered) * 100),
        ...(k === "platform" ? { channel: platform.get(p.id)!.channel } : {}),
      }));
      const overall = present.reduce((a, k) => a + weights[k] * pos[k]!, 0) / covered;
      exact.set(p.id, overall);
      const score: GuideScore = {
        score: toScale(overall),
        parts,
        comparedWith: group.length,
        group: wide ? "all" : i === 0 ? "inns" : "homes",
        position: 0,
        ranked: 0,
      };
      const missing = amenity.missing.get(p.id);
      const uncommon = amenity.uncommon.get(p.id);
      if (missing?.length) score.missing = missing.slice(0, 4);
      if (uncommon?.length) score.uncommon = uncommon.slice(0, 4);
      out.set(p.id, score);
    }
  }
  for (const group of ["inns", "homes", "all"] as const) {
    const ids = [...out].filter(([, s]) => s.group === group).map(([id]) => id);
    const values = ids.map((id) => exact.get(id)!);
    // Empate exato divide a colocação.
    for (const id of ids) Object.assign(out.get(id)!, { position: 1 + values.filter((v) => v > exact.get(id)!).length, ranked: ids.length });
  }
  return out;
}
