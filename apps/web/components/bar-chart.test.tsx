import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BarChart } from "./bar-chart";
import { Mdx } from "./mdx";

describe("Grafico", () => {
  it("escreve cada valor no HTML, com a unidade e a fonte", () => {
    const html = renderToStaticMarkup(<BarChart titulo="Chuva" unidade="mm" linhas={[["Junho", 305.7], ["Novembro", 32.5]]} fonte="INMET" url="https://portal.inmet.gov.br/normais" />);
    expect(html).toContain("305,7 mm");
    expect(html).toContain("32,5 mm");
    expect(html).toContain("width:max(2px, 60.0%)");
    expect(html).toContain('href="https://portal.inmet.gov.br/normais"');
  });

  it("aceita texto no lugar do número, zero e destaque; recusa valor inválido", () => {
    const chart = (linhas: [string, number, string?][]) => renderToStaticMarkup(<BarChart titulo="Marés" linhas={linhas} destaque={["Setembro"]} fonte="Tábua" />);
    const html = chart([["Setembro", 7, "7 dias"], ["Novembro", 0, "nenhum"]]);
    expect(html).toContain("7 dias");
    expect(html).toContain("nenhum");
    expect(html).toContain("bg-accent/35");
    expect(() => chart([["Junho", Number.NaN]])).toThrow("Marés");
  });

  it("funciona dentro do MDX", async () => {
    const html = renderToStaticMarkup(await Mdx({ source: '<Grafico titulo="Km" linhas={[["Lage", 2.7]]} unidade="km" fonte="OSM" />' }));
    expect(html).toContain("2,7 km");
  });
});
