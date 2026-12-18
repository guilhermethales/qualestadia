import type { Place } from "./types";

export type PlaceName = Pick<Place, "name" | "article">;

const DE = { o: "do", a: "da", os: "dos", as: "das" } as const;

/** "do Largo das Forras", "da Matriz…", "de Tiradentes". */
export function deLugar(p: PlaceName): string {
  return `${p.article ? DE[p.article] : "de"} ${p.name}`;
}

/** "até o Largo das Forras", "até a Estação…", "até Tiradentes". */
export function ateLugar(p: PlaceName): string {
  return `até ${p.article ? `${p.article} ` : ""}${p.name}`;
}
