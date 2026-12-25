import { stripAccents } from "./matching";
import { pickWinner } from "./precedence";
import type { PropertyKind } from "./types";

/**
 * Palavras de tipo no nome publicado. "Casa", "Flat", "Apartamento", "Loft" ficam de fora: nome de
 * hospedagem usa essas palavras sem dizer o tipo ("Casa de Violeta Pousada", "Casa Trindade") e o
 * anúncio do imóvel inteiro já diz "casa" pela fonte.
 */
const NAME_KIND = new Map<string, PropertyKind>([
  ["pousada", "pousada"],
  ["pousadas", "pousada"],
  ["pouso", "pousada"],
  ["hotel", "hotel"],
  ["chale", "chale"],
  ["chales", "chale"],
  ["chalezinho", "chale"],
  ["hostel", "hostel"],
  ["albergue", "hostel"],
]);

/** Tipo dito pelo nome: a primeira palavra de tipo, inteira ("Casa de Violeta Pousada" → pousada). */
export function kindFromName(name: string | null | undefined): PropertyKind | undefined {
  if (!name) return undefined;
  for (const word of stripAccents(name.toLowerCase()).split(/[^a-z]+/)) {
    // `Map`, não objeto: palavra como "constructor" não pode achar o que vem do protótipo.
    const kind = NAME_KIND.get(word);
    if (kind) return kind;
  }
  return undefined;
}

/** Afirmação vigente de `core:kind`. */
export interface KindClaim {
  sourceKey: string;
  fieldKey: string;
  observedAt: Date;
  kind: PropertyKind;
}

/** Fontes que vencem o nome: quem conhece a hospedagem de perto. */
const ABOVE_NAME = new Set(["curadoria", "proprietario"]);

/**
 * Tipo resolvido (ADR-0015): curadoria e proprietário vencem; depois, o nome publicado; depois, as
 * fontes pela precedência de identidade. Exceção: quando a fonte vencedora diz "casa", o nome só pode
 * trocar para chalé. Vale o tipo do anúncio, não o título escrito pelo anfitrião: "Pouso Elohim / Casa
 * para 6 pessoas" continua casa, e o quarto de "Quarto 5 - Pouso Alice Laura" ("Quarto privativo em
 * apartamento") continua casa, exibida como quarto privativo (`lodgingType`); "Chalé 1, Vila das
 * Ânforas" vira chalé. `source: "name"` = o tipo saiu do nome.
 */
export function resolveKind<T extends KindClaim>(
  claims: T[],
  name: string | null | undefined,
): { kind: PropertyKind; source: "claim"; claim: T } | { kind: PropertyKind; source: "name" } | null {
  const best = pickWinner(claims);
  if (best && ABOVE_NAME.has(best.sourceKey)) return { kind: best.kind, source: "claim", claim: best };
  const fromName = kindFromName(name);
  if (fromName && !(best?.kind === "casa" && fromName !== "chale")) return { kind: fromName, source: "name" };
  return best ? { kind: best.kind, source: "claim", claim: best } : null;
}
