import path from "node:path";
import type { NextConfig } from "next";
import { LARGEST_WIDTH, PHOTO_WIDTHS } from "./lib/images";

const repoRoot = path.resolve(__dirname, "../..");

/*
 * Travas de ambiente (ADR-0025, ADR-0026). Mesma regra de resolveQeEnv (@qe/sites), repetida aqui
 * porque o next.config não importa TypeScript dos pacotes do workspace.
 * - QE_ENV inválido, ou ausente num deploy da Vercel → build recusado.
 * - Enquanto não há produção, o deploy de produção da Vercel (a `main`) roda com QE_ENV=staging:
 *   é o staging, com senha e noindex (ADR-0025).
 * - Produção exige CATALOG_SOURCE=db explícito: dados fictícios nunca vão ao ar.
 */
const QE_ENV = process.env.QE_ENV || undefined;
if (QE_ENV !== undefined && !["production", "staging", "development"].includes(QE_ENV)) {
  throw new Error(`Build recusado: QE_ENV inválido ("${QE_ENV}"). Use production, staging ou development.`);
}
if (QE_ENV === undefined && process.env.VERCEL) {
  throw new Error("Build recusado: QE_ENV é obrigatório nos deploys da Vercel (production ou staging).");
}
if (QE_ENV === "production" && process.env.CATALOG_SOURCE !== "db") {
  throw new Error("Build de produção recusado: CATALOG_SOURCE precisa ser db (dados fictícios não vão ao ar).");
}

/*
 * Build enxuto (ADR-0005, ADR-0026). As funções levam só o que o site lê em runtime:
 * MDX, catálogo de atributos e configuração dos destinos. Dados fictícios só entram quando
 * o catálogo é o JSON demo; curadoria, evidências e o resto de data/ nunca entram.
 */
const usesDemoCatalog = (process.env.CATALOG_SOURCE ?? "json") === "json";
const runtimeFiles = [
  "../../content/**/*.mdx",
  "../../data/atributos.yaml",
  // Nota do guia: lida junto com o destino.yaml.
  "../../data/nota.yaml",
  "../../data/destinos/**/destino.yaml",
  "../../data/destinos/**/quiz.yaml",
  // Regiões e lugares do guia que abre só com conteúdo (sem versão publicada).
  "../../data/destinos/**/geografia.yaml",
  // Contorno da região no mapa da ficha com localização aproximada.
  "../../data/destinos/**/regioes.geojson",
  // Versão de cada foto editorial, para o endereço dela.
  "./photos/versions.json",
  // pnpm-workspace.yaml marca a raiz para repoRoot() em runtime.
  "../../pnpm-workspace.yaml",
  ...(usesDemoCatalog ? ["../../data/demo/*.json"] : []),
];
const neverShip = [
  "../../data/curadoria/**/*",
  "../../data/**/AGENTS.md",
  "../../docs/**/*",
  // Os originais das fotos e o redimensionador (só o build usa).
  "./photos/**/*.jpg",
  "./photos/**/*.webp",
  "../../node_modules/.pnpm/sharp@*/**/*",
  "../../node_modules/.pnpm/@img+*/**/*",
  ...(usesDemoCatalog ? [] : ["../../data/demo/**/*"]),
];

const nextConfig: NextConfig = {
  // Os roteiros mudaram para dentro de "O que fazer": o endereço antigo já estava indexado.
  redirects: async () => [
    { source: "/roteiros", destination: "/o-que-fazer/roteiros", statusCode: 301 },
    { source: "/roteiros/:slug", destination: "/o-que-fazer/roteiros/:slug", statusCode: 301 },
    // As fotos já saíram em JPG neste endereço: buscadores e links compartilhados ainda o usam.
    { source: "/fotos/:folder/:photo.jpg", destination: `/fotos/:folder/:photo-${LARGEST_WIDTH}.webp`, statusCode: 301 },
  ],
  // Com a versão no endereço (`?v=`), a foto nunca muda: fica guardada no navegador por um ano.
  headers: async () => [
    { source: "/fotos/:path*", has: [{ type: "query", key: "v" }], headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
  ],
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // A máquina de build da Vercel tem 2 núcleos e 8 GB. Cada worker devolve as páginas do seu lote, com
    // o cache das leituras de cada uma, numa só mensagem IPC, que não pode passar do limite de string do
    // Node (RangeError: Invalid string length). Por isso nenhuma página comum guarda o catálogo inteiro
    // (menu, "Onde ficar") e as fichas saem sob demanda. 2 workers usam os 2 núcleos; 4 estouram a memória.
    cpus: 2,
  },
  // Só no `next dev`: abrir pelo IP da rede local ou por túnel do ngrok (teste no celular).
  // Sem isso, o Next bloqueia os scripts. Pelo túnel, use SITE_PASSWORD no .env.local.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "*.ngrok-free.app", "*.ngrok-free.dev", "*.ngrok.app"],
  // Pacotes do monorepo exportam TypeScript direto.
  transpilePackages: ["@qe/catalog", "@qe/content", "@qe/db", "@qe/domain", "@qe/sites"],
  // Conteúdo fica na raiz do repo e é lido com fs: precisa entrar no bundle das funções.
  outputFileTracingRoot: repoRoot,
  outputFileTracingIncludes: { "/**": runtimeFiles },
  // Exclusão explícita também cobre o que o rastreamento automático pegar por caminho dinâmico.
  outputFileTracingExcludes: { "/**": neverShip },
  cacheLife: {
    // Teto de 24 h para páginas de catálogo; correções chegam antes via revalidateTag (ADR-0021).
    catalog: { stale: 300, revalidate: 86_400, expire: 604_800 },
  },
  // Sem o otimizador da Vercel (ADR-0051): com loader próprio, nenhuma página usa `/_next/image`. As fotos
  // editoriais têm versões prontas nestas larguras; as do R2 vão direto do domínio de mídia (ADR-0031).
  // `localPatterns` vazio: quem chamar o otimizador à mão recebe erro, sem gastar a cota.
  images: { loader: "custom", loaderFile: "./lib/images.ts", imageSizes: [PHOTO_WIDTHS[0]], deviceSizes: PHOTO_WIDTHS.slice(1), localPatterns: [] },
  turbopack: {
    root: repoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
