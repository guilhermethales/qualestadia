import { createHash } from "node:crypto";
import sharp, { type Metadata } from "sharp";

/**
 * Conferência de uma imagem baixada: formato, dimensões e os dois hashes da deduplicação.
 * - `contentHash` (sha256 do arquivo): o mesmo arquivo nunca entra duas vezes na hospedagem.
 * - `perceptualHash` (dHash de 64 bits): a mesma foto recomprimida ou redimensionada por outra fonte
 *   fica a poucos bits de distância.
 */

const FORMATS = { jpeg: { ext: "jpg", mime: "image/jpeg" }, png: { ext: "png", mime: "image/png" }, webp: { ext: "webp", mime: "image/webp" }, avif: { ext: "avif", mime: "image/avif" } } as const;

/** Lado maior e menor mínimos para uma foto ir ao site (a ficha mostra até ~1200 px de largura). */
export const MIN_LONG_SIDE = 640;
export const MIN_SHORT_SIDE = 400;
export const MAX_BYTES = 20 * 1024 * 1024;

export interface ImageInfo {
  ext: string;
  mime: string;
  width: number;
  height: number;
  contentHash: string;
  perceptualHash: string;
}

export type ImageCheck = { ok: true; info: ImageInfo } | { ok: false; reason: "not_an_image" | "unsupported_format" | "corrupt" | "too_small" | "too_large"; detail?: string };

export async function inspectImage(bytes: Uint8Array): Promise<ImageCheck> {
  if (bytes.byteLength > MAX_BYTES) return { ok: false, reason: "too_large", detail: `${bytes.byteLength} bytes` };
  let meta: Metadata;
  try {
    meta = await sharp(bytes).metadata();
  } catch (e) {
    return { ok: false, reason: "not_an_image", detail: (e as Error).message };
  }
  // O sharp chama AVIF de "heif" (compressão av1); HEIC (hevc) fica de fora: navegador não abre.
  const name = meta.format === "heif" && meta.compression === "av1" ? "avif" : meta.format;
  const format = FORMATS[name as keyof typeof FORMATS];
  if (!format) return { ok: false, reason: "unsupported_format", detail: meta.format };
  // Foto girada pelo EXIF: largura e altura de exibição.
  const rotated = (meta.orientation ?? 1) >= 5;
  const width = rotated ? meta.height : meta.width;
  const height = rotated ? meta.width : meta.height;
  if (!width || !height) return { ok: false, reason: "not_an_image", detail: "no dimensions" };
  if (Math.max(width, height) < MIN_LONG_SIDE || Math.min(width, height) < MIN_SHORT_SIDE)
    return { ok: false, reason: "too_small", detail: `${width}x${height}` };
  // Os metadados vêm do cabeçalho; o arquivo truncado ou corrompido só falha ao decodificar.
  let perceptualHash: string;
  try {
    perceptualHash = await dHash(bytes);
  } catch (e) {
    return { ok: false, reason: "corrupt", detail: (e as Error).message };
  }
  return {
    ok: true,
    info: { ...format, width, height, contentHash: createHash("sha256").update(bytes).digest("hex"), perceptualHash },
  };
}

/**
 * dHash em grade 9×8, em tons de cinza: cada bit diz se a célula é mais clara que a vizinha da
 * direita. A célula é a média de um bloco de 16×16 (reduzir direto para 9×8 oscila com o tamanho e a
 * compressão do original; a média por bloco deixa a mesma foto a 0–1 bit).
 */
export async function dHash(bytes: Uint8Array): Promise<string> {
  const B = 16;
  const W = 9 * B;
  const px = await sharp(bytes).rotate().grayscale().resize(W, 8 * B, { fit: "fill", kernel: "cubic" }).raw().toBuffer();
  const cell = (cx: number, cy: number) => {
    let s = 0;
    for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) s += px[(cy * B + y) * W + cx * B + x]!;
    return s;
  };
  let bits = 0n;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) bits = (bits << 1n) | (cell(x, y) > cell(x + 1, y) ? 1n : 0n);
  return bits.toString(16).padStart(16, "0");
}

/** Bits diferentes entre dois dHash. */
export function hammingDistance(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/** Até quantos bits de diferença duas fotos contam como a mesma (recompressão, outro tamanho). */
export const NEAR_DUPLICATE_BITS = 4;
