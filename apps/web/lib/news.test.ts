import { guides } from "@qe/sites";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { NewsCards } from "@/components/news";
import { renderHtml } from "../test/render-page";
import { pageMetadata } from "./metadata";
import { brasiliaDay, isRecentNews, mergeNews } from "./news";

type Files = Parameters<typeof mergeNews>[0];
const file = (slug: string, publicar_em: string) => ({ slug, body: "Texto", frontmatter: { title: slug, description: "d", updated: "2026-12-28", publicar_em, resposta: "r", fontes: [] } }) as unknown as Files[number];
const story = (slug: string, date: string) => ({ slug, title: slug, description: "", lead: "", date, updated: date, sections: [], sources: [] });

describe("notícias do site (ADR-0038)", () => {
  it("a de data marcada só aparece no dia dela; ordem da mais nova; endereço repetido vale o arquivo", () => {
    const files = [file("a", "2026-12-29"), file("b", "2026-12-31")];
    const db = [story("c", "2026-12-30"), story("a", "2026-12-30")];
    expect(mergeNews(files, db, "2026-12-30").map((n) => n.slug)).toEqual(["c", "a"]);
    expect(mergeNews(files, db, "2026-12-31").map((n) => n.slug)).toEqual(["b", "c", "a"]);
  });
  it("texto do banco nunca vira MDX, e a revisão não fica antes da publicação", () => {
    const [n] = mergeNews([], [story("c", "2026-12-30")], "2026-12-30");
    expect(n!.body).toEqual({ sections: [] });
    expect(mergeNews([file("a", "2026-12-29")], [], "2026-12-30")[0]).toMatchObject({ date: "2026-12-29", updated: "2026-12-29" });
  });
  it("foto do banco que saiu do repositório: a notícia aparece sem ela, nos cartões, na página e nos metadados", async () => {
    const photo = (arquivo: string) => ({ arquivo, alt: "Rua da cidade", largura: 1280, altura: 853, credito: "Ana", licenca: "CC BY 4.0", fonte: "https://example.com/foto" });
    const [gone, kept] = mergeNews([], [{ ...story("a", "2026-12-30"), photo: photo("/fotos/tiradentes/renomeada.jpg") }, { ...story("b", "2026-12-30"), photo: photo("/fotos/tiradentes/rua-do-centro-historico.jpg") }], "2026-12-30");
    const html = await renderHtml(createElement(NewsCards, { items: [gone!, kept!] }));
    expect(html.match(/<img/g)).toHaveLength(1);
    const meta = (n: typeof gone) => pageMetadata(guides[0]!, { title: n!.title, description: "", path: "/x", photo: n!.photo });
    expect(meta(gone).openGraph).not.toHaveProperty("images");
    expect(meta(kept).openGraph).toHaveProperty("images");
  });
  it("foto de arquivo do repositório sem original continua sendo erro", () => {
    const f = file("a", "2026-12-29");
    (f.frontmatter as { foto?: unknown }).foto = { arquivo: "/fotos/tiradentes/renomeada.jpg", alt: "", largura: 1, altura: 1 };
    const [n] = mergeNews([f], [], "2026-12-30");
    expect(() => pageMetadata(guides[0]!, { title: "", description: "", path: "/x", photo: n!.photo })).toThrow(/sem versões/);
  });
  it("dia de Brasília e janela de 2 dias do Google Notícias", () => {
    expect(brasiliaDay(new Date("2026-12-30T02:00:00Z"))).toBe("2026-12-29");
    expect(isRecentNews("2026-12-28", "2026-12-30")).toBe(true);
    expect(isRecentNews("2026-12-27", "2026-12-30")).toBe(false);
  });
});
