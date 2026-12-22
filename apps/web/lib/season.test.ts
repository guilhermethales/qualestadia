import { MONTHS } from "@qe/content";
import { describe, expect, it } from "vitest";
import { monthRanges, seasonQuestions } from "./season";

describe("monthRanges", () => {
  it("junta três meses ou mais, inclusive na virada do ano", () => {
    expect(monthRanges(["janeiro", "fevereiro", "setembro", "outubro", "novembro", "dezembro"])).toBe("setembro a fevereiro");
    expect(monthRanges(["agosto", "maio", "abril"])).toBe("abril, maio e agosto");
    expect(monthRanges(["marco"])).toBe("março");
    expect(monthRanges(MONTHS)).toBe("o ano todo");
  });
});

describe("seasonQuestions", () => {
  const months = MONTHS.map((mes, i) => ({ mes, chuva_mm: 100 + i, dias_chuva: i + 1, min: 20 - i, max: 30 - i, movimento: i === 0 ? ("lotada" as const) : ("vazia" as const), diarias: "medias" as const, titulo: "", texto: "" }));

  it("acha os extremos do ano na tabela", () => {
    const [rain, cold, crowd] = seasonQuestions(months, "Cidade");
    expect(rain!.answer).toBe("Dezembro, com média de 111 mm em 12 dias de chuva. O mais seco é janeiro, com 100 mm em 1 dia.");
    expect(cold!.answer).toBe("Dezembro, com mínima média de 9 °C e máxima de 19 °C. O mais quente é janeiro, com máxima média de 30 °C.");
    expect(crowd!.answer).toContain("Mais cheia: janeiro. Mais vazia: fevereiro a dezembro.");
  });

  it("ano sem diferença de movimento não ganha a pergunta", () => {
    expect(seasonQuestions(months.map((m) => ({ ...m, movimento: "vazia" as const })), "Cidade")).toHaveLength(2);
  });
});
