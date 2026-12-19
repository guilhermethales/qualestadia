import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // O site lê só o publicado (ADR-0005). Rascunhos e diagnóstico ficam fora do web.
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@qe/catalog/diagnostics",
              message: "O web lê só o publicado (ADR-0005). Diagnóstico é para o validador e ferramentas internas.",
            },
          ],
          patterns: [{ group: ["@qe/catalog/src/*"], message: "Use apenas o ponto de entrada público de @qe/catalog." }],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
