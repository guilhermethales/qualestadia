import type { Arrival, TransportMode } from "@qe/content";

/** Textos e perguntas da página "Como chegar", iguais para todos os destinos. */

export const TRANSPORT_LABEL: Record<TransportMode, string> = {
  carro: "Carro",
  onibus: "Ônibus",
  taxi: "Táxi ou aplicativo",
  transfer: "Transfer",
  aviao: "Avião",
  trem: "Trem",
  barco: "Barco",
};

/** "Cerca de 3h" no meio da frase vira "cerca de 3h". */
const inline = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Pergunta e resposta de cada origem, montadas da ficha. As escritas em `perguntas` vêm antes. */
export function arrivalQuestions(origins: Arrival["origens"], city: string): { question: string; answer: string }[] {
  return origins.map((o) => ({
    question: `Qual é a distância entre ${o.cidade} e ${city}?`,
    answer: [
      `Cerca de ${o.distancia_km} km.`,
      ...(o.carro ? [`De carro, ${inline(o.carro.tempo)}, por ${o.carro.estradas}.`] : []),
      ...(o.onibus ? [`De ônibus, ${inline(o.onibus.tempo)}, até ${o.onibus.desembarque}.`] : []),
    ].join(" "),
  }));
}
