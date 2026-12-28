import type { GuideScore, GuideScoreConfig, GuideScorePart, Property } from "@qe/domain";
import { SOURCE_NAME } from "./listing-facts";

/** Textos da nota do guia (ADR-0034), na ficha e em "Como medimos". Funções puras. */

export const formatGuideScore = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const GROUP_TEXT: Record<GuideScore["group"], string> = { inns: "pousadas, hotéis e hostels", homes: "casas e chalés", all: "hospedagens" };

/** Título de cada ranking. */
export const GROUP_TITLE: Record<GuideScore["group"], string> = { inns: "Pousadas, hotéis e hostels", homes: "Casas e chalés", all: "Hospedagens" };

/** Título do ranking, com a palavra que a busca usa: "melhores pousadas" só quando há ranking de pousadas. */
export function rankingTitle(groups: { group: GuideScore["group"] }[], city: string): string {
  const noun = groups.some((g) => g.group === "inns") ? "pousadas" : groups.some((g) => g.group === "homes") ? "casas e chalés" : "hospedagens";
  return `Melhores ${noun} em ${city}: ranking pela nota do guia`;
}

/** Com menos notas que isto num grupo, não há ranking dele. */
export const RANKING_MIN = 10;

export interface RankingGroup {
  group: GuideScore["group"];
  /** Da primeira colocada para a última. */
  properties: Property[];
}

/** Rankings com notas suficientes, na ordem pousadas, casas. Patrocínio não conta. */
export function rankingGroups(properties: Property[]): RankingGroup[] {
  return (["inns", "homes", "all"] as const)
    .map((group) => ({
      group,
      properties: properties
        .filter((p) => p.guideScore?.group === group)
        .sort((a, b) => a.guideScore!.position - b.guideScore!.position || a.name.localeCompare(b.name, "pt-BR")),
    }))
    .filter((g) => g.properties.length >= RANKING_MIN);
}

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
