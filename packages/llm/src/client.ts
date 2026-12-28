import { z } from "zod";
import { PROVIDER_KEY_ENV, type ModelPass, type Provider, type ProviderKeys } from "./config";

/**
 * Cliente de modelos de linguagem: uma chamada com resposta em JSON, conferida por um schema zod.
 * Fala com o OpenRouter (formato de chat da OpenAI, vários modelos com uma chave) e com a Responses
 * API da Maritaca, que não está no OpenRouter.
 *
 * - Saída estruturada (`json_schema`, gerado do schema zod) ou só JSON (`json_object`; aí o schema vai
 *   no prompt, por conta de quem chama). A resposta sempre passa pelo schema.
 * - No OpenRouter, só fornecedores que aceitam todos os parâmetros e que não guardam nem treinam com
 *   os dados (`provider.data_collection: "deny"`); na Maritaca, `store: false`.
 * - O prompt de sistema é o prefixo fixo: nos modelos da Anthropic vai com `cache_control`, e as
 *   chamadas seguintes leem do cache. Ponha nele o que não muda entre chamadas.
 * - Sem cabeçalho de identificação do app (`X-Title`, `HTTP-Referer`): nada do projeto vai ao provedor
 *   além do prompt.
 * - 429, 5xx e falha de rede: novas tentativas com espera. 401, 402 e 403 (chave ou crédito):
 *   `ProviderStoppedError`, para a rodada parar. Recusa e outros erros: `ProviderError`. Resposta
 *   cortada, vazia, que não é JSON ou fora do schema: `FormatError`, com o uso já gasto.
 */

export interface Usage {
  promptTokens: number;
  completionTokens: number;
  /** Em dólares: o que o OpenRouter informa ou, sem isso, o `preco_por_milhao` da passada. */
  costUsd: number;
  /** Do `promptTokens`, quantos vieram do cache do prefixo (quando o provedor informa). */
  cachedTokens?: number;
  /** Do `completionTokens`, quantos foram de raciocínio (quando o provedor informa). */
  reasoningTokens?: number;
}

export const zeroUsage = (): Usage => ({ promptTokens: 0, completionTokens: 0, costUsd: 0 });

const sumOptional = (a: number | undefined, b: number | undefined) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0));

export function addUsage(a: Usage, b: Usage | undefined): Usage {
  if (!b) return a;
  const out: Usage = { promptTokens: a.promptTokens + b.promptTokens, completionTokens: a.completionTokens + b.completionTokens, costUsd: a.costUsd + b.costUsd };
  const cached = sumOptional(a.cachedTokens, b.cachedTokens);
  const reasoning = sumOptional(a.reasoningTokens, b.reasoningTokens);
  if (cached !== undefined) out.cachedTokens = cached;
  if (reasoning !== undefined) out.reasoningTokens = reasoning;
  return out;
}

/** Resposta fora do formato pedido (JSON inválido, campo faltando, texto cortado). */
export class FormatError extends Error {
  override name = "FormatError";
  constructor(
    message: string,
    readonly usage?: Usage,
  ) {
    super(message);
  }
}

/** O provedor falhou (fora do ar, recusa, erro do pedido). */
export class ProviderError extends Error {
  override name = "ProviderError";
}

/** Chave recusada ou crédito esgotado: não adianta tentar de novo. */
export class ProviderStoppedError extends Error {
  override name = "ProviderStoppedError";
}

/** JSON Schema do schema zod, no formato da saída estruturada (todo campo obrigatório, sem campo extra com `.strict()`). */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

export interface JsonRequest<T> {
  pass: ModelPass;
  /** Prefixo fixo (papel, regras, exemplos): o que se repete entre as chamadas. */
  system: string;
  /** O que muda a cada chamada. */
  user: string;
  /** Nome do schema na saída estruturada (letras, números, `_` e `-`). */
  name: string;
  schema: z.ZodType<T>;
}

export interface LlmClient {
  json<T>(req: JsonRequest<T>): Promise<{ value: T; usage: Usage }>;
}

export interface LlmClientOptions {
  /** Chave de cada provedor; só a do provedor da passada é exigida, na chamada. */
  keys: ProviderKeys;
  /** Para testes. Padrão: https://openrouter.ai/api/v1 e https://chat.maritaca.ai/api/v1 */
  baseUrls?: Partial<Record<Provider, string>>;
  /** Limite de uma chamada, com o corpo. Padrão: 120 s. */
  timeoutMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

const RETRIES = 3;
const PROVIDER_NAME: Record<Provider, string> = { openrouter: "OpenRouter", maritaca: "Maritaca" };
const BASE_URL: Record<Provider, string> = { openrouter: "https://openrouter.ai/api/v1", maritaca: "https://chat.maritaca.ai/api/v1" };

/** Leitura da resposta, igual para os dois provedores. */
interface Reply {
  content?: string;
  refusal?: string;
  cut?: boolean;
  error?: string;
  usage: Usage;
}

interface ChatBody {
  choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  error?: { message?: string; code?: number | string };
}

interface ResponsesBody {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } };
  error?: { message?: string; code?: string } | null;
  // Erro de validação (HTTP 4xx) pode vir em outro formato.
  detail?: unknown;
}

/** Custo pelo preço da passada, para o provedor que não informa o custo (Maritaca). */
function priced(pass: ModelPass, promptTokens: number, completionTokens: number, reported?: number, detail: { cached?: number; reasoning?: number } = {}): Usage {
  const p = pass.preco_por_milhao;
  const costUsd = reported ?? (p ? (promptTokens * p.entrada + completionTokens * p.saida) / 1e6 : 0);
  const usage: Usage = { promptTokens, completionTokens, costUsd };
  if (detail.cached !== undefined) usage.cachedTokens = detail.cached;
  if (detail.reasoning !== undefined) usage.reasoningTokens = detail.reasoning;
  return usage;
}

/** Tira cercas de código (```json) que alguns modelos põem mesmo pedindo só JSON. */
function jsonText(s: string): string {
  const t = s.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  return fenced ? fenced[1]! : t;
}

interface Adapter {
  path: string;
  body(pass: ModelPass, system: string, user: string, name: string, jsonSchema: Record<string, unknown>): Record<string, unknown>;
  read(parsed: unknown, pass: ModelPass): Reply;
}

/** OpenRouter: API de chat (formato OpenAI), com saída estruturada por `response_format`. */
const openRouter: Adapter = {
  path: "/chat/completions",
  body(pass, system, user, name, jsonSchema) {
    const cache = pass.modelo.startsWith("anthropic/") ? { cache_control: { type: "ephemeral" } } : {};
    const body: Record<string, unknown> = {
      model: pass.modelo,
      messages: [
        { role: "system", content: [{ type: "text", text: system, ...cache }] },
        { role: "user", content: user },
      ],
      max_tokens: pass.max_tokens,
      response_format: pass.saida === "json_schema" ? { type: "json_schema", json_schema: { name, strict: true, schema: jsonSchema } } : { type: "json_object" },
      provider: { require_parameters: true, data_collection: "deny" },
      usage: { include: true },
    };
    if (pass.temperatura !== undefined) body.temperature = pass.temperatura;
    if (pass.raciocinio) body.reasoning = { effort: pass.raciocinio };
    return body;
  },
  read(raw, pass) {
    const parsed = raw as ChatBody | undefined;
    const u = parsed?.usage;
    const usage = priced(pass, u?.prompt_tokens ?? 0, u?.completion_tokens ?? 0, u?.cost, {
      cached: u?.prompt_tokens_details?.cached_tokens,
      reasoning: u?.completion_tokens_details?.reasoning_tokens,
    });
    // Erro de um fornecedor depois de começar a responder vem com HTTP 200 e `error` no corpo.
    if (parsed?.error) return { usage, error: parsed.error.message ?? "error" };
    const choice = parsed?.choices?.[0];
    return {
      usage,
      content: choice?.message?.content ?? undefined,
      refusal: choice?.message?.refusal ?? undefined,
      cut: choice?.finish_reason === "length",
    };
  },
};

/**
 * Maritaca: Responses API (https://docs.maritaca.ai/pt/responses-api), a única dela com saída
 * estruturada documentada (`text.format`). `store: false`: a resposta não fica guardada nos 30 dias.
 * Não devolve o custo: ele sai do `preco_por_milhao` da passada.
 */
const maritaca: Adapter = {
  path: "/responses",
  body(pass, system, user, name, jsonSchema) {
    const body: Record<string, unknown> = {
      model: pass.modelo,
      instructions: system,
      input: [{ role: "user", content: user }],
      max_output_tokens: pass.max_tokens,
      text: { format: pass.saida === "json_schema" ? { type: "json_schema", name, strict: true, schema: jsonSchema } : { type: "json_object" } },
      store: false,
    };
    if (pass.temperatura !== undefined) body.temperature = pass.temperatura;
    // Sem `raciocinio`, a Maritaca usa o esforço máximo (xhigh), que gasta mais e pode estourar o limite.
    if (pass.raciocinio) body.reasoning = { effort: pass.raciocinio };
    return body;
  },
  read(raw, pass) {
    const parsed = raw as ResponsesBody | undefined;
    const u = parsed?.usage;
    const usage = priced(pass, u?.input_tokens ?? 0, u?.output_tokens ?? 0, undefined, {
      cached: u?.input_tokens_details?.cached_tokens,
      reasoning: u?.output_tokens_details?.reasoning_tokens,
    });
    if (parsed?.status === "failed" || parsed?.error) return { usage, error: parsed?.error?.message ?? parsed?.error?.code ?? "response failed" };
    const parts = (parsed?.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
    const refusal = parts.find((c) => c.type === "refusal")?.refusal;
    const content = parts
      .filter((c) => c.type === "output_text")
      .map((c) => c.text ?? "")
      .join("");
    return { usage, content: content || undefined, refusal, cut: parsed?.status === "incomplete" || parsed?.incomplete_details?.reason === "max_output_tokens" };
  },
};

const ADAPTERS: Record<Provider, Adapter> = { openrouter: openRouter, maritaca };

/** Mensagem de erro do corpo, nos formatos dos dois provedores. */
function errorMessage(parsed: unknown): string | undefined {
  const p = parsed as { error?: { message?: string } | string; detail?: unknown; message?: string } | undefined;
  if (typeof p?.error === "string") return p.error;
  if (p?.error?.message) return p.error.message;
  if (typeof p?.message === "string") return p.message;
  if (p?.detail !== undefined) return typeof p.detail === "string" ? p.detail : JSON.stringify(p.detail);
  return undefined;
}

export function createLlmClient(opts: LlmClientOptions): LlmClient {
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function json<T>({ pass, system, user, name, schema }: JsonRequest<T>): Promise<{ value: T; usage: Usage }> {
    const provider = pass.provedor;
    const key = opts.keys[provider];
    if (!key) throw new ProviderStoppedError(`${PROVIDER_KEY_ENV[provider]} is not set`);
    const adapter = ADAPTERS[provider];
    const label = PROVIDER_NAME[provider];
    const url = `${(opts.baseUrls?.[provider] ?? BASE_URL[provider]).replace(/\/+$/, "")}${adapter.path}`;
    const body = adapter.body(pass, system, user, name, jsonSchemaOf(schema));

    for (let attempt = 1; ; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error(`no response in ${timeoutMs} ms`)), timeoutMs);
      let res: Response;
      let parsed: unknown;
      try {
        res = await doFetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const text = await res.text();
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = undefined;
        }
      } catch (e) {
        clearTimeout(timer);
        if (attempt < RETRIES) {
          await sleep(2000 * attempt);
          continue;
        }
        throw new ProviderError(`${label} unreachable: ${(e as Error).message}`);
      }
      clearTimeout(timer);

      const message = errorMessage(parsed) ?? res.statusText ?? "";
      if (res.status === 401 || res.status === 402 || res.status === 403)
        throw new ProviderStoppedError(`${label} refused the request (HTTP ${res.status}: ${message}); check ${PROVIDER_KEY_ENV[provider]} and the credits`);
      if (res.status === 429 || res.status >= 500) {
        if (attempt < RETRIES) {
          const wait = Number(res.headers.get("retry-after")) * 1000 || 5000 * attempt;
          opts.log?.(`  ${label} HTTP ${res.status}, nova tentativa em ${Math.ceil(wait / 1000)} s`);
          await sleep(wait);
          continue;
        }
        throw new ProviderError(`${label} HTTP ${res.status}: ${message}`);
      }
      // A Maritaca recusa com 400 a saída que quebrou o schema: é erro de formato, não falha.
      if (res.status === 400 && /model_output_schema_mismatch/.test(JSON.stringify(parsed ?? ""))) throw new FormatError(`response outside the schema: ${message}`);
      if (!res.ok) throw new ProviderError(`${label} HTTP ${res.status}: ${message}`);

      const reply = adapter.read(parsed, pass);
      const usage = reply.usage;
      if (reply.error) throw new ProviderError(`${label}: ${reply.error}`);
      if (reply.refusal) throw new ProviderError(`model refused: ${reply.refusal}`);
      if (reply.cut) throw new FormatError(`response cut at max_tokens (${pass.max_tokens})`, usage);
      if (!reply.content) throw new FormatError("empty response", usage);
      let value: unknown;
      try {
        value = JSON.parse(jsonText(reply.content));
      } catch {
        throw new FormatError("response is not JSON", usage);
      }
      const v = schema.safeParse(value);
      if (!v.success) throw new FormatError(`response outside the schema: ${v.error.issues[0]?.message ?? ""}`, usage);
      return { value: v.data, usage };
    }
  }

  return { json };
}
