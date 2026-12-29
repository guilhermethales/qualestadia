/** Notícia do dia (ADR-0038): leitura das páginas, regras fixas, tentativas e o job em banco efêmero. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadDestinationConfig } from "@qe/content";
import { schema, type AnyDatabase } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import type { LlmClient } from "@qe/llm";
import { cityMentions, publishDailyNews, shortSlug, withdrawNews } from "./daily";
import { bingNewsSearch, isPublicUrl, pageText, parseRss, readPage, type NewsPage, type NewsReader } from "./reader";
import { revalidateNews } from "./revalidate";
import { draftProblems, loadNewsGuide, writeStory, type Draft } from "./write";

const FACT = "A feira de artesanato de Tiradentes acontece de 12 a 14 de abril de 2030 no Largo das Forras";
const COPY = "Os artesãos da região prometem mostrar peças de madeira, prata, tecido, cerâmica e ferro produzidas em oficinas familiares antigas";
const filler = "A organização confirmou a entrada livre e a montagem das barracas durante a manhã de sexta. ".repeat(6);
const page = (site: string, extra = ""): NewsPage => ({ url: `https://www.${site}/feira`, title: "Feira em Tiradentes", date: "2030-03-08", text: `${FACT}. ${filler}${extra} Tiradentes recebe 80 barracas. Tiradentes, MG.` });
const PAGES = [page("jornal-a.com.br", COPY), page("jornal-b.com.br")];

const body = (n: number) => Array.from({ length: n }, (_, i) => ["O evento ocupa a praça", "com bancas de moradores", "e visita aberta ao público", "durante os três dias"][i % 4]).join(" ");
const draft = (over: Partial<Draft> = {}): Draft => ({
  publicar: true,
  motivo: "",
  titulo: "Feira de artesanato de Tiradentes será em abril",
  descricao: "A feira ocupa o Largo das Forras de 12 a 14 de abril de 2030, com entrada livre.",
  lide: "Tiradentes recebe a feira de artesanato entre 12 e 14 de abril de 2030, no Largo das Forras, com entrada livre.",
  secoes: [{ titulo: "", paragrafos: [body(64)] }],
  fontes: [1, 2],
  fatos: [
    { afirmacao: "datas", fonte: 1, trecho: "de 12 a 14 de abril de 2030" },
    { afirmacao: "local", fonte: 2, trecho: "no Largo das Forras" },
    { afirmacao: "barracas", fonte: 2, trecho: "Tiradentes recebe 80 barracas" },
  ],
  foto: 1,
  ...over,
});
const ctx = { today: "2030-03-09", city: "Tiradentes" };
const problems = (over: Partial<Draft>, pages = PAGES) => draftProblems(draft(over), pages, ctx).join(" | ");

const usage = { promptTokens: 1, completionTokens: 1, costUsd: 0.01 };
/** Modelo falso: devolve as respostas em ordem e guarda os pedidos. */
function fakeLlm(...answers: unknown[]) {
  const asked: { name: string; user: string }[] = [];
  const llm = {
    json: async (r: { name: string; user: string }) => {
      asked.push(r);
      if (!answers.length) throw new Error("unexpected call");
      return { value: answers.shift(), usage };
    },
  } as unknown as LlmClient;
  return { llm, asked };
}
const OK = { problemas: [], aprovada: true };

describe("leitura", () => {
  it("RSS: endereço do veículo, título sem entidades e dia; item sem data ou de rede interna fica fora", () => {
    const item = (link: string, date = "Fri, 08 Mar 2030 12:00:00 GMT") => `<item><title>Feira &amp;amp; festa</title><link>${link}</link><pubDate>${date}</pubDate></item>`;
    const xml = `<rss>${item("http://www.bing.com/news/apiclick.aspx?a=1&amp;url=https%3a%2f%2fjornal.com.br%2fx&amp;c=2")}${item("http://www.bing.com/news/apiclick.aspx?url=http%3a%2f%2f10.0.0.1%2f")}${item("https://b.com.br/", "?")}</rss>`;
    expect(parseRss(xml)).toEqual([{ url: "https://jornal.com.br/x", title: "Feira &amp; festa", date: "2030-03-08" }]);
  });
  it.each(["http://localhost/x", "https://127.0.0.1/", "https://[::1]/", "https://db.railway.internal/", "https://a.com:8080/", "https://u:p@a.com/", "file:///etc/passwd", "https://intranet/"])("recusa endereço que não é público: %s", (u) => {
    expect(isPublicUrl(u)).toBe(false);
  });
  it("redirecionamento para a rede interna não é seguido", async () => {
    const calls: string[] = [];
    const doFetch = (async (u: string) => {
      calls.push(u);
      return new Response(null, { status: 302, headers: { location: "http://redis.railway.internal/" } });
    }) as unknown as typeof fetch;
    expect(await readPage({ url: "https://a.com.br/x", title: "t", date: "2030-03-08" }, doFetch)).toBeNull();
    expect(calls).toEqual(["https://a.com.br/x"]);
  });
  it("texto da página sem menu, script e rodapé", () => {
    const text = pageText(`<nav>menu</nav><article><h1>T&iacute;tulo</h1><script>x()</script><p>${"Texto da notícia. ".repeat(40)}</p></article><footer>rodapé</footer>`);
    expect(text).toMatch(/^Título\nTexto da notícia\./);
    expect(text).not.toMatch(/menu|x\(\)|rodapé/);
  });
  it("busca que não devolve RSS é erro", async () => {
    await expect(bingNewsSearch("x", (async () => new Response("<html>", { headers: { "content-type": "text/html" } })) as unknown as typeof fetch)).rejects.toThrow(/no RSS/);
  });
  it("rua, avenida e feriado com o nome da cidade não contam", () => {
    expect(cityMentions("Acidente na Avenida Tiradentes e na rua Tiradentes; feriado de Tiradentes", "Tiradentes")).toBe(0);
    expect(cityMentions("Tiradentes, em Minas, e a Mostra de Tiradentes", "Tiradentes")).toBe(2);
  });
});

describe("regras fixas", () => {
  it("rascunho correto passa", () => expect(problems({})).toBe(""));
  it.each([
    ["um site só", { fontes: [1] }, /2 sites/],
    ["página fora da lista", { fontes: [1, 2, 9] }, /não está na lista/],
    ["trecho inventado", { fatos: [{ afirmacao: "x", fonte: 1, trecho: "a entrada custa caro neste ano" }] }, /trecho não está/],
    ["número fora das páginas", { descricao: "A feira terá 95 barracas no Largo das Forras em abril." }, /números.*95/],
    ["preço", { descricao: "Entrada por R$ 80 no Largo das Forras, em abril de 2030." }, /dinheiro/],
    ["propaganda", { descricao: "A feira imperdível ocupa o Largo das Forras em abril." }, /propaganda/],
    ["crime", { descricao: "Suspeito é visto na feira do Largo das Forras em abril." }, /crime/],
    ["marcação", { descricao: "Veja <b>a feira</b> no Largo das Forras em abril." }, /marcação/],
    ["corpo curto", { secoes: [{ titulo: "", paragrafos: ["Curto."] }] }, /corpo com 1 palavras/],
  ] as [string, Partial<Draft>, RegExp][])("reprova: %s", (_, over, why) => expect(problems(over)).toMatch(why));
  it("frase copiada reprova; sequência só de datas e palavras de ligação, não", () => {
    expect(problems({ secoes: [{ titulo: "", paragrafos: [body(64), COPY] }] })).toMatch(/trecho copiado/);
    const dates = "de 12 a 14 de abril de 2030 e de 12 a 14 de abril de 2030 com entrada";
    expect(problems({ secoes: [{ titulo: "", paragrafos: [body(64), dates] }] }, [page("a.com.br", dates), PAGES[1]!])).toBe("");
  });
});

describe("escrita", () => {
  const input = { ...ctx, uf: "MG", pages: PAGES, published: [], photos: ["Largo"] };
  const guide = loadNewsGuide();
  it("a correção recebe a versão anterior e os problemas; o avaliador também pode devolver", async () => {
    const { llm, asked } = fakeLlm(draft({ fontes: [1] }), draft(), { problemas: ["data errada"], aprovada: false }, draft(), OK);
    expect(await writeStory(llm, guide, input)).toMatchObject({ status: "approved", attempts: 3 });
    expect(asked.map((a) => a.name)).toEqual(["noticia", "noticia", "conferencia", "noticia", "conferencia"]);
    expect(asked[1]!.user).toMatch(/Versão anterior[\s\S]*2 sites/);
    expect(asked[3]!.user).toContain("data errada");
  });
  it("três reprovações: não há notícia; sem fato novo: nada", async () => {
    const bad = draft({ fontes: [1] });
    expect(await writeStory(fakeLlm(bad, bad, bad).llm, guide, input)).toMatchObject({ status: "rejected" });
    expect(await writeStory(fakeLlm({ ...bad, publicar: false, motivo: "sem fato" }).llm, guide, input)).toMatchObject({ status: "nothing", problems: ["sem fato"] });
  });
  it("aprovada com problema listado conta como reprovada", async () => {
    const answers = [1, 2, 3].flatMap(() => [draft(), { problemas: ["x"], aprovada: true }]);
    expect(await writeStory(fakeLlm(...answers).llm, guide, input)).toMatchObject({ status: "rejected" });
  });
});

describe("news.daily", () => {
  let db: AnyDatabase;
  let client: Awaited<ReturnType<typeof createTestDb>>["client"];
  const config = loadDestinationConfig("tiradentes");
  const now = new Date("2030-03-09T10:20:00Z");
  const reader: NewsReader = { search: async () => PAGES.map(({ url, title, date }) => ({ url, title, date })), read: async (p) => PAGES.find((x) => x.url === p.url) ?? null };
  const run = (llm: LlmClient, over: object = {}) => publishDailyNews(db, { config, guide: loadNewsGuide(), reader, llm, now, ...over });

  beforeAll(async () => {
    ({ db, client } = await createTestDb());
    await client.exec("SET ROLE qe_worker");
  }, 60_000);
  beforeEach(() => db.delete(schema.pubNews));
  afterAll(() => client.close());

  it("publica uma por dia, com as fontes; a segunda rodada do dia não chama o modelo", async () => {
    const r = await run(fakeLlm(draft(), OK).llm);
    expect(r).toMatchObject({ status: "published", day: "2030-03-09", story: { slug: "feira-de-artesanato-de-tiradentes-sera-em-abril", sources: [{ url: PAGES[0]!.url }, { url: PAGES[1]!.url }] } });
    expect(r.story!.photo?.arquivo).toMatch(/^\/fotos\//);
    expect(await db.select().from(schema.pubNews)).toHaveLength(1);
    expect(await run(fakeLlm().llm)).toMatchObject({ status: "already" });
  });
  it("prévia não grava; página velha ou já usada não volta, nem de notícia retirada", async () => {
    expect(await run(fakeLlm(draft(), OK).llm, { dryRun: true })).toMatchObject({ status: "published" });
    expect(await db.select().from(schema.pubNews)).toHaveLength(0);
    expect(await run(fakeLlm().llm, { now: new Date("2030-03-20T10:20:00Z") })).toMatchObject({ status: "nothing", found: 0 });
    const { story } = await run(fakeLlm(draft(), OK).llm);
    expect(await withdrawNews(db, "tiradentes", story!.slug)).toBe(true);
    expect(await withdrawNews(db, "tiradentes", "nao-existe")).toBe(false);
    expect(await run(fakeLlm().llm, { now: new Date("2030-03-11T10:20:00Z") })).toMatchObject({ status: "nothing", found: 0 });
  });
  it("dia sim, dia não: folga no dia seguinte, sem chamar o modelo; no outro, volta a procurar", async () => {
    await run(fakeLlm(draft(), OK).llm);
    expect(await run(fakeLlm().llm, { now: new Date("2030-03-10T10:20:00Z") })).toMatchObject({ status: "rest", found: 0 });
    expect(await run(fakeLlm().llm, { now: new Date("2030-03-11T10:20:00Z") })).toMatchObject({ status: "nothing" });
  });
  it("intervalo_dias: 3 dá dois dias de folga, antes e depois", async () => {
    const every3 = { config: { ...config, news: { ...config.news!, everyDays: 3 } } };
    await run(fakeLlm(draft(), OK).llm, every3);
    for (const [day, status] of [["07", "rest"], ["10", "rest"], ["11", "rest"], ["12", "nothing"]]) expect(await run(fakeLlm().llm, { ...every3, now: new Date(`2030-03-${day}T10:20:00Z`) })).toMatchObject({ status });
  });
  it("sem intervalo_dias, dia sim, dia não", () => {
    expect(config.news!.everyDays).toBe(2);
    expect(loadDestinationConfig("gramado").news!.everyDays).toBe(3);
  });
  it("folga também na véspera e no dia seguinte de notícia com data marcada", async () => {
    // 29/12 e 31/12/2026 têm arquivo em content/tiradentes/noticias.
    for (const [day, status] of [["28", "rest"], ["29", "scheduled"], ["30", "rest"], ["31", "scheduled"]]) expect(await run(fakeLlm().llm, { now: new Date(`2026-12-${day}T10:20:00Z`) })).toMatchObject({ status });
  });
  it("todas as buscas falham: erro, para o job tentar de novo e alertar", async () => {
    const broken = { ...reader, search: async () => Promise.reject(new Error("HTTP 500")) };
    await expect(run(fakeLlm().llm, { reader: broken })).rejects.toThrow(/every news search failed/);
  });
  it("endereço curto não corta palavra", () => {
    expect(shortSlug("Mostra de Cinema de Tiradentes tem 30ª edição em janeiro de 2027")).not.toMatch(/-2$|-20$|-202$/);
    expect(shortSlug("Mostra de Cinema de Tiradentes tem 30ª edição em janeiro de 2027").length).toBeLessThan(60);
  });
  it("aviso ao site: marca do destino; resposta ruim é erro", async () => {
    let sent = "";
    const ok = (async (_: string, init: RequestInit) => ((sent = String(init.body)), new Response("{}"))) as unknown as typeof fetch;
    await revalidateNews("tiradentes", { endpoint: "https://x/api/revalidate", secret: "s", fetch: ok });
    expect(JSON.parse(sent)).toEqual({ tags: ["news:tiradentes"] });
    await expect(revalidateNews("tiradentes", { endpoint: "https://x", secret: "s", fetch: (async () => new Response("", { status: 401 })) as unknown as typeof fetch })).rejects.toThrow(/401/);
  });
});
