import { z } from "zod";
import { PROPERTY_KIND_FILTER_KEY, REGION_FILTER_KEY, type Criterion, type DestinationConfig, type GuideScoreConfig, type SortSpec } from "@qe/domain";

/* ------------------------------------------------------------------ */
/* Catálogo publicado (data/demo/<slug>.json) — mesmo formato das views */
/* ------------------------------------------------------------------ */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "data ISO (AAAA-MM-DD)");
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug em kebab-case");
const triState = z.enum(["yes", "no", "unknown", "not_applicable"]);
const propertyKind = z.enum(["pousada", "hotel", "chale", "hostel", "casa"]);
/** Tipo de estadia do filtro "Tipo" (`LodgingType`): os tipos e o quarto privativo em casa ou chalé. */
const lodgingType = z.enum([...propertyKind.options, "quarto_privativo"]);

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
    unit: z.string().min(1).max(40).optional(),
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

const listingAmenities = z
  .object({
    linkId: z.uuid(),
    channel: listingChannel,
    groups: z.array(z.object({ name: z.string().min(1).optional(), items: z.array(z.string().min(1)).min(1) }).strict()).min(1),
    observedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dia da leitura (AAAA-MM-DD)"),
  })
  .strict();

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "horário HH:MM");
const timeWindow = z.object({ from: clock.optional(), until: clock.optional() }).strict();
const availability = z.enum(["available", "on_request", "unavailable"]);

/** Regras da casa do anúncio (ADR-0039): campos, nunca o texto do anúncio. */
const listingRules = z
  .object({
    linkId: z.uuid(),
    channel: listingChannel,
    checkIn: timeWindow.optional(),
    checkOut: timeWindow.optional(),
    children: z
      .object({
        welcome: z.enum(["all", "older_than", "none"]),
        olderThan: z.number().int().nonnegative().optional(),
        chargedAsAdultsFrom: z.number().int().nonnegative().optional(),
      })
      .strict()
      .optional(),
    cribs: availability.optional(),
    extraBeds: availability.optional(),
    pets: z.object({ policy: z.enum(["allowed", "on_request", "not_allowed"]), fee: z.enum(["free", "may_apply"]).optional() }).strict().optional(),
    parties: z.enum(["allowed", "not_allowed"]).optional(),
    smoking: z.enum(["allowed", "not_allowed"]).optional(),
    checkInMinAge: z.number().int().nonnegative().optional(),
    quietHours: z.object({ from: clock, until: clock }).strict().optional(),
    observedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dia da leitura (AAAA-MM-DD)"),
  })
  .strict();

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

const google = z
  .object({
    score: z.number().min(1).max(5),
    reviewCount: z.number().int().nonnegative(),
    observedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dia da leitura (AAAA-MM-DD)"),
    summary: z
      .object({
        text: z.string().min(1),
        praises: z.array(z.string().min(1)),
        concerns: z.array(z.string().min(1)),
        reviewsRead: z.number().int().positive(),
        generatedAt: isoDate,
      })
      .strict()
      .optional(),
  })
  .strict();

const guidePart = z.enum(["platform", "google", "reviews", "amenities", "value", "price"]);
const guidePoints = z.number().min(5).max(10);

const guideScore = z
  .object({
    score: guidePoints,
    parts: z.array(z.object({ key: guidePart, score: guidePoints, weight: z.number().int().min(0).max(100), channel: listingChannel.optional() }).strict()).min(1),
    comparedWith: z.number().int().positive(),
    group: z.enum(["inns", "homes", "all"]),
    position: z.number().int().positive(),
    ranked: z.number().int().positive(),
    missing: z.array(z.string().min(1)).min(1).optional(),
    uncommon: z.array(z.string().min(1)).min(1).optional(),
  })
  .strict();

export const propertySchema = z
  .object({
    id: z.uuid(),
    slug,
    name: z.string().min(2),
    kind: propertyKind,
    region: slug,
    status: z.enum(["draft", "published", "hidden"]),
    isDemo: z.boolean(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    locationPrecision: z.enum(["entrance", "rooftop", "listing", "approx", "unknown"]),
    /** Texto editorial da curadoria; quando existe, vence a descrição gerada. */
    summary: z.string().min(1).optional(),
    /** Descrição escrita por IA e conferida (ADR-0036). */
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
    listingAmenities: z.array(listingAmenities).min(1).optional(),
    listingRules: z.array(listingRules).min(1).optional(),
    priceSamples: z.array(priceSample).min(1).optional(),
    priceLevels: z.array(priceLevel).min(1).optional(),
    google: google.optional(),
    guideScore: guideScore.optional(),
    sponsored: z.boolean().optional(),
    updatedAt: isoDate,
  })
  .strict()
  .refine((p) => !(p.summary && p.description), "summary da curadoria e descrição gerada juntas: a curadoria vence")
  .refine(
    (p) => [...(p.ratings ?? []), ...(p.listingAmenities ?? []), ...(p.listingRules ?? []), ...(p.priceSamples ?? [])].every((x) => p.links.some((l) => l.id === x.linkId && l.channel === x.channel)),
    { message: "nota, lista de comodidades, regras da casa ou amostra de preço de um anúncio sem link publicado do mesmo canal" },
  )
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

/** Rótulo de alcance incerto: "pelo menos", "parte dos quartos", "no quarto ou em área comum". */
const UNCERTAIN_LABEL = /pelo menos|\bparte d|\sou\s/i;

export const attributesFileSchema = z.object({
  atributos: z.array(
    z
      .object({
        chave: z.string().regex(/^[a-z0-9_]+$/),
        escopo: z.enum(["property", "room_type", "location", "service", "place"]),
        tipo: z.enum(["boolean", "enum", "number"]),
        rotulo: z.string(),
        unidade: z.enum(["m", "s", "pct", "count"]).optional(),
        /**
         * Opções do atributo `enum`. `na_descricao`: a forma de escrever a opção na descrição por IA,
         * quando o rótulo puxa um detalhe que a entrada não tem ("Vaga na propriedade" virava "uma vaga").
         */
        valores: z.array(z.object({ valor: z.string(), rotulo: z.string(), na_descricao: z.string().min(3).optional() }).strict()).optional(),
        evidencia_obrigatoria: z.boolean().default(true),
        reverificar_meses: z.number().int().positive().default(12),
        /**
         * Para a descrição por IA (ADR-0036), quando o rótulo não serve de frase: o nome curto e o que
         * `sim` e `nao` querem dizer. Exigido em atributo sim/não com rótulo de alcance incerto
         * ("pelo menos", "parte dos", " ou "), que a IA nega ou copia errado. `um_quarto`: o mesmo
         * `sim`/`nao` para a hospedagem de um quarto só, no singular ("O quarto não tem."), para o
         * plural da frase geral ("Nenhum quarto tem.") não passar para o texto.
         */
        na_descricao: z
          .object({
            nome: z.string().min(2).optional(),
            sim: z.string().min(3).optional(),
            nao: z.string().min(3).optional(),
            um_quarto: z.object({ sim: z.string().min(3).optional(), nao: z.string().min(3).optional() }).strict().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .superRefine((a, ctx) => {
        if (a.tipo !== "boolean" || !UNCERTAIN_LABEL.test(a.rotulo)) return;
        if (!a.na_descricao?.nome || !a.na_descricao.sim || !a.na_descricao.nao)
          ctx.addIssue({
            code: "custom",
            path: ["na_descricao"],
            message: `o rótulo "${a.rotulo}" tem alcance incerto: preencha na_descricao (nome, sim e nao) para a descrição por IA`,
          });
      }),
  ),
});

/* ------------------------------------------------------------------ */
/* Configuração do destino (data/destinos/<slug>/destino.yaml)          */
/* ------------------------------------------------------------------ */

export const destinationFileSchema = z
  .object({
    destino: slug,
    nome: z.string(),
    municipios: z
      .array(
        z
          .object({
            uf: z.string().length(2),
            nome: z.string(),
            ibge: z.number().int().optional(),
            /** Só o que fica a até `raio_m` do ponto entra no destino. */
            recorte: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), raio_m: z.number().int().positive() }).strict().optional(),
            /** Município vizinho que entra como esta região do `geografia.yaml`, fora das listas "em <cidade>". */
            regiao: slug.optional(),
            /** Páginas de cidade no Booking (`/city/br/<slug>`), quando o endereço não é o nome do município. */
            booking: z.array(slug).min(1).optional(),
          })
          .strict(),
      )
      .min(1)
      .refine((ms) => !ms[0]?.regiao, "o primeiro município é a própria cidade: não leva regiao"),
    inclinacao: z.object({ plano_ate_pct: z.number(), leve_ate_pct: z.number() }),
    ancoras: z.array(slug),
    filtros: z.array(
      z.union([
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
        /** Tipo de hospedagem (pousada, hotel…): não é atributo, então não tem `chave` nem `escopo`. */
        z
          .object({
            slug,
            rotulo: z.string(),
            grupo: z.string(),
            tipo: z.literal("property_kind"),
            opcoes: z.array(z.object({ valor: lodgingType, rotulo: z.string(), slug }).strict()).min(1),
          })
          .strict(),
        /**
         * Região da hospedagem: `valor` é o slug do `geografia.yaml`. Em destino sem âncora, a região é a
         * praia mais próxima, e o site escreve "Praia mais próxima: <rotulo>" ou o `texto` da opção.
         * `texto_longe` é o `texto` de quem está a mais de 1.500 m, antes da distância ("Vila mais próxima: X").
         */
        z
          .object({
            slug,
            rotulo: z.string(),
            grupo: z.string(),
            tipo: z.literal("region"),
            opcoes: z
              .array(
                z
                  .object({ valor: slug, rotulo: z.string(), slug, texto: z.string().min(3).optional(), texto_longe: z.string().min(3).optional() })
                  .strict()
                  .refine((o) => !o.texto === !o.texto_longe, "texto e texto_longe andam juntos: um vale perto, o outro a mais de 1.500 m"),
              )
              .min(1),
          })
          .strict(),
      ]),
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
    /**
     * Coleta da cidade (ADR-0046). `desligada`: o worker não busca, relê, fotografa, mede, descreve nem
     * escreve notícia desta cidade; só mantém a publicação.
     */
    coleta: z.enum(["ligada", "desligada"]).default("ligada"),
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
    /**
     * Descrição por IA (ADR-0036): `publicar: true` leva ao site as descrições aprovadas. Desligada até
     * a calibração do destino (amostra lida antes de abrir).
     */
    descricao: z.object({ publicar: z.boolean().default(false) }).strict().default({ publicar: false }),
    /** Google Maps (ADR-0033): sem a chave, desligado. `limite`: no máximo n hospedagens (piloto). */
    avaliacoes_google: z.object({ limite: z.number().int().positive().optional() }).strict().optional(),
    /** Notícias do dia (ADR-0038): sem a chave, desligadas. `buscas`: o que procurar; `intervalo_dias`: 2 = dia sim, dia não. */
    noticias: z.object({ buscas: z.array(z.string().min(3).max(100)).min(1).max(8), intervalo_dias: z.number().int().min(2).max(30).default(2) }).strict().optional(),
    /** Nota do guia (ADR-0034): sem a chave, desligada. `avaliacoes`: só as procuradas no Google Maps. */
    nota_do_guia: z.object({ alcance: z.enum(["avaliacoes", "todas"]).default("avaliacoes") }).strict().optional(),
  })
  .strict();

/** `data/nota.yaml`: pesos e comodidades da nota do guia, iguais para toda cidade (ADR-0034). */
export const guideScoreFileSchema = z
  .object({
    pesos: z
      .object({
        nota_plataforma: z.number().nonnegative(),
        nota_google: z.number().nonnegative(),
        conteudo_avaliacoes: z.number().nonnegative(),
        comodidades: z.number().nonnegative(),
        custo_beneficio: z.number().nonnegative(),
        preco: z.number().nonnegative(),
      })
      .strict()
      .refine((p) => Math.abs(Object.values(p).reduce((a, b) => a + b, 0) - 100) < 0.001, "os pesos precisam somar 100"),
    comodidades: z
      .array(
        z
          .object({
            chave: z.string().regex(/^[a-z0-9_]+$/),
            rotulo: z.string().min(2),
            atributo: z.string().optional(),
            /** Atributo de lista: os valores que contam como ter a comodidade. */
            valores: z.array(z.string().min(1)).min(1).optional(),
            expressao: z.string().optional(),
          })
          .strict()
          .refine((c) => c.atributo || c.expressao, "informe atributo ou expressao")
          .refine((c) => !c.valores || c.atributo, "valores só com atributo"),
      )
      .min(1),
  })
  .strict();

export function toGuideScoreConfig(raw: z.infer<typeof guideScoreFileSchema>, scope: GuideScoreConfig["scope"]): GuideScoreConfig {
  const p = raw.pesos;
  return {
    weights: { platform: p.nota_plataforma, google: p.nota_google, reviews: p.conteudo_avaliacoes, amenities: p.comodidades, value: p.custo_beneficio, price: p.preco },
    amenities: raw.comodidades.map((c) => ({
      key: c.chave,
      label: c.rotulo,
      ...(c.atributo ? { attribute: c.atributo } : {}),
      ...(c.valores ? { values: c.valores } : {}),
      ...(c.expressao ? { pattern: c.expressao } : {}),
    })),
    scope,
  };
}

export function toDestinationConfig(raw: z.infer<typeof destinationFileSchema>): DestinationConfig {
  return {
    slug: raw.destino,
    name: raw.nome,
    ...(raw.coleta === "desligada" ? { collectionOff: true } : {}),
    municipalities: raw.municipios.map((m) => ({
      uf: m.uf,
      name: m.nome,
      ibge: m.ibge,
      ...(m.recorte ? { clip: { lat: m.recorte.lat, lng: m.recorte.lng, radiusM: m.recorte.raio_m } } : {}),
      ...(m.regiao ? { region: m.regiao } : {}),
      ...(m.booking ? { bookingCities: m.booking } : {}),
    })),
    slope: { flatMaxPct: raw.inclinacao.plano_ate_pct, gentleMaxPct: raw.inclinacao.leve_ate_pct },
    anchors: raw.ancoras,
    filters: raw.filtros.map((f) =>
      f.tipo === "property_kind"
        ? {
            key: PROPERTY_KIND_FILTER_KEY,
            slug: f.slug,
            label: f.rotulo,
            group: f.grupo,
            scope: "property" as const,
            kind: f.tipo,
            options: f.opcoes.map((o) => ({ value: o.valor, label: o.rotulo, slug: o.slug })),
          }
        : f.tipo === "region"
        ? {
            key: REGION_FILTER_KEY,
            slug: f.slug,
            label: f.rotulo,
            group: f.grupo,
            scope: "location" as const,
            kind: f.tipo,
            options: f.opcoes.map((o) => ({ value: o.valor, label: o.rotulo, slug: o.slug, ...(o.texto ? { text: o.texto } : {}), ...(o.texto_longe ? { farText: o.texto_longe } : {}) })),
          }
        : {
            key: f.chave,
            slug: f.slug,
            label: f.rotulo,
            group: f.grupo,
            scope: f.escopo,
            kind: f.tipo,
            value: f.valor,
            options: f.opcoes?.map((o) => ({ value: o.valor, label: o.rotulo, slug: o.slug })),
          },
    ),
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
    description: { publish: raw.descricao.publicar },
    ...(raw.avaliacoes_google ? { googleReviews: raw.avaliacoes_google.limite ? { limit: raw.avaliacoes_google.limite } : {} } : {}),
    ...(raw.noticias ? { news: { queries: raw.noticias.buscas, everyDays: raw.noticias.intervalo_dias } } : {}),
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

/** Foto da cidade: `/fotos/<destino>/<arquivo>.jpg` é `apps/web/photos/<destino>/<arquivo>.jpg` (ADR-0051), sempre com autor, licença e página de origem. */
export const cityPhoto = z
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

const source = z.object({ titulo: z.string().min(3), url: z.url() }).strict();
/** `fonte`: de onde saiu aquela resposta, quando ela tem um dado que o leitor pode querer conferir. */
const questions = z.array(z.object({ pergunta: z.string().endsWith("?"), resposta: z.string().min(20), fonte: source.optional() }).strict());
const sources = z.array(source);

/** Tabela "em dados": um fato por linha, cada um com a sua fonte. */
const facts = z.array(z.object({ rotulo: z.string().min(3).max(60), valor: z.string().min(1).max(200), fonte: source }).strict()).max(12);

/** Páginas que falam da mesma coisa (Wikidata, Wikipédia): vira `sameAs` no schema.org. */
const sameAs = z.array(z.url()).max(5);

/**
 * Bloco "onde ficar" de uma página de conteúdo, conforme o assunto dela. Usa os filtros do destino
 * (`destino.yaml`), para o link abrir a mesma lista. Sem o campo, valem as mais perto da âncora principal.
 */
const staysBlock = z
  .object({
    titulo: z.string().min(10).max(80),
    /** Por que estas, para quem lê esta página. */
    motivo: z.string().min(20).max(200),
    filtros: z.array(slug).max(4).default([]),
    /** Minutos a pé até a âncora principal: uma das opções de `filtros_tempo`. */
    ate_min: z.number().int().positive().optional(),
  })
  .strict()
  .refine((b) => b.filtros.length > 0 || b.ate_min !== undefined, "informe filtros ou ate_min");

export type StaysBlock = z.infer<typeof staysBlock>;

const PERIODS = ["manha", "tarde", "noite"] as const;

/** Um dia de roteiro. `passeios` são slugs de `passeios/`: a página põe o link para a ficha de cada um. */
const itineraryDay = z
  .object({
    titulo: z.string().min(5).max(80),
    /** Quanto se anda ou dirige no dia, com a medida e de onde ela veio. */
    como_andar: z.string().min(20).max(260).optional(),
    periodos: z
      .array(z.object({ quando: z.enum(PERIODS), texto: z.string().min(20).max(500), passeios: z.array(slug).max(4).default([]) }).strict())
      .min(1)
      .max(3)
      .refine((ps) => ps.every((p, i) => i === 0 || PERIODS.indexOf(p.quando) > PERIODS.indexOf(ps[i - 1]!.quando)), "períodos na ordem manha, tarde, noite, sem repetir"),
    /** O que fazer se o dia não sair como planejado (chuva, maré, dia da semana). */
    plano_b: z.object({ se: z.string().min(5).max(60), texto: z.string().min(20).max(400) }).strict().optional(),
  })
  .strict();

/** Durações que toda cidade com roteiros deve ter. O `pnpm validate` avisa quando falta uma. */
export const ITINERARY_DAYS = [1, 2, 3, 5] as const;

/** Nome do arquivo e da URL: `1-dia`, `2-dias`… */
export const itinerarySlug = (days: number) => (days === 1 ? "1-dia" : `${days}-dias`);

/** Roteiro (`roteiros/<n>-dias.mdx`): um arquivo por duração de viagem. */
export const itineraryFrontmatter = z
  .object({
    ...baseFrontmatter,
    dias: z.number().int().min(1).max(10),
    /** O plano inteiro em poucas frases: a resposta para "o que fazer em N dias". */
    resposta: z.string().min(80).max(600),
    /** Linhas da tabela que compara as durações em /o-que-fazer/roteiros. */
    cabe: z.string().min(15).max(180),
    para_quem: z.string().min(15).max(180),
    foto: cityPhoto.optional(),
    roteiro: z.array(itineraryDay).min(1).max(10),
    conferido_em: isoDate,
    hospedagens: staysBlock.optional(),
    perguntas: questions.default([]),
    fontes: sources.min(3, "um roteiro precisa de ao menos 3 fontes"),
  })
  .strict()
  .refine((r) => r.roteiro.length === r.dias, { path: ["roteiro"], message: "precisa de um item por dia de `dias`" });

/** Página /o-que-fazer/roteiros (`roteiros.mdx`, um por cidade): quantos dias ficar. A tabela sai dos arquivos de `roteiros/`. */
export const itineraryHubFrontmatter = z
  .object({
    ...baseFrontmatter,
    resposta: z.string().min(80).max(600),
    foto: cityPhoto.optional(),
    conferido_em: isoDate,
    hospedagens: staysBlock.optional(),
    perguntas: questions.default([]),
    fontes: sources.min(3, "quantos dias ficar precisa de ao menos 3 fontes"),
  })
  .strict();

/** Páginas dentro de /o-que-fazer, na ordem do menu. São reservadas: nenhum passeio pode usar estes slugs. */
export const TOUR_SECTIONS = ["eventos", "passeios", "trilhas", "roteiros"] as const;
export type TourSection = (typeof TOUR_SECTIONS)[number];

/** Artigo (`guia/*.mdx`). Só o básico é obrigatório; os blocos ausentes somem da página. */
export const articleFrontmatter = z
  .object({
    ...baseFrontmatter,
    resposta: z.string().min(80).max(600).optional(),
    foto: cityPhoto.optional(),
    /** Página de /o-que-fazer que também lista o artigo. */
    secao: z.enum(TOUR_SECTIONS).optional(),
    /** Plano por período de um tema ("sem carro", "com chuva"). O roteiro por número de dias fica em `roteiros/`. */
    roteiro: z.array(itineraryDay).min(1).max(5).optional(),
    /** Levantamento da caminhada até um lugar: a resposta e as tabelas são calculadas dos dados publicados. */
    levantamento: z.object({ lugar: slug }).strict().optional(),
    /** Artigo de opinião: aparece em "Comparações", com o aviso no topo e o cartão de quem assina. */
    opiniao: z.boolean().default(false),
    hospedagens: staysBlock.optional(),
    dados: facts.default([]),
    perguntas: questions.default([]),
    fontes: sources.default([]),
  })
  .strict()
  .refine((a) => !(a.levantamento && a.resposta), { path: ["resposta"], message: "com levantamento, a resposta sai dos dados: apague o campo" })
  .refine((a) => !a.opiniao || a.resposta, { path: ["resposta"], message: "artigo de opinião abre com o veredito: preencha a resposta" });

/**
 * Notícia com data marcada (`noticias/*.mdx`, ADR-0038): o site só a mostra a partir de `publicar_em`.
 * As notícias do dia, escritas pelo worker, ficam no banco. Modelo em `templates/noticia.mdx`.
 */
export const newsFrontmatter = z
  .object({
    ...baseFrontmatter,
    title: z.string().min(20).max(110),
    publicar_em: isoDate.length(10),
    /** O fato em uma ou duas frases: o que, quando e onde. */
    resposta: z.string().min(80).max(500),
    foto: cityPhoto.optional(),
    fontes: sources.min(2, "uma notícia precisa de ao menos 2 fontes"),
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
    /** Ponto que situa a cidade no schema.org, em destino sem âncora a pé (com âncora, vale a principal). Não mede caminhada. */
    lugar: slug.optional(),
    /** A cidade em números, com a fonte de cada linha. */
    dados: facts.default([]),
    mesmo_que: sameAs.default([]),
    perguntas: questions.default([]),
    /** Perguntas da página /o-que-fazer, depois das que as fichas dos passeios já respondem. */
    perguntas_passeios: questions.default([]),
    fontes: sources.default([]),
  })
  .strict();

/**
 * Comparação entre dois lados ou mais (`comparacoes/*.mdx`). O texto traz o que só quem conhece sabe; os números
 * de hospedagem saem dos critérios de cada lado. Lado sem `criterios` fica fora do guia (outra cidade):
 * aparece só com texto. Com três lados ou mais, a comparação é só de texto e `assunto` dá nome ao conjunto.
 */
export const comparisonFrontmatter = z
  .object({
    ...baseFrontmatter,
    /** Veredito: a frase que responde à pergunta do título. */
    resposta: z.string().min(80).max(600),
    lados: z
      .array(z.object({ nome: z.string().min(3).max(40), escolha_se: z.array(z.string().min(10)).min(2).max(5), criterios: z.unknown().optional() }).strict())
      .min(2)
      .max(6),
    /** Nome do conjunto comparado ("Piscinas naturais de Milagres"). Obrigatório com três lados ou mais. */
    assunto: z.string().min(5).max(60).optional(),
    /** Linhas escritas da tabela, um valor por lado, na ordem de `lados`. */
    linhas: z.array(z.object({ criterio: z.string().min(3).max(40), valores: z.array(z.string().min(3)) }).strict()).min(3),
    foto: cityPhoto.optional(),
    perguntas: questions.default([]),
    fontes: sources.min(1),
    min_results: z.number().int().positive().default(3),
  })
  .strict()
  .superRefine((c, ctx) => {
    c.linhas.forEach((l, i) => {
      if (l.valores.length !== c.lados.length) ctx.addIssue({ code: "custom", path: ["linhas", i, "valores"], message: `precisa de ${c.lados.length} valores, um por lado` });
    });
    if (c.lados.length === 2) return;
    if (!c.assunto) ctx.addIssue({ code: "custom", path: ["assunto"], message: "obrigatório com três lados ou mais" });
    if (c.lados.some((l) => l.criterios !== undefined)) ctx.addIssue({ code: "custom", path: ["lados"], message: "`criterios` só em comparação de dois lados" });
  });

/** Tipos de passeio, na ordem em que aparecem em /o-que-fazer. */
export const TOUR_KINDS = ["caminhada", "igreja", "museu", "monumento", "trem", "praia", "natureza", "bate_volta", "motorizado", "evento", "trilha"] as const;
export type TourKind = (typeof TOUR_KINDS)[number];

/** Passeio (`passeios/*.mdx`). Trilha é um passeio com dados de segurança obrigatórios; evento, com as datas da edição. */
export const tourFrontmatter = z
  .object({
    ...baseFrontmatter,
    /** Nome curto, para cartões e trilha de navegação. */
    nome: z.string().min(3).max(60),
    tipo: z.enum(TOUR_KINDS),
    ordem: z.number().int().positive().default(99),
    /** O que é e se vale a pena, em duas ou três frases. */
    resposta: z.string().min(80).max(600),
    /** Slug em `geografia.yaml › lugares`, se o passeio é ali. */
    lugar: slug.optional(),
    /** Âncora usada para sugerir hospedagem, quando `lugar` não é âncora. Padrão: a principal do destino. */
    ponto_de_partida: slug.optional(),
    /** Outros lugares do `geografia.yaml` que o mapa da página mostra (ex.: cada ponto de embarque). */
    pontos_no_mapa: z.array(slug).max(10).default([]),
    ficha: z
      .object({
        duracao: z.string().min(3),
        como_chegar: z.string().min(3),
        entrada: z.string().regex(/^(Gratuita|Paga|Em parte paga)/, "comece com Gratuita, Paga ou Em parte paga"),
        horario: z.string().min(3),
        bom_para: z.string().min(3),
        se_chover: z.string().regex(/^(Sim|Não|Em parte)/, "comece com Sim, Não ou Em parte"),
        /** Dia em que horário, entrada e acesso foram conferidos nas fontes. */
        conferido_em: isoDate,
      })
      .strict(),
    trilha: z
      .object({
        distancia_km: z.number().positive(),
        /** De onde até onde a distância conta. */
        percurso: z.string().min(5),
        subida_m: z.number().int().nonnegative().optional(),
        dificuldade: z.enum(["facil", "moderada", "dificil"]),
        /** Situação do acesso e o que confirmar antes de ir. */
        situacao: z.string().min(20),
        fonte: z.object({ titulo: z.string().min(3), url: z.url() }).strict(),
      })
      .strict()
      .optional(),
    /** Edição do evento: primeiro e último dia. Vira `Event` no schema.org. */
    evento: z
      .object({ de: isoDate, ate: isoDate, site: z.url().optional(), organizador: z.string().min(3).max(80).optional() })
      .strict()
      .refine((e) => e.de <= e.ate, { path: ["ate"], message: "termina antes de começar" })
      .optional(),
    foto: cityPhoto.optional(),
    dados: facts.default([]),
    mesmo_que: sameAs.default([]),
    perguntas: questions.default([]),
    fontes: sources.min(2, "um passeio precisa de ao menos 2 fontes"),
  })
  .strict()
  .refine((t) => (t.tipo === "trilha") === (t.trilha !== undefined), { path: ["trilha"], message: "obrigatório quando tipo = trilha, e só nele" })
  .refine((t) => (t.tipo === "evento") === (t.evento !== undefined), { path: ["evento"], message: "obrigatório quando tipo = evento, e só nele" });

/** Meios de transporte de `como-chegar.mdx`. */
export const TRANSPORT_MODES = ["carro", "onibus", "taxi", "transfer", "aviao", "trem", "barco"] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

/**
 * Como chegar (`como-chegar.mdx`, um por destino). Cada bloco opcional ausente some da página, para servir
 * a cidade com ou sem ônibus direto, aeroporto, trem ou barco. Modelo comentado em `templates/como-chegar.mdx`.
 */
export const arrivalFrontmatter = z
  .object({
    ...baseFrontmatter,
    /** O melhor jeito de chegar e o cuidado principal. */
    resposta: z.string().min(80).max(600),
    hospedagens: staysBlock.optional(),
    /** Dia em que rotas, empresas e horários foram conferidos nas fontes. */
    conferido_em: isoDate,
    foto: cityPhoto.optional(),
    origens: z
      .array(
        z
          .object({
            cidade: z.string().min(2).max(40),
            distancia_km: z.number().int().positive(),
            /** O meio que recomendamos a partir dali, e por quê. */
            melhor: z.object({ meio: z.enum(TRANSPORT_MODES), motivo: z.string().min(10).max(160) }).strict(),
            carro: z
              .object({
                tempo: z.string().min(2).max(40),
                /** Estradas principais, na ordem. */
                estradas: z.string().min(3).max(80),
                passos: z.array(z.string().min(10)).min(1).max(8),
                /** Onde há cobrança, sem o valor. */
                pedagios: z.string().min(5).optional(),
                atencao: z.string().min(10).optional(),
              })
              .strict()
              .optional(),
            onibus: z
              .object({
                empresa: z.string().min(2),
                embarque: z.string().min(3),
                desembarque: z.string().min(3),
                tempo: z.string().min(2).max(40),
                saidas: z.string().min(3),
                atencao: z.string().min(10).optional(),
              })
              .strict()
              .optional(),
          })
          .strict()
          .refine((o) => o.carro !== undefined || o.onibus !== undefined, "informe carro, ônibus ou os dois"),
      )
      .min(2)
      .refine((xs) => new Set(xs.map((x) => x.cidade)).size === xs.length, "cidade de origem repetida"),
    aeroportos: z
      .array(
        z
          .object({
            nome: z.string().min(3),
            codigo: z.string().regex(/^[A-Z]{3}$/, "código IATA de 3 letras"),
            distancia_km: z.number().int().positive(),
            voos: z.string().min(5),
            seguir: z.string().min(5),
          })
          .strict(),
      )
      .default([]),
    /** Último trecho, quando o transporte regular para em outra cidade. */
    trecho_final: z
      .object({
        de: z.string().min(2).max(60),
        texto: z.string().min(20),
        opcoes: z
          .array(z.object({ meio: z.enum(TRANSPORT_MODES), nome: z.string().min(3), tempo: z.string().min(2), saidas: z.string().min(3), embarque: z.string().min(3), bom_para: z.string().min(3) }).strict())
          .min(1),
      })
      .strict()
      .optional(),
    /** Onde ficar conforme a chegada: leva a uma faceta (`landing`) ou a uma âncora (`perto_de`) do destino. */
    onde_ficar: z
      .array(
        z
          .object({ chegada: z.string().min(5).max(60), motivo: z.string().min(10).max(220), landing: slug.optional(), perto_de: slug.optional() })
          .strict()
          .refine((o) => (o.landing === undefined) !== (o.perto_de === undefined), "informe landing ou perto_de, um só"),
      )
      .default([]),
    perguntas: questions.default([]),
    fontes: sources.min(2, "como chegar precisa de ao menos 2 fontes"),
  })
  .strict();

export type Arrival = z.infer<typeof arrivalFrontmatter>;

export const MONTHS = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"] as const;
export type Month = (typeof MONTHS)[number];
/** Do mais vazio ao mais cheio. */
export const CROWD_LEVELS = ["vazia", "tranquila", "movimentada", "cheia", "lotada"] as const;
/** Tendência das diárias, sem valor: o guia não publica preço. */
export const RATE_LEVELS = ["baixas", "medias", "altas"] as const;
export type CrowdLevel = (typeof CROWD_LEVELS)[number];
export type RateLevel = (typeof RATE_LEVELS)[number];

const month = z.enum(MONTHS);

/**
 * Quando ir (`quando-ir.mdx`, um por destino). O clima vem de uma estação oficial; movimento e diárias são a
 * leitura do guia sobre feriados, festivais e as fontes citadas. Modelo comentado em `templates/quando-ir.mdx`.
 */
export const seasonFrontmatter = z
  .object({
    ...baseFrontmatter,
    /** Os melhores meses, os que pedem cuidado e o motivo. */
    resposta: z.string().min(80).max(600),
    hospedagens: staysBlock.optional(),
    /** Dia em que calendário e fontes foram conferidos. */
    conferido_em: isoDate,
    foto: cityPhoto.optional(),
    /** De onde vêm as médias de chuva e temperatura. */
    estacao: z
      .object({
        /** Completa a frase "estação …": "do INMET em São João del-Rei". */
        nome: z.string().min(5).max(80),
        distancia_km: z.number().nonnegative(),
        periodo: z.string().regex(/^\d{4} a \d{4}$/, "ex.: 1981 a 2010"),
        url: z.url(),
        observacao: z.string().min(10).max(300).optional(),
      })
      .strict(),
    melhores_meses: z.array(month).min(1).max(8),
    /** De onde vem a leitura de movimento e diárias, em uma ou duas frases. */
    movimento_nota: z.string().min(40).max(500),
    meses: z
      .array(
        z
          .object({
            mes: month,
            chuva_mm: z.number().nonnegative(),
            dias_chuva: z.number().int().min(0).max(31),
            min: z.number(),
            max: z.number(),
            movimento: z.enum(CROWD_LEVELS),
            diarias: z.enum(RATE_LEVELS),
            /** Como o mês é, em poucas palavras. */
            titulo: z.string().min(5).max(70),
            texto: z.string().min(80).max(500),
          })
          .strict()
          .refine((m) => m.max > m.min, "max precisa ser maior que min"),
      )
      .length(12, "são 12 meses")
      .refine((ms) => ms.every((m, i) => m.mes === MONTHS[i]), "os meses vão de janeiro a dezembro, na ordem"),
    eventos: z
      .array(
        z
          .object({
            nome: z.string().min(3).max(80),
            meses: z.array(month).min(1).max(3),
            /** Como aparece na página: "22 a 30 de janeiro de 2027". */
            quando: z.string().min(4).max(80),
            /** Primeiro dia. Só em festival ou evento com data certa: com `ate`, vira `Event` no schema.org. Feriado não leva. */
            de: isoDate.optional(),
            /** Último dia desta edição: passada a data, o `validate` pede a próxima. */
            ate: isoDate.optional(),
            efeito: z.string().min(10).max(220),
            url: z.url().optional(),
            /** Página do guia sobre o evento. Dispensável se um passeio `tipo: evento` tem o mesmo `de` e `ate`. */
            pagina: z.string().regex(/^\/[a-z0-9/-]+$/, "comece com / e use o endereço da página no guia").optional(),
          })
          .strict(),
      )
      .default([]),
    melhor_para: z.array(z.object({ perfil: z.string().min(5).max(60), meses: z.array(month).min(1).max(8), motivo: z.string().min(15).max(260) }).strict()).default([]),
    perguntas: questions.default([]),
    fontes: sources.min(3, "quando ir precisa de ao menos 3 fontes"),
  })
  .strict();

export type Season = z.infer<typeof seasonFrontmatter>;

export const portalDestinationFrontmatter = z
  .object({
    ...baseFrontmatter,
    headline: z.string(),
    para_quem: z.array(z.string()).min(1),
    quando_ir: z.string(),
  })
  .strict();

export type ContentKind = "home" | "destino" | "guia" | "selecoes" | "comparacoes" | "passeios" | "roteiros" | "como-chegar" | "quando-ir" | "noticias";
