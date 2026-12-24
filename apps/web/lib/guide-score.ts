import type { GuideScore, GuideScoreConfig, GuideScorePart } from "@qe/domain";
import { SOURCE_NAME } from "./listing-facts";

/** Textos da nota do guia (ADR-0034), na ficha e em "Como medimos". Funções puras. */

export const formatGuideScore = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const GROUP_TEXT: Record<GuideScore["group"], string> = { inns: "pousadas, hotéis e hostels", homes: "casas e chalés", all: "hospedagens" };

/** Posição (0 a 100) a partir da escala de 5 a 10. */
export const guidePosition = (score: number) => Math.round((score - 5) * 20);

export function guidePartLabel(p: Pick<GuideScorePart, "key" | "channel">): string {
  switch (p.key) {
    case "platform":
      return `Nota no ${SOURCE_NAME[p.channel ?? "booking"]}`;
    case "google":
      return "Nota no Google Maps";
    case "reviews":
      return "Comentários dos hóspedes";
    case "amenities":
      return "Comodidades";
    case "value":
      return "Custo-benefício";
    case "price":
      return "Preço";
  }
}

/** O que a posição quer dizer, por extenso. */
export function guidePartText(p: Pick<GuideScorePart, "key" | "score">): string {
  const position = guidePosition(p.score);
  if (p.key === "value") return position >= 60 ? "Qualidade acima do que o preço indica" : position <= 40 ? "Preço acima do que a qualidade indica" : "Qualidade e preço equilibrados";
  if (p.key === "price") return `Mais barata que ${position}% das comparadas`;
  return `À frente de ${position}% das comparadas`;
}

/** Pesos da nota, do maior para o menor, para a página de método. */
export function guideWeights(config: Pick<GuideScoreConfig, "weights">): { label: string; weight: number }[] {
  const labels: Record<keyof GuideScoreConfig["weights"], string> = {
    platform: "Nota no Booking (sem Booking, no Airbnb)",
    google: "Nota no Google Maps",
    reviews: "O que dizem os comentários do Google Maps",
    amenities: "Comodidades",
    value: "Custo-benefício",
    price: "Preço",
  };
  return (Object.keys(labels) as (keyof typeof labels)[]).map((k) => ({ label: labels[k], weight: config.weights[k] })).sort((a, b) => b.weight - a.weight);
}
