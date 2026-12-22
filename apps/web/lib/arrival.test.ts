import { describe, expect, it } from "vitest";
import { arrivalQuestions } from "./arrival";

const base = { cidade: "Recife", distancia_km: 210, melhor: { meio: "carro" as const, motivo: "Mais direto" } };

describe("arrivalQuestions", () => {
  it("cita só os meios que a origem tem", () => {
    const carro = { tempo: "Cerca de 4h", estradas: "BR-101", passos: ["Siga pela BR-101"] };
    const onibus = { empresa: "X", embarque: "TIP", desembarque: "Maceió", tempo: "4h30", saidas: "Diárias" };
    const [a, b] = arrivalQuestions([{ ...base, carro }, { ...base, onibus }], "Milagres");
    expect(a).toEqual({ question: "Qual é a distância entre Recife e Milagres?", answer: "Cerca de 210 km. De carro, cerca de 4h, por BR-101." });
    expect(b!.answer).toBe("Cerca de 210 km. De ônibus, 4h30, até Maceió.");
  });
});
