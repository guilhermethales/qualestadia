/**
 * Depois do `next build`: falha se alguma página gerada usar o otimizador da Vercel (`/_next/image`) ou
 * apontar para uma foto sem as versões (ADR-0051). As fichas, geradas no primeiro acesso, ficam com a
 * trava do loader (`lib/images.ts`), que recusa foto sem versão e nunca gera `/_next/image`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const pages = path.join(web, ".next");
// Na Vercel, o fim do `next build` tira as páginas de `server/app` e as põe no pacote de saída: procura em todo o `.next`.
const files = readdirSync(pages, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".html") && !/^(cache|dev)\//.test(f));
const problems = new Set<string>();
const seen = new Map<string, boolean>();
for (const f of files) {
  const html = readFileSync(path.join(pages, f), "utf8");
  if (html.includes("/_next/image")) problems.add(`${f}: usa o otimizador (/_next/image)`);
  // Os dados do React no fim do HTML levam o `src` antes do loader; aqui só interessa o que o navegador pede.
  for (const tag of html.match(/<(?:img|link|meta)\b[^>]*>|<script type="application\/ld\+json">[^]*?<\/script>/g) ?? [])
    for (const [address, file, version] of tag.matchAll(/\/fotos\/([\w./-]+)(\?v=\w+)?/g)) {
      let ok = seen.get(address);
      if (ok === undefined) seen.set(address, (ok = Boolean(version) && existsSync(path.join(web, "public/fotos", file!))));
      if (!ok) problems.add(`${f}: ${address} não é uma versão gerada (use photoSrc ou sharedPhoto, em lib/photos.ts)`);
    }
}
if (!files.length || !seen.size) problems.add(`nenhuma foto encontrada em ${files.length} página(s) de .next: a conferência não viu nada`);
if (problems.size) {
  console.error(`Fotos: ${problems.size} problema(s)\n${[...problems].slice(0, 20).join("\n")}`);
  process.exit(1);
}
console.log(`Fotos: ${files.length} páginas conferidas, ${seen.size} endereços, nenhuma no otimizador`);
