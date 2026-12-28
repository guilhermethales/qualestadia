/** Regras puras da publicação: redirects e portão por hospedagem. */
import { describe, expect, it } from "vitest";
import { loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import type { Property } from "@qe/domain";
import { propertyGate } from "./gates";
import { computeRedirects } from "./redirects";

describe("computeRedirects", () => {
  const h = (slug: string, propertyId: string) => ({ slug, propertyId });

  it("encurta cadeias, segue junções e só aponta para página que existe na versão", () => {
    const out = computeRedirects({
      history: [h("a", "1"), h("b", "1"), h("c", "1"), h("velha", "2"), h("sumiu", "3"), h("fechou-antes", "4")],
      live: new Map([["1", "c"]]),
      closed: new Map([["4", "fechada"]]),
      mergedInto: new Map([["2", "1"]]),
    });
    expect(out).toEqual([
      { fromPath: "/hospedagem/a", toPath: "/hospedagem/c" },
      { fromPath: "/hospedagem/b", toPath: "/hospedagem/c" },
      { fromPath: "/hospedagem/fechou-antes", toPath: "/hospedagem/fechada" },
      { fromPath: "/hospedagem/velha", toPath: "/hospedagem/c" },
    ]);
  });

  it("slug ocupado por página viva não redireciona; ciclo de junção não trava", () => {
    const out = computeRedirects({
      history: [h("x", "1"), h("y", "2")],
      live: new Map([["9", "x"]]),
      closed: new Map(),
      mergedInto: new Map([
        ["1", "2"],
        ["2", "1"],
      ]),
    });
    expect(out).toEqual([]);
  });
});

describe("propertyGate", () => {
  const config = loadDestinationConfig("tiradentes");
  // Documento fictício completo, como se fosse real: link com URL do domínio do canal.
  const base = (): Property => {
    const p = loadDemoCatalog("tiradentes").properties.find((x) => x.slug === "pousada-sobrado-das-forras")!;
    return { ...p, isDemo: false, links: [{ ...p.links[0]!, url: "https://www.booking.com/hotel/br/sobrado-das-forras.html" }] };
  };
  const ctx = { config, wasPublished: false, pendingMerge: false, locationConflict: false };

  it("documento completo publica", () => {
    expect(propertyGate(base(), ctx)).toEqual([]);
  });

  it("junção pendente segura só quem não tem coordenada exata (ADR-0029)", () => {
    expect(propertyGate(base(), { ...ctx, pendingMerge: true })).toEqual([]);
    expect(propertyGate({ ...base(), locationPrecision: "approx" }, { ...ctx, pendingMerge: true })).toEqual(["pending_merge"]);
  });

  it("sem link: não entra no ar, mas quem já está no ar continua (ADR-0020)", () => {
    // Sem link, a nota, a lista de comodidades e as regras do anúncio também saem (são presas ao link).
    const { ratings: _ratings, listingAmenities: _amenities, listingRules: _rules, ...rest } = base();
    const noLinks = { ...rest, links: [] };
    expect(propertyGate(noLinks, ctx)).toEqual(["few_channels"]);
    expect(propertyGate(noLinks, { ...ctx, wasPublished: true })).toEqual([]);
  });

  it("atributo obrigatório desconhecido e documento fora do schema", () => {
    const { estacionamento: _, ...attributes } = base().attributes;
    expect(propertyGate({ ...base(), attributes }, ctx)).toEqual(["required_attribute_unknown"]);
    expect(propertyGate({ ...base(), name: "" }, ctx)).toEqual(["invalid_document"]);
  });
});
