/** Uma linha em branco separa parágrafos. Quebras simples são espaços, como no HTML. */
export function descriptionParagraphs(text: string): string[] {
  return text.split(/\r?\n\s*\r?\n/).map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean);
}

/** Preserva frases inteiras da abertura. Só a primeira frase longa precisa de reticências. */
export function metaDescription(text: string, max = 160): string {
  const [first] = descriptionParagraphs(text);
  if (!first || max < 1) return "";
  if (first.length <= max) return first;

  const sentences = new Intl.Segmenter("pt-BR", { granularity: "sentence" });
  let end = 0;
  for (const { index, segment } of sentences.segment(first)) {
    const next = index + segment.trimEnd().length;
    if (next > max) break;
    end = next;
  }
  if (end) return first.slice(0, end);

  const space = first.lastIndexOf(" ", max - 1);
  return space > 0 ? first.slice(0, space) + "…" : "…";
}
