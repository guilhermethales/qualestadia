/**
 * IndexNow: avisa o Bing e os outros buscadores do protocolo quais páginas mudaram
 * (https://www.indexnow.org/documentation). O Google não participa: lê o sitemap.
 *
 * A fonte é o sitemap no ar, não o banco: cobre o que muda por publicação e por deploy, e só avisa
 * página indexável. O estado (URL → `lastmod` do último aviso) fica num arquivo; sem ele, vai tudo.
 */

/** `lastmod` de cada página no último aviso ("" = página sem data). */
export interface IndexNowSiteState {
  /** Dia do sitemap lido no último aviso (AAAA-MM-DD, Brasília). */
  day: string;
  pages: Record<string, string>;
}
export type IndexNowState = Record<string, IndexNowSiteState>;

export interface IndexNowOptions {
  /** Origem do site, sem barra no fim (`https://…`). */
  origin: string;
  key: string;
  previous?: IndexNowSiteState;
  /** Hoje em Brasília (AAAA-MM-DD). */
  today: string;
  dryRun?: boolean;
  fetch?: typeof fetch;
}

export type IndexNowReport =
  /** `key_missing`: o arquivo da chave ainda não está no ar (deploy pendente); nada foi enviado. */
  | { status: "key_missing" }
  | { status: "sent" | "unchanged" | "dry_run"; urls: string[]; state: IndexNowSiteState };

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
/** Limite do protocolo por chamada. */
const MAX_URLS = 10_000;

const unescapeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** `<loc>` e `<lastmod>` de cada item de um sitemap ou de um índice de sitemaps. */
export function parseSitemap(xml: string): { loc: string; lastmod: string }[] {
  return [...xml.matchAll(/<(url|sitemap)>([\s\S]*?)<\/\1>/g)].flatMap(([, , item]) => {
    const loc = /<loc>([^<]+)<\/loc>/.exec(item!)?.[1];
    return loc ? [{ loc: unescapeXml(loc.trim()), lastmod: /<lastmod>([^<]+)<\/lastmod>/.exec(item!)?.[1]?.trim() ?? "" }] : [];
  });
}

/**
 * Páginas novas, mudadas ou que saíram do sitemap. O `lastmod` só tem o dia: uma página com a data do
 * último aviso pode ter mudado de novo depois dele, então vai outra vez.
 */
export function changedUrls(pages: Record<string, string>, previous?: IndexNowSiteState): string[] {
  if (!previous) return Object.keys(pages);
  const changed = Object.keys(pages).filter((url) => {
    const lastmod = pages[url]!;
    return previous.pages[url] !== lastmod || (lastmod !== "" && lastmod.slice(0, 10) >= previous.day);
  });
  return [...changed, ...Object.keys(previous.pages).filter((url) => !(url in pages))];
}

export async function submitIndexNow(opts: IndexNowOptions): Promise<IndexNowReport> {
  const doFetch = opts.fetch ?? fetch;
  const get = (url: string) => doFetch(url, { signal: AbortSignal.timeout(30_000) });
  const getText = async (url: string) => {
    const res = await get(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.text();
  };

  const keyFile = await get(`${opts.origin}/${opts.key}.txt`);
  if (keyFile.status >= 500) throw new Error(`key file: HTTP ${keyFile.status}`);
  if (!opts.dryRun && (!keyFile.ok || (await keyFile.text()).trim() !== opts.key)) return { status: "key_missing" };

  const pages: Record<string, string> = {};
  for (const map of parseSitemap(await getText(`${opts.origin}/sitemap.xml`)))
    for (const p of parseSitemap(await getText(map.loc))) pages[p.loc] = p.lastmod;
  // Sitemap vazio é falha do site, não a saída de todas as páginas.
  if (Object.keys(pages).length === 0) throw new Error(`${opts.origin}/sitemap.xml has no pages`);

  const urls = changedUrls(pages, opts.previous);
  const state = { day: opts.today, pages };
  if (opts.dryRun) return { status: "dry_run", urls, state };
  for (let i = 0; i < urls.length; i += MAX_URLS) {
    const res = await doFetch(INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: new URL(opts.origin).host, key: opts.key, urlList: urls.slice(i, i + MAX_URLS) }),
      signal: AbortSignal.timeout(30_000),
    });
    // 200 = recebido; 202 = recebido, chave ainda em conferência.
    if (res.status !== 200 && res.status !== 202) throw new Error(`IndexNow: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  return { status: urls.length ? "sent" : "unchanged", urls, state };
}
