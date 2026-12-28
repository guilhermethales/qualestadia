import { describe, expect, it } from "vitest";
import { amenityAttributes, checkAmenityMap, notOfferedAttributes, toAmenityMap } from "./amenities";
import { loadAmenityMap, loadAttributeDefinitions } from "./loaders";

describe("mapa de comodidades (data/fontes/comodidades.yaml)", () => {
  it("o arquivo do repositório confere com o catálogo", () => {
    expect(checkAmenityMap(loadAmenityMap(), loadAttributeDefinitions())).toEqual([]);
  });
  it("comodidade listada → yes; sem acento dos dois lados; ausente não afirma nada", () => {
    const m = loadAmenityMap();
    expect([...amenityAttributes(m, ["Piscina climatizada", "Vista do jardim"]).keys()].sort()).toEqual(["piscina", "piscina_aquecida"]);
    expect(amenityAttributes(m, ["Toalhas de praia / piscina"]).size).toBe(0);
    const accent = toAmenityMap({ comodidades: [{ atributo: "jardim", texto: "^jardím$" }], estacionamento: { no_local: "na_propriedade", privativo_proximo: "privativo_proximo", na_rua_ou_proximo: "rua_ou_proximidades" } });
    expect(amenityAttributes(accent, ["JARDIM"]).has("jardim")).toBe(true);
  });
  // Textos reais do cache de Tiradentes (Booking e Airbnb), com o que deve e o que não deve casar.
  const cases: [string, string[], string[]][] = [
    ["piscina", ["Piscina ao ar livre", "2 piscinas", "Piscina 1 - Coberta", "Piscina privativa", "Piscina externa compartilhada - disponível o ano todo"], ["Piscina de imersão", "Vista da piscina", "Toalhas de praia / piscina"]],
    ["aceita_pets", ["Pets permitidos. Sem custos adicionais.", "Pets permitidos mediante pedido. Custos adicionais podem ser aplicados.", "Permitido animais"], ["Pets", "Não é permitido trazer pets.", "Tigelas para pets"]],
    ["lareira", ["Lareira", "Lareira interna", "Lareira interna: a lenha"], ["Lareira ao ar livre", "Lareira externa", "Protetores de lareira"]],
    ["ar_condicionado", ["Ar-condicionado", "Ar-condicionado split", "Ar-condicionado de janela/parede"], ["Ventilador"]],
    ["cozinha", ["Cozinha", "Cozinha compacta", "Cozinha compartilhada", "Cooktop"], ["Cozinha ao ar livre", "Cozinha externa privativa", "Utensílios de cozinha", "Itens básicos de cozinha"]],
    ["churrasqueira", ["Churrasqueira", "Churrasqueira privativa: a carvão"], ["Utensílios para churrasco"]],
    ["sauna", ["Sauna", "Banho turco / Sauna a vapor", "Sauna privativa"], ["Spa e centro de bem-estar"]],
    ["acessivel_cadeirantes", ["Todas as unidades são acessíveis para cadeiras de rodas", "Acessível para cadeiras de rodas"], ["Algumas unidades são acessíveis para cadeiras de rodas", "Acessibilidade geral"]],
  ];
  it.each(cases)("%s: casa com os textos dos anúncios e não com os parecidos", (attribute, yes, no) => {
    const m = loadAmenityMap();
    for (const t of yes) expect(amenityAttributes(m, [t]).has(attribute), t).toBe(true);
    for (const t of no) expect(amenityAttributes(m, [t]).has(attribute), t).toBe(false);
  });
  it("não oferecido → só atributos sim/não", () => {
    const m = toAmenityMap({
      comodidades: [
        { atributo: "ar_condicionado", texto: "^ar-condicionado" },
        { atributo: "estacionamento", texto: "^estacionamento", valor: "na_propriedade" },
      ],
      estacionamento: { no_local: "na_propriedade", privativo_proximo: "privativo_proximo", na_rua_ou_proximo: "rua_ou_proximidades" },
    });
    expect(notOfferedAttributes(m, ["Ar-condicionado", "Estacionamento gratuito no local", "Secadora"])).toEqual(["ar_condicionado"]);
    expect(notOfferedAttributes(loadAmenityMap(), ["Ar-condicionado", "Cozinha", "Wi-Fi", "Secadora"]).sort()).toEqual(["ar_condicionado", "cozinha"]);
  });
  it("recusa atributo de quarto, valor de enum inexistente e atributo desconhecido", () => {
    const bad = toAmenityMap({
      comodidades: [
        { atributo: "banheira_hidromassagem", texto: "hidro" },
        { atributo: "nao_existe", texto: "x" },
      ],
      estacionamento: { no_local: "na_propriedade", privativo_proximo: "privativo_proximo", na_rua_ou_proximo: "valet" },
    });
    const p = checkAmenityMap(bad, loadAttributeDefinitions());
    expect(p).toHaveLength(3);
    expect(p.join("\n")).toMatch(/escopo room_type/);
    expect(p.join("\n")).toMatch(/"valet"/);
  });
});
