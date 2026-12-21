import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Raiz do repositório (tools/source-pilot/src → ../../..). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * Saída do piloto e cache dos adaptadores (área, planilha do Cadastur, detalhes já lidos): dados
 * brutos de terceiros ficam fora do git (.gitignore).
 */
export function outputDir(destination: string): string {
  const dir = path.join(REPO_ROOT, "tools/source-pilot/.data", destination);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function writeOutput(destination: string, name: string, data: unknown): string {
  const file = path.join(outputDir(destination), name);
  writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

export function readOutput<T>(destination: string, name: string): T | undefined {
  const file = path.join(outputDir(destination), name);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined;
}
