import type { Property } from "@qe/domain";
import { loadDemoProperties } from "./demo";
import { catalogSource } from "./index";

/**
 * Leitura de diagnóstico: inclui rascunhos e itens reprovados no portão.
 * Só para o validador (`pnpm validate`) e ferramentas internas. O web nunca importa este módulo
 * (ADR-0005): o site lê apenas o publicado, via CatalogReader.
 * Na F1, usa o usuário `qe_readonly` do banco, nunca o `qe_web`.
 */
export interface CatalogDiagnostics {
  readonly source: "json" | "db";
  allProperties(dest: string): Promise<Property[]>;
}

export class JsonCatalogDiagnostics implements CatalogDiagnostics {
  readonly source = "json" as const;
  async allProperties(dest: string) {
    return loadDemoProperties(dest);
  }
}

export function getCatalogDiagnostics(): CatalogDiagnostics {
  if (catalogSource() === "db") throw new Error("Diagnóstico pelo banco chega na F1 (packages/db, usuário qe_readonly).");
  return new JsonCatalogDiagnostics();
}
