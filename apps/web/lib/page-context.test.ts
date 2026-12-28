import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createPageEnricher, pageContext } from "./page-context";

/** Endereço público de cada `page.tsx` do site (`/filtrar` é interno: no navegador, é `/hospedagens`). */
const routes = readdirSync(fileURLToPath(new URL("../app/[site]", import.meta.url)), { recursive: true, encoding: "utf8" })
  .filter((f) => /(^|\/)page\.tsx$/.test(f))
  .map((f) => `/${f.replace(/\/?page\.tsx$/, "").replace(/\[[^\]]+\]/g, "x")}`)
  .filter((r) => r !== "/filtrar");

describe("pageContext", () => {
  it("toda página do site tem tipo", () => {
    expect(routes.length).toBeGreaterThan(20);
    expect(routes.filter((r) => pageContext(r).page_type === "other")).toEqual([]);
  });

  it("usa os mesmos nomes dos eventos das páginas", () => {
    expect(pageContext("/")).toEqual({ page_type: "home" });
    expect(pageContext("/hospedagem/pousada-x")).toEqual({ page_type: "property", page_slug: "pousada-x" });
    expect(pageContext("/hospedagens")).toEqual({ page_type: "catalog" });
    expect(pageContext("/hospedagens/com-piscina/")).toEqual({ page_type: "facet", page_slug: "com-piscina" });
    expect(pageContext("/perto-de/largo")).toEqual({ page_type: "poi", page_slug: "largo" });
    expect(pageContext("/o-que-fazer/serra")).toEqual({ page_type: "tour", page_slug: "serra" });
    expect(pageContext("/o-que-fazer/trilhas")).toEqual({ page_type: "tours", page_slug: "trilhas" });
    expect(pageContext("/o-que-fazer/roteiros")).toEqual({ page_type: "itineraries" });
    expect(pageContext("/o-que-fazer/roteiros/2-dias")).toEqual({ page_type: "itinerary", page_slug: "2-dias" });
  });

  it("caminho desconhecido vira other", () => {
    for (const p of ["/nao-existe", "/constructor", "/hospedagem", "/hospedagem/a/b", "/sobre/x"]) expect(pageContext(p)).toEqual({ page_type: "other" });
  });
});

describe("createPageEnricher", () => {
  const origin = "https://guia.com.br";

  it("completa o $pageview, sem trocar o que o evento já traz", () => {
    const enrich = createPageEnricher(origin, "");
    expect(enrich("$pageview", "/selecoes/hidro", { a: 1 })).toEqual({ page_type: "collection", page_slug: "hidro", a: 1 });
    expect(enrich("collection_viewed", "/selecoes/hidro", { page_type: "x" })).toMatchObject({ page_type: "x", page_slug: "hidro" });
  });

  it("a ficha diz de que página a pessoa veio, qualquer que seja a ordem dos eventos", () => {
    const enrich = createPageEnricher(origin, "");
    enrich("$pageview", "/perto-de/largo", {});
    const viewed = enrich("property_viewed", "/hospedagem/a", {});
    expect(viewed).toMatchObject({ from_list_type: "poi", from_list_slug: "largo" });
    enrich("$pageview", "/hospedagem/a", {});
    expect(enrich("property_viewed", "/hospedagem/a", {})).toMatchObject({ from_list_type: "poi" });
  });

  it("em outra aba, vale o referrer do próprio site; de fora, não há origem", () => {
    expect(createPageEnricher(origin, `${origin}/hospedagens?f=x`)("property_viewed", "/hospedagem/a", {})).toMatchObject({ from_list_type: "catalog", from_list_slug: null });
    for (const r of ["", "https://google.com/hospedagens"])
      expect(createPageEnricher(origin, r)("property_viewed", "/hospedagem/a", {})).not.toHaveProperty("from_list_type");
  });
});
