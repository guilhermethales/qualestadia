import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PropertyDescription } from "./property";

describe("PropertyDescription", () => {
  const description = { text: "Pousada com jardim.\n\nO chalé fica no térreo.", generatedAt: "2026-12-10" };

  it("mostra os parágrafos, a origem nos anúncios e o link para a metodologia", () => {
    const html = renderToStaticMarkup(<PropertyDescription property={{ description }} />);
    expect(html).toContain("<p>Pousada com jardim.</p><p>O chalé fica no térreo.</p>");
    expect(html).toContain("Descrição baseada nos anúncios da hospedagem.");
    expect(html).not.toContain("IA");
    expect(html).not.toContain("10/12/2026");
    expect(html).toContain('href="/como-medimos#descricao"');
  });

  it("dá prioridade ao resumo da equipe e omite a referência aos anúncios", () => {
    const summary = "Resumo da equipe.";
    const html = renderToStaticMarkup(<PropertyDescription property={{ summary, description }} />);
    expect(html).toContain(summary);
    expect(html).not.toContain("Pousada com jardim");
    expect(html).not.toContain("anúncios");
  });

  it("não deixa um bloco vazio na ficha sem texto", () => {
    expect(renderToStaticMarkup(<PropertyDescription property={{}} />)).toBe("");
  });
});
