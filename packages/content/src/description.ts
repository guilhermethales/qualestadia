import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { repoRoot } from "./loaders";
import { ContentError } from "./schemas";

/**
 * Guia da descrição por IA (ADR-0015): `data/ia/descricao/` (guia, exemplos e `config.yaml`) e o
 * complemento do destino em `data/destinos/<slug>/descricao.md`. O guia é a fonte única das regras do
 * texto; o código lê dele também a lista de palavras proibidas.
 */

const pass = z
  .object({
    /**
     * Quem atende: `openrouter` (padrão; vários modelos com uma chave, `OPENROUTER_API_KEY`) ou
     * `maritaca` (API da Maritaca, que não está no OpenRouter; `MARITACA_API_KEY`).
     */
    provedor: z.enum(["openrouter", "maritaca"]).default("openrouter"),
    /** Id do modelo no provedor (`anthropic/claude-sonnet-5.5` no OpenRouter, `S5-nano` na Maritaca). */
    modelo: z.string().min(2),
    /**
     * Como pedir o JSON: `json_schema` (o modelo segue o schema) ou `json_object` (só JSON; o schema vai
     * no prompt e a resposta é conferida). Use `json_object` para modelos sem saída estruturada.
     */
    saida: z.enum(["json_schema", "json_object"]).default("json_schema"),
    /** Só para modelos que aceitam (o OpenRouter recusa o pedido com parâmetro não suportado). */
    temperatura: z.number().min(0).max(2).optional(),
    /** Esforço de raciocínio, quando o modelo aceita (`none` desliga, nos modelos que permitem). */
    raciocinio: z.enum(["none", "minimal", "low", "medium", "high"]).optional(),
    /** Limite da resposta; na Maritaca, conta também o raciocínio. */
    max_tokens: z.number().int().positive().default(2000),
    /**
     * Preço em dólares por milhão de tokens, para o provedor que não informa o custo (Maritaca). O
     * OpenRouter informa o custo de cada chamada, e ele vale mais que este.
     */
    preco_por_milhao: z.object({ entrada: z.number().nonnegative(), saida: z.number().nonnegative() }).strict().optional(),
  })
  .strict();

export const descriptionConfigSchema = z
  .object({
    escrita: pass,
    avaliacao: pass,
    /** Escritas por hospedagem: a primeira e as reescritas com os motivos da reprovação. */
    tentativas: z.number().int().min(1).max(5).default(3),
    /** Hospedagens escritas ao mesmo tempo. */
    concorrencia: z.number().int().min(1).max(10).default(3),
  })
  .strict();

export type DescriptionPass = z.infer<typeof pass>;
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
