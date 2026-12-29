import { describe, expect, it } from "vitest";
import { unitLabel, unitLabels } from "./units";

describe("rótulo da casa pelo nome do anúncio", () => {
  it.each([
    ["CHALÉS DE SÃO JoSÉ", "CHaLÉS DE SÃO JOSÉ - Casa 1", "Casa 1"],
    ["CHALÉS DE SÃO JoSÉ", "CHALÉS DE SÃO JOSÉ - casa 03", "Casa 3"],
    ["Chalé Alto Serra", "Chalé Alto Serra - 4", "Chalé 4"],
    ["Casa Bela Vista", "Casa Bela Vista", "Casa"],
    ["Casa Bela Vista", "Apartamento Bela Vista", "Apartamento"],
    ["Casa Bela Vista", "Suite 1 Bela Vista", "Suíte 1"],
    ["Pousada do Largo", "Pousada do Largo nº 2", "Unidade 2"],
    ["Vila das Flores", "Vila das Flores (Casa B)", "Casa B"],
  ])("%s + %s → %s", (property, listing, label) => {
    expect(unitLabel(property, listing)).toBe(label);
  });

  it.each([
    ["Vila das Flores", "Vila das Flores"],
    ["Aconchego Familiar", "Apenas 3 min do centro: Aconchego Familiar"],
    ["Casa Feliz", "Casa Feliz com piscina e 3 quartos"],
    ["Casa Feliz", "Refúgio na serra"],
  ])("não copia texto do anúncio: %s + %s", (property, listing) => {
    expect(unitLabel(property, listing)).toBeUndefined();
  });
});

describe("rótulos de um canal", () => {
  const l = (id: string, name: string | null, room = false) => ({ id, name, room });

  it("um anúncio da hospedagem inteira fica sem rótulo, mesmo com quartos", () => {
    expect(unitLabels("Casa Feliz", [l("a", "Casa Feliz 1"), l("b", "Suíte 1 Casa Feliz", true)]).size).toBe(0);
  });

  it("sem rótulo claro ou com rótulo repetido, numera; o quarto fica com o nome dele", () => {
    const labels = unitLabels("Casa Feliz", [l("c", "Casa Feliz"), l("a", "Casa Feliz"), l("b", null), l("d", "Casa Feliz 2"), l("e", "Suíte verde", true)]);
    expect(Object.fromEntries(labels)).toEqual({ a: "Anúncio 1", b: "Anúncio 2", c: "Anúncio 3", d: "Casa 2" });
  });
});
