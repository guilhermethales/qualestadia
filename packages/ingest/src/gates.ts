import type { SourceBatch } from "@qe/sources";

/**
 * Portões do lote (docs/arquitetura.md §4.7): sem eles, o lote fica retido (`held`), com o bruto
 * guardado, e nada muda nas hospedagens. `pnpm qe import:promote <run>` promove depois de olhar.
 */
export const BATCH_GATE_LIMITS = {
  /** Queda máxima da contagem da fonte no destino em relação ao último lote promovido. */
  maxCountDrop: 0.1,
  /** Taxa máxima de falha de transporte (rede, HTTP, bloqueio). */
  maxErrorRate: 0.2,
  /** Campo esvaziado em massa: a fração preenchida cai para menos da metade da anterior. */
  minFillRatio: 0.5,
  /** Lote do `ota.verify` com menos páginas lidas que isto não passa pelo portão de campo esvaziado (amostra pequena). */
  minVerifySample: 10,
} as const;

/** Campos acompanhados entre lotes (fração de registros que os trazem). */
const TRACKED = {
  name: (r: SourceBatch["records"][number]) => !!r.fields.name,
  location: (r: SourceBatch["records"][number]) => !!r.fields.location,
  verified: (r: SourceBatch["records"][number]) => !r.partial && !!r.fields.listing?.verifiedAt,
  amenities: (r: SourceBatch["records"][number]) => (r.fields.amenities?.length ?? 0) > 0,
  /** "Não oferecido" do Airbnb: a lista sumindo de todas as páginas é layout novo (e apagaria os "não"). */
  not_offered: (r: SourceBatch["records"][number]) => (r.fields.amenitiesNotOffered?.length ?? 0) > 0,
  /** Regras da casa (Booking) sumindo de todas as páginas é layout novo (e apagaria o "não" dos pets). */
  house_rules: (r: SourceBatch["records"][number]) => !r.partial && !!r.fields.houseRules,
  /** Nota sumindo de todas as páginas é layout novo, não "os anúncios perderam a nota". */
  rating: (r: SourceBatch["records"][number]) => !r.partial && !!r.fields.rating,
};

/** Contagens do lote guardadas no `import_run` e comparadas com o próximo. */
export function batchCounts(batch: SourceBatch): Record<string, number> {
  const counts: Record<string, number> = { seen: batch.records.length, partial: batch.records.filter((r) => r.partial).length };
  for (const [k, has] of Object.entries(TRACKED)) counts[`filled_${k}`] = batch.records.filter(has).length;
  counts.requests = batch.meter.requests;
  counts.failures = batch.meter.failures;
  // Alvo que não existe mais (ex.: site oficial fora do ar) não é falha: fica só registrado.
  if (batch.meter.gone) counts.gone = batch.meter.gone;
  return counts;
}

/**
 * Motivos para reter o lote; vazio = passa. `previous` = contagens do último lote promovido.
 *
 * Lote do `ota.verify` (modo `verify`) só traz as páginas lidas: cada uma vale por si (ADR-0017), e
 * falha ou bloqueio de outras não a invalida. Por isso ele só passa pelo portão de campo esvaziado,
 * que pega mudança de layout (comodidades ou coordenada sumindo de todas as páginas).
 */
export function batchGateFailures(batch: SourceBatch, previous: Record<string, number> | null, limits = BATCH_GATE_LIMITS): string[] {
  const out: string[] = [];
  const now = batchCounts(batch);
  const verify = batch.mode === "verify";
  if (!verify) {
    if (!batch.complete) out.push("incomplete: a coleta não foi até o fim");
    if (batch.meter.requests > 0 && batch.meter.failureRate > limits.maxErrorRate)
      out.push(`error_rate: ${(batch.meter.failureRate * 100).toFixed(0)}% de falhas (limite ${limits.maxErrorRate * 100}%)`);
    if (previous?.seen && now.seen! < previous.seen * (1 - limits.maxCountDrop))
      out.push(`count_drop: ${now.seen} registros, eram ${previous.seen} (queda acima de ${limits.maxCountDrop * 100}%)`);
  }
  if (verify && now.seen! < limits.minVerifySample) return out;
  if (previous?.seen && now.seen)
    for (const k of Object.keys(TRACKED)) {
      const before = (previous[`filled_${k}`] ?? 0) / previous.seen;
      const after = now[`filled_${k}`]! / now.seen;
      if (before >= 0.2 && after < before * limits.minFillRatio)
        out.push(`field_emptied: ${k} em ${(after * 100).toFixed(0)}% dos registros, eram ${(before * 100).toFixed(0)}%`);
    }
  return out;
}
