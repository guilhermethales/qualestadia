/**
 * Gera as versões das fotos editoriais (ADR-0051): `photos/<pasta>/<foto>.jpg` → `public/fotos/<pasta>/<foto>-<largura>.webp`
 * e `photos/versions.json`. Roda antes do `next build` e do `next dev`. O que não mudou vem de `.next/cache/photos`,
 * que a Vercel e a Action de promoção guardam entre um build e outro.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { PHOTO_WIDTHS, photoVersionPath } from "../lib/images.ts";

const web = fileURLToPath(new URL("..", import.meta.url));
const SOURCE = path.join(web, "photos");
const PUBLIC = path.join(web, "public");
const CACHE = path.join(web, ".next/cache/photos");

/** Na maior largura, que só telas densas ou grandes pedem, a compressão extra não aparece. */
const quality = (width: number) => (width > 640 ? 65 : 75);
/** Entra na versão: mudar larguras ou qualidade troca o endereço de todas as fotos. */
const RECIPE = JSON.stringify(PHOTO_WIDTHS.map((w) => [w, quality(w)]));

const filesIn = (dir: string) =>
  existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== ".DS_Store").map((f) => path.relative(dir, path.join(f.parentPath, f.name))) : [];

interface Photo { file: string; source: string; version: string }

/** Lê os originais e grava `versions.json`. Rápido: é tudo de que os testes precisam. */
export function writeVersions(): Photo[] {
  const photos = filesIn(SOURCE).filter((f) => !f.startsWith("versions.json")).sort().map((f): Photo => {
    if (!/^[a-z0-9-]+\/[a-z0-9-]+\.(jpg|webp)$/.test(f)) throw new Error(`apps/web/photos/${f}: use <pasta>/<nome>.jpg ou .webp, em minúsculas e com hífen.`);
    const source = path.join(SOURCE, f);
    return { file: `/fotos/${f}`, source, version: createHash("sha256").update(RECIPE).update(readFileSync(source)).digest("hex").slice(0, 10) };
  });
  const target = path.join(SOURCE, "versions.json");
  // Troca de uma vez: o `dev` e os testes podem estar lendo.
  const temporary = `${target}.${process.pid}`;
  writeFileSync(temporary, JSON.stringify(Object.fromEntries(photos.map((p) => [p.file, p.version])), null, 1));
  renameSync(temporary, target);
  return photos;
}

async function generate() {
  const start = Date.now();
  const jobs = writeVersions().flatMap((p) => PHOTO_WIDTHS.map((width) => ({ ...p, width, target: photoVersionPath(p.file, width), cached: path.join(CACHE, `${p.version}-${width}.webp`) })));
  const targets = new Set(jobs.map((j) => path.join(PUBLIC, j.target)));
  if (targets.size !== jobs.length) throw new Error("Duas fotos da mesma pasta com o mesmo nome (.jpg e .webp).");

  // `public/fotos` só tem versões geradas: foto de verdade ali é engano de quem adicionou, e não se apaga.
  const present = filesIn(path.join(PUBLIC, "fotos")).map((f) => path.join(PUBLIC, "fotos", f));
  const misplaced = present.filter((f) => !/-\d+\.webp$/.test(f));
  if (misplaced.length) throw new Error(`Foto no lugar errado: mova para apps/web/photos/<pasta>/.\n${misplaced.map((f) => path.relative(web, f)).join("\n")}`);
  for (const f of present) if (!targets.has(f)) rmSync(f);

  mkdirSync(CACHE, { recursive: true });
  for (const dir of new Set([...targets].map((t) => path.dirname(t)))) mkdirSync(dir, { recursive: true });
  const missing = jobs.filter((j) => !existsSync(j.cached));
  sharp.concurrency(1);
  const queue = missing.values();
  await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    for (const { source, width, cached } of queue) {
      const temporary = `${cached}.${process.pid}`;
      await sharp(source).autoOrient().resize({ width, withoutEnlargement: true }).webp({ quality: quality(width) }).toFile(temporary);
      renameSync(temporary, cached);
    }
  }));
  for (const j of jobs) copyFileSync(j.cached, path.join(PUBLIC, j.target));
  const used = new Set(jobs.map((j) => path.basename(j.cached)));
  for (const f of filesIn(CACHE)) if (!used.has(f)) rmSync(path.join(CACHE, f));
  console.log(`Fotos: ${jobs.length} versões (${missing.length} geradas agora) em ${((Date.now() - start) / 1000).toFixed(1)} s`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await generate();
