/** `robots.txt` (ADR-0052): fora as combinações de filtro e o `/ir/`; dentro, todo o resto. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import { guides } from "@qe/sites";
import { quickFilters } from "@/lib/filters";
import { GET } from "./route";

const robots = async (site: string) =>
  (await GET(new Request("https://exemplo.com.br/robots.txt"), { params: Promise.resolve({ site }) })).text();

/** Regras do RFC 9309 que usamos: prefixo do caminho com a query, e `*` para qualquer trecho. */
function allowed(body: string, path: string): boolean {
  const rules = [...body.matchAll(/^Disallow: (.+)$/gm)].map((m) => m[1]!);
  return !rules.some((rule) => new RegExp(`^${rule.split("*").map((part) => part.replace(/[.?+^$()[\]{}|\\]/g, "\\$&")).join(".*")}`).test(path));
}

beforeEach(() => vi.stubEnv("QE_ENV", "production"));
afterEach(() => vi.unstubAllEnvs());

const open = guides.filter((g) => g.hosts.production.length > 0);

describe.each(open.map((g) => [g.slug, g] as const))("robots.txt de %s", (slug, guide) => {
  it.each([
    "/hospedagens?f=piscina",
    "/hospedagens?f=piscina%2Cpousada&ate=10",
    "/hospedagens?ate=10",
    "/hospedagens?ate=10&f=piscina",
    "/hospedagens?utm_source=x&f=piscina",
    "/hospedagens?utm_source=x&y=1&ate=5",
    "/hospedagens?f=a&f=b",
    "/ir/6852c263-a3d0-5a55-a4ce-23d374fce96e",
  ])("barra %s", async (path) => {
    expect(allowed(await robots(slug), path)).toBe(false);
  });

  it("libera a lista sem filtro, as listas com endereço próprio, as fichas e os sitemaps", async () => {
    const body = await robots(slug);
    const facets = loadDestinationConfig(guide.destination).landings.map((l) => `/hospedagens/${l.slug}`);
    for (const path of [
      "/",
      "/hospedagens",
      "/hospedagens?utm_source=x",
      "/hospedagens?pdf=1",
      ...facets,
      "/hospedagem/pousada-x",
      "/perto-de/largo-das-forras",
      "/regioes/centro-historico",
      "/selecoes/pousadas-com-piscina",
      "/ranking",
      "/sitemap.xml",
      "/sitemap-hospedagens.xml",
    ])
      expect(allowed(body, path), path).toBe(true);
    expect(body).toContain(`Sitemap: https://${guide.hosts.production[0]}/sitemap.xml`);
  });
});

it("todo filtro rápido que a página oferece está barrado", async () => {
  const body = await robots("tiradentes");
  const links = quickFilters(loadDemoCatalog("tiradentes").properties, loadDestinationConfig("tiradentes"), { tokens: ["piscina"], walkMax: 10 }).map((f) => f.href);
  expect(links.length).toBeGreaterThan(3);
  for (const href of links) expect(allowed(body, href), href).toBe(false);
});

it("fora da produção, bloqueia tudo", async () => {
  vi.stubEnv("QE_ENV", "staging");
  expect(await robots("tiradentes")).toBe("User-agent: *\nDisallow: /\n");
});
