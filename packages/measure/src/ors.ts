/**
 * Cliente do openrouteservice (ADR-0013): rota a pé com elevação entre dois pontos.
 *
 * Uma chamada de directions por par (`foot-walking`, GeoJSON, `elevation: true`). As chamadas saem
 * uma por vez, no máximo 40 por minuto (limite por minuto do plano gratuito). Cota esgotada ou chave
 * recusada param a rodada inteira; ponto sem rua por perto ou rota inexistente falham só o par.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface WalkRoute {
  /** Distância da rota, em metros. */
  distanceM: number;
  /** Subida e descida acumuladas, em metros (ausentes se o roteador não devolveu elevação). */
  ascentM?: number;
  descentM?: number;
  /** Trajeto, `[lng, lat, elevação]`. */
  coordinates: number[][];
  /** Versão do motor e data do grafo do OSM, para saber de qual rodada do mapa veio a medição. */
  engineVersion: string;
}

export interface Router {
  walk(from: LatLng, to: LatLng): Promise<WalkRoute>;
  /** Requisições feitas, contando as repetidas. */
  readonly calls: number;
}

/** O roteador não acha rota (ponto a mais de 350 m de uma rua, ilhas no grafo). O par fica sem medição. */
export class NoRouteError extends Error {}

/** Cota esgotada ou chave recusada: a rodada para. As medições anteriores continuam valendo. */
export class RouterStoppedError extends Error {}

export interface OrsOptions {
  apiKey: string;
  /** Padrão: https://api.heigit.org/openrouteservice (o endereço api.openrouteservice.org foi desligado em 2026 e responde 410) */
  baseUrl?: string;
  /** Intervalo mínimo entre requisições. Padrão: 1,5 s (40 por minuto). */
  minIntervalMs?: number;
  /** Limite de tempo de uma requisição, com o corpo. Padrão: 30 s. */
  timeoutMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
}

/** Espera de 429 acima disso é cota diária, não limite por minuto: para em vez de esperar. */
const MAX_RATE_WAIT_MS = 2 * 60_000;
const RATE_RETRIES = 3;
const SERVER_RETRIES = 2;
/** Códigos do ORS para "ponto não encontrado" e "rota não encontrada". */
const NO_ROUTE_CODES = new Set([2009, 2010]);

interface OrsBody {
  error?: string | { code?: number; message?: string };
  features?: {
    geometry?: { coordinates?: number[][] };
    properties?: { summary?: { distance?: number }; ascent?: number; descent?: number };
  }[];
  metadata?: { engine?: { version?: string; graph_date?: string } };
}

function errorText(body: OrsBody | undefined, fallback: string): { code?: number; message: string } {
  const e = body?.error;
  if (typeof e === "string") return { message: e };
  if (e && typeof e === "object") return { code: e.code, message: e.message ?? fallback };
  return { message: fallback };
}

export function orsRouter(opts: OrsOptions): Router {
  const base = (opts.baseUrl ?? "https://api.heigit.org/openrouteservice").replace(/\/+$/, "");
  const minInterval = opts.minIntervalMs ?? 1500;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  let last = -Infinity;
  let calls = 0;

  /**
   * Uma requisição, com o corpo lido inteiro. O limite de tempo cobre a resposta toda e usa um timer
   * comum: o de `AbortSignal.timeout` não segura o processo, e uma resposta parada fez o Node sair
   * no meio de uma rodada (código 13) em vez de cancelar a chamada e tentar de novo.
   */
  async function paced(body: string): Promise<{ res: Response; parsed: OrsBody | undefined }> {
    const wait = last + minInterval - now();
    if (wait > 0) await sleep(wait);
    last = now();
    calls++;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`no response in ${timeoutMs} ms`)), timeoutMs);
    try {
      const res = await doFetch(`${base}/v2/directions/foot-walking/geojson`, {
        method: "POST",
        headers: { Authorization: opts.apiKey, "Content-Type": "application/json", Accept: "application/geo+json, application/json" },
        body,
        signal: controller.signal,
      });
      const text = await res.text();
      let parsed: OrsBody | undefined;
      try {
        parsed = JSON.parse(text) as OrsBody;
      } catch {
        parsed = undefined;
      }
      return { res, parsed };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Espera pedida por um 429: `Retry-After` (segundos) ou `x-ratelimit-reset` (horário em segundos
   * desde 1970 ou segundos restantes; valores pequenos demais para um horário são segundos restantes).
   */
  function rateWaitMs(res: Response): number {
    const retryAfter = Number(res.headers.get("retry-after"));
    if (retryAfter > 0) return retryAfter * 1000;
    const reset = Number(res.headers.get("x-ratelimit-reset"));
    if (reset > 0) return Math.max(1000, reset > 1e9 ? reset * 1000 - now() : reset * 1000);
    return 60_000;
  }

  async function walk(from: LatLng, to: LatLng): Promise<WalkRoute> {
    const body = JSON.stringify({
      coordinates: [
        [from.lng, from.lat],
        [to.lng, to.lat],
      ],
      elevation: true,
      instructions: false,
    });
    let rateTries = 0;
    let serverTries = 0;
    for (;;) {
      let res: Response;
      let parsed: OrsBody | undefined;
      try {
        ({ res, parsed } = await paced(body));
      } catch (e) {
        if (serverTries++ < SERVER_RETRIES) {
          await sleep(2000 * serverTries);
          continue;
        }
        throw new Error(`ORS unreachable: ${(e as Error).message}`, { cause: e });
      }
      if (res.ok) return toRoute(parsed);

      const err = errorText(parsed, res.statusText || `HTTP ${res.status}`);
      if (res.status === 401 || res.status === 403)
        throw new RouterStoppedError(`ORS refused the request (HTTP ${res.status}: ${err.message}); check ORS_API_KEY and the daily quota`);
      if (res.status === 429) {
        const wait = rateWaitMs(res);
        if (wait > MAX_RATE_WAIT_MS || rateTries++ >= RATE_RETRIES)
          throw new RouterStoppedError(`ORS quota exhausted (HTTP 429: ${err.message}); try again in ${Math.ceil(wait / 60_000)} min`);
        opts.log?.(`  ORS: limit per minute reached, waiting ${Math.ceil(wait / 1000)} s`);
        await sleep(wait);
        continue;
      }
      if (res.status === 404 || (err.code !== undefined && NO_ROUTE_CODES.has(err.code))) throw new NoRouteError(err.message);
      if (res.status >= 500 && serverTries++ < SERVER_RETRIES) {
        await sleep(2000 * serverTries);
        continue;
      }
      throw new Error(`ORS HTTP ${res.status}${err.code ? ` (${err.code})` : ""}: ${err.message}`);
    }
  }

  return {
    walk,
    get calls() {
      return calls;
    },
  };
}

function toRoute(body: OrsBody | undefined): WalkRoute {
  const f = body?.features?.[0];
  const coordinates = f?.geometry?.coordinates;
  if (!f || !coordinates?.length) throw new Error("ORS response without a route");
  const p = f.properties ?? {};
  const engine = body?.metadata?.engine;
  const route: WalkRoute = {
    // Rota de comprimento zero (hospedagem no próprio ponto): o ORS omite a distância.
    distanceM: p.summary?.distance ?? 0,
    coordinates,
    engineVersion: `ors ${engine?.version ?? "?"}${engine?.graph_date ? ` graph ${engine.graph_date}` : ""}`,
  };
  if (p.ascent !== undefined) route.ascentM = p.ascent;
  if (p.descent !== undefined) route.descentM = p.descent;
  return route;
}
