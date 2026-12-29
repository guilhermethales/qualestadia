/**
 * Rótulo de cada anúncio quando a hospedagem tem várias casas, cada uma com o seu no mesmo canal
 * (ADR-0029). Sai do nome do anúncio sem o nome da hospedagem, só quando o que sobra é um tipo de
 * unidade e um número ou uma letra ("CHALÉS DE SÃO JOSÉ - casa 3" → "Casa 3"). O resto do título é
 * texto do anfitrião e nunca é copiado: sem rótulo claro, "Anúncio 1", "Anúncio 2".
 */

const UNIT_TYPES: [RegExp, string][] = [
  [/^casas?$/, "Casa"],
  [/^chales?$/, "Chalé"],
  [/^(apartamentos?|aptos?|ape)$/, "Apartamento"],
  [/^suites?$/, "Suíte"],
  [/^quartos?$/, "Quarto"],
  [/^lofts?$/, "Loft"],
  [/^flats?$/, "Flat"],
  [/^(studios?|estudios?)$/, "Estúdio"],
  [/^bangalos?$/, "Bangalô"],
  [/^cabanas?$/, "Cabana"],
  [/^sobrados?$/, "Sobrado"],
  [/^unidades?$/, "Unidade"],
];
const UNIT_NUMBER = /^(\d{1,3}|[a-d]|i{1,3}|iv|v|vi{1,3}|ix|x)$/;
/** "Casa nº 1", "Casa número 1". */
const NUMBER_WORDS = new Set(["n", "no", "num", "numero"]);

const wordsOf = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const typeOf = (word: string | undefined) => (word === undefined ? undefined : UNIT_TYPES.find(([re]) => re.test(word))?.[1]);

/** `words` sem a sequência `part`; `undefined` se ela não aparece. */
function without(words: string[], part: string[]): string[] | undefined {
  if (!part.length) return undefined;
  const at = words.findIndex((_, i) => part.every((w, j) => words[i + j] === w));
  return at < 0 ? undefined : [...words.slice(0, at), ...words.slice(at + part.length)];
}

/** "Casa 3", "Chalé 1", "Apartamento"; `undefined` quando o nome do anúncio não diz qual é a unidade. */
export function unitLabel(propertyName: string, listingName: string): string | undefined {
  const words = wordsOf(listingName);
  const name = wordsOf(propertyName);
  // "Casa Bela Vista" também está em "Apartamento Bela Vista": vale o nome sem o tipo na frente.
  const rest = (without(words, name) ?? (typeOf(name[0]) ? without(words, name.slice(1)) : undefined))?.filter((w) => !NUMBER_WORDS.has(w));
  if (!rest || rest.length > 2) return undefined;
  const last = rest.at(-1);
  const number = last !== undefined && UNIT_NUMBER.test(last) ? last.replace(/^0+(?=\d)/, "").toUpperCase() : undefined;
  const typeWords = number ? rest.slice(0, -1) : rest;
  // Só o número, ou nada, além do nome da hospedagem: o tipo é o do próprio nome ("Chalé Alto Serra - 1").
  const type = typeWords.length ? typeOf(typeWords[0]) : (typeOf(name[0]) ?? (number ? "Unidade" : undefined));
  if (!type || typeWords.length > 1) return undefined;
  return number ? `${type} ${number}` : type;
}

export interface UnitListing {
  id: string;
  /** Nome do anúncio na fonte. */
  name: string | null | undefined;
  /** Anúncio de um quarto: já tem o nome do quarto, então fica sem o rótulo neutro. */
  room: boolean;
}

/**
 * Rótulos dos anúncios de uma hospedagem em um canal, por id do link. Vazio com menos de dois anúncios
 * de casa inteira: um só é o da hospedagem, sem rótulo. Rótulos nunca se repetem.
 */
export function unitLabels(propertyName: string, listings: UnitListing[]): Map<string, string> {
  const out = new Map<string, string>();
  if (listings.filter((l) => !l.room).length < 2) return out;
  const derived = listings.map((l) => (l.name ? unitLabel(propertyName, l.name) : undefined));
  let n = 0;
  for (const [i, l] of [...listings.entries()].sort(([, a], [, b]) => a.id.localeCompare(b.id))) {
    const label = derived[i];
    if (label && derived.filter((d) => d === label).length === 1) out.set(l.id, label);
    else if (!l.room) out.set(l.id, `Anúncio ${++n}`);
  }
  return out;
}
