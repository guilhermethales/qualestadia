import type { DescriptionGuide, DescriptionPass } from "@qe/content";
import type { z } from "zod";
import {
  BLOCKING_ITEMS,
  DRAFT_JSON_SCHEMA,
  QUALITY_WEIGHTS,
  JUDGE_JSON_SCHEMA,
  draftSchema,
  judgeSchema,
  judgeSystem,
  judgeUser,
  writerSystem,
  writerUser,
  type Feedback,
} from "./prompt";
import type { DescribeInput, Draft, JudgeVerdict, Usage } from "./types";

/**
 * Escritor e avaliador da descrição (ADR-0015). A interface deixa os testes usarem um falso; a
 * implementação real chama o provedor de cada passada: o OpenRouter, que dá acesso a vários modelos
 * com uma chave só, ou a API da Maritaca, que não está no OpenRouter.
 */
export interface Describer {
  /** Modelos de cada passada, gravados em `property_description.model`. */
  readonly models: { write: string; judge: string };
  write(input: DescribeInput, feedback?: Feedback): Promise<{ draft: Draft; usage: Usage }>;
  judge(input: DescribeInput, text: string): Promise<JudgeVerdict & { usage: Usage }>;
}

/** Resposta fora do formato pedido (JSON inválido, campo faltando, texto cortado). Conta como reprovação de formato. */
export class FormatError extends Error {
  override name = "FormatError";
  constructor(
    message: string,
    readonly usage?: Usage,
  ) {
    super(message);
  }
}

/** O provedor falhou (fora do ar, recusa, erro do pedido): a descrição anterior continua. */
export class ProviderError extends Error {
  override name = "ProviderError";
}

/** Chave recusada ou crédito esgotado: a rodada para. */
export class ProviderStoppedError extends Error {
  override name = "ProviderStoppedError";
}

/** Provedores de modelo: o OpenRouter (vários modelos, uma chave) e a API da Maritaca (fora do OpenRouter). */
export type Provider = "openrouter" | "maritaca";
export type ProviderKeys = Partial<Record<Provider, string>>;
export const PROVIDER_KEY_ENV: Record<Provider, string> = { openrouter: "OPENROUTER_API_KEY", maritaca: "MARITACA_API_KEY" };
const PROVIDER_NAME: Record<Provider, string> = { openrouter: "OpenRouter", maritaca: "Maritaca" };
const BASE_URL: Record<Provider, string> = { openrouter: "https://openrouter.ai/api/v1", maritaca: "https://chat.maritaca.ai/api/v1" };

/** Provedores que a configuração usa (escrita e avaliação). */
export function providersOf(config: DescriptionGuide["config"]): Provider[] {
  return [...new Set([config.escrita.provedor, config.avaliacao.provedor])];
}

/** Chaves que faltam para a configuração, pelo nome da variável de ambiente. */
export function missingKeys(config: DescriptionGuide["config"], keys: ProviderKeys): string[] {
  return providersOf(config)
    .filter((p) => !keys[p])
    .map((p) => PROVIDER_KEY_ENV[p]);
}

export interface DescriberOptions {
  /** Chave de cada provedor; só as dos provedores que a configuração usa são exigidas. */
  keys: ProviderKeys;
  guide: DescriptionGuide;
  /** Para testes. Padrão: https://openrouter.ai/api/v1 e https://chat.maritaca.ai/api/v1 */
  baseUrls?: Partial<Record<Provider, string>>;
  /** Limite de uma chamada, com o corpo. Padrão: 120 s. */
  timeoutMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

const RETRIES = 3;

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
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { message?: string; code?: number | string };
}

interface ResponsesBody {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string; code?: string } | null;
  // Erro de validação (HTTP 4xx) pode vir em outro formato.
  detail?: unknown;
}

const zeroUsage = (): Usage => ({ promptTokens: 0, completionTokens: 0, costUsd: 0 });

/** Custo pelo preço da configuração, para o provedor que não informa o custo (Maritaca). */
function priced(pass: DescriptionPass, promptTokens: number, completionTokens: number, reported?: number): Usage {
  const p = pass.preco_por_milhao;
  const costUsd = reported ?? (p ? (promptTokens * p.entrada + completionTokens * p.saida) / 1e6 : 0);
  return { promptTokens, completionTokens, costUsd };
}

/** Tira cercas de código (```json) que alguns modelos põem mesmo pedindo só JSON. */
function jsonText(s: string): string {
  const t = s.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  return fenced ? fenced[1]! : t;
}

interface Adapter {
  path: string;
  body(pass: DescriptionPass, system: string, user: string, name: string, jsonSchema: Record<string, unknown>): Record<string, unknown>;
  read(parsed: unknown, pass: DescriptionPass): Reply;
}

/** OpenRouter: API de chat (formato OpenAI), com saída estruturada por `response_format`. */
const openRouter: Adapter = {
  path: "/chat/completions",
  body(pass, system, user, name, jsonSchema) {
    // Guia e exemplos num prefixo fixo: os modelos com cache leem do cache a partir da segunda chamada.
    const cache = pass.modelo.startsWith("anthropic/") ? { cache_control: { type: "ephemeral" } } : {};
    const body: Record<string, unknown> = {
      model: pass.modelo,
      messages: [
        { role: "system", content: [{ type: "text", text: system, ...cache }] },
        { role: "user", content: user },
      ],
      max_tokens: pass.max_tokens,
      response_format: pass.saida === "json_schema" ? { type: "json_schema", json_schema: { name, strict: true, schema: jsonSchema } } : { type: "json_object" },
      // Só fornecedores que aceitam todos os parâmetros e que não guardam nem treinam com os dados.
      provider: { require_parameters: true, data_collection: "deny" },
      usage: { include: true },
    };
    if (pass.temperatura !== undefined) body.temperature = pass.temperatura;
    if (pass.raciocinio) body.reasoning = { effort: pass.raciocinio };
    return body;
  },
  read(raw, pass) {
    const parsed = raw as ChatBody | undefined;
    const usage = priced(pass, parsed?.usage?.prompt_tokens ?? 0, parsed?.usage?.completion_tokens ?? 0, parsed?.usage?.cost);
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
 * Não devolve o custo: ele sai do `preco_por_milhao` da configuração.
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
    const usage = priced(pass, parsed?.usage?.input_tokens ?? 0, parsed?.usage?.output_tokens ?? 0);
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

const modelName = (pass: DescriptionPass) => (pass.provedor === "openrouter" ? pass.modelo : `${pass.provedor}/${pass.modelo}`);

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

/**
 * Escritor e avaliador pelos provedores da configuração (`provedor` de cada passada). Falta a chave
 * de um provedor usado: erro já na criação, antes de qualquer chamada.
 */
export function createDescriber(opts: DescriberOptions): Describer {
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const { escrita, avaliacao } = opts.guide.config;
  const missing = missingKeys(opts.guide.config, opts.keys);
  if (missing.length) throw new Error(`description config needs ${missing.join(" and ")}`);
  const systems = { write: writerSystem(opts.guide, escrita.saida), judge: judgeSystem(opts.guide, avaliacao.saida) };

  async function call<T>(pass: DescriptionPass, system: string, user: string, name: string, jsonSchema: Record<string, unknown>, parse: z.ZodType<T>): Promise<{ value: T; usage: Usage }> {
    const provider = pass.provedor;
    const adapter = ADAPTERS[provider];
    const label = PROVIDER_NAME[provider];
    const url = `${(opts.baseUrls?.[provider] ?? BASE_URL[provider]).replace(/\/+$/, "")}${adapter.path}`;
    const body = adapter.body(pass, system, user, name, jsonSchema);

    for (let attempt = 1; ; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error(`no response in ${timeoutMs} ms`)), timeoutMs);
      let res: Response;
      let parsed: unknown;
      try {
        res = await doFetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${opts.keys[provider]}`, "Content-Type": "application/json" },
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
      // A Maritaca recusa com 400 a saída que quebrou o schema: é reprovação de formato, não falha.
      if (res.status === 400 && /model_output_schema_mismatch/.test(JSON.stringify(parsed ?? ""))) throw new FormatError(`response outside the schema: ${message}`);
      if (!res.ok) throw new ProviderError(`${label} HTTP ${res.status}: ${message}`);

      const reply = adapter.read(parsed, pass);
      const usage = reply.usage;
      if (reply.error) throw new ProviderError(`${label}: ${reply.error}`);
      if (reply.refusal) throw new ProviderError(`model refused: ${reply.refusal}`);
      if (reply.cut) throw new FormatError(`response cut at max_tokens (${pass.max_tokens})`, usage);
      if (!reply.content) throw new FormatError("empty response", usage);
      let json: unknown;
      try {
        json = JSON.parse(jsonText(reply.content));
      } catch {
        throw new FormatError("response is not JSON", usage);
      }
      const v = parse.safeParse(json);
      if (!v.success) throw new FormatError(`response outside the schema: ${v.error.issues[0]?.message ?? ""}`, usage);
      return { value: v.data, usage };
    }
  }

  return {
    // Fora do OpenRouter, o provedor entra no nome (o id do modelo não diz de quem é).
    models: { write: modelName(escrita), judge: modelName(avaliacao) },
    async write(input, feedback) {
      const { value, usage } = await call(escrita, systems.write, writerUser(input, feedback), "descricao", DRAFT_JSON_SCHEMA, draftSchema);
      return { draft: value, usage };
    },
    async judge(input, text) {
      const { value, usage } = await call(avaliacao, systems.judge, judgeUser(input, text), "conferencia", JUDGE_JSON_SCHEMA, judgeSchema);
      const answers = value.respostas;
      const missing = BLOCKING_ITEMS.filter((n) => !answers.some((a) => a.n === n));
      if (missing.length) throw new FormatError(`judge did not answer item(s) ${missing.join(", ")}`, usage);
      // Nota fora da escala ou de outro item fica de fora; faltar nota não reprova (as notas só anotam).
      const scores = value.notas.filter((s) => s.n in QUALITY_WEIGHTS && s.nota >= 0 && s.nota <= 4);
      return { answers, scores, improvement: value.melhoria.trim(), usage };
    },
  };
}

export const addUsage = (a: Usage, b: Usage | undefined): Usage =>
  b ? { promptTokens: a.promptTokens + b.promptTokens, completionTokens: a.completionTokens + b.completionTokens, costUsd: a.costUsd + b.costUsd } : a;

export { zeroUsage };
