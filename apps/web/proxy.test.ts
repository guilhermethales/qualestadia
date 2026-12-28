/** proxy.ts: 301 de slug antigo, 410 de encerrada e `/api/revalidate` sem a senha do staging. */
import { NextRequest } from "next/server";
import { INDEXNOW_KEY } from "@qe/sites";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const routing = vi.fn();
vi.mock("@qe/catalog", () => ({ getCatalogReader: () => ({ routing }) }));

const HOST = "tiradentes.localhost:3000";
const req = (path: string, headers: Record<string, string> = {}) => new NextRequest(`http://${HOST}${path}`, { headers: { host: HOST, ...headers } });

/** Módulo novo a cada teste: o cache de 1 min do proxy não vaza entre eles. */
async function load() {
  vi.resetModules();
  return (await import("./proxy")).proxy;
}

beforeEach(() => {
  vi.stubEnv("QE_ENV", "development");
  vi.stubEnv("SITE_PASSWORD", "");
  routing.mockReset();
  routing.mockResolvedValue({ redirects: { "/hospedagem/antiga": "/hospedagem/nova" }, closed: ["fechada"] });
});
afterEach(() => vi.unstubAllEnvs());

describe("proxy: fichas da versão no ar", () => {
  it("slug antigo responde 301 para o atual, mantendo a query", async () => {
    const proxy = await load();
    const res = await proxy(req("/hospedagem/antiga?utm_source=x"));
    expect(res.status).toBe(301);
    expect(new URL(res.headers.get("location")!).pathname + new URL(res.headers.get("location")!).search).toBe("/hospedagem/nova?utm_source=x");
    expect(routing).toHaveBeenCalledWith("tiradentes");
  });

  it("encerrada é reescrita para a rota do 410; ficha viva segue o caminho normal", async () => {
    const proxy = await load();
    const closed = await proxy(req("/hospedagem/fechada"));
    expect(new URL(closed.headers.get("x-middleware-rewrite")!).pathname).toBe("/tiradentes/encerrada/fechada");
    const live = await proxy(req("/hospedagem/viva"));
    expect(new URL(live.headers.get("x-middleware-rewrite")!).pathname).toBe("/tiradentes/hospedagem/viva");
    // Uma leitura por destino dentro do minuto.
    expect(routing).toHaveBeenCalledTimes(1);
  });

  it("só consulta para fichas do guia", async () => {
    const proxy = await load();
    await proxy(req("/hospedagens"));
    await proxy(req("/selecoes/antiga"));
    expect(routing).not.toHaveBeenCalled();
  });

  it("erro na leitura não derruba a ficha e é tentado de novo na próxima requisição", async () => {
    const proxy = await load();
    routing.mockRejectedValueOnce(new Error("banco fora"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await proxy(req("/hospedagem/antiga"));
    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe("/tiradentes/hospedagem/antiga");
    expect((await proxy(req("/hospedagem/antiga"))).status).toBe(301);
  });

  it("a chave do IndexNow responde em texto, no host do site", async () => {
    const proxy = await load();
    const res = await proxy(req(`/${INDEXNOW_KEY}.txt`));
    expect([res.status, await res.text()]).toEqual([200, INDEXNOW_KEY]);
  });

  it("os ícones vão para a rota do site de cada host", async () => {
    const proxy = await load();
    for (const file of ["favicon.ico", "favicon.svg", "apple-touch-icon.png"]) {
      const guide = await proxy(req(`/${file}`));
      expect(new URL(guide.headers.get("x-middleware-rewrite")!).pathname).toBe(`/tiradentes/favicon/${file}`);
      const portal = await proxy(new NextRequest(`http://localhost:3000/${file}`, { headers: { host: "localhost:3000" } }));
      expect(new URL(portal.headers.get("x-middleware-rewrite")!).pathname).toBe(`/portal/favicon/${file}`);
    }
  });

  it("/api/revalidate dispensa a senha do staging (tem o próprio segredo); o resto não", async () => {
    vi.stubEnv("SITE_PASSWORD", "segredo");
    const proxy = await load();
    const remote = { "x-forwarded-host": "tiradentes.exemplo.test" };
    expect((await proxy(req("/api/revalidate", remote))).status).not.toBe(401);
    expect((await proxy(req("/hospedagens", remote))).status).toBe(401);
  });
});

describe("proxy: produção antes da abertura", () => {
  const PROD = { host: "ondeficaremtiradentes.com.br" };
  const basic = (pass: string) => ({ ...PROD, authorization: `Basic ${btoa(`qualquer:${pass}`)}` });

  it("com SITE_PASSWORD, pede a senha e manda noindex, como o staging", async () => {
    vi.stubEnv("QE_ENV", "production");
    vi.stubEnv("SITE_PASSWORD", "segredo");
    const proxy = await load();
    expect((await proxy(req("/hospedagens", PROD))).status).toBe(401);
    expect((await proxy(req("/hospedagens", basic("errada")))).status).toBe(401);
    expect((await proxy(req("/api/revalidate", PROD))).status).not.toBe(401);
    const ok = await proxy(req("/hospedagens", basic("segredo")));
    expect(ok.status).not.toBe(401);
    expect(new URL(ok.headers.get("x-middleware-rewrite")!).pathname).toBe("/tiradentes/hospedagens");
    expect(ok.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("sem SITE_PASSWORD, abre e só marca noindex nas combinações de filtro", async () => {
    vi.stubEnv("QE_ENV", "production");
    const proxy = await load();
    const page = await proxy(req("/hospedagens", PROD));
    expect(page.status).not.toBe(401);
    expect(page.headers.get("X-Robots-Tag")).toBeNull();
    expect((await proxy(req("/hospedagens?f=hidro", PROD))).headers.get("X-Robots-Tag")).toBe("noindex, follow");
  });
});

describe("proxy: sitemap", () => {
  it("/sitemap.xml vai para a rota do índice do site (o Next reserva a pasta sitemap.xml)", async () => {
    const proxy = await load();
    const res = await proxy(req("/sitemap.xml"));
    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe("/tiradentes/sitemap-index.xml");
    const part = await proxy(req("/sitemap-hospedagens.xml"));
    expect(new URL(part.headers.get("x-middleware-rewrite")!).pathname).toBe("/tiradentes/sitemap-hospedagens.xml");
  });
});
