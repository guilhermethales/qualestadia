import { describe, expect, it } from "vitest";
import type { Season } from "@qe/content";
import { cityEvents, eventDates, eventQuestions, nextEvents, trailQuestions, trailsAnswer } from "./tours";

const page = (slug: string, de: string, ate: string) => ({ slug, nome: slug, tipo: "evento" as const, description: "Resumo", ficha: { horario: "Datas da ficha" }, evento: { de, ate } });
const entry = (nome: string, de?: string, ate?: string): Season["eventos"][number] => ({ nome, meses: ["junho"], quando: "em junho", efeito: "Lota.", ...(de ? { de } : {}), ...(ate ? { ate } : {}) });

describe("cityEvents", () => {
  it("liga o evento do calendário à página de mesmas datas, sem repetir", () => {
    const events = cityEvents([page("festa", "2027-06-01", "2027-06-03")], [entry("Festa", "2027-06-01", "2027-06-03"), entry("Feriado")]);
    expect(events.map((e) => [e.nome, e.page])).toEqual([["Festa", "/o-que-fazer/festa"], ["Feriado", undefined]]);
    expect(eventQuestions(events)).toEqual([{ question: "Quando é Festa?", answer: "Festa: em junho. Lota." }]);
  });

  it("evento que só tem página entra no fim, com os dados da ficha", () => {
    expect(cityEvents([page("mostra", "2027-08-01", "2027-08-02")], [entry("Feriado")]).at(-1)).toMatchObject({ page: "/o-que-fazer/mostra", quando: "Datas da ficha" });
  });

  it("`pagina` liga feriado e artigo sem depender das datas", () => {
    const events = cityEvents([page("folia", "2027-02-05", "2027-02-09")], [{ ...entry("Carnaval"), pagina: "/o-que-fazer/folia" }, { ...entry("Motos"), pagina: "/guia/motos" }]);
    expect(events.map((e) => e.page)).toEqual(["/o-que-fazer/folia", "/guia/motos"]);
  });

  it("data curta do evento", () => {
    expect([["2027-01-22", "2027-01-30"], ["2026-12-31", "2027-01-03"], ["2027-05-27", "2027-05-27"]].map(([de, ate]) => eventDates({ de: de!, ate: ate! }))).toEqual(["22 a 30 jan", "31 dez a 3 jan", "27 mai"]);
  });

  it("os próximos eventos seguem a data e voltam ao começo", () => {
    const tours = [page("c", "2027-03-01", "2027-03-01"), page("a", "2027-01-01", "2027-01-01"), page("b", "2027-02-01", "2027-02-01")];
    expect(nextEvents(tours, "b").map((t) => t.slug)).toEqual(["c", "a"]);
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
