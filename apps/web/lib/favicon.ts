import type { Site } from "@qe/sites";

/** Endereço público → arquivo da rota interna `/[site]/favicon/[file]` (ver `INTERNAL_PATHS` no proxy). */
export const FAVICON_FILES = ["favicon.ico", "favicon.svg", "apple-touch-icon.png"] as const;
export type FaviconFile = (typeof FAVICON_FILES)[number];

/** Tamanhos dentro do `.ico`: 16 e 32 para a aba, 48 para a busca do Google. */
export const ICO_SIZES = [16, 32, 48];

/** Mesmo símbolo em toda a rede; muda só a cor, que vem do tema: portal = `accent`, guias = `brand`. */
export function faviconColor(site: Site): string {
  return site.kind === "portal" ? site.theme.accent : site.theme.brand;
}

/** Casa dentro de um pino de mapa. `rounded: false` para o iOS, que arredonda o ícone sozinho. */
export function faviconSvg(site: Site, { size = 48, rounded = true } = {}): string {
  const color = faviconColor(site);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48">`,
    `<rect width="48" height="48" rx="${rounded ? 11 : 0}" fill="${color}"/>`,
    `<path d="M24 43 12.6 30.3a15 15 0 1 1 22.8 0Z" fill="#fff" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>`,
    `<path d="M24 11.5 33.5 20H31v8.5H17V20h-2.5Z" fill="${color}" stroke="${color}" stroke-width="1" stroke-linejoin="round"/>`,
    `</svg>`,
  ].join("");
}

/** Junta PNGs num `.ico` (cabeçalho de 6 bytes, 16 bytes por imagem e os PNGs em seguida). */
export function buildIco(images: { size: number; png: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const headerSize = 6 + 16 * images.length;
  const out = new Uint8Array(headerSize + images.reduce((sum, i) => sum + i.png.length, 0));
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, images.length, true);
  let offset = headerSize;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i;
    out[entry] = size;
    out[entry + 1] = size;
    view.setUint16(entry + 4, 1, true);
    view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, png.length, true);
    view.setUint32(entry + 12, offset, true);
    out.set(png, offset);
    offset += png.length;
  });
  return out;
}
