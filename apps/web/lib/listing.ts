import {
  ateLugar,
  CHANNEL_LABEL,
  deLugar,
  effectiveMeasurement,
  formatWalk,
  hasExactLocation,
  isNotApplicable,
  minutes,
  orderedChannels,
  roomChannels,
  SLOPE_LABEL,
  type AttributeDefinition,
  type BookingChannel,
  type DestinationConfig,
  type Place,
  type Property,
  type Region,
} from "@qe/domain";
import { KIND_LABEL } from "./format";
import { cardPrice, cardRatings, type CardPrice, type CardRatings } from "./listing-facts";
import { coverPhoto, median, walkSeconds } from "./guide-overview";

/**
 * Cálculos das páginas de lista (perto de um ponto, faceta, região, seleção e catálogo). Funções puras,
 * iguais para todos os destinos. Só o confirmado conta: dado ausente aparece como "a confirmar", nunca
 * como "não" (regra 2), e tempo a pé só existe com medição (regra 3).
 */

const TABLE_ROWS = 30;
/** "Perto" de um ponto: até 10 min a pé, medidos. */
export const NEAR_MIN = 10;
const MIN_SAMPLE = 3;
const TO_CONFIRM = "A confirmar";

/** "Booking", "Airbnb": o rótulo do botão sem o "Ver no". */
const channelName = (c: BookingChannel) => CHANNEL_LABEL[c].replace(/^Ver no /, "");

/* ---------------------------------- cartões ---------------------------------- */

/** O que o cartão mostra, já em texto: é o que vai para o navegador ao trocar de página. */
export interface CardData {
  slug: string;
  name: string;
  /** Posição na lista inteira, enviada ao /ir/. */
  position: number;
  meta: string;
  cover?: { src: string; alt: string };
  walk?: string;
  facts: string[];
  note?: string;
  sponsored?: boolean;
  channels: { id: string; label: string }[];
  /** Notas dos anúncios da hospedagem inteira, lado a lado (ADR-0017). */
  ratings?: CardRatings;
  /** Nível e menor preço de fim de semana por noite (ADR-0027). */
  price?: CardPrice;
}

export function cardData(p: Property, position: number, ctx: { anchor?: string; regions: Region[]; config: DestinationConfig; note?: string }): CardData {
  const { anchor } = ctx;
  const cover = coverPhoto(p);
  const general = orderedChannels(p);
  const channels = (general.length > 0 ? general : roomChannels(p)).map((l) => ({
    id: l.id,
    label: l.roomType ? `${channelName(l.channel)}: quarto ${p.rooms.find((r) => r.slug === l.roomType)?.name ?? l.roomType}` : channelName(l.channel),
  }));
  const highlight = p.highlights[0]?.label;
  return {
    slug: p.slug,
    name: p.name.trim(),
    position,
    meta: [KIND_LABEL[p.kind], ctx.regions.find((r) => r.slug === p.region)?.name].filter(Boolean).join(" · "),
    ...(cover ? { cover: { src: cover.src, alt: cover.alt } } : {}),
    ...(anchor ? { walk: walkText(p, anchor) } : {}),
    facts: [...(highlight ? [highlight] : []), ...confirmedFilters(p, ctx.config)].slice(0, 3),
    ...(ctx.note ? { note: ctx.note } : {}),
    ...(p.sponsored ? { sponsored: true } : {}),
    channels,
    ...withDefined("ratings", cardRatings(p)),
    ...withDefined("price", cardPrice(p)),
  };
}

const withDefined = <K extends string, V>(key: K, value: V | undefined) => (value === undefined ? {} : ({ [key]: value } as Record<K, V>));

function walkText(p: Property, anchor: string): string {
  if (isNotApplicable(p, { place: anchor }, "walk")) return "Não se aplica";
  return formatWalk(effectiveMeasurement(p, { place: anchor }, "walk")) ?? (hasExactLocation(p) ? "Caminhada não medida" : "A confirmar (localização aproximada)");
}

/** Rótulos dos filtros do destino confirmados na hospedagem. */
export function confirmedFilters(p: Property, config: DestinationConfig): string[] {
  return config.filters
    .filter((f) => f.scope !== "room_type")
    .flatMap((f) => {
      const v = p.attributes[f.key];
      if (v?.state !== "yes") return [];
      if (f.kind === "enum_multi") return f.options?.find((o) => o.value === v.value)?.label ?? [];
      return !f.value || f.value === v.value ? f.label : [];
    });
}

/* ----------------------------- recorte da página ----------------------------- */

/** Hospedagens das páginas "perto de": só as com trajeto medido de até `NEAR_MIN` minutos, na ordem recebida. */
export function nearby(props: Property[], anchor: string): Property[] {
  return props.filter((p) => {
    const s = walkSeconds(p, anchor);
    return s !== undefined && minutes(s) <= NEAR_MIN;
  });
}

const withinMin = (p: Property, anchor: string, max: number) => minutes(walkSeconds(p, anchor) ?? Infinity) <= max;
const yes = (p: Property, key: string, value?: string) => p.attributes[key]?.state === "yes" && (value === undefined || p.attributes[key]?.value === value);

export interface Metric {
  value: string;
  label: string;
}

export function metrics(props: Property[], anchor: Place | undefined): Metric[] {
  const walks = anchor ? props.flatMap((p) => walkSeconds(p, anchor.slug) ?? []) : [];
  const out: Metric[] = [{ value: String(props.length), label: props.length === 1 ? "hospedagem" : "hospedagens" }];
  if (anchor && walks.length > 0) {
    out.push({ value: `${minutes(Math.min(...walks))} min`, label: `a pé, a mais perto ${deLugar(anchor)}` });
    // Se todas ficam a até 10 min ("perto de"), o número repetiria o total.
    if (walks.some((s) => s > 600)) out.push({ value: `${walks.filter((s) => s <= 600).length} de ${walks.length}`, label: "com trajeto medido ficam a até 10 min a pé" });
    if (walks.length >= MIN_SAMPLE) out.push({ value: `${minutes(median(walks)!)} min`, label: "a pé é o tempo do meio (mediana)" });
  }
  const parking = props.filter((p) => yes(p, "estacionamento", "na_propriedade")).length;
  const pool = props.filter((p) => yes(p, "piscina")).length;
  if (parking > 0) out.push({ value: String(parking), label: "com vaga na propriedade" });
  if (pool > 0) out.push({ value: String(pool), label: "com piscina" });
  return out;
}

/* --------------------------------- para quem é --------------------------------- */

export interface ProfileScore {
  profile: string;
  criterion: string;
  /** 0 a 10: de cada 10 hospedagens, quantas atendem. Ausente = sem dado para dar nota. */
  score?: number;
  evidence: string;
  /** Mesma conta no destino inteiro. */
  cityScore?: number;
  pick?: { slug: string; name: string; detail?: string };
}

interface ProfileRule {
  profile: string;
  criterion: string;
  match: (p: Property, anchor: string) => boolean;
  /** Só entra na conta quem tem trajeto medido. */
  needsWalk?: boolean;
  /** Atributos que a regra lê: numa comparação, só há vencedor se os dois lados têm o dado. */
  keys?: string[];
  /** Conta casas para temporada, que em geral só têm localização aproximada. */
  countsHouses?: boolean;
}

const PROFILES: ProfileRule[] = [
  { profile: "Casal", criterion: "Piscina ou jardim, a até 10 min a pé", needsWalk: true, keys: ["piscina", "jardim"], match: (p, a) => (yes(p, "piscina") || yes(p, "jardim")) && withinMin(p, a, 10) },
  { profile: "Família", criterion: "Piscina e vaga na propriedade", keys: ["piscina", "estacionamento"], match: (p) => yes(p, "piscina") && yes(p, "estacionamento", "na_propriedade") },
  { profile: "Grupo de amigos", criterion: "Casa para temporada", countsHouses: true, match: (p) => p.kind === "casa" },
  { profile: "Quem está a pé", criterion: "Até 10 min a pé", needsWalk: true, match: (p, a) => withinMin(p, a, 10) },
  { profile: "Quem evita ladeira", criterion: "Caminho plano", needsWalk: true, match: (p, a) => effectiveMeasurement(p, { place: a }, "walk")?.slopeClass === "flat" },
  { profile: "Quem está de carro", criterion: "Vaga na propriedade", keys: ["estacionamento"], match: (p) => yes(p, "estacionamento", "na_propriedade") },
  { profile: "Quem quer descansar", criterion: "Piscina ou jardim", keys: ["piscina", "jardim"], match: (p) => yes(p, "piscina") || yes(p, "jardim") },
];

/** Perfis que dependem de dado que o guia não tem (preço só de parte das hospedagens, sem categoria): ficam sem nota, à vista. */
const UNSCORED: Pick<ProfileScore, "profile" | "criterion" | "evidence">[] = [
  { profile: "Quem busca luxo", criterion: "Categoria e serviços", evidence: "Ainda sem dado para dar nota. Veja fotos e serviços no anúncio." },
  { profile: "Quem quer economizar", criterion: "Preço da diária", evidence: "Sem nota: nem toda hospedagem tem preço coletado. Compare a diária no Booking ou no Airbnb." },
];

/** Cada atributo do perfil está confirmado em ao menos uma hospedagem da lista. */
export function hasProfileData(props: Property[], profile: string): boolean {
  return (PROFILES.find((r) => r.profile === profile)?.keys ?? []).every((k) => props.some((p) => yes(p, k)));
}

function share(props: Property[], rule: ProfileRule, anchor: string | undefined): { hits: Property[]; base: number } | undefined {
  if (rule.needsWalk && !anchor) return undefined;
  const base = rule.needsWalk ? props.filter((p) => walkSeconds(p, anchor!) !== undefined) : props;
  if (base.length < MIN_SAMPLE) return undefined;
  return { hits: base.filter((p) => rule.match(p, anchor ?? "")), base: base.length };
}

/** `props` na ordem da página: a indicada de cada perfil é a primeira que atende. */
export function profileScores(props: Property[], all: Property[], anchor: string | undefined): ProfileScore[] {
  const scored = PROFILES.map((rule): ProfileScore => {
    const base = { profile: rule.profile, criterion: rule.criterion };
    const here = share(props, rule, anchor);
    const city = share(all, rule, anchor);
    // Recorte só de medidas: casa sem localização exata fica fora dele por falta de dado, não por não haver.
    if (rule.countsHouses && here?.hits.length === 0 && anchor && props.every((p) => walkSeconds(p, anchor) !== undefined) && city?.hits.some((p) => walkSeconds(p, anchor) === undefined))
      return { ...base, evidence: "As casas do guia não têm localização exata: não dá para dizer quais ficam aqui." };
    if (!here) return { ...base, evidence: "Poucas hospedagens medidas para dar nota." };
    // Ninguém no destino com o dado: é falta de informação, não nota zero.
    if (!city || city.hits.length === 0) return { ...base, evidence: "Ainda sem dado confirmado." };
    const pick = here.hits[0];
    const s = pick && anchor ? walkSeconds(pick, anchor) : undefined;
    return {
      ...base,
      score: Math.round((here.hits.length / here.base) * 10),
      evidence: `${here.hits.length} de ${here.base}${rule.needsWalk ? " com trajeto medido" : ""}`,
      ...(props.length < all.length ? { cityScore: Math.round((city.hits.length / city.base) * 10) } : {}),
      ...(pick ? { pick: { slug: pick.slug, name: pick.name.trim(), ...(s === undefined ? {} : { detail: `${minutes(s)} min a pé` }) } } : {}),
    };
  });
  return [...scored, ...UNSCORED];
}

/* ----------------------------- tabela comparativa ----------------------------- */

export interface CompareTable {
  columns: string[];
  rows: { slug: string; name: string; cells: string[] }[];
  /** Total da lista; a tabela traz as primeiras. */
  total: number;
}

export function compareTable(props: Property[], ctx: { anchor?: Place; regions: Region[]; config: DestinationConfig; attributes: AttributeDefinition[] }): CompareTable {
  const { anchor } = ctx;
  const shown = props.slice(0, TABLE_ROWS);
  const has = (p: Property, key: string) => p.attributes[key]?.state === "yes" || p.rooms.some((r) => r.attributes[key]?.state === "yes");
  // Colunas: atributos do destino que ao menos uma hospedagem da tabela tem confirmado.
  const keys = [...new Set([...ctx.config.filters.map((f) => f.key), "jardim"])].filter((k) => shown.some((p) => has(p, k))).slice(0, 5);
  const defs = new Map(ctx.attributes.map((d) => [d.key, d]));
  const cell = (p: Property, key: string): string => {
    const v = p.attributes[key];
    const def = defs.get(key);
    if (def?.scope === "room_type") return p.rooms.some((r) => r.attributes[key]?.state === "yes") ? "Em ao menos um quarto" : TO_CONFIRM;
    if (v?.state === "no") return "Não";
    if (v?.state === "not_applicable") return "Não se aplica";
    if (v?.state !== "yes") return TO_CONFIRM;
    return def?.valueType === "enum" ? (def.enumValues?.find((e) => e.value === v.value)?.label ?? "Sim") : "Sim";
  };
  return {
    total: props.length,
    columns: ["Tipo", "Região", ...(anchor ? [`A pé ${ateLugar(anchor)}`, "Distância", "Caminho"] : []), ...keys.map((k) => defs.get(k)?.label ?? k), "Reserva"],
    rows: shown.map((p) => {
      const m = anchor ? effectiveMeasurement(p, { place: anchor.slug }, "walk") : undefined;
      const channels = [...new Set([...orderedChannels(p), ...roomChannels(p)].map((l) => channelName(l.channel)))];
      return {
        slug: p.slug,
        name: p.name.trim(),
        cells: [
          KIND_LABEL[p.kind],
          ctx.regions.find((r) => r.slug === p.region)?.name ?? TO_CONFIRM,
          ...(anchor
            ? [
                m?.durationS === undefined ? TO_CONFIRM : `${minutes(m.durationS)} min`,
                m?.distanceM ? `${m.distanceM.toLocaleString("pt-BR")} m` : TO_CONFIRM,
                m?.slopeClass ? SLOPE_LABEL[m.slopeClass] : TO_CONFIRM,
              ]
            : []),
          ...keys.map((k) => cell(p, k)),
          channels.join(" e ") || TO_CONFIRM,
        ],
      };
    }),
  };
}

/* ------------------------------ perguntas e resumo ------------------------------ */

const listNames = (props: Property[], anchor: string | undefined) =>
  props
    .slice(0, 3)
    .map((p) => {
      const s = anchor ? walkSeconds(p, anchor) : undefined;
      return s === undefined ? p.name.trim() : `${p.name.trim()} (${minutes(s)} min a pé)`;
    })
    .join(", ")
    .replace(/, ([^,]*)$/, " e $1");

/** `subject` completa "hospedagens …": "perto do Largo das Forras", "com piscina em Tiradentes". */
export function listingQuestions(props: Property[], subject: string, anchor: Place | undefined): { question: string; answer: string }[] {
  const out: { question: string; answer: string }[] = [];
  const measured = anchor ? props.filter((p) => walkSeconds(p, anchor.slug) !== undefined) : [];
  if (anchor && measured.length > 0) {
    const nearest = [...measured].sort((a, b) => walkSeconds(a, anchor.slug)! - walkSeconds(b, anchor.slug)!);
    const suffix = subject === `perto ${deLugar(anchor)}` ? "" : ` ${subject}`;
    out.push({
      question: `Qual é a hospedagem${suffix} mais perto ${deLugar(anchor)}?`,
      answer: `${nearest[0]!.name.trim()}, a ${formatWalk(effectiveMeasurement(nearest[0]!, { place: anchor.slug }, "walk"))}.${nearest.length > 1 ? ` Depois ${nearest.length > 2 ? "vêm" : "vem"} ${listNames(nearest.slice(1, 3), anchor.slug)}.` : ""}`,
    });
    const flat = nearest.filter((p) => effectiveMeasurement(p, { place: anchor.slug }, "walk")?.slopeClass === "flat");
    if (flat.length > 0)
      out.push({
        question: `Quais hospedagens ${subject} têm caminho plano ${ateLugar(anchor)}?`,
        answer: `${flat.length} das ${measured.length} com trajeto medido. As mais perto: ${listNames(flat, anchor.slug)}.`,
      });
  }
  for (const [key, value, label] of [
    ["estacionamento", "na_propriedade", "vaga na propriedade"],
    ["piscina", undefined, "piscina"],
    ["piscina_aquecida", undefined, "piscina aquecida"],
  ] as const) {
    const hits = props.filter((p) => yes(p, key, value));
    if (hits.length === 0 || hits.length === props.length) continue;
    out.push({
      question: `Quais hospedagens ${subject} têm ${label}?`,
      answer: `${hits.length} de ${props.length}, contando só o que está confirmado. ${hits.length > 3 ? "As primeiras da lista: " : ""}${listNames(hits, anchor?.slug)}.`,
    });
  }
  if (anchor && measured.length > 0)
    out.push({
      question: "Como o tempo a pé é calculado?",
      answer: "Pela rota nas ruas, a 4,5 km/h, com a inclinação do caminho. Só tem tempo a pé a hospedagem com localização exata.",
    });
  return out;
}
