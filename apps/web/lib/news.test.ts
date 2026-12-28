import { describe, expect, it } from "vitest";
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
  it("dia de Brasília e janela de 2 dias do Google Notícias", () => {
    expect(brasiliaDay(new Date("2026-12-30T02:00:00Z"))).toBe("2026-12-29");
    expect(isRecentNews("2026-12-28", "2026-12-30")).toBe(true);
    expect(isRecentNews("2026-12-27", "2026-12-30")).toBe(false);
  });
});
