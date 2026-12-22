import type { AdapterKey, SourcePolicy, Use } from "./contract";

/**
 * Política de uso por fonte (ADR-0018). Ligar uma fonte ou um uso novo = editar aqui e registrar a
 * decisão no ADR da fonte. O importador recusa observação de campo cujo uso não esteja declarado.
 */
export const POLICIES: Record<AdapterKey, SourcePolicy> = {
  booking_coleta: {
    access: "coleta_propria",
    uses: ["descobrir", "verificar", "sugerir", "publicar_fato", "publicar_midia", "publicar_preco"],
    rawTtlDays: 30,
    enabled: true,
    storage: { content: "ttl", ttlDays: 30 },
    decisionAdr: "ADR-0017",
  },
  airbnb_coleta: {
    access: "coleta_propria",
    uses: ["descobrir", "verificar", "sugerir", "publicar_fato", "publicar_midia", "publicar_preco"],
    rawTtlDays: 30,
    enabled: true,
    storage: { content: "ttl", ttlDays: 30 },
    decisionAdr: "ADR-0017",
  },
  cadastur: {
    access: "dado_aberto",
    uses: ["descobrir", "publicar_fato"],
    rawTtlDays: 400,
    enabled: true,
    license: "ODbL-1.0",
    attribution: "Cadastur — Ministério do Turismo (ODbL)",
    storage: { content: "allowed" },
    decisionAdr: "ADR-0016",
  },
  overture: {
    access: "dado_aberto",
    uses: ["descobrir", "publicar_fato"],
    rawTtlDays: 120,
    enabled: true,
    license: "CDLA-Permissive-2.0",
    attribution: "Overture Maps Foundation",
    storage: { content: "allowed" },
    decisionAdr: "ADR-0016",
  },
  site_oficial: {
    access: "coleta_propria",
    uses: ["descobrir", "sugerir"],
    rawTtlDays: 30,
    enabled: true,
    storage: { content: "ttl", ttlDays: 30 },
    decisionAdr: "ADR-0016",
  },
};

/**
 * Uso exigido para gravar um campo como fato aceito: `claim.field_key`, `rating` (nota do anúncio,
 * ADR-0017), `amenities` (lista de comodidades do anúncio, ADR-0017) ou `price:<…>` (cotação, ADR-0027).
 */
export function useForField(fieldKey: string): Use {
  if (fieldKey.startsWith("media:")) return "publicar_midia";
  if (fieldKey.startsWith("price:")) return "publicar_preco";
  return "publicar_fato";
}

/** A política permite gravar o campo como fato aceito? */
export function allowsField(policy: SourcePolicy, fieldKey: string): boolean {
  return policy.enabled && policy.uses.includes(useForField(fieldKey));
}
