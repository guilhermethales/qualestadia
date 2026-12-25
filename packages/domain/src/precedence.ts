/**
 * Precedência por grupo de campo (ADR-0015, docs/arquitetura.md §4.3). Fonte de nível maior
 * substitui a de nível menor. Fonte fora da lista do grupo nunca vence (ex.: a IA só sugere).
 *
 * Chaves de campo das afirmações (`claim.field_key`):
 * - `core:name` → nome (o nome comercial do anúncio vence a razão/nome fantasia do Cadastur)
 * - `core:kind`, `core:location`, `core:summary`, `core:cnpj` → identidade (o tipo passa antes pelo nome: `resolveKind`)
 * - `room` (sujeito: categoria de quarto) → quartos
 * - `attr:<atributo>` → atributos
 * - `link:<canal>` ou `link:<canal>:<quarto>` → links
 */
export const PRECEDENCE = {
  nome: ["curadoria", "proprietario", "booking_coleta", "cadastur", "overture", "airbnb_coleta", "google_places"],
  identidade: ["curadoria", "proprietario", "cadastur", "booking_coleta", "overture", "airbnb_coleta", "google_places"],
  atributos: ["curadoria", "proprietario", "site_oficial", "booking_demand", "booking_coleta", "airbnb_coleta"],
  quartos: ["curadoria", "proprietario", "booking_demand", "booking_coleta", "airbnb_coleta", "site_oficial"],
  midia: ["proprietario", "propria", "site_oficial", "booking_demand", "booking_coleta", "airbnb_coleta"],
  links: ["curadoria", "booking_demand", "booking_coleta", "airbnb_coleta"],
} as const;

export type FieldGroup = keyof typeof PRECEDENCE;

export function fieldGroup(fieldKey: string): FieldGroup {
  if (fieldKey === "core:name") return "nome";
  if (fieldKey.startsWith("core:")) return "identidade";
  if (fieldKey === "room") return "quartos";
  if (fieldKey.startsWith("attr:")) return "atributos";
  if (fieldKey.startsWith("link:")) return "links";
  if (fieldKey.startsWith("media:")) return "midia";
  throw new Error(`campo sem grupo de precedência: ${fieldKey}`);
}

/** Posição da fonte no grupo do campo (0 = mais forte); `null` = a fonte não decide este campo. */
export function sourceRank(fieldKey: string, sourceKey: string): number | null {
  const i = (PRECEDENCE[fieldGroup(fieldKey)] as readonly string[]).indexOf(sourceKey);
  return i < 0 ? null : i;
}

/**
 * Vencedora entre as afirmações vigentes e aceitas de um campo: a da fonte mais forte; empate na
 * mesma fonte (não deveria haver: uma vigente por fonte) fica com a observação mais recente.
 */
export function pickWinner<T extends { sourceKey: string; fieldKey: string; observedAt: Date }>(claims: T[]): T | null {
  let best: { c: T; rank: number } | null = null;
  for (const c of claims) {
    const rank = sourceRank(c.fieldKey, c.sourceKey);
    if (rank === null) continue;
    if (!best || rank < best.rank || (rank === best.rank && c.observedAt > best.c.observedAt)) best = { c, rank };
  }
  return best?.c ?? null;
}
