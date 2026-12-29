/**
 * Teto de leitura do banco por página (docs/arquitetura.md §3.3). Faz o build e abre o site por um proxy
 * que conta os bytes que saem do Postgres, e reprova a página que passa do teto depois de o catálogo já
 * estar na memória. Os pedidos vão marcados como revalidação, que é quando o Next ignora o cache dele.
 *
 *   Precisa do demo no banco, carregado com DEMO_VOLUME=1, e das fotos geradas (`pnpm --filter web photos`).
 *   O passo a passo está no job `db-reads` do ci.yml.
 *   DATABASE_URL=… node apps/web/scripts/check-db-reads.mjs
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";

const MB = 1e6;
/** Uma ficha lê cerca de 0,1 MB; o catálogo carregado aqui passa de 1 MB. */
const PAGE_LIMIT_MB = 0.3;
/** O build lê o catálogo uma vez por processo e destino. */
const BUILD_LIMIT_MB = 10;
const MIN_CATALOG_MB = 1;
const PORT = 3999;

const web = new URL("..", import.meta.url);
const target = new URL(process.env.DATABASE_URL);

let bytes = 0;
const proxy = net.createServer((client) => {
  const db = net.connect(Number(target.port || 5432), target.hostname);
  db.on("data", (chunk) => (bytes += chunk.length));
  client.pipe(db).pipe(client);
  for (const s of [client, db]) s.on("error", () => (client.destroy(), db.destroy()));
});
await new Promise((ok) => proxy.listen(0, "127.0.0.1", ok));

const throughProxy = new URL(target);
throughProxy.hostname = "127.0.0.1";
throughProxy.port = String(proxy.address().port);
const next = (...args) =>
  spawn(process.execPath, ["node_modules/next/dist/bin/next", ...args], {
    cwd: web,
    stdio: "inherit",
    env: { ...process.env, CATALOG_SOURCE: "db", QE_ENV: "development", DATABASE_URL: throughProxy.href },
  });

const failures = [];
function report(label, read, limit) {
  const over = read > limit;
  console.log(`${over ? "ACIMA DO TETO" : "ok"}  ${label}: ${read.toFixed(3)} MB (teto ${limit} MB)`);
  if (over) failures.push(label);
}

const buildCode = await new Promise((ok) => next("build").on("exit", ok));
if (buildCode !== 0) process.exit(1);
report("build", bytes / MB, BUILD_LIMIT_MB);

const { previewModeId } = JSON.parse(readFileSync(new URL(".next/prerender-manifest.json", web), "utf8")).preview;
const server = next("start", "-p", String(PORT));

/** MB que saíram do banco para responder um pedido. */
function read({ path, revalidate }) {
  const before = bytes;
  const headers = { host: `tiradentes.localhost:${PORT}`, ...(revalidate && { "x-prerender-revalidate": previewModeId }) };
  return new Promise((ok, fail) => {
    http
      .get({ port: PORT, path, headers }, (res) => {
        res.resume();
        res.on("end", () => (res.statusCode === 200 ? ok((bytes - before) / MB) : fail(new Error(`${path}: resposta ${res.statusCode}`))));
      })
      .on("error", fail);
  });
}

/** Página refeita: o pedido de revalidação não passa pelo proxy do site e usa o caminho interno. */
const rebuilt = (path) => ({ path: `/tiradentes${path}`, revalidate: true });
const pages = (n) => [
  ["ficha", rebuilt(`/hospedagem/gerada-tiradentes-${n}`)],
  ["filtro", { path: `/hospedagens?f=piscina&ate=${n * 5}` }],
  ["quiz", rebuilt("/quiz/casal-2-sexta")],
  ["home", rebuilt("")],
  ["lista", rebuilt("/hospedagens")],
];

try {
  for (let i = 0; ; i++) {
    const up = await read({ path: "/robots.txt" }).then(() => true, () => false);
    if (up) break;
    if (i === 60) throw new Error("o site não abriu em 60 s");
    await new Promise((r) => setTimeout(r, 1000));
  }
  let first = 0;
  for (const [, page] of pages(1)) first += await read(page);
  console.log(`primeira volta, com a memória vazia: ${first.toFixed(1)} MB`);
  if (first < MIN_CATALOG_MB) throw new Error(`catálogo de teste pequeno demais para medir (${first.toFixed(2)} MB): carregue o demo com DEMO_VOLUME=1`);
  for (const [label, page] of pages(2)) report(label, await read(page), PAGE_LIMIT_MB);
} catch (e) {
  console.error(e);
  failures.push("erro");
} finally {
  server.kill();
}

if (failures.length) console.error(`\nLeitura acima do teto: ${failures.join(", ")}. A página lê o catálogo fora do DbCatalogReader?`);
process.exit(failures.length ? 1 : 0);
