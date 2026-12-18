import path from "node:path";
import type { NextConfig } from "next";

const repoRoot = path.resolve(__dirname, "../..");

/* Travas de produção (ADR-0026): dados fictícios nunca vão ao ar. */
if (process.env.QE_ENV === "production" && (process.env.CATALOG_SOURCE ?? "json") === "json") {
  throw new Error("Build de produção recusado: CATALOG_SOURCE=json (dados fictícios). Use CATALOG_SOURCE=db.");
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Pacotes do monorepo exportam TypeScript direto.
  transpilePackages: ["@qe/catalog", "@qe/content", "@qe/domain", "@qe/sites"],
  // Conteúdo (MDX/YAML/JSON) fica na raiz do repo e é lido com fs: precisa entrar no bundle das funções.
  outputFileTracingRoot: repoRoot,
  outputFileTracingIncludes: {
    // pnpm-workspace.yaml marca a raiz para repoRoot() em runtime.
    "/**": ["../../content/**/*", "../../data/**/*", "../../pnpm-workspace.yaml"],
  },
  cacheLife: {
    // Teto de 24 h para páginas de catálogo; correções chegam antes via revalidateTag (ADR-0021).
    catalog: { stale: 300, revalidate: 86_400, expire: 604_800 },
  },
  images: {
    // Fotos do demo são SVG locais; fotos reais virão do R2 (ADR-0009).
    dangerouslyAllowSVG: true,
    contentDispositionType: "attachment",
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },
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
