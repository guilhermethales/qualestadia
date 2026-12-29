import { loadDestinationConfig, loadQuiz } from "@qe/content";
import type { Property } from "@qe/domain";
import { describe, expect, it } from "vitest";
import { decodeTrip, encodeTrip, isPhone, maskPhone, nextCard, travelerProfile, tripWeekdays, WEEK, type QuizAnswers, type QuizSetup } from "./quiz";
import { planTrip, type TripPlan } from "./quiz-plan";
import { matchStays, stayRows } from "./quiz-stays";

const quiz = loadQuiz("tiradentes")!;
const setup = (over: Partial<QuizSetup> = {}): QuizSetup => ({ quem: "casal", dias: 3, chegada: "sexta", ...over });

/** Responde às cartas na ordem em que aparecem; devolve as mostradas. */
function play(s: QuizSetup, yes: (id: string) => boolean) {
  const answers: QuizAnswers = {};
  for (let c = nextCard(quiz.cartas, s, answers); c; c = nextCard(quiz.cartas, s, answers)) answers[c.id] = yes(c.id);
  return answers;
}
const plan = (s: QuizSetup, ...likes: string[]) => planTrip(quiz, s, new Set(likes));
const at = (p: TripPlan) => p.days.flatMap((d) => d.periods.flatMap((x) => x.stops.map((st) => ({ id: st.id, day: d.weekday, period: x.period, texto: st.texto }))));

describe("cartas", () => {
  it("a pergunta de aprofundar só aparece depois do sim", () => {
    expect(play(setup(), () => true)).toHaveProperty("orgao");
    expect(play(setup(), (id) => id !== "igreja")).not.toHaveProperty("orgao");
    expect(play(setup(), () => false)).not.toHaveProperty("mangue");
  });

  it("não pergunta do trem a quem viaja em dias sem trem", () => {
    expect(play(setup({ chegada: "segunda", dias: 3 }), () => true)).not.toHaveProperty("trem");
    expect(play(setup({ chegada: "segunda", dias: 5 }), () => true)).toHaveProperty("trem");
  });

  it("ninguém responde cartas demais", () => {
    for (const quem of ["sozinho", "casal", "familia", "amigos"] as const) expect(Object.keys(play(setup({ quem, dias: 5 }), () => true)).length).toBeLessThanOrEqual(27);
  });

  it("o endereço guarda e devolve as respostas; lixo é ignorado ou recusado", () => {
    const answers = play(setup(), (id) => ["carro", "igreja", "orgao", "piscina"].includes(id));
    const code = encodeTrip(setup(), answers, quiz.cartas);
    expect(code).toBe("casal-3-sexta-carro-igreja-orgao-piscina");
    expect(decodeTrip(code, quiz.cartas)).toEqual({ setup: setup(), likes: new Set(["carro", "igreja", "orgao", "piscina"]) });
    expect(decodeTrip("casal-3-qualquer-orgao-inventada", quiz.cartas)).toEqual({ setup: { quem: "casal", dias: 3 }, likes: new Set() });
    for (const bad of ["", "casal", "casal-9-sexta", "casal-1.5-sexta", "rei-2-sexta", "casal-2-ontem", "toString-2-sexta"]) expect(decodeTrip(bad, quiz.cartas)).toBeNull();
  });

  it("perfil: a maior proporção de cartas aceitas; sem nada, o padrão", () => {
    expect(travelerProfile(quiz.perfis, new Set(["igreja", "orgao", "museus"])).nome).toBe("Alma Barroca");
    expect(travelerProfile(quiz.perfis, new Set()).nome).toBe("Viajante Sem Pressa");
  });
});

describe("roteiro", () => {
  it("respeita os dias de funcionamento e a capacidade, em qualquer combinação", () => {
    const stops = new Map(quiz.paradas.map((s) => [s.id, s]));
    let seed = 7;
    const coin = () => (seed = (seed * 16807) % 2147483647) % 3 > 0;
    for (const dias of [1, 2, 3, 4, 5])
      for (const chegada of WEEK)
        for (let n = 0; n < 6; n++) {
          const s = setup({ dias, chegada });
          const answers = play(s, coin);
          const p = planTrip(quiz, s, new Set(Object.keys(answers).filter((k) => answers[k])));
          const seen = at(p);
          expect(new Set(seen.map((x) => x.id)).size).toBe(seen.length);
          for (const x of seen) {
            const open = stops.get(x.id)!.abre[x.period];
            expect(open === "todos" || open?.includes(x.day), `${x.id} em ${x.day}`).toBe(true);
          }
          for (const d of p.days) {
            let carry = 0;
            for (const { stops: list } of d.periods) {
              expect(carry + list.reduce((sum, x) => sum + stops.get(x.id)!.tamanho, 0)).toBeLessThanOrEqual(2);
              carry = list.reduce((sum, x) => sum + stops.get(x.id)!.emenda, 0);
            }
          }
        }
  });

  it("três dias a partir de sexta: centro na chegada, trem no sábado e Bichinho no domingo", () => {
    const seen = at(plan(setup(), "caminhar", "trem", "saojoao", "igreja", "bichinho"));
    expect(seen.find((x) => x.id === "centro")?.day).toBe("sexta");
    expect(seen.find((x) => x.id === "tremcidade")?.day).toBe("sabado");
    expect(seen.find((x) => x.id === "bichinho")?.day).toBe("domingo");
  });

  it("toda noite dormida na cidade tem um jantar, em qualquer dia da semana", () => {
    for (const chegada of WEEK)
      for (const likes of [[], ["jantar"]])
        for (const d of plan(setup({ dias: 5, chegada }), ...likes).days.slice(0, -1)) expect(d.periods.at(-1)!.stops.length, `${d.weekday}, chegando ${chegada}`).toBeGreaterThan(0);
  });

  it("diz o que ficou de fora e por quê", () => {
    expect(plan(setup({ dias: 1, chegada: "terca" }), "igreja").leftOut).toEqual([{ id: "matriz", passeio: "matriz-de-santo-antonio", reason: "closed" }]);
    const full = plan(setup({ dias: 1, chegada: "sabado" }), "caminhar", "trem", "saojoao", "bichinho");
    expect(full.leftOut.map((l) => l.reason)).toContain("full");
    expect(at(full).map((x) => x.id)).toContain("centro");
  });

  it("aviso do dia entra só no dia dele; última noite fica fora", () => {
    const p = plan(setup({ dias: 1, chegada: "domingo" }), "igreja");
    expect(at(p).find((x) => x.id === "matriz")?.texto).toContain("fecha às 14h");
    expect(plan(setup({ dias: 2 })).days[1]!.periods.map((x) => x.period)).toEqual(["manha", "tarde"]);
    expect(tripWeekdays({ dias: 3, chegada: "sabado" })).toEqual(["sabado", "domingo", "segunda"]);
  });
});

describe("hospedagens", () => {
  const config = loadDestinationConfig("tiradentes");
  const stay = (slug: string, over: object = {}) =>
    ({ id: slug, slug, name: slug, kind: "pousada", region: "centro-historico", attributes: {}, rooms: [], links: [], measurements: [], media: [{ src: "/x.jpg" }], ratings: [{ linkId: "l", channel: "booking", score: 9, scale: 10, reviewCount: 50, observedAt: "2026-12-01" }], ...over }) as unknown as Property;
  const yes = { state: "yes" };
  const pick = (props: Property[], ...likes: string[]) => matchStays(stayRows(props, quiz.hospedagem, config), quiz.hospedagem, setup(), new Set(likes));

  it("quem confirma mais pedidos vem antes; empate, a nota do guia", () => {
    const props = [stay("sem"), stay("boa", { guideScore: { score: 9 } }), stay("piscina", { attributes: { piscina: yes } })];
    expect(pick(props, "piscina").map((s) => s.slug)).toEqual(["piscina", "boa", "sem"]);
  });

  it("sem informação sai como a confirmar; o não do anúncio tira da lista só no essencial", () => {
    const props = [stay("calada"), stay("nega", { attributes: { aceita_pets: { state: "no" } } })];
    const found = pick(props, "pet");
    expect(found.map((s) => s.slug)).toEqual(["calada"]);
    expect(found[0]!.wishes.find((w) => w.label === "Aceita pets")?.state).toBe("unknown");
  });

  it("banheira sai da lista de comodidades; banheira de bebê não conta", () => {
    const amen = (item: string) => ({ listingAmenities: [{ linkId: "l", channel: "airbnb", groups: [{ items: [item] }], observedAt: "2026-12-01" }] });
    const state = (item: string) => pick([stay("x", amen(item))], "banheira")[0]!.wishes.find((w) => w.label === "Banheira")!.state;
    expect([state("Jacuzzi privativa"), state("Banheira"), state("Banheira infantil"), state("Banheira ou chuveiro")]).toEqual(["yes", "yes", "unknown", "unknown"]);
  });

  it("um anúncio por anfitrião, e sem avaliações fica por último", () => {
    const props = [stay("n", { ratings: [], attributes: { piscina: yes } }), stay("a", { name: "Pousada Sol, Quarto 1" }), stay("b", { name: "Pousada Sol, Quarto 2" })];
    expect(pick(props, "piscina").map((s) => s.slug)).toEqual(["a", "n"]);
  });
});

it("celular com máscara, com ou sem 55", () => {
  expect(maskPhone("32999998888")).toBe("(32) 99999-8888");
  expect(maskPhone("+55 32 99999-8888")).toBe("(32) 99999-8888");
  expect([isPhone("(32) 99999-8888"), isPhone("(32) 3355-1111"), isPhone("123")]).toEqual([true, false, false]);
});
