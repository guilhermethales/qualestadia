/**
 * Constantes e ordens do cartão das listas, usadas no servidor e no navegador (só tipos de fora).
 *
 * O HTML da lista leva os primeiros `CARDS_STEP` cartões com até 3 fotos e os outros só com a capa: os
 * endereços das fotos quase não comprimem. As outras fotos vêm de `CARD_PHOTOS_PATH` (estático, com
 * cache) quando a lista mostra mais ou muda de ordem.
 */
export const CARDS_STEP = 24;
export const CARD_PHOTOS_PATH = "/fotos-dos-cartoes.json";

import type { CardData, CardRating } from "./listing";

export const ratingOf = (c: CardData, channel: CardRating["channel"]) => c.ratings?.find((r) => r.channel === channel);

/**
 * Ordem escolhida pelo visitante: pela nota de um canal só (ADR-0017: nunca somada com a do outro),
 * maior primeiro; desempate pelo número de avaliações; sem nota nesse canal, no fim, na ordem recebida
 * (a do guia).
 */
export function byRating(cards: CardData[], channel: CardRating["channel"]): CardData[] {
  const rated = cards.filter((c) => ratingOf(c, channel));
  rated.sort((a, b) => ratingOf(b, channel)!.score - ratingOf(a, channel)!.score || ratingOf(b, channel)!.reviews - ratingOf(a, channel)!.reviews);
  return [...rated, ...cards.filter((c) => !ratingOf(c, channel))];
}

/** Fotos depois da capa, por slug, sem o endereço comum (`base`). */
export interface CardPhotos {
  base: string;
  photos: Record<string, string[]>;
}
