/**
 * Google Maps pela DataForSEO (ADR-0033): ficha do lugar (`my_business_info`) e comentários (`reviews`).
 * As duas são tarefas: envia (é aí que cobra), espera e busca o resultado. Nome, foto e perfil de quem
 * avaliou são descartados aqui: nada fora deste arquivo os vê.
 */

export interface PlaceQuery {
  id: string;
  keyword: string;
  location: { lat: number; lng: number };
}

export interface GooglePlaceInfo {
  placeId: string;
  title: string;
  category?: string;
  location?: { lat: number; lng: number };
}

export interface ReviewQuery {
  id: string;
  placeId: string;
  location: { lat: number; lng: number };
  /** Comentários mais novos a ler (múltiplo de 10: é a unidade de cobrança). */
  depth: number;
}

export interface GoogleReview {
  id: string;
  text: string;
  stars: number | null;
  /** Dia aproximado (AAAA-MM-DD): o Google só mostra "há 2 meses". */
  date: string;
}

export interface PlaceReviews {
  score: number | null;
  reviewCount: number;
  /** Todos os ids lidos, com ou sem texto. */
  ids: string[];
  /** Só os que têm texto. */
  reviews: GoogleReview[];
}

export interface GoogleReader {
  /** `null` = o Google não achou lugar com esse nome ali. Consulta que falhou não aparece no resultado. */
  places(queries: PlaceQuery[]): Promise<{ found: Map<string, GooglePlaceInfo | null>; costUsd: number }>;
  reviews(queries: ReviewQuery[]): Promise<{ found: Map<string, PlaceReviews>; costUsd: number }>;
}

/** Conta bloqueada, sem saldo ou senha errada: não adianta tentar as outras. */
export class GoogleStoppedError extends Error {
  override name = "GoogleStoppedError";
}

export interface DataForSeoOptions {
  login: string;
  password: string;
  /** Fila prioritária: até 1 min em vez de até 45 min, pelo dobro do preço. */
  fast?: boolean;
  log?: (line: string) => void;
  baseUrl?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface Task {
  id: string;
  status_code: number;
  status_message: string;
  data?: { tag?: string };
  result?: { items?: Record<string, unknown>[] | null; rating?: { value?: number | null; votes_count?: number | null } | null; reviews_count?: number | null }[] | null;
}

interface Envelope {
  status_code: number;
  status_message: string;
  cost?: number;
  tasks?: Task[] | null;
}

const OK = 20000;
const CREATED = 20100;
/** Na fila ou em execução. */
const PENDING = new Set([40601, 40602]);
const NO_RESULTS = 40102;
/** Sem autorização, conta não verificada, sem saldo, limite de gasto. */
const STOPPED = new Set([40100, 40104, 40200, 40203, 40210]);
/** Tarefas por envio (o máximo da API). */
const BATCH = 100;
const POLL_MS = 10_000;
const MAX_WAIT_MS = 60 * 60_000;

const coordinate = (l: { lat: number; lng: number }) => `${l.lat.toFixed(7)},${l.lng.toFixed(7)},1000`;

export function dataForSeoReader(opts: DataForSeoOptions): GoogleReader {
  const base = opts.baseUrl ?? "https://api.dataforseo.com/v3/business_data/google";
  const auth = `Basic ${Buffer.from(`${opts.login}:${opts.password}`).toString("base64")}`;
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = opts.log ?? (() => {});

  async function call(path: string, body?: unknown): Promise<Envelope> {
    const res = await doFetch(`${base}/${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: auth, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(60_000),
    });
    const json = (await res.json().catch(() => undefined)) as Envelope | undefined;
    if (res.status === 401 || res.status === 402 || (json && STOPPED.has(json.status_code)))
      throw new GoogleStoppedError(`DataForSEO recusou: ${json?.status_message ?? `HTTP ${res.status}`}`);
    if (!res.ok || !json) throw new Error(`DataForSEO HTTP ${res.status}: ${json?.status_message ?? "resposta inválida"}`);
    return json;
  }

  /** Envia as tarefas (sem nova tentativa: o envio é cobrado) e espera cada resultado. */
  async function run(kind: string, bodies: Record<string, unknown>[]): Promise<{ tasks: Map<string, Task>; costUsd: number }> {
    const tasks = new Map<string, Task>();
    const pending = new Map<string, string>();
    let costUsd = 0;
    for (let i = 0; i < bodies.length; i += BATCH) {
      const r = await call(`${kind}/task_post`, bodies.slice(i, i + BATCH).map((b) => ({ ...b, language_code: "pt", priority: opts.fast ? 2 : 1 })));
      costUsd += r.cost ?? 0;
      for (const t of r.tasks ?? []) {
        if (STOPPED.has(t.status_code)) throw new GoogleStoppedError(`DataForSEO recusou: ${t.status_message}`);
        if (t.status_code === CREATED && t.data?.tag) pending.set(t.id, t.data.tag);
        else log(`${kind}: tarefa recusada (${t.status_code} ${t.status_message})`);
      }
    }
    for (let waited = 0; pending.size && waited < MAX_WAIT_MS; waited += POLL_MS) {
      await Promise.all(
        [...pending].map(async ([id, tag]) => {
          // Falha de leitura não perde a tarefa: ela continua pronta para a próxima volta.
          const t = await call(`${kind}/task_get/${id}`).then((r) => r.tasks?.[0], (e: Error) => {
            if (e instanceof GoogleStoppedError) throw e;
            return undefined;
          });
          if (!t || PENDING.has(t.status_code)) return;
          pending.delete(id);
          tasks.set(tag, t);
        }),
      );
      if (pending.size) await sleep(POLL_MS);
    }
    if (pending.size) log(`${kind}: ${pending.size} tarefa(s) sem resposta em ${MAX_WAIT_MS / 60_000} min`);
    return { tasks, costUsd };
  }

  return {
    async places(queries) {
      const { tasks, costUsd } = await run("my_business_info", queries.map((q) => ({ keyword: q.keyword, location_coordinate: coordinate(q.location), tag: q.id })));
      const found = new Map<string, GooglePlaceInfo | null>();
      for (const [id, t] of tasks) {
        const item = t.result?.[0]?.items?.[0] as { place_id?: string; title?: string; category?: string; latitude?: number; longitude?: number } | undefined;
        if (t.status_code === NO_RESULTS || (t.status_code === OK && !item)) found.set(id, null);
        else if (t.status_code !== OK) log(`ficha: ${t.status_code} ${t.status_message}`);
        else if (item?.place_id && item.title)
          found.set(id, {
            placeId: item.place_id,
            title: item.title,
            ...(item.category ? { category: item.category } : {}),
            ...(item.latitude != null && item.longitude != null ? { location: { lat: item.latitude, lng: item.longitude } } : {}),
          });
      }
      return { found, costUsd };
    },
    async reviews(queries) {
      const { tasks, costUsd } = await run(
        "reviews",
        queries.map((q) => ({ place_id: q.placeId, location_coordinate: coordinate(q.location), depth: q.depth, sort_by: "newest", tag: q.id })),
      );
      const found = new Map<string, PlaceReviews>();
      for (const [id, t] of tasks) {
        if (t.status_code === NO_RESULTS) found.set(id, { score: null, reviewCount: 0, ids: [], reviews: [] });
        else if (t.status_code !== OK || !t.result?.[0]) log(`comentários: ${t.status_code} ${t.status_message}`);
        else {
          const r = t.result[0];
          const items = (r.items ?? []) as { review_id?: string; review_text?: string | null; original_review_text?: string | null; timestamp?: string; rating?: { value?: number } | null }[];
          const withId = items.filter((x) => x.review_id);
          found.set(id, {
            score: r.rating?.value ?? null,
            reviewCount: r.reviews_count ?? r.rating?.votes_count ?? 0,
            ids: withId.map((x) => x.review_id!),
            reviews: withId.flatMap((x) => {
              const text = (x.original_review_text ?? x.review_text)?.trim();
              return text && x.timestamp ? [{ id: x.review_id!, text, stars: x.rating?.value ?? null, date: x.timestamp.slice(0, 10) }] : [];
            }),
          });
        }
      }
      return { found, costUsd };
    },
  };
}
