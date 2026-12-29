import { existsSync } from "node:fs";
import { getImageProps } from "next/image";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import photoLoader, { PHOTO_WIDTHS, servedAsIs } from "./images";
import { staleVersions } from "../scripts/photos.mts";
import { photoSrc, sharedPhoto } from "./photos";

const file = "/fotos/tiradentes/capela-de-sao-francisco-de-paula.jpg";

describe("fotos editoriais sem o otimizador (ADR-0051)", () => {
  it("o next/image usa o loader próprio: sem ele, as fotos voltariam para /_next/image e para a cota", () => {
    expect(nextConfig.images).toMatchObject({ loader: "custom", loaderFile: "./lib/images.ts" });
    expect(existsSync(new URL("./images.ts", import.meta.url))).toBe(true);
    // O loader só responde pelas larguras que o scripts/photos.mts gera.
    expect([...(nextConfig.images!.imageSizes ?? []), ...(nextConfig.images!.deviceSizes ?? [])]).toEqual([...PHOTO_WIDTHS]);
  });

  it("cada largura vira o arquivo gerado, com a versão da foto no endereço", () => {
    const src = photoSrc(file);
    expect(src).toMatch(/\.jpg\?v=[0-9a-f]{10}$/);
    const { props } = getImageProps({ src, alt: "", fill: true, sizes: "100vw", loader: photoLoader });
    expect(props.srcSet).not.toContain("/_next/image");
    expect(photoLoader({ src, width: 640 })).toBe(src.replace(".jpg?", "-640.webp?"));
  });

  it("foto sem versão é erro, e não uma imagem quebrada", () => {
    expect(() => photoSrc("/fotos/tiradentes/nao-existe.jpg")).toThrow(/sem versões/);
    expect(() => photoLoader({ src: file, width: 640 })).toThrow(/photoSrc/);
  });

  it("o gerador só apaga o que ele mesmo gerou: original no lugar errado é erro, seja qual for o nome", () => {
    const [now, old, mine] = ["praia-640.webp", "antiga-640.webp", "praia-2.webp"] as const;
    expect(staleVersions([now, old], new Set([now]), new Set([now, old]))).toEqual([old]);
    expect(() => staleVersions([now, old, mine], new Set([now]), new Set([now, old]))).toThrow(/praia-2\.webp/);
  });

  it("foto do R2 e ilustração fictícia vão direto, no endereço delas", () => {
    for (const src of ["https://midia.qualestadia.com.br/media/a.jpg", "/demo/quarto.svg"]) {
      expect(servedAsIs(src)).toBe(true);
      expect(photoLoader({ src, width: 640 })).toBe(src);
    }
    expect(servedAsIs(photoSrc(file))).toBe(false);
  });

  it("compartilhamento usa a maior versão, sem aumentar foto pequena", () => {
    expect(sharedPhoto({ arquivo: file, largura: 1400, altura: 1050 })).toMatchObject({ width: 1280, height: 960 });
    expect(sharedPhoto({ arquivo: file, largura: 900, altura: 1600 })).toMatchObject({ width: 900, height: 1600 });
  });
});
