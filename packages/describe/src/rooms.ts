import { normalize } from "./text";
import type { DescribeInput } from "./types";

/**
 * Hospedagem de um quarto só, pelo nome e pelo texto dos anúncios: "com 1 quarto", "quarto e sala",
 * loft, estúdio. Nenhuma fonte traz o número de quartos como dado, então vale o que o anúncio escreve,
 * e qualquer sinal de mais de um quarto desfaz o sinal. Anúncio de um quarto de uma hospedagem maior
 * (`room`) ou de uma casa entre várias (`unit`) também desfaz. Serve para o texto não dizer "há quartos com ar-condicionado" de um chalé
 * de um quarto (guia: "Com um quarto só… diga desse quarto").
 *
 * Os padrões valem para o texto sem acento e em minúsculas (`normalize`).
 */
const SINGLE: RegExp[] = [
  /\b(com|tem|possui|dispoe de|de) (1|01|um|uma) (unico )?(quarto|suite)\b/,
  /\b(quarto|suite) unic[oa]\b/,
  // "Casinha tipo quarto e sala", mas não "cortinas no quarto e sala".
  /(?<!\b(no|na|do|da|ao|o|a|os|as) )\bquarto e sala\b/,
  /\b(loft|estudio|studio|kitnet|kitinete|quitinete)\b/,
];

const COUNT = "(2|3|4|5|6|7|8|9|10|02|03|04|05|06|07|08|09|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)";
const MULTIPLE: RegExp[] = [
  new RegExp(`\\b${COUNT} (quartos|suites|dormitorios|lofts|estudios|chales)\\b`),
  /\b(lofts|estudios|studios)\b/,
  /\b(os|nossos|todos os|cada um dos|demais|outros|dos) (quartos|suites)\b/,
  /\b(outro|segundo|terceiro) quarto\b/,
  /\b(outra|segunda|terceira) suite\b/,
];

export function singleRoom(input: Pick<DescribeInput, "name" | "listings">): boolean {
  if (input.listings.some((l) => l.room || l.unit)) return false;
  const texts = [input.name, ...input.listings.map((l) => l.text ?? "")].map(normalize);
  if (texts.some((t) => MULTIPLE.some((re) => re.test(t)))) return false;
  // "01 quarto de casal…, um quarto duplo…": dois quartos contados um a um.
  if (texts.some((t) => (t.match(/\b(1|01|um|uma) (quarto|suite)\b/g) ?? []).length > 1)) return false;
  return texts.some((t) => SINGLE.some((re) => re.test(t)));
}
