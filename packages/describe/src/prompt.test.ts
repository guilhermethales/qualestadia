/** Entradas como o escritor e o avaliador as leem, e a nota de qualidade. */
import { describe, expect, it } from "vitest";
import type { DescriptionGuide } from "@qe/content";
import { JUDGE_JSON_SCHEMA, inputsBlock, judgeSystem, qualityOf, writerSystem, writerUser } from "./prompt";
import type { DescribeInput } from "./types";

const input: DescribeInput = {
  propertyId: "p", slug: "s", name: "Casa do Largo", kind: "pousada", city: "Tiradentes", locationPrecision: "listing",
  facts: [], rooms: [], services: [], walks: [],
  listings: [
    { channel: "airbnb", room: "Quarto 03", text: "Quarto com banheiro privativo.", amenities: ["Wi-Fi"] },
    {
      channel: "booking",
      text: "Pousada com jardim.",
      amenities: ["TV de tela plana", "Piscina coberta"],
      amenityGroups: [{ name: "Quarto", items: ["TV de tela plana"] }, { name: "Piscina", items: ["Piscina coberta"] }],
    },
  ],
};

describe("writerUser", () => {
  it("na reescrita, traz os motivos da última e os das anteriores", () => {
    const u = writerUser(input, { previous: "Texto.", reasons: ["liga o terraço ao jardim"], earlier: ['"aeroporto": tire o trecho'] });
    expect(u).toContain("- liga o terraço ao jardim");
    expect(u).toContain('não os traga de volta:\n- "aeroporto": tire o trecho');
    expect(writerUser(input, { previous: "Texto.", reasons: ["x"] })).not.toContain("não os traga de volta");
  });
});

describe("inputsBlock", () => {
  it("região com frase: as entradas dizem como escrever", () => {
    const rural = { ...input, region: { slug: "arredores", name: "Arredores e zona rural", phrase: "na zona rural de Tiradentes" } };
    expect(inputsBlock(rural)).toContain('Região (`fato:regiao`): Arredores e zona rural. No texto: "na zona rural de Tiradentes"');
  });

  it("hospedagem de um quarto só ganha a linha \"Quartos: um só\"", () => {
    const chalet = { ...input, name: "Chalé", listings: [{ channel: "booking" as const, text: "O chalé conta com 1 quarto.", amenities: [] }] };
    expect(inputsBlock(chalet)).toContain("Quartos: um só, pelo anúncio.");
    expect(inputsBlock(input)).not.toContain("Quartos: um só");
  });

  it("com um quarto só, o fato vem no singular (Townhouse da rodada 18: \"nenhum quarto tem\")", () => {
    const facts = [{ key: "ar_condicionado", label: "Ar-condicionado", state: "no" as const, note: "Nenhum quarto tem.", singleRoomNote: "O quarto não tem." }];
    const chalet = { ...input, name: "Chalé", facts, listings: [{ channel: "booking" as const, text: "O chalé conta com 1 quarto.", amenities: [] }] };
    expect(inputsBlock(chalet)).toContain("- Ar-condicionado (`fato:ar_condicionado`). O quarto não tem.");
    expect(inputsBlock({ ...input, facts })).toContain("- Ar-condicionado (`fato:ar_condicionado`). Nenhum quarto tem.");
  });

  it("anúncio de um quarto diz qual é; anúncio da hospedagem toda, não", () => {
    const block = inputsBlock(input);
    expect(block).toContain('Anúncio do Airbnb, do quarto "Quarto 03" (`anuncio:airbnb`)');
    expect(block).toContain('Comodidades do Airbnb, do quarto "Quarto 03" (`comodidade:airbnb`): Wi-Fi');
    expect(block).toContain("Anúncio do Booking (`anuncio:booking`)");
    // Com os grupos da página, cada item vem com a parte da hospedagem a que se refere.
    expect(block).toContain("Comodidades do Booking (`comodidade:booking`), pelos grupos da página:\n- Quarto: TV de tela plana\n- Piscina: Piscina coberta");
  });
});

describe("fatos e ressalvas", () => {
  it("fatos em duas listas, tem e não tem, com o que o valor quer dizer; sem rótulo a negar", () => {
    const block = inputsBlock({
      ...input,
      facts: [
        { key: "ar_condicionado", label: "Ar-condicionado", state: "no", note: "Nenhum quarto tem." },
        { key: "jardim", label: "Jardim", state: "yes" },
        { key: "lareira", label: "Lareira", state: "yes", note: "Não se sabe se no quarto ou em área comum." },
      ],
      rooms: [{ name: "Suíte", facts: [{ key: "banheira_imersao", label: "Banheira de imersão", state: "yes" }, { key: "lareira_no_quarto", label: "Lareira no quarto", state: "no" }] }],
    });
    expect(block).toContain("Tem (fatos `yes`):\n- Jardim (`fato:jardim`)\n- Lareira (`fato:lareira`). Não se sabe se no quarto ou em área comum.");
    expect(block).toContain("Não tem (fatos `no`):\n- Ar-condicionado (`fato:ar_condicionado`). Nenhum quarto tem.");
    expect(block).toContain("- Suíte · tem: Banheira de imersão (`fato:banheira_imersao`) · não tem: Lareira no quarto (`fato:lareira_no_quarto`)");
    expect(block).not.toMatch(/: (yes|no)$/m);
  });

  it("ressalvas dos anúncios, com a origem; o avaliador confere cada uma no ponto 2", () => {
    const block = inputsBlock({ ...input, caveats: [{ channel: "airbnb", source: "anuncio", quote: "O café da manhã é cobrado à parte." }] });
    expect(block).toContain('Ressalvas dos anúncios (o texto traz cada uma, a menos que uma regra do guia a deixe de fora; com outra construção de frase, sem copiar a citação, e sem tarifa nem valor: "cobrado à parte"):\n- "O café da manhã é cobrado à parte." (`anuncio:airbnb`)');
    const guide = { guide: "guia", examples: [], bannedWords: [], configText: "" } as unknown as DescriptionGuide;
    expect(judgeSystem(guide, "json_schema")).toMatch(/No ponto 2, confira cada item de "Ressalvas dos anúncios"/);
  });
});

describe("avaliador", () => {
  it("o motivo vem antes do veredito e da nota; o ponto 4 só reprova com as oito palavras no motivo", () => {
    const items = (JUDGE_JSON_SCHEMA as { properties: Record<string, { items: { properties: object } }> }).properties;
    expect(Object.keys(items.respostas!.items.properties)).toEqual(["n", "motivo", "sim"]);
    expect(Object.keys(items.notas!.items.properties)).toEqual(["n", "motivo", "nota"]);
    const guide = { guide: "guia", examples: [], bannedWords: [], configText: "" } as unknown as DescriptionGuide;
    expect(judgeSystem(guide, "json_schema")).toMatch(/oito palavras seguidas iguais/);
    // O escritor revisa pelo "Antes de entregar" antes de responder; o avaliador não recebe essa linha.
    expect(writerSystem(guide, "json_schema")).toMatch(/Antes de responder, releia/);
    expect(judgeSystem(guide, "json_schema")).not.toMatch(/Antes de responder, releia/);
  });
});

describe("qualityOf", () => {
  it("soma nota × peso / 4, de 0 a 100; faltou uma nota, não há nota", () => {
    const all = (nota: number) => [5, 6, 7, 8, 9, 10].map((n) => ({ n, nota }));
    expect(qualityOf(all(4))).toBe(100);
    expect(qualityOf(all(0))).toBe(0);
    expect(qualityOf(all(3))).toBe(75);
    expect(qualityOf(all(4).filter((s) => s.n !== 10))).toBeUndefined();
  });
});
