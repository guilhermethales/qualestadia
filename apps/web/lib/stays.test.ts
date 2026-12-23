import { describe, expect, it } from "vitest";
import { loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import type { Place, Property, Region } from "@qe/domain";
import { similarIndex, stayPicks } from "./stays";

const base = loadDemoCatalog("tiradentes").properties[0]!;
const config = loadDestinationConfig("tiradentes");
const anchor = { slug: "largo-das-forras", name: "Largo das Forras", article: "o", kind: "praca", lat: 0, lng: 0, isAnchor: true, attributes: {} } as unknown as Place;
const regions = [{ slug: "centro", name: "Centro Histórico" }] as Region[];
const pool = { attributes: { piscina: { state: "yes" as const } } };

function prop(id: string, walkMin: number | undefined, over: Partial<Property> = {}): Property {
  return {
    ...base, id, slug: id, name: id, kind: "pousada", region: "centro", locationPrecision: "listing",
    attributes: {}, rooms: [], highlights: [], sponsored: undefined,
    measurements: walkMin === undefined ? [] : [{ target: { place: anchor.slug }, mode: "walk", method: "route_osm", state: "yes", durationS: walkMin * 60, distanceM: walkMin * 75, slopeClass: "flat", computedAt: "2026-12-01" }],
    ...over,
  };
}
const slugs = (xs: Property[] | undefined) => xs?.map((p) => p.slug);

describe("hospedagens nas páginas de conteúdo", () => {
  const props = [prop("a", 1), prop("b", 2, pool), prop("c", 4, pool), prop("d", 9), prop("e", 10), prop("f", 14, pool), prop("g", undefined, pool)];
  const spec = { titulo: "Com piscina", motivo: "Para descansar depois do passeio.", filtros: ["piscina"] };

  it("sem assunto, as mais perto da âncora, com link para a página dela", () => {
    const r = stayPicks(props, config, [anchor]);
    expect(slugs(r?.items)).toEqual(["a", "b", "c", "d"]);
    expect(r).toMatchObject({ href: "/perto-de/largo-das-forras", linkLabel: "Ver as 5 hospedagens" });
  });

  it("com assunto, o recorte e o link abrem a mesma lista", () => {
    const r = stayPicks(props, config, [anchor], { ...spec, ate_min: 15 });
    expect(slugs(r?.items)).toEqual(["b", "c", "f"]);
    expect(r).toMatchObject({ title: "Com piscina", href: "/hospedagens?f=piscina&ate=15" });
    expect(stayPicks(props, config, [anchor], spec)?.href).toBe("/hospedagens/com-piscina");
  });

  it("recorte com menos de 3 volta ao padrão, e destino quase vazio não mostra nada", () => {
    expect(stayPicks(props, config, [anchor], { ...spec, ate_min: 5 })?.title).toBe("Onde ficar em Tiradentes");
    expect(stayPicks(props.slice(0, 2), config, [anchor])).toBeUndefined();
  });

  it("patrocínio não muda a ordem", () => {
    const paid = props.map((p) => (p.slug === "e" ? { ...p, sponsored: true } : p)) as Property[];
    expect(slugs(stayPicks(paid, config, [anchor])?.items)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("parecidas com esta", () => {
  it("mais pontos em comum primeiro, sem a própria e sem quem tem um só", () => {
    const me = prop("me", 5, pool);
    const all = [me, prop("perto", 6), prop("igual", 7, pool), prop("casa", 40, { kind: "casa" }), prop("longe", undefined)];
    const r = similarIndex(all, { config, regions }).me!;
    expect(r.map((x) => x.slug)).toEqual(["igual", "perto", "longe"]);
    expect(r[0]!.shared).toEqual(["Pousada", "Centro Histórico", "Piscina", "tempo a pé próximo"]);
    // Anúncio repetido, com o mesmo nome: entra um só, e nunca o da própria ficha.
    const twins = [...all, prop("igual-2", 7, { ...pool, name: "Igual" }), prop("me-2", 5, { ...pool, name: "me" })];
    expect(similarIndex(twins, { config, regions }).me!.map((x) => x.slug)).toEqual(["igual", "perto", "longe"]);
    // Sem medida, nada é dito sobre o tempo a pé.
    expect(r[2]!.shared).toEqual(["Pousada", "Centro Histórico"]);
  });
});
