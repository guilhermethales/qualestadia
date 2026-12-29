/** O que nenhuma página do guia "praia primeiro" (ADR-0047) pode dizer. */
const BEACHES = "Patacho|Lage|Tatuamunha|Porto da Rua|Toque|São Miguel|Riacho|Marceneiro|Barra de Camaragibe|Camaragibe";
export const LOCATION_CLAIMS: [string, RegExp][] = [
  ["hospedagem na praia", new RegExp(`(?:pousadas?|casas?|chalés?|hot[eé](?:l|is)|hospedagens?|hospedagem|fica|ficam|localizad[ao]s?|situad[ao]s?)(?: [^\\s.,:;]+){0,3} n[ao]s? (?:praia(?! mais próxima)|beira|areia|${BEACHES})`, "i")],
  ["pé na areia", /p[ée] na areia|(?<!terrenos à )beira-mar|frente (?:para o|ao) mar/i],
  ["tipo · na praia", new RegExp(`· (?:n[ao] )?(?:praia d[aeo] )?(?:${BEACHES})(?: \\(vila\\))?$`, "im")],
  ["longe da praia", /longe da praia/i],
];
export const EMPTY_WALK: [string, RegExp][] = [
  ["bloco Caminhada", /^caminhada$/im],
  ["minutos a pé", /\bmin(?:utos)? a pé/i],
  ["tempo a pé vazio", /a pé(?::| até| de)? *(?:—|-|a confirmar|não medid[ao]|sem medida|$)/im],
  ["não medida", /não medid[ao]/i],
  ["vazio no meio do texto", /\bundefined\b|\bnull\b|\bNaN\b/],
];
/** Os avisos da ficha e do método negam a promessa: são as únicas frases que podem citá-la. */
const DISCLAIMER = /(?:Mais próxima|Isso) não quer dizer pé na areia nem acesso direto/g;
export const problems = (page: string, rules: [string, RegExp][]) => page.replace(DISCLAIMER, "").split("\n").flatMap((l) => rules.filter(([, re]) => re.test(l)).map(([name]) => `${name}: ${l}`));
