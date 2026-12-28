import { describe, expect, it } from "vitest";
import { descriptionParagraphs, metaDescription } from "./description";

describe("descriptionParagraphs", () => {
  it("separa por linhas em branco, inclusive com espaços e quebras do Windows", () => {
    expect(descriptionParagraphs("\n\n  Um. \n\n\n Dois.\r\n \t\r\n Três. \n")).toEqual(["Um.", "Dois.", "Três."]);
  });

  it("mantém as linhas do mesmo parágrafo juntas e descarta os vazios", () => {
    expect(descriptionParagraphs("Um jardim\n  com varanda.")).toEqual(["Um jardim com varanda."]);
    expect(descriptionParagraphs(" \n\n\t ")).toEqual([]);
  });
});

describe("metaDescription", () => {
  it("usa só o primeiro parágrafo, mesmo com espaço para o segundo", () => {
    expect(metaDescription("  Uma pousada. Dois chalés.\n\nOutra informação.")).toBe("Uma pousada. Dois chalés.");
    expect(metaDescription(" \n\n ")).toBe("");
  });

  it("termina na última frase que cabe, inclusive no limite exato", () => {
    const opening = "Onde fica? Na praça.";
    const text = opening + " O acesso é pela rua de trás.";
    expect(metaDescription(text, opening.length)).toBe(opening);
    expect(metaDescription(text, opening.length + 8)).toBe(opening);
    expect(metaDescription(text, opening.length - 1)).toBe("Onde fica?");
  });

  it("reserva espaço para as reticências sem partir uma palavra", () => {
    expect(metaDescription("Chalé com varanda e vista.", 10)).toBe("Chalé com…");
    expect(metaDescription("Chalé com varanda e vista.", 9)).toBe("Chalé…");
    expect(metaDescription("Chalé", 4)).toBe("…");
    expect(metaDescription("Chalé", 0)).toBe("");
  });

  it("limita a 160 caracteres por padrão", () => {
    const text = "Casa ".repeat(31) + "azul.";
    expect(metaDescription(text)).toBe(text);
    expect(metaDescription(text + " Outra frase.")).toBe(text);
  });
});
