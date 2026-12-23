import { describe, expect, it } from "vitest";
import { changedUrls, INDEXNOW_ENDPOINT, parseSitemap, submitIndexNow } from "./indexnow";

const ORIGIN = "https://guia.test";
const KEY = "0123456789abcdef";
const index = `<sitemapindex><sitemap><loc>${ORIGIN}/sitemap-paginas.xml</loc><lastmod>2026-12-23</lastmod></sitemap></sitemapindex>`;
const pages = `<urlset>
  <url><loc>${ORIGIN}/</loc><lastmod>2026-12-23</lastmod></url>
  <url><loc>${ORIGIN}/sobre</loc></url>
</urlset>`;

function site(over: Record<string, Response> = {}, submit = 200) {
  const posts: { host: string; key: string; urlList: string[] }[] = [];
  const responses: Record<string, () => Response> = {
    [`${ORIGIN}/${KEY}.txt`]: () => new Response(KEY),
    [`${ORIGIN}/sitemap.xml`]: () => new Response(index),
    [`${ORIGIN}/sitemap-paginas.xml`]: () => new Response(pages),
  };
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    if (url === INDEXNOW_ENDPOINT) {
      posts.push(JSON.parse(String(init!.body)));
      return new Response("", { status: submit });
    }
    return over[url] ?? responses[url]?.() ?? new Response("", { status: 404 });
  }) as typeof fetch;
  return { posts, opts: { origin: ORIGIN, key: KEY, today: "2026-12-24", fetch: fakeFetch } };
}

describe("IndexNow", () => {
  it("lê endereço e data; página sem data fica vazia", () => {
    expect(parseSitemap(pages)).toEqual([
      { loc: `${ORIGIN}/`, lastmod: "2026-12-23" },
      { loc: `${ORIGIN}/sobre`, lastmod: "" },
    ]);
  });

  it("só as novas, as mudadas e as que saíram; data do dia do último aviso vai de novo", () => {
    const previous = { day: "2026-12-22", pages: { a: "2026-12-20", b: "2026-12-20", c: "2026-12-22", saiu: "2026-12-01", semData: "" } };
    expect(changedUrls({ a: "2026-12-20", b: "2026-12-23", c: "2026-12-22", nova: "2026-12-10", semData: "" }, previous)).toEqual(["b", "c", "nova", "saiu"]);
  });

  it("primeiro aviso manda tudo; o seguinte, sem mudança, não chama o IndexNow", async () => {
    const { posts, opts } = site();
    const first = await submitIndexNow(opts);
    expect(posts).toEqual([{ host: "guia.test", key: KEY, urlList: [`${ORIGIN}/`, `${ORIGIN}/sobre`] }]);
    if (first.status !== "sent") throw new Error(first.status);
    expect(await submitIndexNow({ ...opts, previous: first.state })).toMatchObject({ status: "unchanged", urls: [] });
    expect(posts).toHaveLength(1);
  });

  it("chave fora do ar: não envia nada", async () => {
    const { posts, opts } = site({ [`${ORIGIN}/${KEY}.txt`]: new Response("", { status: 404 }) });
    expect(await submitIndexNow(opts)).toEqual({ status: "key_missing" });
    expect(posts).toHaveLength(0);
  });

  it("recusa do IndexNow e sitemap vazio são erro, para o estado não avançar", async () => {
    await expect(submitIndexNow(site({}, 403).opts)).rejects.toThrow(/HTTP 403/);
    await expect(submitIndexNow(site({ [`${ORIGIN}/sitemap.xml`]: new Response("<sitemapindex/>") }).opts)).rejects.toThrow(/no pages/);
  });

  it("dry-run mostra o que iria, sem enviar", async () => {
    const { posts, opts } = site();
    expect(await submitIndexNow({ ...opts, dryRun: true })).toMatchObject({ status: "dry_run", urls: [`${ORIGIN}/`, `${ORIGIN}/sobre`] });
    expect(posts).toHaveLength(0);
  });
});
