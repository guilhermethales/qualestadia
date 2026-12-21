/**
 * Redirects de uma versão (§5.2, ADR-0029), a partir de todo slug que já esteve no ar no destino.
 * Regra pura: a publicação passa o histórico e o estado da versão nova.
 *
 * - Slug antigo → slug atual da hospedagem; se ela foi absorvida numa junção, o da sobrevivente.
 * - Só redireciona para página que existe nesta versão: publicada (200) ou encerrada (410). Se o
 *   destino saiu do ar (voltou a rascunho), o redirect some desta versão e volta quando ele voltar.
 * - Cadeias saem encurtadas: a → b → c vira a → c, porque o alvo é sempre o slug atual.
 * - Slug que voltou a ser página viva (de qualquer hospedagem) não redireciona.
 */
export interface RedirectInput {
  /** `property_public_slug`: slug que já esteve no ar → hospedagem que o usou por último. */
  history: { slug: string; propertyId: string }[];
  /** Publicadas nesta versão: id → slug. */
  live: Map<string, string>;
  /** Encerradas com 410 nesta versão: id → slug. */
  closed: Map<string, string>;
  /** Absorvida → sobrevivente (`property.merged_into_id`). */
  mergedInto: Map<string, string>;
}

export interface Redirect {
  fromPath: string;
  toPath: string;
}

export const propertyPath = (slug: string) => `/hospedagem/${slug}`;

export function computeRedirects(input: RedirectInput): Redirect[] {
  const occupied = new Set([...input.live.values(), ...input.closed.values()]);
  const out: Redirect[] = [];
  for (const h of input.history) {
    if (occupied.has(h.slug)) continue;
    const final = followMerges(h.propertyId, input.mergedInto);
    const target = input.live.get(final) ?? input.closed.get(final);
    if (!target || target === h.slug) continue;
    out.push({ fromPath: propertyPath(h.slug), toPath: propertyPath(target) });
  }
  return out.sort((a, b) => a.fromPath.localeCompare(b.fromPath));
}

/** Sobrevivente final de uma cadeia de junções (a junção já achata, mas o histórico pode ser antigo). */
function followMerges(id: string, mergedInto: Map<string, string>): string {
  const seen = new Set<string>();
  let cur = id;
  while (mergedInto.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    cur = mergedInto.get(cur)!;
  }
  return cur;
}
