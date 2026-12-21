import { propertySchema } from "@qe/content";
import { publishGate, type DestinationConfig, type Property } from "@qe/domain";

/**
 * Por que uma hospedagem fica em rascunho (portão por hospedagem, §4.7 e ADR-0019). As quatro
 * primeiras saem do pipeline; as outras, do `publishGate` de `@qe/domain`.
 */
export type DraftReason =
  /** Fora de todas as regiões do destino (fora do município ou destino sem contornos). */
  | "region_unknown"
  /** Junção pendente e sem coordenada exata: a proposta segura este lado (ADR-0029). */
  | "pending_merge"
  /** Outra fonte põe a hospedagem de mesmo nome a mais de 150 m do pino (ADR-0019). */
  | "location_conflict"
  /** O documento não passou no schema do formato publicado (dado inesperado de uma fonte). */
  | "invalid_document"
  | "location_unknown"
  | "few_channels"
  | "few_photos"
  | "required_attribute_unknown";

export interface GateContext {
  config: DestinationConfig;
  /** Está na versão no ar: perder o link não a tira do ar (ADR-0020). */
  wasPublished: boolean;
  pendingMerge: boolean;
  locationConflict: boolean;
}

/**
 * Portão por hospedagem sobre o documento montado. Lista vazia = publica.
 *
 * Canal: para entrar no ar, pelo menos o mínimo de links verificados. Quem já está no ar e perde o
 * link (coleta falhou, anúncio pausado) continua publicada: a ficha fica sem botão e com `noindex`,
 * e sai das listas até o link voltar (ADR-0020). Só sai do ar por encerramento (dois sinais).
 */
export function propertyGate(doc: Property, ctx: GateContext): DraftReason[] {
  const out = new Set<DraftReason>();
  if (ctx.locationConflict) out.add("location_conflict");
  const exact = doc.locationPrecision === "entrance" || doc.locationPrecision === "rooftop" || doc.locationPrecision === "listing";
  if (ctx.pendingMerge && !exact) out.add("pending_merge");
  for (const f of publishGate(doc, ctx.config)) {
    if (f.reason === "few_channels" && ctx.wasPublished) continue;
    out.add(f.reason);
  }
  if (!propertySchema.safeParse(doc).success) out.add("invalid_document");
  return [...out];
}

/** Problemas do documento no schema, para o relatório (`invalid_document`). */
export function documentProblems(doc: Property): string[] {
  const r = propertySchema.safeParse(doc);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`);
}
