import { describe, expect, it } from "vitest";
import { FormatError, zeroUsage, type LlmClient } from "@qe/llm";
import type { GoogleReview } from "./dataforseo";
import { loadReviewGuide, readableReviews, reviewSentiment, summarizeReviews, summaryProblems, type SummaryOutput } from "./summary";

const now = new Date("2026-12-24T12:00:00Z");
const review = (i: number, over: Partial<GoogleReview> = {}): GoogleReview => ({ id: `r${i}`, text: `Comentário número ${i} sobre o café e a limpeza do quarto, tudo certo na estadia`, stars: 5, date: "2026-10-10", ...over });
const reviews = Array.from({ length: 8 }, (_, i) => review(i + 1));

const good: SummaryOutput = {
  resumo: "Os hóspedes elogiam a limpeza dos quartos e a atenção da equipe durante toda a estadia. O café da manhã também aparece bastante. Parte deles reclama do barulho da rua durante a noite.",
  elogios: [
    { tema: "Quartos limpos", topico: "limpeza", ids: [1, 2, 3, 4] },
    { tema: "Equipe atenciosa", topico: "atendimento", ids: [2, 3, 5] },
  ],
  atencao: [{ tema: "Barulho da rua à noite", topico: "silencio", ids: [6, 7, 8] }],
  topicos: [
    { topico: "limpeza", positivos: [1, 2, 3, 4], negativos: [] },
    { topico: "silencio", positivos: [], negativos: [6, 7, 8] },
  ],
};
const problems = (over: Partial<SummaryOutput>, rs = reviews) => summaryProblems({ ...good, ...over }, rs, now).join(" | ");

describe("conferência do resumo", () => {
  it("aprova o resumo certo", () => expect(problems({})).toBe(""));

  it("tema precisa de 3 comentários diferentes que existem", () => {
    expect(problems({ elogios: [{ tema: "Quartos limpos", topico: "limpeza", ids: [1, 1, 2, 99] }] })).toContain("citado por 2");
  });

  it("o mesmo tópico não fica dos dois lados", () => {
    expect(problems({ atencao: [{ tema: "Banheiro sujo", topico: "limpeza", ids: [6, 7, 8] }] })).toContain("limpeza está em elogios e em atenção");
  });

  it("recusa preço, distância, plataforma, nota, adjetivo vazio e acusação", () => {
    const base = good.resumo;
    for (const [extra, why] of [
      ["O preço agrada.", "preço"],
      ["Fica a 5 minutos da praça.", "distância"],
      ["Fica perto de tudo.", "distância"],
      ["No Booking é igual.", "plataforma"],
      ["Muitos dão nota alta.", "cita nota"],
      ["O lugar é aconchegante.", "adjetivo"],
      ["Um hóspede relata furto.", "acusação"],
      ["Não há críticas recentes que se repitam.", "falta de críticas"],
    ] as const)
      expect(problems({ resumo: `${base} ${extra}` }), extra).toContain(why);
  });

  it("recusa trecho copiado e crítica só antiga", () => {
    expect(problems({ resumo: `${good.resumo} O comentário número 1 sobre o café e a limpeza do quarto.` })).toContain("copiado");
    const old = reviews.map((r, i) => (i >= 5 ? { ...r, date: "2022-05-01" } : r));
    expect(problems({}, old)).toContain("comentários antigos");
  });
});

describe("comentários lidos", () => {
  it("menos de 5, ou nenhum dos últimos 2 anos: sem resumo; mais de 5 anos fica de fora", () => {
    expect(readableReviews(reviews.slice(0, 4), now)).toEqual([]);
    expect(readableReviews(reviews.map((r) => ({ ...r, date: "2024-01-01" })), now)).toEqual([]);
    expect(readableReviews([...reviews, review(9, { date: "2019-01-01" })], now)).toHaveLength(8);
  });
});

describe("saldo dos comentários", () => {
  it("só elogios fica acima de só críticas, e poucas citações pesam menos", () => {
    const all = (n: number, side: "positivos" | "negativos") => ({ topicos: [{ topico: "limpeza" as const, positivos: [], negativos: [], [side]: Array.from({ length: n }, (_, i) => i + 1) }] });
    const praise = reviewSentiment(all(8, "positivos"), 8)!;
    const few = reviewSentiment(all(1, "negativos"), 8)!;
    const many = reviewSentiment(all(8, "negativos"), 8)!;
    expect(praise).toBeGreaterThan(few);
    expect(few).toBeGreaterThan(many);
    expect(praise).toBeLessThanOrEqual(1);
    expect(many).toBeGreaterThanOrEqual(0);
    expect(reviewSentiment({ topicos: [] }, 8)).toBeNull();
    expect(reviewSentiment({ topicos: [{ topico: "limpeza", positivos: [50], negativos: [] }] }, 8)).toBeNull();
  });
});

describe("novas tentativas", () => {
  const guide = loadReviewGuide();
  const llm = (answers: (SummaryOutput | Error)[]) => {
    const users: string[] = [];
    const client = {
      json: async ({ user }: { user: string }) => {
        users.push(user);
        const a = answers[users.length - 1]!;
        if (a instanceof Error) throw a;
        return { value: a, usage: { ...zeroUsage(), costUsd: 0.001 } };
      },
    } as unknown as LlmClient;
    return { client, users };
  };

  it("reprovou: tenta de novo com o motivo e soma o custo", async () => {
    const { client, users } = llm([{ ...good, resumo: "Curto demais." }, good]);
    const r = await summarizeReviews(client, guide, reviews, now);
    expect(r).toMatchObject({ status: "approved", attempts: 2, problems: [] });
    expect(r.usage.costUsd).toBeCloseTo(0.002);
    expect(users[1]).toContain("resumo com 2 palavras");
  });

  it("três reprovações: rejeitado; erro do provedor sobe", async () => {
    const bad = { ...good, resumo: "Curto demais." };
    expect(await summarizeReviews(llm([bad, bad, bad]).client, guide, reviews, now)).toMatchObject({ status: "rejected", attempts: 3 });
    await expect(summarizeReviews(llm([new Error("fora do ar")]).client, guide, reviews, now)).rejects.toThrow("fora do ar");
    expect(FormatError).toBeDefined();
  });
});
