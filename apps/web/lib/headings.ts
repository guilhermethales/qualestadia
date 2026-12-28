/** Ids que as páginas já usam nas próprias seções: um título do texto não pode repetir. */
const RESERVED = new Set([
  "ano", "aviao", "calendario", "comparacoes", "comparar", "como-chegar", "dados", "distancias", "duracoes", "em-breve", "em-dados", "encontre", "eventos", "ficha", "fontes", "guia", "hospedagens", "lado-a-lado", "mapa",
  "melhor-para", "melhores", "mes-a-mes", "numeros", "o-que-fazer", "onde-ficar", "origens", "outros", "para-quem", "passeios", "perguntas", "qual-escolher", "quando-ir",
  "regioes", "respostas", "roteiro", "roteiros", "trecho-final", "trilha", "trilhas",
]);

export const slugify = (text: string) =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "secao";

/** Um gerador por texto: título repetido ou reservado ganha número. */
export function headingIds() {
  const used = new Set(RESERVED);
  return (text: string) => {
    const base = slugify(text);
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
}
