export function formatDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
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
  casa: "Casa para temporada",
};
