import { describe, expect, it } from "vitest";
import type { Season } from "@qe/content";
import { cityEvents, eventQuestions, trailQuestions, trailsAnswer } from "./tours";

const page = (slug: string, de: string, ate: string) => ({ slug, nome: slug, tipo: "evento" as const, description: "Resumo", ficha: { horario: "Datas da ficha" }, evento: { de, ate } });
const entry = (nome: string, de?: string, ate?: string): Season["eventos"][number] => ({ nome, meses: ["junho"], quando: "em junho", efeito: "Lota.", ...(de ? { de } : {}), ...(ate ? { ate } : {}) });

describe("cityEvents", () => {
  it("liga o evento do calendário à página de mesmas datas, sem repetir", () => {
    const events = cityEvents([page("festa", "2027-06-01", "2027-06-03")], [entry("Festa", "2027-06-01", "2027-06-03"), entry("Feriado")]);
    expect(events.map((e) => [e.nome, e.slug])).toEqual([["Festa", "festa"], ["Feriado", undefined]]);
    expect(eventQuestions(events)).toEqual([{ question: "Quando é Festa?", answer: "Festa: em junho. Lota." }]);
  });

  it("evento que só tem página entra no fim, com os dados da ficha", () => {
    expect(cityEvents([page("mostra", "2027-08-01", "2027-08-02")], [entry("Feriado")]).at(-1)).toMatchObject({ slug: "mostra", quando: "Datas da ficha" });
  });
});

describe("trilhas", () => {
  const trails = [
    { nome: "Longa", trilha: { distancia_km: 12, dificuldade: "dificil" as const } },
    { nome: "Curta", trilha: { distancia_km: 1.5, dificuldade: "facil" as const } },
  ];
  it("a resposta traz a mais curta e a mais longa", () => {
    expect(trailsAnswer(trails, "Cidade")).toBe("O guia reúne 2 trilhas em Cidade. A mais curta é Curta, com 1,5 km, e a mais longa é Longa, com 12 km. Confirme a situação do acesso antes de ir.");
  });
  it("só pergunta pela dificuldade que existe", () => {
    expect(trailQuestions(trails.slice(1), "Cidade").map((q) => q.question)).toEqual(["Quais são as trilhas fáceis em Cidade?"]);
  });
});
