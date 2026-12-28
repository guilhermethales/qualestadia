import { isIP } from "node:net";

/**
 * De onde saem as notícias do dia (ADR-0038): o RSS da busca de notícias do Bing acha as páginas (dá o
 * endereço do veículo, ao contrário da busca do Google) e cada página é lida no próprio site.
 */

export interface FoundPage {
  url: string;
  title: string;
  /** Dia da publicação segundo a busca (AAAA-MM-DD). */
  date: string;
}

export interface NewsPage extends FoundPage {
  /** Texto da página, sem marcação. */
  text: string;
}

export interface NewsReader {
  search(query: string): Promise<FoundPage[]>;
  /** `null`: a página não abriu ou não tem texto. */
  read(page: FoundPage): Promise<NewsPage | null>;
}

const USER_AGENT = "Mozilla/5.0 (compatible; news-reader/1.0)";
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 3_000_000;
const MAX_REDIRECTS = 5;
/** Menos que isto é chamada de assinatura, vídeo ou página montada por JavaScript. */
const MIN_TEXT = 400;
const MAX_TEXT = 9_000;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ordm: "º", ordf: "ª", deg: "°" };
const ACCENTS: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", tilde: "\u0303", uml: "\u0308", cedil: "\u0327" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const n = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    }
    if (NAMED[e]) return NAMED[e];
    const accent = /^([a-z])(acute|grave|circ|tilde|uml|cedil)$/i.exec(e);
    return accent ? `${accent[1]}${ACCENTS[accent[2]!.toLowerCase()]}`.normalize("NFC") : all;
  });
}

/** Só endereço público: a página vem da busca, e o worker roda dentro de uma rede privada. */
export function isPublicUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.port || u.username || isIP(host.replace(/^\[|\]$/g, ""))) return false;
  return host.includes(".") && !/\.(internal|local|localhost|lan|home|arpa)$/.test(host);
}

/** Itens do RSS do Bing, com o endereço do veículo (parâmetro `url` do link de clique). */
export function parseRss(xml: string): FoundPage[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const tag = (t: string) => decodeEntities(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(item!)?.[1]?.trim() ?? "");
    const at = Date.parse(tag("pubDate"));
    let url = tag("link");
    try {
      url = new URL(url).searchParams.get("url") ?? url;
    } catch {
      return [];
    }
    const title = tag("title");
    return title && Number.isFinite(at) && isPublicUrl(url) ? [{ url, title, date: new Date(at).toISOString().slice(0, 10) }] : [];
  });
}

/** Texto corrido de uma página: sem menus, rodapés e scripts, um bloco por linha. */
export function pageText(html: string): string {
  const main = /<(article|main)\b[\s\S]*<\/\1>/i.exec(html)?.[0];
  const clean = (h: string) =>
    decodeEntities(
      h
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|button)\b[\s\S]*?<\/\1>/gi, " ")
        .replace(/<(br|\/p|\/h[1-6]|\/li|\/div|\/tr|\/section)\b[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, " "),
    )
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  const fromMain = main ? clean(main) : "";
  return (fromMain.length >= MIN_TEXT ? fromMain : clean(html)).slice(0, MAX_TEXT);
}

async function get(url: string, doFetch: typeof fetch): Promise<{ url: string; body: string } | null> {
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isPublicUrl(url)) return null;
    const res = await doFetch(url, { redirect: "manual", headers: { "User-Agent": USER_AGENT, "Accept-Language": "pt-BR,pt;q=0.9" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (next) {
      url = new URL(next, url).href;
      continue;
    }
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !/html|xml/.test(type) || Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) return null;
    const bytes = new Uint8Array(await res.arrayBuffer()).subarray(0, MAX_BYTES);
    const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder("latin1").decode(bytes.subarray(0, 2048)))?.[1] ?? "utf-8";
    let decoder: TextDecoder;
    try {
      decoder = new TextDecoder(charset);
    } catch {
      decoder = new TextDecoder();
    }
    return { url, body: decoder.decode(bytes) };
  }
  return null;
}

export async function bingNewsSearch(query: string, doFetch: typeof fetch = fetch): Promise<FoundPage[]> {
  const params = new URLSearchParams({ q: query, format: "rss", mkt: "pt-BR", cc: "BR", setlang: "pt-BR", qft: 'sortbydate="1"' });
  const page = await get(`https://www.bing.com/news/search?${params}`, doFetch);
  if (!page || !page.body.includes("<rss")) throw new Error("news search: no RSS in the answer");
  return parseRss(page.body);
}

export async function readPage(found: FoundPage, doFetch: typeof fetch = fetch): Promise<NewsPage | null> {
  try {
    const page = await get(found.url, doFetch);
    const text = page ? pageText(page.body) : "";
    return page && text.length >= MIN_TEXT ? { ...found, url: page.url, text } : null;
  } catch {
    return null;
  }
}

export const webNewsReader = (doFetch: typeof fetch = fetch): NewsReader => ({ search: (q) => bingNewsSearch(q, doFetch), read: (p) => readPage(p, doFetch) });
