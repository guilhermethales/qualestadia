import { lodgingType, type Property } from "@qe/domain";

export function formatDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Dia e mês (dd/mm) de uma data AAAA-MM-DD. */
export function formatDay(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}`;
}

/** Reais inteiros: "R$ 1.480". */
export function formatBRL(reais: number): string {
  return `R$ ${reais.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Tipo da hospedagem para texto corrido ("Pousada em Centro Histórico, Tiradentes"). */
export const KIND_LABEL: Record<"pousada" | "hotel" | "chale" | "hostel" | "casa", string> = {
  pousada: "Pousada",
  hotel: "Hotel",
  chale: "Chalé",
  hostel: "Hostel",
  casa: "Casa inteira",
};

/** Tipo exibido de uma hospedagem: o tipo de estadia (`lodgingType`), com casa e chalé só com anúncio de quarto como "Quarto privativo". */
export function kindLabel(p: Pick<Property, "kind" | "links">): string {
  return lodgingType(p) === "quarto_privativo" ? "Quarto privativo" : KIND_LABEL[p.kind];
}

/** Aviso do guia que abriu só com conteúdo (sem versão publicada das hospedagens). */
export function staysSoonText(city: string): string {
  return `Ainda estamos conferindo as hospedagens de ${city}. Por enquanto, o guia ajuda a decidir quando ir, em que parte ficar e o que fazer.`;
}
