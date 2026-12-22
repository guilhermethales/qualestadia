/**
 * Requisições educadas e contabilidade por fonte: custo e taxa de falha ou bloqueio. A taxa de falha
 * entra no portão do lote (§4.7).
 */

export const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pausa educada entre requisições à mesma fonte, com variação. */
export const politePause = (baseMs: number) => sleep(baseMs + Math.random() * baseMs);

/**
 * Cada requisição conta uma vez: `ok` ou `fail` (transporte: rede, HTTP, bloqueio). Resposta que
 * chegou mas não deu para ler (JSON ausente, página mudou) é `parseFailures`, à parte.
 */
export class Meter {
  requests = 0;
  failures = 0;
  blocks = 0;
  /** Respostas sobre o alvo, não falhas da coleta (ex.: site oficial cujo domínio não existe mais). */
  gone = 0;
  parseFailures = 0;
  bytes = 0;
  private readonly startedAt = Date.now();
  readonly errors: string[] = [];

  constructor(readonly source: string) {}

  ok(bytes: number) {
    this.requests++;
    this.bytes += bytes;
  }

  fail(reason: string, blocked = false) {
    this.requests++;
    this.failures++;
    if (blocked) this.blocks++;
    if (this.errors.length < 30) this.errors.push(reason);
  }

  /** O alvo não existe mais (domínio sem DNS, 404/410, endereço inválido). É resultado, não falha: não conta na taxa de erro. */
  targetGone(reason: string) {
    this.requests++;
    this.gone++;
    if (this.errors.length < 30) this.errors.push(`gone: ${reason}`);
  }

  /** Erro no `catch` de um coletor. Falha de transporte (FetchError) já foi contada. */
  extractionFailed(context: string, e: unknown) {
    if (e instanceof FetchError) return;
    this.parseFailures++;
    if (this.errors.length < 30) this.errors.push(`${context}: ${(e as Error).message}`);
  }

  summary() {
    return {
      source: this.source,
      requests: this.requests,
      failures: this.failures,
      blocks: this.blocks,
      gone: this.gone,
      failureRate: this.requests ? +(this.failures / this.requests).toFixed(3) : 0,
      parseFailures: this.parseFailures,
      megabytes: +(this.bytes / 1e6).toFixed(2),
      minutes: +((Date.now() - this.startedAt) / 60000).toFixed(1),
      errors: this.errors,
    };
  }
}

export type MeterSummary = ReturnType<Meter["summary"]>;

/** Falha de transporte já registrada no medidor. */
export class FetchError extends Error {}

/** O alvo não existe mais (404/410), já registrado no medidor como `gone`, não como falha. */
export class GoneError extends FetchError {}

export interface FetchOptions {
  timeoutMs?: number;
  /** 404 e 410 dizem que o alvo sumiu (`GoneError`, fora da taxa de falha), não que a coleta falhou. */
  goneOnNotFound?: boolean;
}

/** GET com timeout e registro da falha no medidor. Lança FetchError em erro de rede ou status ≥ 400. */
export async function fetchChecked(url: string, meter: Meter, init: RequestInit = {}, opts: FetchOptions = {}): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? 60000;
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "pt-BR,pt;q=0.9", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    meter.fail(`${(e as Error).message} ${url}`);
    throw new FetchError((e as Error).message, { cause: e });
  }
  if (!res.ok) {
    if (opts.goneOnNotFound && (res.status === 404 || res.status === 410)) {
      meter.targetGone(`${res.status} ${url}`);
      throw new GoneError(`HTTP ${res.status} at ${url}`);
    }
    meter.fail(`${res.status} ${url}`, [202, 403, 429].includes(res.status));
    throw new FetchError(`HTTP ${res.status} at ${url}`);
  }
  return res;
}

/** GET de texto: registra a requisição uma vez (sucesso, ou falha se o corpo não chegar inteiro). */
export async function fetchText(url: string, meter: Meter, init: RequestInit = {}, opts: FetchOptions = {}): Promise<string> {
  const res = await fetchChecked(url, meter, init, opts);
  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    meter.fail(`body: ${(e as Error).message} ${url}`);
    throw new FetchError((e as Error).message, { cause: e });
  }
  meter.ok(text.length);
  return text;
}
