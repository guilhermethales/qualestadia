import type { PropertyKind } from "@qe/domain";
import { bookingKind } from "./adapters/booking";
import { overtureKind } from "./adapters/overture";
import { kindFrom } from "./common";
import type { AdapterKey } from "./contract";

/**
 * Tipo que a fonte afirma, pelo rótulo dela (`fields.kindLabel`), com as regras de hoje: o mesmo
 * cálculo dos adaptadores. Serve para refazer a afirmação de tipo gravada por uma regra anterior a
 * partir do bruto (`reprocessDestination` no `@qe/ingest`), sem coletar de novo.
 */
export function kindFromLabel(source: AdapterKey, label: string | null | undefined): PropertyKind | undefined {
  if (!label) return undefined;
  if (source === "overture") return overtureKind(label);
  if (source === "booking_coleta") return bookingKind({ kind: label });
  return kindFrom(label);
}
