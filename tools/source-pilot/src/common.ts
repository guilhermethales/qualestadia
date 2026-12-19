import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isVerificationCurrent } from "@qe/domain";

/** Raiz do repositório (tools/source-pilot/src → ../../..). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** Saída do piloto: dados brutos de terceiros ficam fora do git (.gitignore). */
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

/** Dia de hoje (AAAA-MM-DD, UTC), para marcar quando a página de um anúncio foi lida. */
export const today = () => new Date().toISOString().slice(0, 10);

/**
 * Detalhe de anúncio guardado de uma rodada anterior que ainda vale como verificação
 * (mesma janela dos links publicados, LINK_MAX_AGE_DAYS). Fora dela, a página é lida de novo.
 */
export const isDetailFresh = (detail: { fetchedAt?: string } | undefined, asOf = new Date()) =>
  !!detail && isVerificationCurrent(detail.fetchedAt, asOf);

export const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pausa educada entre requisições à mesma fonte, com variação. */
export const politePause = (baseMs: number) => sleep(baseMs + Math.random() * baseMs);

/**
 * Contabilidade de cada fonte: é o que o piloto mede (custo e taxa de falha ou bloqueio).
 * Cada requisição conta uma vez: `ok` ou `fail` (transporte: rede, HTTP, bloqueio).
 * Resposta que chegou mas não deu para ler (JSON ausente, página mudou) é `parseFailures`, à parte:
 * a requisição já contou como sucesso de transporte.
 */
export class Meter {
  requests = 0;
  failures = 0;
  blocks = 0;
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

  /**
   * Erro no `catch` de um coletor. Falha de transporte já foi registrada por `fetchChecked`/`fetchText`
   * (FetchError) e não conta de novo; o resto é erro de leitura da resposta.
   */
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
      failureRate: this.requests ? +(this.failures / this.requests).toFixed(3) : 0,
      parseFailures: this.parseFailures,
      megabytes: +(this.bytes / 1e6).toFixed(2),
      minutes: +((Date.now() - this.startedAt) / 60000).toFixed(1),
      errors: this.errors,
    };
  }
}

export type MeterSummary = ReturnType<Meter["summary"]>;

/** Falha de transporte já registrada no medidor (o `catch` do coletor não deve contar de novo). */
export class FetchError extends Error {}

/** GET com timeout e registro da falha no medidor. Lança FetchError em erro de rede ou status ≥ 400. */
export async function fetchChecked(url: string, meter: Meter, init: RequestInit = {}, timeoutMs = 60000): Promise<Response> {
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
    meter.fail(`${res.status} ${url}`, [202, 403, 429].includes(res.status));
    throw new FetchError(`HTTP ${res.status} at ${url}`);
  }
  return res;
}

/** GET de texto: registra a requisição uma vez (sucesso, ou falha se o corpo não chegar inteiro). */
export async function fetchText(url: string, meter: Meter, init: RequestInit = {}): Promise<string> {
  const res = await fetchChecked(url, meter, init);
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

/* ------------------------------------------------------------------ */
/* Normalização e geometria (regras de casamento: arquitetura §4.5)     */
/* ------------------------------------------------------------------ */

/** Palavras que não identificam a hospedagem (dados em português, não código). */
const GENERIC_WORDS = new Set([
  "pousada", "hotel", "hostel", "chale", "chales", "casa", "suite", "suites", "flat", "apartamento", "apto",
  "recanto", "espaco", "de", "da", "do", "das", "dos", "e", "em", "a", "o", "tiradentes", "mg", "ltda", "me",
  "eireli", "epp", "hospedagem", "hospedaria", "inn", "residencia", "estalagem", "pensao", "the", "boutique",
  "charme", "hoteis", "pousadas",
]);

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

/** Nome normalizado para casamento: sem acento, sem "pousada", sem stopwords. */
export function normalizeName(name: string): string {
  return stripAccents(name.toLowerCase())
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !GENERIC_WORDS.has(t))
    .join(" ")
    .trim();
}

/** Palavras que descrevem o quarto, não a hospedagem, em títulos de anúncio por quarto (dados em português). */
const ROOM_WORDS = new Set([
  "quarto", "quartos", "room", "studio", "estudio", "loft", "casal", "duplo", "dupla", "triplo", "tripla",
  "quadruplo", "quadrupla", "familia", "familiar", "standard", "superior", "luxo", "premium", "master",
  "economico", "individual", "solteiro", "privativo", "privativa", "banheiro", "exclusivo", "externo", "anexo",
  "ampla", "amplo", "cama", "camas", "pessoa", "pessoas", "valor", "referente", "ate", "com", "para", "no", "na",
  "nos", "nas", "em", "um", "uma", "seu", "sua",
]);

/**
 * Nomes de hospedagem contidos no título de um anúncio por quarto: o título é cortado nos separadores
 * ("Pousada X, Quarto 2", "Suíte 20 - Pousada X", "Pouso Y (Suíte verde)") e cada trecho perde as palavras
 * genéricas, as de quarto e os números. "Quarto 2", "Suíte Standard" e "Tiradentes - MG" não sobram.
 */
export function listingPropertyNames(title: string): string[] {
  return title
    .split(/[,()|]|\.\s|\s[-–—]|[-–—]\s/)
    .map((seg) =>
      normalizeName(seg)
        .split(" ")
        .filter((t) => t.length >= 2 && !ROOM_WORDS.has(t) && !/^q?\d+$/.test(t))
        .join(" "),
    )
    .filter(Boolean);
}

/** Similaridade de nomes (0–1): Dice sobre bigramas do nome normalizado. */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a).replace(/ /g, "");
  const y = normalizeName(b).replace(/ /g, "");
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bigrams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const bx = bigrams(x);
  const by = bigrams(y);
  let shared = 0;
  for (const [g, n] of bx) shared += Math.min(n, by.get(g) ?? 0);
  return (2 * shared) / (x.length - 1 + (y.length - 1));
}

export type Point = { lat: number; lng: number };

/** Distância em metros (haversine). */
export function distanceM(a: Point, b: Point): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Domínio de uma URL (sem www), para casar por site. Plataformas não identificam a hospedagem. */
export function siteDomain(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (/(booking|airbnb|facebook|instagram|wa\.me|whatsapp|linktr|google|tripadvisor|bit\.ly|wix|blogspot)\./.test(host))
      return undefined;
    return host;
  } catch {
    return undefined;
  }
}

export function digitsOnly(s: string | undefined | null): string {
  return (s ?? "").replace(/\D/g, "");
}

/** Ponto dentro de polígono (ray casting); anéis em [lng, lat]. */
export function pointInPolygon(p: Point, rings: number[][][]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as [number, number];
      const [xj, yj] = ring[j] as [number, number];
      if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
