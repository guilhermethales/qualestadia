/** Ressalvas dos anúncios: as frases da amostra de Tiradentes que o texto precisa trazer. */
import { describe, expect, it } from "vitest";
import { findCaveats } from "./caveats";

describe("findCaveats", () => {
  it("acha cobrado à parte, fora da reserva, só para adultos e só por escada, no texto e na lista", () => {
    const caveats = findCaveats([
      {
        channel: "airbnb",
        text: [
          "Nosso Self CAFÉ DA MANHÃ, oferecido mediante reserva e cobrado à parte, proporciona privacidade.",
          "Acesso do hóspede",
          "‼️ A propriedade possui uma casa de hóspedes abaixo da casa principal que NÃO ESTÁ incluso na reserva.",
          "O flat fica no primeiro andar após o térreo (1 lance de escada para acesso).",
          "*Para reservas com filtro de até 2 pessoas, está incluso o uso de 01 suíte na tarifa padrão.",
        ].join("\n"),
        amenities: [],
      },
      {
        channel: "booking",
        amenities: ["Apenas para adultos", "Andares superiores com acesso somente por escadas", "Piscina ao ar livre"],
        amenityGroups: [
          { name: "Piscina", items: ["Piscina ao ar livre", "Apenas para adultos"] },
          { name: "Acessibilidade", items: ["Andares superiores com acesso somente por escadas"] },
        ],
      },
    ]);
    expect(caveats.map((c) => `${c.source}:${c.channel} ${c.quote}`)).toEqual([
      "anuncio:airbnb Nosso Self CAFÉ DA MANHÃ, oferecido mediante reserva e cobrado à parte, proporciona privacidade.",
      "anuncio:airbnb ‼️ A propriedade possui uma casa de hóspedes abaixo da casa principal que NÃO ESTÁ incluso na reserva.",
      "anuncio:airbnb O flat fica no primeiro andar após o térreo (1 lance de escada para acesso).",
      // Só uma das suítes na reserva para duas pessoas (Petite Province A, rodada 17).
      "anuncio:airbnb *Para reservas com filtro de até 2 pessoas, está incluso o uso de 01 suíte na tarifa padrão.",
      "comodidade:booking Piscina: Apenas para adultos",
      "comodidade:booking Acessibilidade: Andares superiores com acesso somente por escadas",
    ]);
  });

  it("taxa extra e custo adicional também são ressalva", () => {
    const c = findCaveats([
      { channel: "booking", amenities: ["Toalhas/lençóis (taxa extra)"], amenityGroups: [{ name: "Banheiro", items: ["Toalhas/lençóis (taxa extra)"] }] },
      { channel: "airbnb", text: "A hospedagem pode providenciar toalhas e lençóis por custo adicional.", amenities: [] },
    ]);
    expect(c.map((x) => x.quote)).toEqual(["Banheiro: Toalhas/lençóis (taxa extra)", "A hospedagem pode providenciar toalhas e lençóis por custo adicional."]);
  });

  it("item com taxa extra que a mesma lista dá sem cobrança não é ressalva", () => {
    const booking = (items: string[]) => ({ channel: "booking" as const, amenities: items, amenityGroups: [{ name: "Banheiro", items }] });
    expect(findCaveats([booking(["Toalhas", "Toalhas/lençóis (taxa extra)"])])).toEqual([]);
    // A outra lista não conta: a contradição é dentro do mesmo anúncio.
    const other = findCaveats([booking(["Toalhas/lençóis (taxa extra)"]), { channel: "airbnb", amenities: ["Toalhas"] }]);
    expect(other.map((x) => x.quote)).toEqual(["Banheiro: Toalhas/lençóis (taxa extra)"]);
  });

  it("a frase do texto sobre o item contradito pela lista também sai", () => {
    const text = "Para maior comodidade, a acomodação pode providenciar toalhas e roupa de cama por um custo adicional. O café da manhã é cobrado à parte.";
    const items = ["Toalhas", "Toalhas/lençóis (taxa extra)"];
    const c = findCaveats([{ channel: "booking", text, amenities: items, amenityGroups: [{ name: "Banheiro", items }] }]);
    expect(c.map((x) => x.quote)).toEqual(["O café da manhã é cobrado à parte."]);
  });

  it("condição para animais e transfer do aeroporto ficam de fora (regras do guia)", () => {
    const text = "Animais de estimação são bem-vindos, sujeitos a aprovação prévia e taxa adicional de limpeza. O transfer do aeroporto pode ser providenciado por um custo adicional.";
    expect(findCaveats([{ channel: "airbnb", text, amenities: ["Pets (taxa extra)"] }])).toEqual([]);
  });

  it("usar a outra suíte com aviso prévio e valor ajustado é ressalva", () => {
    const text = "Caso o casal deseje utilizar as 02 suítes, basta informar previamente para que o valor seja ajustado.";
    expect(findCaveats([{ channel: "airbnb", text, amenities: [] }]).map((c) => c.quote)).toEqual([text]);
  });

  it("o que está incluído e a escada sem restrição não são ressalva", () => {
    expect(findCaveats([{ channel: "airbnb", text: "O café da manhã está incluído. A escada de madeira leva ao mezanino.", amenities: ["Elevador"] }])).toEqual([]);
  });
});
