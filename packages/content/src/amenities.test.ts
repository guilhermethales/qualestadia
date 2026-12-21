import { describe, expect, it } from "vitest";
import { amenityAttributes, checkAmenityMap, toAmenityMap } from "./amenities";
import { loadAmenityMap, loadAttributeDefinitions } from "./loaders";

describe("mapa de comodidades (data/fontes/comodidades.yaml)", () => {
  it("o arquivo do repositório confere com o catálogo", () => {
    expect(checkAmenityMap(loadAmenityMap(), loadAttributeDefinitions())).toEqual([]);
  });
  it("comodidade listada → yes; sem acento dos dois lados; ausente não afirma nada", () => {
    const m = loadAmenityMap();
    expect([...amenityAttributes(m, ["Piscina climatizada", "Vista do jardim"]).keys()].sort()).toEqual(["piscina", "piscina_aquecida"]);
    expect(amenityAttributes(m, ["Toalhas de praia / piscina"]).size).toBe(0);
    const accent = toAmenityMap({ comodidades: [{ atributo: "jardim", texto: "^jardím$" }], estacionamento: { no_local: "na_propriedade", na_rua_ou_proximo: "rua_ou_proximidades" } });
    expect(amenityAttributes(accent, ["JARDIM"]).has("jardim")).toBe(true);
  });
  it("recusa atributo de quarto, valor de enum inexistente e atributo desconhecido", () => {
    const bad = toAmenityMap({
      comodidades: [
        { atributo: "banheira_hidromassagem", texto: "hidro" },
        { atributo: "nao_existe", texto: "x" },
      ],
      estacionamento: { no_local: "na_propriedade", na_rua_ou_proximo: "valet" },
    });
    const p = checkAmenityMap(bad, loadAttributeDefinitions());
    expect(p).toHaveLength(3);
    expect(p.join("\n")).toMatch(/escopo room_type/);
    expect(p.join("\n")).toMatch(/"valet"/);
  });
});
