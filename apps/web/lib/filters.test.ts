import { describe, expect, it } from "vitest";
import { loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import { applyCriteria, filterStateToCriteria } from "@qe/domain";
import { activeFilters, quickFilters } from "./filters";

const config = loadDestinationConfig("tiradentes");
const all = loadDemoCatalog("tiradentes").properties.filter((p) => p.status === "published");
const count = (tokens: string[], walkMax?: number) => applyCriteria(all, filterStateToCriteria(config, { tokens, walkMax })).length;

describe("filtros rápidos", () => {
  it("cada um conta quantas ficam se for somado aos ligados; o que zera some", () => {
    const quick = quickFilters(all, config, { tokens: [] });
    expect(quick.length).toBeGreaterThan(0);
    for (const q of quick) expect(q.count).toBeGreaterThan(0);
    const pousada = quick.find((q) => q.key === "pousada");
    expect(pousada).toMatchObject({ on: false, count: count(["pousada"]), href: "/hospedagens?f=pousada" });
    const ate10 = quick.find((q) => q.key === "ate-10");
    expect(ate10).toMatchObject({ count: count([], 10), href: "/hospedagens?ate=10" });
  });

  it("com filtros ligados: soma ao estado, tokens em ordem; o ligado desliga e não tem contagem", () => {
    const quick = quickFilters(all, config, { tokens: ["vaga-no-local"], walkMax: 15 });
    const pousada = quick.find((q) => q.key === "pousada");
    if (pousada) expect(pousada).toMatchObject({ count: count(["pousada", "vaga-no-local"], 15), href: "/hospedagens?f=pousada%2Cvaga-no-local&ate=15" });
    expect(quick.find((q) => q.key === "vaga-no-local")).toMatchObject({ on: true, href: "/hospedagens?ate=15" });
    expect(quick.find((q) => q.key === "vaga-no-local")).not.toHaveProperty("count");
    expect(quick.find((q) => q.key === "ate-15")).toMatchObject({ on: true, href: "/hospedagens?f=vaga-no-local" });
  });

  it("filtros ligados, cada um com o link sem ele", () => {
    const active = activeFilters(config, { tokens: ["casa-inteira", "piscina"], walkMax: 10 }, (m) => `Até ${m} min`);
    expect(active).toEqual([
      { key: "ate", label: "Até 10 min", href: "/hospedagens?f=casa-inteira%2Cpiscina" },
      { key: "casa-inteira", label: "Casa inteira", href: "/hospedagens?f=piscina&ate=10" },
      { key: "piscina", label: "Piscina", href: "/hospedagens?f=casa-inteira&ate=10" },
    ]);
  });
});
