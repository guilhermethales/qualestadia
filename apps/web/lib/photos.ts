import { readFileSync } from "node:fs";
import path from "node:path";
import { repoRoot } from "@qe/content";
import { LARGEST_WIDTH, photoVersionPath } from "./images";

/** Gravado por `scripts/photos.mts` antes do build, do `dev` e dos testes: arquivo → versão (muda quando a foto muda). */
let versions: Record<string, string> | undefined;

function versionOf(file: string): string {
  versions ??= JSON.parse(readFileSync(path.join(repoRoot(), "apps/web/photos/versions.json"), "utf8")) as Record<string, string>;
  const version = versions[file];
  if (!version) throw new Error(`Foto sem versões geradas: ${file}. O original fica em apps/web/photos/; depois, rode pnpm --filter web photos.`);
  return version;
}

/** `src` do `<Image>` de uma foto editorial: o loader (`lib/images.ts`) troca pela largura certa. */
export const photoSrc = (file: string) => `${file}?v=${versionOf(file)}`;

/** Foto num endereço só (cartão de compartilhamento e schema.org): a maior versão, com o tamanho dela. */
export function sharedPhoto(photo: { arquivo: string; largura: number; altura: number }) {
  const scale = Math.min(1, LARGEST_WIDTH / photo.largura);
  return { url: photoUrl(photo.arquivo), width: Math.round(photo.largura * scale), height: Math.round(photo.altura * scale) };
}

export const photoUrl = (file: string) => `${photoVersionPath(file, LARGEST_WIDTH)}?v=${versionOf(file)}`;
