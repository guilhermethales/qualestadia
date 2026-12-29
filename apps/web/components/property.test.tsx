import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadDemoCatalog } from "@qe/content";
import type { Property } from "@qe/domain";
import { PriceSection } from "./price-section";
import { ChannelButtons, PriceSummary, PropertyDescription, RatingsSection } from "./property";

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

describe("Onde reservar com várias casas (ADR-0029)", () => {
  const base = loadDemoCatalog("tiradentes").properties.find((p) => p.slug === "pousada-quintal-da-serra")!;
  const booking = base.links.find((l) => l.channel === "booking")!;
  const airbnb = base.links.find((l) => l.channel === "airbnb")!;
  const houses: Property = { ...base, links: [...["Casa 7", "Casa 1", "Casa 10"].map((unit, i) => ({ ...airbnb, id: i === 0 ? airbnb.id : `casa-${i}`, unit })), booking] };
  const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

  it("Booking em destaque e um link por casa, em ordem, com o canal para o leitor de tela", () => {
    const html = renderToStaticMarkup(<ChannelButtons property={houses} pageType="property" />);
    expect(html.match(/bg-accent /g)).toHaveLength(1);
    expect(text(html)).toBe("|Ver no Booking|Ver no Airbnb, por unidade:|Ver no Airbnb: |Casa 1|Ver no Airbnb: |Casa 7|Ver no Airbnb: |Casa 10|");
  });

  it("um anúncio por canal: os mesmos botões de sempre", () => {
    expect(text(renderToStaticMarkup(<ChannelButtons property={base} pageType="property" />))).toBe("|Ver no Booking|Ver no Airbnb|");
  });

  it("a nota de uma casa leva o nome dela", () => {
    expect(text(renderToStaticMarkup(<RatingsSection property={houses} />))).toContain("|Airbnb: Casa 7|");
  });

  it("o preço de uma casa leva o nome dela, recolhido e fora do card, mesmo sem faixa do Booking", () => {
    const price = { destinationName: "Tiradentes", neighbor: false };
    expect(text(renderToStaticMarkup(<PriceSummary property={houses} {...price} />))).not.toContain("Airbnb");
    const section = renderToStaticMarkup(<PriceSection property={{ ...houses, priceSamples: houses.priceSamples!.filter((s) => s.channel === "airbnb") }} {...price} benchmarks={{}} pageType="property" />);
    expect(section.indexOf("<details>")).toBeLessThan(section.indexOf("Casa 7"));
    expect(text(section)).toContain(`Uma noite em ${houses.name} (Casa 7) para`);
    // Sem anúncio da hospedagem toda, o preço das casas é o que há: aparece, com o nome.
    const only = { ...houses, links: houses.links.filter((l) => l.unit) };
    expect(text(renderToStaticMarkup(<PriceSummary property={only} {...price} />))).toContain("no Airbnb, Casa 7");
  });
});
