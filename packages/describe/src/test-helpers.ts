import { numberEndingAt, tokens } from "./text";

/** Número por extenso antes de "minutos", para os testes. */
export function parseNumberForTest(s: string): number | undefined {
  const t = tokens(s);
  const k = t.findIndex((x) => x === "minuto" || x === "minutos");
  return numberEndingAt(t, k - 1)?.value;
}
