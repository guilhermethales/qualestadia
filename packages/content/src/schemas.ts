import { z } from "zod";
import type { Criterion, DestinationConfig, SortSpec } from "@qe/domain";

/* ------------------------------------------------------------------ */
/* Catálogo publicado (data/demo/<slug>.json) — mesmo formato das views */
/* ------------------------------------------------------------------ */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "data ISO (AAAA-MM-DD)");
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug em kebab-case");
const triState = z.enum(["yes", "no", "unknown", "not_applicable"]);

const attributeValue = z
  .object({
    state: triState,
    value: z.union([z.string(), z.number()]).optional(),
    evidence: z.string().optional(),
    verifiedAt: isoDate.optional(),
  })
  .strict()
  .refine((v) => v.state === "yes" || v.value === undefined, "valor só quando state = yes");

const attributeMap = z.record(z.string(), attributeValue);

const measurement = z
  .object({
    target: z.object({ place: slug, rule: z.string().optional() }).strict(),
    mode: z.enum(["walk", "drive", "boat"]),
    method: z.enum(["straight_line", "route_osm", "manual"]),
    // Sem medição = sem registro; "unknown"/"no" não existem para medição (ADR-0013).
    state: z.enum(["yes", "not_applicable"]),
    distanceM: z.number().int().nonnegative().optional(),
    durationS: z.number().int().nonnegative().optional(),
    ascentM: z.number().int().nonnegative().optional(),
    descentM: z.number().int().nonnegative().optional(),
    maxGradePct: z.number().min(0).max(100).optional(),
    slopeClass: z.enum(["flat", "gentle", "steep"]).optional(),
    computedAt: isoDate,
    note: z.string().optional(),
  })
  .strict()
  .refine((m) => m.state !== "yes" || m.durationS !== undefined || m.distanceM !== undefined, {
    message: "medição 'yes' precisa de duração ou distância",
  });

const bookingLink = z
  .object({
    id: z.uuid(),
    channel: z.enum(["booking", "airbnb", "official_site", "booking_engine"]),
    url: z.url(),
    roomType: slug.optional(),
    verifiedAt: isoDate,
    status: z.enum(["ok", "broken", "unknown"]),
    utm: z.boolean().optional(),
  })
  .strict();

const media = z
  .object({
    src: z.string(),
    alt: z.string().min(1),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    license: z.enum(["demo", "owner_granted", "own", "licensed_ota", "ota_listing", "cc"]),
    credit: z.string().optional(),
    roomType: slug.optional(),
  })
  .strict();

const listingChannel = z.enum(["booking", "airbnb"]);

const rating = z
  .object({
    linkId: z.uuid(),
    channel: listingChannel,
    score: z.number().nonnegative(),
    scale: z.union([z.literal(5), z.literal(10)]),
    reviewCount: z.number().int().nonnegative(),
    subscores: z.array(z.object({ key: z.string(), label: z.string(), score: z.number().nonnegative() }).strict()).optional(),
    // Só o dia: a validade conta em dias de calendário (`isRatingShown`), e data-hora a quebraria.
    observedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dia da leitura (AAAA-MM-DD)"),
  })
  .strict()
  .refine((r) => r.score <= r.scale, "nota acima da escala")
  .refine((r) => (r.subscores ?? []).every((x) => x.score <= r.scale), "nota por tema acima da escala");

const stayDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "data AAAA-MM-DD");

const priceSample = z
  .object({
    linkId: z.uuid(),
    channel: listingChannel,
    checkin: stayDate,
    checkout: stayDate,
    adults: z.number().int().positive(),
    children: z.number().int().nonnegative().optional(),
    roomType: slug.optional(),
    total: z.number().int().positive(),
    taxesIncluded: z.enum(["yes", "no", "unknown"]),
    collectedAt: z.iso.datetime({ offset: true }),
    validUntil: z.iso.datetime({ offset: true }),
  })
  .strict()
  .refine((q) => q.checkout > q.checkin, "checkout depois do checkin")
  .refine((q) => Date.parse(q.validUntil) > Date.parse(q.collectedAt), "validade antes da coleta");

const priceLevel = z
  .object({
    linkId: z.uuid(),
    level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    adults: z.number().int().positive(),
    children: z.number().int().nonnegative(),
  })
  .strict();

export const propertySchema = z
  .object({
    id: z.uuid(),
    slug,
    name: z.string().min(2),
    kind: z.enum(["pousada", "hotel", "chale", "hostel", "casa"]),
    region: slug,
    status: z.enum(["draft", "published", "hidden"]),
    isDemo: z.boolean(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    locationPrecision: z.enum(["entrance", "rooftop", "listing", "approx", "unknown"]),
    /** Texto editorial da curadoria; quando existe, vence a descrição gerada. */
    summary: z.string().min(1).optional(),
    /** Descrição escrita por IA e conferida (ADR-0015). */
    description: z.object({ text: z.string().min(1), generatedAt: isoDate }).strict().optional(),
    editorialNote: z.string().optional(),
    highlights: z.array(z.object({ label: z.string(), detail: z.string().optional() }).strict()),
    attributes: attributeMap,
    rooms: z.array(
      z
        .object({
          slug,
          name: z.string(),
          capacityAdults: z.number().int().positive().optional(),
          beds: z.string().optional(),
          access: z.string().optional(),
          attributes: attributeMap,
        })
        .strict(),
    ),
    services: z.array(
      z
        .object({
          service: z.string(),
          providedBy: z.enum(["property", "third_party"]),
          providerName: z.string().optional(),
          place: slug.optional(),
          included: triState,
        })
        .strict()
        .refine((s) => s.providedBy === "property" || !!s.providerName, "terceiro precisa de providerName"),
    ),
    measurements: z.array(measurement),
    links: z.array(bookingLink),
    media: z.array(media),
    ratings: z.array(rating).min(1).optional(),
    priceSamples: z.array(priceSample).min(1).optional(),
    priceLevels: z.array(priceLevel).min(1).optional(),
    sponsored: z.boolean().optional(),
    updatedAt: isoDate,
  })
  .strict()
  .refine((p) => !(p.summary && p.description), "summary da curadoria e descrição gerada juntas: a curadoria vence")
  .refine((p) => [...(p.ratings ?? []), ...(p.priceSamples ?? [])].every((x) => p.links.some((l) => l.id === x.linkId && l.channel === x.channel)), {
    message: "nota ou amostra de preço de um anúncio sem link publicado do mesmo canal",
  })
  .refine((p) => (p.priceLevels ?? []).every((x) => p.links.some((l) => l.id === x.linkId)), {
    message: "nível de preço de um anúncio sem link publicado",
  });

export const placeSchema = z
  .object({
    slug,
    name: z.string(),
    kind: z.enum(["praca", "igreja", "estacao", "chafariz", "cais", "praia", "embarque", "supermercado", "mirante", "outro"]),
    lat: z.number(),
    lng: z.number(),
    precision: z.enum(["exact", "approx"]),
    osmRef: z.string().optional(),
    isAnchor: z.boolean(),
    article: z.enum(["o", "a", "os", "as"]).optional(),
    description: z.string().optional(),
    attributes: attributeMap,
    seasonality: z
      .array(
        z
          .object({
            attribute: z.string(),
            months: z.array(z.number().int().min(1).max(12)).min(1),
            value: z.string(),
            note: z.string().optional(),
          })
          .strict(),
      )
      .optional(),
    observations: z
      .array(
        z
          .object({
            attribute: z.string(),
            value: z.string(),
            observedAt: isoDate,
            validUntil: isoDate,
            source: z.string(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export const catalogSchema = z
  .object({
    destination: slug,
    isDemo: z.boolean(),
    generatedAt: isoDate,
    regions: z.array(
      z
        .object({
          slug,
          name: z.string(),
          kind: z.enum(["centro_historico", "bairro", "arredores", "praia", "municipio"]),
          description: z.string().optional(),
        })
        .strict(),
    ),
    places: z.array(placeSchema),
    properties: z.array(propertySchema),
  })
  .strict();

/* ------------------------------------------------------------------ */
/* Catálogo global de atributos (data/atributos.yaml)                   */
/* ------------------------------------------------------------------ */

export const attributesFileSchema = z.object({
  atributos: z.array(
    z
      .object({
        chave: z.string().regex(/^[a-z0-9_]+$/),
        escopo: z.enum(["property", "room_type", "location", "service", "place"]),
        tipo: z.enum(["boolean", "enum", "number"]),
        rotulo: z.string(),
        unidade: z.enum(["m", "s", "pct", "count"]).optional(),
        valores: z.array(z.object({ valor: z.string(), rotulo: z.string() })).optional(),
        evidencia_obrigatoria: z.boolean().default(true),
        reverificar_meses: z.number().int().positive().default(12),
      })
      .strict(),
  ),
});

/* ------------------------------------------------------------------ */
/* Configuração do destino (data/destinos/<slug>/destino.yaml)          */
/* ------------------------------------------------------------------ */

export const destinationFileSchema = z
  .object({
    destino: slug,
    nome: z.string(),
    municipios: z.array(z.object({ uf: z.string().length(2), nome: z.string(), ibge: z.number().int().optional() }).strict()).min(1),
    inclinacao: z.object({ plano_ate_pct: z.number(), leve_ate_pct: z.number() }),
    ancoras: z.array(slug),
    filtros: z.array(
      z
        .object({
          chave: z.string(),
          slug,
          rotulo: z.string(),
          grupo: z.string(),
          escopo: z.enum(["property", "room_type", "location"]),
          tipo: z.enum(["toggle", "enum_multi"]),
          valor: z.string().optional(),
          opcoes: z.array(z.object({ valor: z.string(), rotulo: z.string(), slug })).optional(),
        })
        .strict(),
    ),
    filtros_tempo: z.array(z.object({ ancora: slug, opcoes_min: z.array(z.number().int().positive()) })),
    landings: z
      .array(
        z
          .object({
            slug,
            titulo: z.string(),
            descricao: z.string(),
            filtro: z.string(),
            min_resultados: z.number().int().positive().default(3),
          })
          .strict(),
      )
      .default([]),
    regras: z
      .array(
        z
          .object({
            chave: z.string(),
            rotulo: z.string(),
            tipo_lugar: z.string(),
            condicoes: z
              .array(z.object({ atributo: z.string(), estado: triState.optional(), valor: z.string().optional() }))
              .default([]),
            modo: z.enum(["walk", "drive", "boat"]),
          })
          .strict(),
      )
      .default([]),
    publicacao_minima: z.object({
      fotos: z.number().int().nonnegative(),
      canais: z.number().int().nonnegative(),
      atributos_obrigatorios: z.array(z.string()).default([]),
    }),
    /** Ocupações cotadas pela coleta de preço (ADR-0027); a primeira é a do nível de preço. */
    precos: z
      .object({
        ocupacoes: z
          .array(z.object({ adultos: z.number().int().min(1).max(8), criancas: z.number().int().min(0).max(6).default(0) }).strict())
          .min(1)
          .max(2),
      })
      .strict()
      .default({ ocupacoes: [{ adultos: 2, criancas: 0 }] }),
  })
  .strict();

export function toDestinationConfig(raw: z.infer<typeof destinationFileSchema>): DestinationConfig {
  return {
    slug: raw.destino,
    name: raw.nome,
    municipalities: raw.municipios.map((m) => ({ uf: m.uf, name: m.nome, ibge: m.ibge })),
    slope: { flatMaxPct: raw.inclinacao.plano_ate_pct, gentleMaxPct: raw.inclinacao.leve_ate_pct },
    anchors: raw.ancoras,
    filters: raw.filtros.map((f) => ({
      key: f.chave,
      slug: f.slug,
      label: f.rotulo,
      group: f.grupo,
      scope: f.escopo,
      kind: f.tipo,
      value: f.valor,
      options: f.opcoes?.map((o) => ({ value: o.valor, label: o.rotulo, slug: o.slug })),
    })),
    walkFilters: raw.filtros_tempo.map((w) => ({ anchor: w.ancora, optionsMin: w.opcoes_min })),
    landings: raw.landings.map((l) => ({
      slug: l.slug,
      title: l.titulo,
      description: l.descricao,
      filter: l.filtro,
      minResults: l.min_resultados,
    })),
    rules: raw.regras.map((r) => ({
      key: r.chave,
      label: r.rotulo,
      placeKind: r.tipo_lugar as DestinationConfig["rules"][number]["placeKind"],
      conditions: r.condicoes.map((c) => ({ attribute: c.atributo, state: c.estado, value: c.valor })),
      mode: r.modo,
    })),
    prices: { occupancies: raw.precos.ocupacoes.map((o) => ({ adults: o.adultos, children: o.criancas })) },
    publishMinimum: {
      photos: raw.publicacao_minima.fotos,
      channels: raw.publicacao_minima.canais,
      requiredAttributes: raw.publicacao_minima.atributos_obrigatorios,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Critérios no frontmatter do MDX (snake_case) → Criterion             */
/* ------------------------------------------------------------------ */

export class ContentError extends Error {}

export function parseCriteria(raw: unknown, path = "criteria"): Criterion {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new ContentError(`${path}: esperado um objeto`);
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o);
  const only = (k: string, extra: string[] = []) => {
    const bad = keys.filter((x) => x !== k && !extra.includes(x));
    if (bad.length) throw new ContentError(`${path}: chaves inesperadas ${bad.join(", ")}`);
  };
  const state = (v: unknown) => {
    if (v === undefined) return undefined;
    if (v === "yes" || v === "no") return v;
    throw new ContentError(`${path}.state: use yes ou no`);
  };
  if ("all" in o || "any" in o) {
    const k = "all" in o ? "all" : "any";
    only(k);
    const list = o[k];
    if (!Array.isArray(list) || list.length === 0) throw new ContentError(`${path}.${k}: lista não vazia`);
    const parsed = list.map((x, i) => parseCriteria(x, `${path}.${k}[${i}]`));
    return k === "all" ? { all: parsed } : { any: parsed };
  }
  if ("property_kind" in o) {
    only("property_kind");
    return { propertyKind: String(o.property_kind) };
  }
  if ("region" in o) {
    only("region");
    return { region: String(o.region) };
  }
  if ("attribute" in o) {
    only("attribute", ["state", "value"]);
    return { attribute: String(o.attribute), state: state(o.state), ...(o.value !== undefined ? { value: String(o.value) } : {}) };
  }
  if ("room_attribute" in o) {
    only("room_attribute", ["state", "value"]);
    return {
      roomAttribute: String(o.room_attribute),
      state: state(o.state),
      ...(o.value !== undefined ? { value: String(o.value) } : {}),
    };
  }
  if ("walk_time" in o) {
    only("walk_time");
    const w = z.object({ anchor: slug, max_min: z.number().int().positive() }).strict().safeParse(o.walk_time);
    if (!w.success) throw new ContentError(`${path}.walk_time: ${w.error.issues[0]?.message}`);
    return { walkTime: { anchor: w.data.anchor, maxMin: w.data.max_min } };
  }
  if ("nearest" in o) {
    only("nearest");
    const w = z.object({ rule: z.string(), max_min: z.number().int().positive() }).strict().safeParse(o.nearest);
    if (!w.success) throw new ContentError(`${path}.nearest: ${w.error.issues[0]?.message}`);
    return { nearest: { rule: w.data.rule, maxMin: w.data.max_min } };
  }
  throw new ContentError(`${path}: critério desconhecido (${keys.join(", ")})`);
}

/** `undefined` = sem ordem declarada: quem lê usa `defaultSort(config)` (âncora principal). */
export function parseSort(raw: unknown): SortSpec | undefined {
  if (raw === undefined) return undefined;
  if (raw === "name") return "name";
  const s = z.union([z.object({ walk_time: slug }).strict(), z.object({ nearest: z.string() }).strict()]).parse(raw);
  return "walk_time" in s ? { walkTime: s.walk_time } : { nearest: s.nearest };
}

/* ------------------------------------------------------------------ */
/* Frontmatter dos MDX                                                  */
/* ------------------------------------------------------------------ */

const baseFrontmatter = {
  title: z.string().min(10),
  description: z.string().min(30).max(170),
  updated: isoDate,
};

export const selectionFrontmatter = z
  .object({
    ...baseFrontmatter,
    criteria: z.unknown(),
    sort: z.unknown().optional(),
    min_results: z.number().int().positive().default(3),
  })
  .strict();

export const articleFrontmatter = z.object({ ...baseFrontmatter }).strict();

/** Foto da cidade em `apps/web/public/fotos/<destino>/`, sempre com autor, licença e página de origem. */
const cityPhoto = z
  .object({
    arquivo: z.string().regex(/^\/fotos\/[a-z0-9-]+\/[a-z0-9-]+\.(jpg|webp)$/, "/fotos/<destino>/<arquivo>.jpg"),
    alt: z.string().min(10),
    legenda: z.string().optional(),
    largura: z.number().int().positive(),
    altura: z.number().int().positive(),
    credito: z.string().min(2),
    licenca: z.string().min(2),
    licenca_url: z.url().optional(),
    fonte: z.url(),
  })
  .strict();

/**
 * Home do guia. Só `headline` e `intro` são obrigatórios: cada bloco opcional ausente some da página
 * ou usa o padrão calculado dos dados. Modelo comentado em `templates/home.mdx`.
 */
export const guideHomeFrontmatter = z
  .object({
    ...baseFrontmatter,
    headline: z.string(),
    intro: z.string(),
    /** Resposta direta à pergunta do título. Números não entram aqui: a página completa com os dados. */
    resposta: z.string().min(40).optional(),
    /** A primeira é a foto de abertura; as outras vão para a seção da cidade. */
    fotos: z.array(cityPhoto).max(5).default([]),
    destaques: z
      .array(z.object({ rotulo: z.string().min(3).max(40), motivo: z.string().min(10).max(140), criterios: z.unknown() }).strict())
      .min(3)
      .max(4)
      .optional(),
    regioes: z.array(z.object({ slug, para_quem: z.string(), texto: z.string() }).strict()).default([]),
    perguntas: z.array(z.object({ pergunta: z.string().endsWith("?"), resposta: z.string().min(20) }).strict()).default([]),
    fontes: z.array(z.object({ titulo: z.string(), url: z.url() }).strict()).default([]),
  })
  .strict();

export const portalDestinationFrontmatter = z
  .object({
    ...baseFrontmatter,
    headline: z.string(),
    para_quem: z.array(z.string()).min(1),
    quando_ir: z.string(),
  })
  .strict();

export type ContentKind = "home" | "destino" | "guia" | "selecoes";
