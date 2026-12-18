/**
 * Fatia de Tiradentes (docs/arquitetura.md §6) sobre o catálogo fictício.
 * Os mesmos casos viram testes de equivalência com o DbCatalogReader na F1.
 */
import { describe, expect, it, afterEach } from "vitest";
import { loadSelection } from "@qe/content";
import { describeRoomAttribute, effectiveMeasurement, formatWalk } from "@qe/domain";
import { assertSourceAllowed, JsonCatalogReader } from "./index";

const reader = new JsonCatalogReader();

describe("fatia Tiradentes", () => {
  it("seleção 'hidro a até 15 min do Largo das Forras' traz 4 pousadas, ordenadas por tempo", async () => {
    const sel = loadSelection("tiradentes", "hidro-a-15-min-do-largo-das-forras")!;
    const list = await reader.listProperties("tiradentes", { criteria: sel.criteria, sort: sel.sort });
    expect(list.map((p) => p.slug)).toEqual([
      "pousada-sobrado-das-forras",
      "pousada-casarao-ouro-velho",
      "pousada-recanto-santo-antonio",
      "pousada-varanda-do-rio",
    ]);
  });

  it("hidro só numa categoria: o texto afirma 'só' quando todas as outras são conhecidas", async () => {
    const p = await reader.getProperty("tiradentes", "pousada-sobrado-das-forras");
    expect(describeRoomAttribute(p!, "banheira_hidromassagem", "Banheira de hidromassagem")).toBe(
      "Banheira de hidromassagem só no quarto Luxo",
    );
  });

  it("estado desconhecido não satisfaz o filtro (Beco do Ouro fica fora)", async () => {
    const sel = loadSelection("tiradentes", "hidro-a-15-min-do-largo-das-forras")!;
    const list = await reader.listProperties("tiradentes", { criteria: sel.criteria });
    expect(list.some((p) => p.slug === "pousada-beco-do-ouro")).toBe(false);
  });

  it("rascunho reprovado no portão não aparece e não tem página", async () => {
    const all = await reader.listProperties("tiradentes");
    expect(all.some((p) => p.slug === "pousada-ladeira-do-sol")).toBe(false);
    expect(await reader.getProperty("tiradentes", "pousada-ladeira-do-sol")).toBeNull();
  });

  it("tempo exibido vem da rota, com ladeira", async () => {
    const p = await reader.getProperty("tiradentes", "pousada-recanto-santo-antonio");
    const m = effectiveMeasurement(p!, { place: "largo-das-forras" }, "walk");
    expect(m?.method).not.toBe("straight_line");
    expect(formatWalk(m)).toMatch(/^9 min a pé · 700 m · ladeira forte$/);
  });

  it("link de saída é encontrado pelo id e conhece a hospedagem", async () => {
    const p = await reader.getProperty("tiradentes", "pousada-sobrado-das-forras");
    const link = p!.links[0]!;
    const found = await reader.findLink(link.id);
    expect(found?.property.slug).toBe("pousada-sobrado-das-forras");
  });
});

describe("trava de produção", () => {
  const prev = process.env.QE_ENV;
  afterEach(() => {
    process.env.QE_ENV = prev;
  });
  it("produção recusa o catálogo JSON", () => {
    process.env.QE_ENV = "production";
    expect(() => assertSourceAllowed("json")).toThrow();
  });
});
