import { normalize, sentences } from "./text";
import type { Caveat, ListingInput } from "./types";

/**
 * Ressalvas dos anúncios (guia, "O que considerar"): condições que mudam a escolha e que quem lê
 * tende a supor ao contrário. O código acha as frases; o escritor deve trazê-las, e o avaliador
 * confere (item 2), a menos que uma regra do guia as deixe de fora. A lista é fechada de propósito:
 * "faltou algo importante" não é uma pergunta que o avaliador responda sempre igual.
 *
 * Os padrões valem para o texto sem acento e em minúsculas (`normalize`).
 */
const CAVEATS: RegExp[] = [
  // Cobrado à parte, não incluído.
  /\b(cobrad|pag|negociad)[oa]s? a parte\b/,
  /\bnao (esta |estao |e |sao )?(incluid|inclus)[oa]s?\b/,
  /\b(taxa|custo|valor) (extra|adicional)\b/,
  // Fora da reserva, ou só parte dela: "para até 2 pessoas, está incluso o uso de 01 suíte"; usar a
  // outra pede aviso e muda o valor.
  /\bnao (faz|fazem) parte da reserva\b/,
  /\bfora da reserva\b/,
  /\b(esta |e )?(inclus|incluid)[oa] o uso de\b/,
  /\bvalor (seja|sera|e) ajustado\b/,
  // Só para adultos.
  /\b(apenas|somente|so|exclusiv[oa]s?) (para )?adultos\b/,
  // Acesso só por escada.
  /\b(apenas|somente|so) (por )?escadas?\b/,
  /\bacesso (somente |apenas |so )?(por|pelas?) escadas?\b/,
  /\blances? de escadas?\b/,
  /\bsem elevador\b/,
  /\bnao (ha|tem|possui) elevador\b/,
];

/**
 * Ressalvas que uma regra do guia deixa de fora: condição para animais ("Aceita pets") e aeroporto ou
 * rodoviária ("O que nunca entra"). Fora da lista, o avaliador não as cobra.
 */
const EXCLUDED: RegExp[] = [/\b(pets?|animais|animal|cachorros?|caes|gatos?)\b/, /\b(aeroporto|rodoviaria)s?\b/];

const MAX_QUOTE = 300;

/** Item da lista com cobrança no rótulo: "Toalhas/lençóis (taxa extra)". */
const CHARGED_ITEM = /^(.+?)\s*\((?:taxa|custo|valor) (?:extra|adicional)\)$/i;

/**
 * A mesma lista dá o item sem e com cobrança ("Toalhas" e "Toalhas/lençóis (taxa extra)", no Booking):
 * não se sabe o que é cobrado, e o item não vira ressalva (Solar da Ponte, exemplos de dezembro de 2026).
 * Devolve as partes do item ("toalhas", "lencois"), para a frase do texto sobre elas sair junto; sem
 * contradição, nenhuma.
 */
function doubtfulParts(item: string, free: Set<string>): string[] {
  const m = CHARGED_ITEM.exec(item.trim());
  if (!m) return [];
  const parts = m[1]!.split("/").map(normalize).filter(Boolean);
  return parts.some((p) => free.has(p)) ? parts : [];
}

const isCaveat = (s: string) => {
  const n = normalize(s);
  return CAVEATS.some((re) => re.test(n)) && !EXCLUDED.some((re) => re.test(n));
};

function clip(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > MAX_QUOTE ? `${t.slice(0, MAX_QUOTE - 1).trimEnd()}…` : t;
}

/** Frases do texto e itens da lista de cada anúncio com uma ressalva, sem repetir. */
export function findCaveats(listings: ListingInput[]): Caveat[] {
  const out: Caveat[] = [];
  const seen = new Set<string>();
  const add = (channel: Caveat["channel"], source: Caveat["source"], quote: string) => {
    const key = normalize(quote);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ channel, source, quote: clip(quote) });
  };
  for (const l of listings) {
    const groups: { name?: string; items: string[] }[] = l.amenityGroups?.length ? l.amenityGroups : [{ items: l.amenities }];
    const free = new Set(groups.flatMap((g) => g.items.map(normalize)));
    // A frase do texto sobre o mesmo item também sai: o Booking escreve "pode providenciar toalhas e roupa
    // de cama por um custo adicional" junto do item da lista (Casa Mirante da Serra, rodada 23).
    const doubtful = groups.flatMap((g) => g.items.flatMap((item) => doubtfulParts(item, free)));
    const aboutDoubtful = (s: string) => doubtful.some((p) => ` ${normalize(s)} `.includes(` ${p} `));
    // Linha a linha antes das frases: o texto do anfitrião costuma separar avisos por quebra de linha.
    for (const line of (l.text ?? "").split(/\n+/)) for (const s of sentences(line)) if (isCaveat(s) && !aboutDoubtful(s)) add(l.channel, "anuncio", s);
    for (const g of groups)
      for (const item of g.items) if (isCaveat(item) && !doubtfulParts(item, free).length) add(l.channel, "comodidade", g.name ? `${g.name}: ${item}` : item);
  }
  return out;
}
