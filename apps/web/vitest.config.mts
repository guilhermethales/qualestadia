import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Mesmo atalho do tsconfig (`@/…` = raiz do app) para os testes de rotas e do proxy.
export default defineConfig({
  // As páginas testadas pedem a versão de cada foto (lib/photos.ts).
  test: { globalSetup: "./test/photo-versions.ts" },
  resolve: { alias: [{ find: /^@\//, replacement: fileURLToPath(new URL("./", import.meta.url)) }] },
});
