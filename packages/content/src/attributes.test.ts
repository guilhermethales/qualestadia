/** Catálogo de atributos: `na_descricao` para a descrição por IA, exigida em rótulo de alcance incerto. */
import { describe, expect, it } from "vitest";
import type { AttributeDefinition } from "@qe/domain";
import { checkGuideScoreAmenities, loadAttributeDefinitions, loadDestinationConfig } from "./loaders";
import { attributesFileSchema, guideScoreFileSchema } from "./schemas";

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

describe("nota do guia (data/nota.yaml)", () => {
  it("a vaga conta pelo atributo de estacionamento, só nos valores de vaga", () => {
    const vaga = loadDestinationConfig("tiradentes").guideScore!.amenities.find((a) => a.key === "vaga")!;
    expect(vaga).toMatchObject({ attribute: "estacionamento", values: ["na_propriedade", "privativo_proximo", "pago_proximo"] });
  });

  it("a frase da vaga segue os adaptadores: na rua, fora da propriedade e público não contam", () => {
    const re = new RegExp(loadDestinationConfig("tiradentes").guideScore!.amenities.find((a) => a.key === "vaga")!.pattern!);
    // Frases das listas publicadas em Tiradentes (minúsculas, sem acento, como a nota as lê).
    for (const yes of ["estacionamento gratuito no local", "estacionamento", "garagem", "estacionamento acessivel", "estacionamento gratuito em garagem na propriedade: 2 vagas", "estacionamento pago no local"]) expect(re.test(yes), yes).toBe(true);
    for (const no of ["estacionamento gratuito na rua", "estacionamento pago fora da propriedade", "estacionamento gratuito em garagem fora da propriedade", "estacionamento gratuito e publico disponivel no local", "sem estacionamento disponivel."]) expect(re.test(no), no).toBe(false);
  });
});

describe("nota do guia: o que o carregador recusa", () => {
  const pesos = { nota_plataforma: 100, nota_google: 0, conteudo_avaliacoes: 0, comodidades: 0, custo_beneficio: 0, preco: 0 };
  const defs = [
    { key: "estacionamento", valueType: "enum", enumValues: [{ value: "na_propriedade", label: "No local" }, { value: "rua_ou_proximidades", label: "Na rua" }] },
    { key: "piscina", valueType: "boolean" },
  ] as AttributeDefinition[];
  const check = (c: Record<string, unknown>) => () => checkGuideScoreAmenities([{ chave: "x", rotulo: "Vaga", ...c }], defs);

  it("aceita atributo de lista com valores que existem, e atributo booleano sem valores", () => {
    expect(check({ atributo: "estacionamento", valores: ["na_propriedade"] })).not.toThrow();
    expect(check({ atributo: "piscina" })).not.toThrow();
  });

  it("recusa atributo de lista sem valores, valor que não existe, valores em atributo booleano e atributo desconhecido", () => {
    expect(check({ atributo: "estacionamento" })).toThrow(/é de lista; informe valores/);
    expect(check({ atributo: "estacionamento", valores: ["garagem"] })).toThrow(/valor garagem não existe/);
    expect(check({ atributo: "piscina", valores: ["sim"] })).toThrow(/valores só para atributo de lista/);
    expect(check({ atributo: "sauna_seca" })).toThrow(/não existe em data\/atributos.yaml/);
  });

  it("recusa lista de valores vazia e valores sem atributo", () => {
    const parse = (c: Record<string, unknown>) => guideScoreFileSchema.safeParse({ pesos, comodidades: [{ chave: "x", rotulo: "Vaga", ...c }] }).success;
    expect(parse({ atributo: "estacionamento", valores: ["na_propriedade"] })).toBe(true);
    expect(parse({ atributo: "estacionamento", valores: [] })).toBe(false);
    expect(parse({ valores: ["a"], expressao: "x" })).toBe(false);
  });
});
