/** Catálogo de atributos: `na_descricao` para a descrição por IA, exigida em rótulo de alcance incerto. */
import { describe, expect, it } from "vitest";
import { loadAttributeDefinitions } from "./loaders";
import { attributesFileSchema } from "./schemas";

const attr = (over: Record<string, unknown>) => attributesFileSchema.safeParse({ atributos: [{ chave: "x", escopo: "property", tipo: "boolean", rotulo: "X", ...over }] });

describe("na_descricao", () => {
  it("rótulo de alcance incerto exige nome, sim e não", () => {
    expect(attr({ rotulo: "Ar-condicionado em pelo menos parte dos quartos" }).success).toBe(false);
    expect(attr({ rotulo: "Lareira no quarto ou em área comum", na_descricao: { nome: "Lareira", sim: "Não se sabe onde." } }).success).toBe(false);
    expect(attr({ rotulo: "Lareira no quarto ou em área comum", na_descricao: { nome: "Lareira", sim: "Não se sabe onde.", nao: "Nem no quarto nem na área comum." } }).success).toBe(true);
    expect(attr({ rotulo: "Piscina" }).success).toBe(true);
    // Só atributo sim/não: o rótulo de uma opção ("Na rua ou nas proximidades") não é o do atributo.
    expect(attr({ tipo: "enum", rotulo: "Estacionamento ou garagem", valores: [{ valor: "a", rotulo: "A" }] }).success).toBe(true);
  });

  it("o catálogo carrega o nome curto e o sentido de cada valor", () => {
    const ac = loadAttributeDefinitions().find((d) => d.key === "ar_condicionado")!;
    expect(ac.label).toBe("Ar-condicionado em pelo menos parte dos quartos");
    expect(ac.writing).toEqual({
      name: "Ar-condicionado",
      yes: 'No texto: "há quartos com ar-condicionado", sem dizer quantos nem quais.',
      no: "Nenhum quarto tem.",
      singleRoom: { yes: 'No texto: "tem ar-condicionado", sem dizer em que cômodo.', no: "O quarto não tem." },
    });
  });

  it("a opção de um atributo de opções pode trazer a forma de escrever", () => {
    const parking = loadAttributeDefinitions().find((d) => d.key === "estacionamento")!;
    expect(parking.enumValues?.find((v) => v.value === "na_propriedade")).toEqual({
      value: "na_propriedade",
      label: "Vaga na propriedade",
      writing: 'No texto: "tem estacionamento na propriedade", sem dizer quantas vagas.',
    });
    expect(parking.enumValues?.find((v) => v.value === "rua_facil")).toEqual({ value: "rua_facil", label: "Fácil estacionar na rua" });
  });
});
