import { z } from "zod";
import { channelUrlProblem, type AttributeDefinition, type BookingChannel, type LocationPrecision, type PropertyKind } from "@qe/domain";

/**
 * Curadoria: `data/curadoria/<destino>/<hospedagem>.yaml` (ADR-0011, docs/arquitetura.md §4.2).
 * Chaves em português (arquivo editado pela curadoria); o resto do código usa `CurationRecord`.
 *
 * Todo fato cita ao menos uma evidência declarada em `evidencias`. Fato apagado do arquivo devolve
 * o campo à próxima fonte na precedência; ausência nunca vira "não" (ADR-0015).
 */

/** Dia do calendário que existe: `2026-11-31` é erro, não 1º de dezembro. */
const isRealDay = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
export const isoDay = z
  .union([z.string(), z.date()])
  .transform((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "data AAAA-MM-DD").refine(isRealDay, "data inexistente no calendário"));
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug em kebab-case");
const evidenceRef = z.union([
  z.string().min(1),
  z
    .array(z.string().min(1))
    .min(1)
    .refine((l) => new Set(l).size === l.length, "evidência repetida na lista"),
]);

/** `unknown` não existe na curadoria: para voltar a "a confirmar", apague o fato. */
const curatedState = z.enum(["yes", "no", "not_applicable"]);

const attributeEntry = z
  .object({
    estado: curatedState.optional(),
    valor: z.union([z.string(), z.number()]).optional(),
    evidencia: evidenceRef.optional(),
  })
  .strict()
  .refine((a) => a.estado !== undefined || a.valor !== undefined, "informe estado ou valor")
  .refine((a) => a.valor === undefined || a.estado === undefined || a.estado === "yes", "valor só com estado yes");

const attributes = z.record(z.string().regex(/^[a-z0-9_]+$/, "chave snake_case"), attributeEntry).default({});

const evidenceEntry = z
  .object({
    tipo: z.enum(["url", "listing", "dataset", "owner_message", "site_visit", "document"]),
    url: z.url().optional(),
    resumo: z.string().min(3).optional(),
    /** Chave no bucket privado `qe-evidence` (print, PDF, conversa). */
    arquivo: z.string().optional(),
    em: isoDay,
    por: z.string().optional(),
  })
  .strict()
  .refine((e) => !["url", "listing"].includes(e.tipo) || !!e.url, "tipo url/listing exige url")
  .refine((e) => e.tipo !== "owner_message" || !!e.resumo, "owner_message exige resumo");

const CHANNELS = { booking: "booking", airbnb: "airbnb", site: "official_site", motor: "booking_engine" } as const;

export const curationFileSchema = z
  .object({
    hospedagem: slug,
    identidade: z
      .object({
        nome: z.string().min(2),
        tipo: z.enum(["pousada", "hotel", "chale", "hostel", "casa"]),
        evidencia: evidenceRef,
        coordenada: z
          .object({
            lat: z.number().min(-90).max(90),
            lng: z.number().min(-180).max(180),
            /** Curadoria confirma no local ou no mapa: entrance (portão) ou rooftop (telhado). */
            precisao: z.enum(["entrance", "rooftop"]),
            evidencia: evidenceRef,
          })
          .strict()
          .optional(),
      })
      .strict(),
    /** Texto editorial próprio (não é fato): uma frase objetiva, sem superlativos. */
    resumo: z.string().min(10).optional(),
    atributos: attributes,
    quartos: z
      .record(
        slug,
        z
          .object({
            nome: z.string().min(1),
            capacidade: z.number().int().positive().optional(),
            camas: z.string().optional(),
            acesso: z.string().optional(),
            evidencia: evidenceRef,
            atributos: attributes,
          })
          .strict(),
      )
      .default({}),
    links: z
      .array(
        z
          .object({
            canal: z.enum(Object.keys(CHANNELS) as [keyof typeof CHANNELS, ...(keyof typeof CHANNELS)[]]),
            url: z.url(),
            verificado_em: isoDay,
            quarto: slug.optional(),
            utm: z.boolean().optional(),
          })
          .strict(),
      )
      .default([]),
    evidencias: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "id da evidência em kebab-case"), evidenceEntry),
    verificado_por: z.string().min(2),
  })
  .strict();

export type CurationFile = z.infer<typeof curationFileSchema>;

export interface CuratedEvidence {
  /** Id local do arquivo (`ev-owner-0412`). */
  id: string;
  kind: "url" | "listing" | "dataset" | "owner_message" | "site_visit" | "document";
  url?: string;
  summary?: string;
  storageKey?: string;
  observedAt: string;
  by?: string;
}

export interface CuratedAttribute {
  key: string;
  state: "yes" | "no" | "not_applicable";
  value?: string | number;
  evidence: string[];
}

export interface CuratedRoom {
  slug: string;
  name: string;
  capacityAdults?: number;
  beds?: string;
  access?: string;
  evidence: string[];
  attributes: CuratedAttribute[];
}

export interface CuratedLink {
  channel: BookingChannel;
  url: string;
  verifiedAt: string;
  room?: string;
  utm?: boolean;
}

/** Uma hospedagem curada, já normalizada (nomes em inglês, evidência sempre em lista). */
export interface CurationRecord {
  destination: string;
  slug: string;
  name: string;
  kind: PropertyKind;
  identityEvidence: string[];
  location?: { lat: number; lng: number; precision: Extract<LocationPrecision, "entrance" | "rooftop">; evidence: string[] };
  summary?: string;
  attributes: CuratedAttribute[];
  rooms: CuratedRoom[];
  links: CuratedLink[];
  evidence: Map<string, CuratedEvidence>;
  verifiedBy: string;
}

const list = (e: string | string[] | undefined) => (e === undefined ? [] : Array.isArray(e) ? e : [e]);

function toAttributes(raw: CurationFile["atributos"]): CuratedAttribute[] {
  return Object.entries(raw).map(([key, a]) => ({
    key,
    state: a.estado ?? "yes",
    ...(a.valor !== undefined ? { value: a.valor } : {}),
    evidence: list(a.evidencia),
  }));
}

export function toCurationRecord(destination: string, raw: CurationFile): CurationRecord {
  const loc = raw.identidade.coordenada;
  return {
    destination,
    slug: raw.hospedagem,
    name: raw.identidade.nome,
    kind: raw.identidade.tipo,
    identityEvidence: list(raw.identidade.evidencia),
    ...(loc ? { location: { lat: loc.lat, lng: loc.lng, precision: loc.precisao, evidence: list(loc.evidencia) } } : {}),
    ...(raw.resumo ? { summary: raw.resumo } : {}),
    attributes: toAttributes(raw.atributos),
    rooms: Object.entries(raw.quartos).map(([slug, r]) => ({
      slug,
      name: r.nome,
      ...(r.capacidade !== undefined ? { capacityAdults: r.capacidade } : {}),
      ...(r.camas ? { beds: r.camas } : {}),
      ...(r.acesso ? { access: r.acesso } : {}),
      evidence: list(r.evidencia),
      attributes: toAttributes(r.atributos),
    })),
    links: raw.links.map((l) => ({
      channel: CHANNELS[l.canal],
      url: l.url,
      verifiedAt: l.verificado_em,
      ...(l.quarto ? { room: l.quarto } : {}),
      ...(l.utm !== undefined ? { utm: l.utm } : {}),
    })),
    evidence: new Map(
      Object.entries(raw.evidencias).map(([id, e]) => [
        id,
        {
          id,
          kind: e.tipo,
          ...(e.url ? { url: e.url } : {}),
          ...(e.resumo ? { summary: e.resumo } : {}),
          ...(e.arquivo ? { storageKey: e.arquivo } : {}),
          observedAt: e.em,
          ...(e.por ? { by: e.por } : {}),
        },
      ]),
    ),
    verifiedBy: raw.verificado_por,
  };
}

/**
 * Regras que o schema sozinho não confere: atributos e escopos existentes, valores de enum,
 * evidência por fato (salvo atributo com `evidencia_obrigatoria: false`), evidências citadas
 * declaradas, datas no futuro e links por quarto apontando para quarto do arquivo.
 * Devolve mensagens de erro e avisos; vazio = arquivo ok.
 */
export function checkCurationRecord(
  rec: CurationRecord,
  defs: Map<string, AttributeDefinition>,
  today: string,
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const used = new Set<string>();

  const cite = (where: string, ids: string[], required: boolean) => {
    if (required && ids.length === 0) errors.push(`${where}: fato sem evidência`);
    for (const id of ids) {
      used.add(id);
      if (!rec.evidence.has(id)) errors.push(`${where}: evidência "${id}" não declarada em evidencias`);
    }
  };
  const checkAttrs = (where: string, attrs: CuratedAttribute[], scopes: AttributeDefinition["scope"][]) => {
    for (const a of attrs) {
      const w = `${where} › ${a.key}`;
      const d = defs.get(a.key);
      if (!d) {
        errors.push(`${w}: atributo desconhecido (cadastre em data/atributos.yaml)`);
        continue;
      }
      if (!scopes.includes(d.scope)) errors.push(`${w}: escopo ${d.scope}, não ${scopes.join("/")}`);
      if (a.state === "yes" && d.valueType === "enum") {
        if (a.value === undefined) errors.push(`${w}: atributo enum, informe valor`);
        else if (!d.enumValues?.some((e) => e.value === a.value)) errors.push(`${w}: valor "${a.value}" não existe`);
      }
      if (a.state === "yes" && d.valueType === "number" && typeof a.value !== "number") errors.push(`${w}: exige valor numérico`);
      if (d.valueType === "boolean" && a.value !== undefined) errors.push(`${w}: atributo sim/não não tem valor`);
      cite(w, a.evidence, d.evidenceRequired);
    }
  };

  cite("identidade", rec.identityEvidence, true);
  if (rec.location) cite("identidade.coordenada", rec.location.evidence, true);
  checkAttrs("atributos", rec.attributes, ["property", "location"]);
  for (const r of rec.rooms) {
    cite(`quartos › ${r.slug}`, r.evidence, true);
    checkAttrs(`quartos › ${r.slug}`, r.attributes, ["room_type"]);
  }
  const rooms = new Set(rec.rooms.map((r) => r.slug));
  const linkKeys = new Set<string>();
  const linkUrls = new Set<string>();
  for (const l of rec.links) {
    const w = `links › ${l.channel}${l.room ? ` › ${l.room}` : ""}`;
    if (l.room && !rooms.has(l.room)) errors.push(`${w}: quarto "${l.room}" não existe em quartos`);
    const bad = channelUrlProblem(l.channel, l.url);
    if (bad) errors.push(`${w}: ${bad}`);
    // Mesma restrição do banco: uma URL por canal na hospedagem (ficha e quartos juntos).
    const u = `${l.channel} ${l.url}`;
    if (linkUrls.has(u)) errors.push(`${w}: a mesma URL já está em outro link do canal`);
    linkUrls.add(u);
    if (l.verifiedAt > today) errors.push(`${w}: verificado_em no futuro`);
    const k = `${l.channel}/${l.room ?? ""}`;
    if (linkKeys.has(k)) errors.push(`${w}: mais de um link do mesmo canal${l.room ? " para o quarto" : ""}`);
    linkKeys.add(k);
  }
  for (const e of rec.evidence.values()) {
    if (e.observedAt > today) errors.push(`evidencias › ${e.id}: data no futuro`);
    if (!used.has(e.id)) warnings.push(`evidencias › ${e.id}: não é citada por nenhum fato`);
  }
  return { errors, warnings };
}
