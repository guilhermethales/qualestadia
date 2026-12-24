import { z } from "zod";

/**
 * Uma passada de modelo como fica nos arquivos de configuração (YAML, editados pela equipe): quem
 * atende, o modelo e os parâmetros. Cada uso (descrição, resumo de avaliações…) põe uma ou mais
 * passadas no seu arquivo e valida com este schema.
 */
export const modelPassSchema = z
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

export type ModelPass = z.infer<typeof modelPassSchema>;

/** Provedores de modelo: o OpenRouter (vários modelos, uma chave) e a API da Maritaca (fora do OpenRouter). */
export type Provider = ModelPass["provedor"];
export type ProviderKeys = Partial<Record<Provider, string>>;
export const PROVIDER_KEY_ENV: Record<Provider, string> = { openrouter: "OPENROUTER_API_KEY", maritaca: "MARITACA_API_KEY" };

/** Chaves dos provedores lidas do ambiente (`OPENROUTER_API_KEY`, `MARITACA_API_KEY`); vazia conta como ausente. */
export function providerKeysFromEnv(env: Record<string, string | undefined> = process.env): ProviderKeys {
  const keys: ProviderKeys = {};
  for (const [p, name] of Object.entries(PROVIDER_KEY_ENV) as [Provider, string][]) if (env[name]) keys[p] = env[name];
  return keys;
}

/** Chaves que faltam para as passadas, pelo nome da variável de ambiente. */
export function missingKeys(passes: ModelPass[], keys: ProviderKeys): string[] {
  return [...new Set(passes.map((p) => p.provedor))].filter((p) => !keys[p]).map((p) => PROVIDER_KEY_ENV[p]);
}

/** Nome do modelo para gravar e mostrar: fora do OpenRouter, com o provedor (o id não diz de quem é). */
export const modelName = (pass: ModelPass) => (pass.provedor === "openrouter" ? pass.modelo : `${pass.provedor}/${pass.modelo}`);
