/**
 * Regras das fotos (ADR-0009), usadas pelo `media.ingest` e pela montagem da versão publicada.
 */

/** Teto de fotos aprovadas por hospedagem, somando as fontes (ADR-0039). */
export const MAX_PHOTOS_PER_PROPERTY = 30;

/** Até quantos bits de diferença duas fotos contam como a mesma (recompressão, outro tamanho). */
export const NEAR_DUPLICATE_BITS = 4;

/** Bits ligados em cada dígito hexadecimal (0–f). */
const NIBBLE_BITS = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/**
 * Bits diferentes entre dois dHash de 64 bits (hexadecimal). Dígito a dígito, sem BigInt: o pacote
 * também roda no site, compilado para um alvo anterior ao ES2020.
 */
export function hammingDistance(a: string, b: string): number {
  const len = Math.max(a.length, b.length);
  const x = a.padStart(len, "0");
  const y = b.padStart(len, "0");
  let n = 0;
  for (let i = 0; i < len; i++) {
    const d = parseInt(x[i]!, 16) ^ parseInt(y[i]!, 16);
    if (Number.isNaN(d)) throw new Error(`dHash inválido: ${a} / ${b}`);
    n += NIBBLE_BITS[d]!;
  }
  return n;
}

/** Mesma foto recomprimida ou em outro tamanho (dHash a até `NEAR_DUPLICATE_BITS`). */
export function isNearDuplicate(a: string, b: string): boolean {
  return hammingDistance(a, b) <= NEAR_DUPLICATE_BITS;
}
