import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { modelPassSchema, type ModelPass } from "@qe/llm";
import { z } from "zod";
import { repoRoot } from "./loaders";
import { ContentError } from "./schemas";

/**
 * Guia da descrição por IA (ADR-0015): `data/ia/descricao/` (guia, exemplos e `config.yaml`) e o
 * complemento do destino em `data/destinos/<slug>/descricao.md`. O guia é a fonte única das regras do
 * texto; o código lê dele também a lista de palavras proibidas. As passadas de modelo seguem o
 * `modelPassSchema` do `@qe/llm`, como todo uso de IA.
 */


export const descriptionConfigSchema = z
  .object({
    escrita: modelPassSchema,
    avaliacao: modelPassSchema,
    /** Escritas por hospedagem: a primeira e as reescritas com os motivos da reprovação. */
    tentativas: z.number().int().min(1).max(5).default(3),
    /** Hospedagens escritas ao mesmo tempo. */
    concorrencia: z.number().int().min(1).max(10).default(3),
  })
  .strict();

/** Uma passada de modelo (`modelPassSchema` do `@qe/llm`). */
export type DescriptionPass = ModelPass;
export type DescriptionConfig = z.infer<typeof descriptionConfigSchema>;

export interface DescriptionGuide {
  /** `guia.md`. */
  guide: string;
  /** `exemplos/*.md` (menos o README), em ordem de nome. */
  examples: { file: string; text: string }[];
  /** `data/destinos/<slug>/descricao.md`, se existir. */
  destinationNotes?: string;
  /** `config.yaml` como está no arquivo (entra no hash) e lido. */
  configText: string;
  config: DescriptionConfig;
  /** Linha "Palavras e expressões que não entram" do guia, em minúsculas. */
  bannedWords: string[];
}

const BANNED_LINE = /^\*\*Palavras e expressões que não entram:\*\*\s*(.+)$/m;

/** Lista de palavras proibidas do guia: separadas por vírgula, expressões entre aspas, ponto final opcional. */
export function parseBannedWords(guide: string): string[] {
  const m = BANNED_LINE.exec(guide);
  if (!m) return [];
  return m[1]!
    .replace(/\.\s*$/, "")
    .split(",")
    .map((w) => w.trim().replace(/^["“”']+|["“”']+$/g, "").trim().toLowerCase())
    .filter(Boolean);
}

/** Lê o guia, os exemplos, o complemento do destino e a configuração. Falta de guia ou config é erro. */
export function loadDescriptionGuide(destination: string, root = repoRoot()): DescriptionGuide {
  const dir = path.join(root, "data/ia/descricao");
  const guideFile = path.join(dir, "guia.md");
  const configFile = path.join(dir, "config.yaml");
  if (!existsSync(guideFile)) throw new ContentError(`falta ${path.relative(root, guideFile)}`);
  if (!existsSync(configFile)) throw new ContentError(`falta ${path.relative(root, configFile)}`);
  const guide = readFileSync(guideFile, "utf8");
  const configText = readFileSync(configFile, "utf8");
  const parsed = descriptionConfigSchema.safeParse(parseYaml(configText));
  if (!parsed.success)
    throw new ContentError(
      `${path.relative(root, configFile)}\n${parsed.error.issues
        .slice(0, 5)
        .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
        .join("\n")}`,
    );
  const exDir = path.join(dir, "exemplos");
  const examples = existsSync(exDir)
    ? readdirSync(exDir)
        .filter((f) => f.endsWith(".md") && f.toLowerCase() !== "readme.md")
        .sort()
        .map((file) => ({ file, text: readFileSync(path.join(exDir, file), "utf8") }))
    : [];
  const notesFile = path.join(root, "data/destinos", destination, "descricao.md");
  const bannedWords = parseBannedWords(guide);
  if (!bannedWords.length) throw new ContentError(`${path.relative(root, guideFile)}: falta a linha "**Palavras e expressões que não entram:**"`);
  return {
    guide,
    examples,
    ...(existsSync(notesFile) ? { destinationNotes: readFileSync(notesFile, "utf8") } : {}),
    configText,
    config: parsed.data,
    bannedWords,
  };
}
