/** Triagem dos "não" do avaliador, com os casos da rodada 17 de Tiradentes. */
import { describe, expect, it } from "vitest";
import { quotedInText, quotesIn, screenJudge } from "./judge";

const FLAT =
  "O flat de uma suíte, com varanda de fora a fora, fica na região da Estação, da Várzea e dos Bandeirantes, em Tiradentes. A unidade fica no primeiro andar após o térreo, com acesso por um lance de escada.";

describe("screenJudge", () => {
  it("item 4 vira nota: a cópia é conferida pelo código (o flat foi reprovado por uma frase que o rascunho não tinha)", () => {
    const r = screenJudge([{ n: 4, sim: false, motivo: "Não: “O flat fica no primeiro andar após o térreo” repete oito ou mais palavras seguidas do anúncio." }], FLAT);
    expect(r.reject).toEqual([]);
    expect(r.notes.map((n) => [n.item, n.code])).toEqual([[4, "avaliador_sem_trecho"]]);
  });

  it("itens 1 a 3: reprova quando uma citação está no texto; vira nota quando nenhuma está", () => {
    const yes = screenJudge([{ n: 1, sim: false, motivo: "A frase “a varanda dá vista para o verde ao redor” não tem base: o anúncio diz “vista ao redor”." }], "A varanda dá vista para o verde ao redor.");
    expect(yes.reject.map((f) => f.item)).toEqual([1]);
    const no = screenJudge([{ n: 3, sim: false, motivo: "“O hóspede leva o próprio carvão e os utensílios” reproduz uma orientação de uso." }], FLAT);
    expect(no.reject).toEqual([]);
    expect(no.notes.map((n) => n.code)).toEqual(["avaliador_sem_trecho"]);
  });

  it("item 2: a ressalva que falta é citada das entradas, não do texto, e o não vale", () => {
    const caveats = ["Banheiro: Toalhas/lençóis (taxa extra)", "Piscina: Apenas para adultos"];
    const motivo = "A ressalva “Toalhas/lençóis (taxa extra)” não aparece no texto.";
    expect(screenJudge([{ n: 2, sim: false, motivo }], FLAT, caveats).reject.map((f) => f.item)).toEqual([2]);
    // Sem a lista, ou no item 1, citar a entrada não basta: vira nota.
    expect(screenJudge([{ n: 2, sim: false, motivo }], FLAT).reject).toEqual([]);
    expect(screenJudge([{ n: 1, sim: false, motivo }], FLAT, caveats).reject).toEqual([]);
  });

  it("sem citação, o não vale; sim e notas de 5 a 10 não entram", () => {
    const r = screenJudge(
      [
        { n: 2, sim: false, motivo: "as entradas não declaram que o estacionamento é gratuito" },
        { n: 1, sim: true, motivo: "ok" },
        { n: 5, sim: false, motivo: "fora do intervalo" },
      ],
      FLAT,
    );
    expect(r.reject.map((f) => f.item)).toEqual([2]);
    expect(r.notes).toEqual([]);
  });

  it("citação com reticências: cada pedaço precisa estar no texto", () => {
    expect(quotedInText("O flat de uma suíte ... fica na região", FLAT)).toBe(true);
    expect(quotedInText("O flat de uma suíte … fica no Centro", FLAT)).toBe(false);
    expect(quotesIn('diz "um" e «outro trecho» e “mais um”')).toEqual(["outro trecho", "mais um"]);
  });
});
