/**
 * Fotos editoriais (ADR-0051). Os originais ficam em `apps/web/photos/<pasta>/` e não vão ao ar; antes de
 * cada build, `scripts/photos.mts` gera as versões em WebP em `public/fotos/`, nestas larguras. O navegador
 * escolhe a largura pela tela, e nada passa pelo otimizador da Vercel.
 *
 * Este arquivo é o `loaderFile` do `next/image` (next.config.ts) e vai também para o navegador: sem `fs`.
 */
export const PHOTO_WIDTHS = [384, 640, 1280] as const;
/** A maior versão, usada também no cartão de compartilhamento e nos dados estruturados. */
export const LARGEST_WIDTH = PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1]!;

/** `/fotos/paraty/cais.jpg` → `/fotos/paraty/cais-640.webp`. */
export const photoVersionPath = (file: string, width: number) => file.replace(/\.\w+$/, `-${width}.webp`);

/** Endereço que o `next/image` usa em cada largura. `src` vem de `photoSrc` (`lib/photos.ts`). */
export default function photoLoader({ src, width }: { src: string; width: number }): string {
  if (servedAsIs(src)) return src;
  const [file, version] = src.split("?v=");
  if (!file || !version) throw new Error(`Foto sem versão: "${src}". Use photoSrc() (lib/photos.ts) no src do <Image>.`);
  return `${photoVersionPath(file, width)}?v=${version}`;
}

/** Fotos do R2 (ADR-0031) e as ilustrações dos dados fictícios têm um tamanho só: `unoptimized` no `<Image>`. */
export function servedAsIs(src: string): boolean {
  return !src.startsWith("/fotos/");
}
