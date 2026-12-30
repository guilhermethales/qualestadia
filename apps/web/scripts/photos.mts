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
/** Tudo o que este script já pôs em `public/fotos`: só isso ele pode apagar. */
const GENERATED = path.join(CACHE, "generated.json");

/** Na maior largura, que só telas densas ou grandes pedem, a compressão extra não aparece. */
const quality = (width: number) => (width > 640 ? 65 : 75);
/** Entra na versão: mudar larguras ou qualidade troca o endereço de todas as fotos. */
const RECIPE = JSON.stringify(PHOTO_WIDTHS.map((w) => [w, quality(w)]));

const filesIn = (dir: string) =>
  existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== ".DS_Store").map((f) => path.relative(dir, path.join(f.parentPath, f.name)).split(path.sep).join("/")) : [];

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

/** Versões antigas a apagar. Arquivo que este script nunca gerou é original no lugar errado: para, sem apagar nada. */
export function staleVersions(present: string[], targets: Set<string>, generated: Set<string>): string[] {
  const extra = present.filter((f) => !targets.has(f));
  const misplaced = extra.filter((f) => !generated.has(f));
  if (misplaced.length) throw new Error(`Arquivo que não foi gerado aqui. Se for foto, mova para apps/web/photos/<pasta>/; se for versão antiga, apague.\n${misplaced.map((f) => path.relative(web, f)).join("\n")}`);
  return extra;
}

async function generate() {
  const start = Date.now();
  const jobs = writeVersions().flatMap((p) => PHOTO_WIDTHS.map((width) => ({ ...p, width, target: photoVersionPath(p.file, width), cached: path.join(CACHE, `${p.version}-${width}.webp`) })));
  const targets = new Set(jobs.map((j) => path.join(PUBLIC, j.target)));
  if (targets.size !== jobs.length) throw new Error("Duas fotos da mesma pasta com o mesmo nome (.jpg e .webp).");

  // `public/fotos` só tem versões geradas: foto de verdade ali é engano de quem adicionou, e não se apaga.
  const present = filesIn(path.join(PUBLIC, "fotos")).map((f) => path.join(PUBLIC, "fotos", f));
  const generated = new Set(existsSync(GENERATED) ? (JSON.parse(readFileSync(GENERATED, "utf8")) as string[]) : []);
  for (const f of staleVersions(present, targets, generated)) rmSync(f);

  mkdirSync(CACHE, { recursive: true });
  writeFileSync(GENERATED, JSON.stringify([...new Set([...generated, ...targets])]));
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
  for (const f of filesIn(CACHE)) if (!used.has(f) && f !== path.basename(GENERATED)) rmSync(path.join(CACHE, f));
  console.log(`Fotos: ${jobs.length} versões (${missing.length} geradas agora) em ${((Date.now() - start) / 1000).toFixed(1)} s`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await generate();
