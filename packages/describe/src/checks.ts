import { singleRoom } from "./rooms";
import type { DescribeInput, Draft, Fact, Finding } from "./types";
import { findPhrase, maskPhrases, ngrams, normalize, numberEndingAt, onlyInEnumerations, paragraphs, sentences, tokens, wordCount } from "./text";

/**
 * Conferência fixa da descrição (ADR-0015): o que o "Antes de entregar" do guia permite conferir por
 * código, com o mesmo efeito do guia.
 *
 * - Itens 1 a 4 reprovam: origem que não está nas entradas (ou nenhuma afirmação com origem),
 *   contradição com fato `no` (na oração em que o termo aparece) ou com a região dos fatos, o que está
 *   em "O que nunca entra" (algarismo, preço, nota, plataforma, contato, distância, tempo que não é da
 *   medição, "perto" sem medição de até dez minutos, "ao lado" de um lugar da cidade sem essa medição,
 *   animais sem o fato ou com condição) e cópia de oito palavras seguidas de uma entrada. "Ao lado"
 *   entre dois espaços da hospedagem fica com o avaliador. O item 0 é a saída fora do
 *   formato (texto vazio, marcação, link).
 * - O resto só anota, no item da nota de qualidade a que se refere: palavras proibidas, superlativo e
 *   convite (7, fluidez e tom), texto parecido com o anúncio (9, texto próprio), tamanho, parágrafos,
 *   frases longas e primeira frase sem tipo ou cidade (10, forma; a região pode vir depois).
 * - Sinais, para decidir depois se o texto do anúncio deve virar fato: atributo do catálogo citado no
 *   texto sem valor nas entradas (a ficha mostra "a confirmar").
 *
 * O nome da hospedagem, os nomes de lugar, de região e da cidade ficam fora das checagens de
 * algarismo, palavras proibidas e cópia. A comparação ignora acento, maiúsculas e pontuação.
 */

export interface CheckContext {
  /** Linha "Palavras e expressões que não entram" do guia. */
  bannedWords: string[];
  /** Todas as regiões do destino (para achar região errada no texto). */
  regionNames: string[];
  /** Lugares do destino (`geografia.yaml › lugares`): nome próprio, fora da checagem de cópia. */
  placeNames?: string[];
  /** Catálogo de atributos (chave e rótulo), para os sinais e o "não tem". */
  catalog: { key: string; label: string }[];
}

export interface CheckResult {
  reject: Finding[];
  notes: Finding[];
  signals: Finding[];
}

/** "Perto", "próximo" e "ao lado" só com medição de até isto (guia). */
export const NEAR_MAX_MIN = 10;
/** Cópia: oito palavras seguidas iguais a uma entrada reprovam (guia, item 4). */
export const COPY_WORDS = 8;
/** Parecença com o anúncio (item 9): parte das sequências de cinco palavras do texto que estão no anúncio. */
const SIMILAR_NGRAM = 5;
const SIMILAR_MAX = 0.25;

/** Como cada atributo aparece no texto, quando o rótulo do catálogo não basta. */
const TERMS: Record<string, string[]> = {
  piscina: ["piscina", "piscinas"],
  piscina_aquecida: ["piscina aquecida", "piscinas aquecidas"],
  lareira: ["lareira", "lareiras"],
  lareira_area_comum: ["lareira", "lareiras"],
  lareira_no_quarto: ["lareira", "lareiras"],
  ar_condicionado: ["ar condicionado"],
  cozinha: ["cozinha", "cozinhas"],
  churrasqueira: ["churrasqueira"],
  sauna: ["sauna"],
  jardim: ["jardim", "jardins"],
  cafe_da_manha_incluso: ["cafe da manha incluido", "cafe da manha incluso", "cafe da manha esta incluido", "inclui cafe da manha", "inclui o cafe da manha"],
  acessivel_cadeirantes: ["cadeirante", "cadeirantes", "cadeira de rodas"],
  banheira_hidromassagem: ["hidromassagem"],
  banheira_imersao: ["banheira de imersao", "ofuro"],
  vista_serra: ["vista para a serra", "vista da serra", "vista para as serras"],
  vista_mar: ["vista para o mar", "vista do mar"],
  estacionamento: ["estacionamento", "garagem"],
  cachoeira_na_propriedade: ["cachoeira"],
  estrutura_casamentos: ["casamento", "casamentos"],
  casarao_colonial_original: ["casarao colonial"],
  imovel_tombado: ["tombado", "tombada"],
  pier_privativo: ["pier"],
  quarto_sem_degraus: ["sem degraus"],
};

const termsOf = (key: string, label: string): string[][] => (TERMS[key] ?? [normalize(label)]).map((t) => t.split(" "));

const PET_TERMS = ["pet", "pets", "animal", "animais", "animais de estimacao", "cachorro", "cachorros", "cao", "caes", "gato", "gatos"];
const PET_CONDITIONS = ["porte", "taxa", "mediante", "consulta", "limite", "ate um", "ate uma", "ate dois", "ate duas", "pequeno", "pequenos", "medio", "medios", "grande", "grandes", "peso"];

/** O que nunca entra (guia), procurado como frase no texto sem nomes próprios. */
const NEVER: { code: string; terms: string[]; hint: string }[] = [
  {
    code: "preco",
    hint: "preço, valor, taxa e custo não entram: o que é pago, \"cobrado à parte\"; o que não é, \"gratuito\" (\"o estacionamento é gratuito\"), nunca \"sem custo\"",
    // "Cobrado à parte" e "pago à parte", sem valor, podem entrar (guia); o resto de "cobrado" é preço (abaixo).
    terms: ["preco", "precos", "valor", "valores", "desconto", "descontos", "custo", "custos", "tarifa", "tarifas", "taxa", "taxas", "barato", "barata", "economico", "economica", "reais"],
  },
  // Falar da fonte: o texto fala da hospedagem, não de onde veio a informação (guia, "O que nunca entra").
  {
    code: "fonte",
    hint: "fale da hospedagem, não de onde veio a informação",
    terms: [
      "anuncio",
      "anuncios",
      "anunciado",
      "anunciada",
      "anunciados",
      "anunciadas",
      "descrito como",
      "descrita como",
      "descritos como",
      "descritas como",
      "descreve",
      "descrevem",
      "segundo a lista",
      "segundo a descricao",
      "lista de comodidades",
      "entre as comodidades",
      "nas comodidades",
      "na lista",
      "aparece na lista",
      "consta na lista",
      "constam na lista",
    ],
  },
  // Falar do que não se sabe: o texto diz o que é certo e para aí (guia, "explicação do fato").
  {
    code: "incerteza",
    hint: 'diga só o que é certo ("há quartos com ar-condicionado"), sem falar do que não se sabe',
    terms: [
      "nao se sabe",
      "sem que se saiba",
      "sem saber",
      "nao sabemos",
      "nao ha informacao",
      "sem informacao",
      "nao informa",
      "nao informado",
      "nao informada",
      "nao especificado",
      "nao especificada",
      "nao especifica",
      "nao fica claro",
      "nao esta claro",
      "a confirmar",
      "pelo menos um",
      "pelo menos uma",
      "pelo menos parte",
    ],
  },
  { code: "nota", terms: ["nota", "notas", "avaliacao", "avaliacoes", "avaliado", "avaliada", "estrela", "estrelas", "premio", "premios", "premiado", "premiada", "superhost", "preferido dos hospedes", "selo"], hint: "nota, avaliação e prêmio não entram" },
  { code: "plataforma", terms: ["booking", "airbnb", "expedia", "tripadvisor", "decolar", "trivago", "hoteis com"], hint: "não cite o Booking, o Airbnb nem outra plataforma" },
  { code: "contato", terms: ["whatsapp", "telefone", "e mail", "email", "instagram", "site", "anfitriao", "anfitria", "proprietario", "proprietaria", "dono", "dona"], hint: "contato e anfitrião não entram" },
  // "Hora" só como distância (abaixo): "limpeza de três horas por dia" passa.
  { code: "distancia", terms: ["km", "quilometro", "quilometros", "de carro", "de onibus", "segundos", "passos", "uma curta caminhada", "curta caminhada"], hint: "distância só como o tempo a pé medido" },
  { code: "aeroporto_rodoviaria", terms: ["aeroporto", "rodoviaria"], hint: "aeroporto e rodoviária nunca entram, nem num serviço: tire o trecho" },
  { code: "regras_da_casa", terms: ["check in", "check out", "checkin", "checkout", "festa", "festas", "proibido", "proibida", "proibidos", "nao e permitido", "nao sao permitidos", "silencio", "horario", "horarios", "fumar", "fumantes"], hint: "regras da casa e horários não entram" },
  { code: "comparacao", terms: ["uma das melhores", "um dos melhores", "uma das mais", "um dos mais", "melhor da cidade", "melhores da cidade"], hint: "sem comparar com outras hospedagens" },
];

/** "Centro" que não é o centro da cidade: "centro de bem-estar", "centro de eventos". */
const NOT_TOWN_CENTRE = [["de", "bem", "estar"], ["de", "eventos"], ["de", "convencoes"], ["de", "lazer"], ["de", "fitness"], ["esportivo"], ["comercial"], ["cultural"]];

/** Itens enumerados numa frase, no máximo (guia, "Escolha, não inventário"). */
const MAX_LISTED = 4;

/** Partes curtas (até quatro palavras) separadas por vírgula, "e" ou "ou": os itens de uma enumeração. */
function enumeratedItems(sentence: string): number {
  return sentence
    .split(/[,;:]|\s(?:e|ou)\s/)
    .map((part) => wordCount(part.trim()))
    .filter((n) => n > 0 && n <= 4).length;
}

const NEAR_TERMS = ["perto", "proximo", "proxima", "proximos", "proximas", "ao lado", "vizinho", "vizinha", "colado", "colada"];
const NEGATION = new Set(["nao", "sem", "nenhum", "nenhuma", "nem"]);
/** "Ao lado dela": junto de algo da própria hospedagem, não de um lugar da cidade. */
const NEAR_OWN = new Set(["dela", "dele", "delas", "deles"]);
/** Palavras que, logo depois de "ao lado", falam de um lugar da cidade, e não de um espaço da hospedagem. */
const TOWN_WORDS = new Set([
  "centro",
  "cidade",
  "praca",
  "largo",
  "igreja",
  "matriz",
  "rua",
  "estacao",
  "museu",
  "rodoviaria",
  "comercio",
  "restaurantes",
  "bares",
  "lojas",
  "padaria",
  "mercado",
  "supermercado",
  "tudo",
  "outra",
  "outras",
  "outro",
  "outros",
  "pousadas",
  "hoteis",
  "vizinhos",
]);

/**
 * Orações de uma frase (vírgula, ponto e vírgula, "e", "mas"), para a negação de animais valer só na
 * oração deles: "Aceita animais, e nenhum quarto tem ar-condicionado" não diz que não aceita.
 */
const clauses = (s: string): string[][] =>
  s
    .split(/[,;:]|\s(?:e|mas)\s/i)
    .map((c) => tokens(c))
    .filter((c) => c.length);
/**
 * Verbo que abre uma oração nova depois de vírgula ou "e": em "não tem piscina e oferece sauna", a
 * negação fica na primeira. Sem verbo, a negação continua valendo para a enumeração: "não tem piscina,
 * sauna ou academia".
 */
const NEW_PREDICATE =
  "(?:tem|têm|há|oferece|oferecem|conta|contam|possui|possuem|inclui|incluem|fica|ficam|dispõe|dispõem|traz|trazem|reúne|reúnem|recebe|recebem|aceita|aceitam|serve|servem|é|são|está|estão)(?=[\\s,.;:!?]|$)";
// ", e" sempre abre oração nova ("não tem piscina, e o jardim é amplo"); "e" sem vírgula, só antes de verbo.
const PREDICATE_BREAK = new RegExp(`[;:]|\\s+(?:mas|porém)\\s+|,\\s+e\\s+|\\s+e\\s+(?=${NEW_PREDICATE})|,\\s+(?=${NEW_PREDICATE})`, "iu");

/** Orações de uma frase para a negação dos fatos (vale para a oração dela, não para a frase toda). */
const predicateClauses = (s: string, names: string[]): string[][] =>
  s
    .split(PREDICATE_BREAK)
    .map((c) => tokens(maskPhrases(c, names)))
    .filter((c) => c.length);

/**
 * O termo na posição `at` (com `size` palavras) está negado na oração? Pela negação antes dele ("não
 * tem piscina", "nenhum quarto tem ar-condicionado") ou logo depois ("a piscina não está aberta"). "Tem
 * piscina e jardim sem muros" não nega a piscina.
 */
const negatedAt = (clause: string[], at: number, size: number) => clause.slice(0, at).some((t) => NEGATION.has(t)) || NEGATION.has(clause[at + size] ?? "");

const NOT_HAVE = ["nao tem", "nao ha", "nao possui", "nao oferece", "nao conta com", "nao dispoe de"];
const INVITE = ["venha", "venham", "reserve", "reservar", "voce", "voces", "aproveite", "desfrute", "garanta", "nao perca"];

const has = (toks: string[], term: string) => findPhrase(toks, term.split(" ")).length > 0;

const TECH_TERMS = ["mbps", "megabits", "megas", "polegadas", "polegada", "fios", "btus", "btu", "metros quadrados"];

/**
 * Regiões urbanas e a partir de quantos quilômetros do centro o anúncio as contradiz ("a 12 km de
 * Tiradentes" numa casa do Centro Histórico). Só conta a distância até a cidade, o centro ou a praça:
 * a do aeroporto ou de outra cidade, que o Booking põe no texto, não diz nada da região.
 */
const FAR_KM: Record<string, number> = { centro_historico: 2, bairro: 5 };
const FAR_TEXT = /\b(zona rural|area rural|estrada de terra|estrada rural)\b/;

/** Trecho do nome ou de um anúncio que põe a hospedagem longe da cidade, quando a região dos fatos é urbana. */
export function farFromTown(input: DescribeInput): string | undefined {
  const limit = FAR_KM[input.region?.kind ?? ""];
  if (limit === undefined) return undefined;
  const town = input.city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const km = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s?km\\s+(?:(?:de|do|da)\\s+)?(?:distância\\s+(?:de|do|da)\\s+)?(?:${town}|centro|cidade|praça|pracinha|largo)\\b`, "giu");
  for (const t of [input.name, ...input.listings.map((l) => l.text ?? "")]) {
    for (const m of t.matchAll(km)) if (Number(m[1]!.replace(",", ".")) >= limit) return m[0].trim();
    const n = normalize(t).match(FAR_TEXT);
    if (n) return n[0];
  }
  return undefined;
}

/** "a uma hora de", "a duas horas", "horas de viagem": distância. "três horas por dia" não. */
function hoursAway(toks: string[]): boolean {
  return toks.some((t, i) => {
    if (t !== "hora" && t !== "horas") return false;
    if (["carro", "viagem", "distancia", "estrada", "onibus"].includes(toks[i + 2] ?? "") && toks[i + 1] === "de") return true;
    const n = numberEndingAt(toks, i - 1);
    const before = n ? toks[n.start - 1] : toks[i - 1] === "meia" ? toks[i - 2] : undefined;
    return before === "a";
  });
}

/** Rótulo da lista com "ou" ("Pátio ou varanda", "Banheira ou chuveiro") copiado: não diz qual dos dois existe. */
function orLabels(text: string, input: DescribeInput): string[] {
  const t = ` ${tokens(text).join(" ")} `;
  const labels = new Set(input.listings.flatMap((l) => l.amenities).map((a) => tokens(a)).filter((a) => a.includes("ou") && a.length <= 5).map((a) => a.join(" ")));
  return [...labels].filter((l) => t.includes(` ${l} `));
}

/** Plural e singular contam igual ("armários", "armário"). */
const stems = (s: string) => tokens(s).map((t) => (t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t));

/**
 * Uma das opções de um rótulo com "ou" escrita como certa: "guarda-roupa", de "Guarda-roupa ou armário",
 * não diz qual dos dois existe (Recanto Pingo de Ouro e Chalé Segredo da Serra, rodada 23). Só reprova
 * quando nenhuma outra entrada (texto do anúncio, outro item da lista, fato, quarto, serviço) diz a mesma
 * coisa. O rótulo inteiro copiado fica com `orLabels`.
 */
function orOptions(text: string, input: DescribeInput, copied: string[]): { option: string; label: string }[] {
  const items = [...new Set(input.listings.flatMap((l) => l.amenities))];
  const isOr = (a: string) => tokens(a).includes("ou");
  const support = [
    ...input.listings.map((l) => l.text ?? ""),
    ...items.filter((a) => !isOr(a)),
    ...[...input.facts, ...input.rooms.flatMap((r) => r.facts)].flatMap((f) => [f.label, f.value ?? ""]),
    ...input.rooms.flatMap((r) => [r.name, r.beds ?? "", r.access ?? ""]),
    ...input.services.map((x) => x.label),
  ].map(stems);
  const t = stems(text);
  const out: { option: string; label: string }[] = [];
  for (const label of items.filter((a) => isOr(a) && !copied.includes(tokens(a).join(" ")))) {
    for (const option of label.split(/,|\s+ou\s+/i).map((o) => o.trim())) {
      const o = stems(option);
      if (!o.length || !findPhrase(t, o).length || support.some((x) => findPhrase(x, o).length)) continue;
      out.push({ option, label });
    }
  }
  return out;
}

/** "a uma quadra", "a duas quadras", "quadras de distância": distância. "quadra de tênis" não. */
const COUNT_WORDS = new Set(["uma", "duas", "tres", "quatro", "cinco", "algumas", "poucas", "meia"]);
function blocksAway(toks: string[]): boolean {
  return toks.some((t, i) => {
    if (t !== "quadra" && t !== "quadras") return false;
    if (toks[i - 2] === "a" && COUNT_WORDS.has(toks[i - 1] ?? "")) return true;
    return toks[i + 1] === "de" && toks[i + 2] === "distancia";
  });
}

/**
 * O nome e as formas curtas que o texto costuma usar: sem o trecho entre parênteses e sem o que vem
 * depois de " - ", " | " ou vírgula ("Casa de Campo vista verde (Privativa)" → "Casa de Campo vista verde").
 */
export function nameVariants(name: string): string[] {
  const out = new Set([name]);
  const bare = name.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  out.add(bare);
  for (const n of [name, bare]) out.add(n.split(/\s+[-–—|]\s+|,/)[0]!.trim());
  return [...out].filter((n) => n.length > 0);
}

/**
 * Nome do quarto inteiro e as partes dele com mais de uma palavra: "Pousada Candonga da Serra, Quarto 21 -
 * anexo" dá "Quarto 21", que o texto escreve como é, com o algarismo (nome próprio, guia).
 */
function roomNameParts(name: string): string[] {
  const parts = name.split(/\s+[-–—|]\s+|,/).map((p) => p.trim()).filter((p) => p.split(/\s+/).length > 1);
  return [name, ...parts];
}

/**
 * A forma que o fato manda escrever (`No texto: "há quartos com ar-condicionado"`, em `atributos.yaml ›
 * na_descricao`). Seguida de um item da lista ("e TV de tela plana"), ela pode repetir oito palavras do
 * anúncio sem que o escritor tenha copiado nada (Pousada Recanto de Minas, rodada 23).
 */
function writingForms(input: DescribeInput): string[] {
  const notes = [...input.facts, ...input.rooms.flatMap((r) => r.facts)].flatMap((f) => [f.note, f.singleRoomNote]);
  return notes.flatMap((n) => [...(n ?? "").matchAll(/No texto:\s*"([^"]+)"/g)].map((m) => m[1]!));
}

/** A forma da região no texto, com e sem a cidade no fim ("na região da Santíssima Trindade e do Pacu, em Tiradentes"). */
function regionPhrases(phrase: string): string[] {
  const bare = phrase.replace(/,\s*(?:em|no|na)\s+[^,]+$/u, "").trim();
  return bare && bare !== phrase ? [phrase, bare] : [phrase];
}

/** Nomes próprios de lugar escritos nas entradas ("Serra de São José", "Rua Direita", "Igreja do Rosário"). */
const PLACE_NAME =
  /\b(?:Serra|Rio|Igreja|Capela|Largo|Praça|Rua|Avenida|Museu|Matriz|Estação|Chafariz|Morro|Cachoeira|Ponte|Parque|Mercado|Teatro|Santuário|Lagoa|Represa)(?:\s+(?:d[aeo]s?|de)?\s*[A-ZÁÉÍÓÚÂÊÔÃÕÇ][\p{L}]+)+/gu;
export function placeNamesIn(texts: string[]): string[] {
  return [...new Set(texts.flatMap((t) => t.match(PLACE_NAME) ?? []))];
}

/** Lugares medidos com o nome inteiro e, quando não confunde, a primeira palavra ("Matriz", "Largo"). */
function placeAliases(input: DescribeInput): { place: string; minutes: number; phrase: string[] }[] {
  const out: { place: string; minutes: number; phrase: string[] }[] = [];
  const firsts = input.walks.map((w) => tokens(w.name)[0]);
  for (const w of input.walks) {
    const full = tokens(w.name);
    out.push({ place: w.place, minutes: w.minutes, phrase: full });
    const first = full[0];
    if (first && first.length >= 4 && firsts.filter((f) => f === first).length === 1) out.push({ place: w.place, minutes: w.minutes, phrase: [first] });
  }
  return out;
}

/**
 * Lugar medido do tempo na posição `at`. Primeiro o que vem logo depois, antes de outro tempo ("a
 * vinte e quatro minutos a pé do Largo das Forras e a doze minutos a pé da Estação"); sem lugar
 * depois, o mais perto antes ("o Largo fica a nove minutos a pé").
 */
function nearestPlace(toks: string[], at: number, aliases: ReturnType<typeof placeAliases>) {
  const nextTime = toks.findIndex((t, i) => i > at && (t === "minuto" || t === "minutos"));
  const limit = nextTime < 0 ? toks.length : nextTime;
  let after: { place: string; minutes: number; at: number } | undefined;
  for (const a of aliases)
    for (const i of findPhrase(toks, a.phrase)) if (i > at && i < limit && (!after || i < after.at)) after = { place: a.place, minutes: a.minutes, at: i };
  if (after) return after;
  let best: { place: string; minutes: number; dist: number } | undefined;
  for (const a of aliases)
    for (const i of findPhrase(toks, a.phrase)) {
      const dist = i >= at ? i - at : at - (i + a.phrase.length - 1);
      if (!best || dist < best.dist) best = { place: a.place, minutes: a.minutes, dist };
    }
  return best;
}

const TIME_LINK = new Set(["do", "da", "dos", "das", "de", "ate"]);
const ARTICLES = new Set(["o", "a", "os", "as"]);

/**
 * Lugar medido do tempo em `at` ("minutos"). O que vem logo depois como destino ("a nove minutos a pé
 * do Largo das Forras", "a dez minutos até a Matriz"); sem destino, o mais perto antes. Em "A Matriz
 * está a dez minutos a pé, e a Estação, a doze", os dez minutos são da Matriz, não da Estação que vem
 * depois (Pousada Recanto de Minas, rodada 19).
 */
function timePlace(toks: string[], at: number, aliases: ReturnType<typeof placeAliases>) {
  let j = at + 1;
  if (toks[j] === "a" && toks[j + 1] === "pe") j += 2;
  if (TIME_LINK.has(toks[j] ?? "")) {
    j += toks[j] === "ate" && ARTICLES.has(toks[j + 1] ?? "") ? 2 : 1;
    const dest = aliases.find((a) => findPhrase(toks, a.phrase).includes(j));
    if (dest) return { place: dest.place, minutes: dest.minutes };
  }
  let before: { place: string; minutes: number; end: number } | undefined;
  for (const a of aliases)
    for (const i of findPhrase(toks, a.phrase)) {
      const end = i + a.phrase.length - 1;
      if (end < at && (!before || end > before.end)) before = { place: a.place, minutes: a.minutes, end };
    }
  return before ?? nearestPlace(toks, at, aliases);
}

export function checkDraft(draft: Draft, input: DescribeInput, ctx: CheckContext): CheckResult {
  const reject: Finding[] = [];
  const notes: Finding[] = [];
  const signals: Finding[] = [];
  const text = draft.texto.trim();

  // 0. Formato.
  if (!text) {
    reject.push({ item: 0, code: "formato", detail: "texto vazio" });
    return { reject, notes, signals };
  }
  if (/[*#_`>|]|^\s*[-•]\s/m.test(text)) reject.push({ item: 0, code: "formato", detail: "marcação (negrito, título, lista) em vez de texto corrido" });
  if (/\p{Extended_Pictographic}/u.test(text)) reject.push({ item: 0, code: "formato", detail: "emoji" });
  if (/https?:|www\.|@/.test(text)) reject.push({ item: 3, code: "contato", detail: "link ou e-mail no texto" });

  const own = [
    ...nameVariants(input.name),
    input.city,
    ...(input.region ? [input.region.name, ...(input.region.phrase ? regionPhrases(input.region.phrase) : [])] : []),
    ...input.walks.map((w) => w.name),
    ...input.rooms.flatMap((r) => roomNameParts(r.name)),
  ];
  const masked = tokens(maskPhrases(text, [...own, ...ctx.regionNames]));
  const plain = tokens(text);

  // 3. O que nunca entra.
  const digits = [...new Set(masked.filter((t) => /\d/.test(t)))];
  if (digits.length) reject.push({ item: 3, code: "algarismo", detail: `número em algarismo ("${digits.join('", "')}"); escreva por extenso` });
  if (/R\$/.test(text)) reject.push({ item: 3, code: "preco", detail: "valor em reais" });
  for (const group of NEVER) {
    const found = group.terms.filter((t) => has(masked, t));
    if (found.length) reject.push({ item: 3, code: group.code, detail: `"${found.join('", "')}": ${group.hint}` });
  }
  const charged = ["cobrado", "cobrada", "cobrados", "cobradas"].filter((t) => findPhrase(masked, [t]).some((i) => !(masked[i + 1] === "a" && masked[i + 2] === "parte")));
  if (charged.length) reject.push({ item: 3, code: "preco", detail: `"${charged.join('", "')}" sem ser "à parte"` });
  if (hoursAway(masked)) reject.push({ item: 3, code: "distancia", detail: '"hora" como distância' });
  const copiedLabels = orLabels(text, input);
  for (const l of copiedLabels) reject.push({ item: 1, code: "rotulo_ou", detail: `"${l}" é rótulo da lista e não diz qual dos dois existe; escreva o que é certo ou deixe de fora` });
  for (const { option, label } of orOptions(text, input, copiedLabels))
    reject.push({ item: 1, code: "rotulo_ou", detail: `"${option}" vem do rótulo "${label}", que não diz qual existe; escreva o que outra entrada confirma ou deixe de fora` });
  if (singleRoom(input) && ["quartos", "suites"].some((t) => masked.includes(t)))
    reject.push({ item: 1, code: "quarto_unico", detail: 'a hospedagem tem um quarto só (anúncio); escreva "o quarto", no singular, nunca "quartos" nem "há quartos"' });
  if (blocksAway(masked)) reject.push({ item: 3, code: "distancia", detail: '"quadra" como distância' });
  if (findPhrase(masked, ["metros"]).some((i) => masked[i + 1] !== "quadrados") || findPhrase(masked, ["metro"]).some((i) => masked[i + 1] !== "quadrado"))
    reject.push({ item: 3, code: "distancia", detail: "distância em metros" });

  // Tempo a pé, "perto" e animais, frase a frase.
  const aliases = placeAliases(input);
  // Fatos da hospedagem e dos quartos em separado: o `no` de um quarto vale para aquele quarto (guia), e
  // não pode apagar o `yes` da hospedagem nem reprovar "há quartos com ar-condicionado".
  const propertyFacts = new Map<string, Fact>(input.facts.map((f) => [f.key, f]));
  const factKeys = new Set([...propertyFacts.keys(), ...input.rooms.flatMap((r) => r.facts.map((f) => f.key))]);
  // Sem fato da hospedagem, o do quarto conta como da hospedagem só quando ela tem um quarto só.
  const onlyRoom = input.rooms.length === 1 && singleRoom(input) ? input.rooms[0] : undefined;
  const factOf = (key: string): Fact | undefined => propertyFacts.get(key) ?? onlyRoom?.facts.find((f) => f.key === key);
  const noFacts = [...factKeys].map(factOf).filter((f): f is Fact => f?.state === "no");
  const anyNo = new Set([...input.facts, ...input.rooms.flatMap((r) => r.facts)].filter((f) => f.state === "no").map((f) => f.key));
  // "Ao lado de" um lugar da cidade (lugar do destino ou escrito nas entradas, a cidade, uma região,
  // "outras pousadas"), nas palavras logo depois do "ao lado".
  const townNames = [...(ctx.placeNames ?? []), ...input.walks.map((w) => w.name), input.city, ...ctx.regionNames].map(tokens).filter((t) => t.length);
  const townPlaceIn = (s: string, st: string[], at: number) => {
    const after = st.slice(at + 2, at + 9);
    const names = [...townNames, ...placeNamesIn([s]).map(tokens)];
    return names.some((n) => findPhrase(after, n).length > 0) || after.some((t) => TOWN_WORDS.has(t));
  };
  const pets = factOf("aceita_pets") ?? input.rooms.flatMap((r) => r.facts).find((f) => f.key === "aceita_pets");
  for (const s of sentences(text)) {
    const st = tokens(maskPhrases(s, nameVariants(input.name)));
    const covered = new Set<number>();
    st.forEach((t, k) => {
      if (t !== "minuto" && t !== "minutos") return;
      const n = numberEndingAt(st, k - 1);
      if (!n) {
        reject.push({ item: 3, code: "tempo", detail: `tempo sem número lido em "${s}"` });
        return;
      }
      for (let j = n.start; j <= k + 2; j++) covered.add(j);
      const p = timePlace(st, k, aliases);
      if (!p) reject.push({ item: 3, code: "tempo", detail: `${n.value} minutos sem um lugar medido na frase: "${s}"` });
      else if (p.minutes !== n.value) reject.push({ item: 3, code: "tempo", detail: `${n.value} minutos até ${p.place}, mas a medição é ${p.minutes}` });
    });
    for (const i of findPhrase(st, ["a", "pe"]))
      if (!covered.has(i) && !nearestPlace(st, i, aliases)) reject.push({ item: 3, code: "tempo", detail: `"a pé" sem medição: "${s}"` });
    for (const term of NEAR_TERMS)
      for (const i of findPhrase(st, term.split(" "))) {
        if (term === "ao lado" && NEAR_OWN.has(st[i + 2] ?? "")) continue;
        const p = nearestPlace(st, i, aliases);
        // "A piscina fica ao lado do espaço gourmet": posição entre dois espaços da hospedagem, que a
        // medição não diz. Fica com o avaliador (item 1: a ligação precisa de uma entrada que a faça).
        if (term === "ao lado" && !p && !townPlaceIn(s, st, i)) continue;
        if (!p) reject.push({ item: 3, code: "perto", detail: `"${term}" sem um lugar medido na frase: "${s}"` });
        else if (p.minutes > NEAR_MAX_MIN) reject.push({ item: 3, code: "perto", detail: `"${term}" de ${p.place}, a ${p.minutes} minutos (só até ${NEAR_MAX_MIN})` });
      }

    const parts = clauses(maskPhrases(s, nameVariants(input.name)));
    const petTerms = PET_TERMS.filter((t) => has(st, t));
    if (petTerms.length) {
      const petNegated = parts.some((c) => PET_TERMS.some((t) => has(c, t)) && c.some((t) => NEGATION.has(t)));
      if (!pets) reject.push({ item: 3, code: "animais", detail: `"${petTerms[0]}" sem o fato aceita_pets` });
      else if (pets.state === "yes" && petNegated) reject.push({ item: 2, code: "fato_no", detail: "diz que não aceita animais, mas o fato aceita_pets é yes" });
      else if (pets.state === "no" && !petNegated) reject.push({ item: 2, code: "fato_no", detail: "fala de animais, mas o fato aceita_pets é no" });
      const cond = PET_CONDITIONS.filter((t) => has(st, t));
      if (cond.length) reject.push({ item: 3, code: "animais", detail: `condição para animais ("${cond.join('", "')}")` });
    }

    // 2. Fato `no` contradito e "não tem" sem fato `no`, oração a oração: "não tem piscina e oferece
    // sauna" nega só a piscina; "tem piscina e jardim sem muros" não nega a piscina.
    const preds = predicateClauses(s, nameVariants(input.name));
    for (const f of noFacts) {
      if (f.key === "aceita_pets") continue;
      const cited = termsOf(f.key, f.label).some((t) => preds.some((c) => findPhrase(c, t).some((i) => !negatedAt(c, i, t.length))));
      if (cited) reject.push({ item: 2, code: "fato_no", detail: `cita ${f.label}, que é no nos fatos: "${s}"` });
    }
    for (const a of ctx.catalog) {
      // "Não tem" tem base no `no` da hospedagem ou de um quarto ("a Suíte Ouro Preto não tem ar-condicionado").
      if (a.key === "aceita_pets" || anyNo.has(a.key)) continue;
      const denied = preds.some((c) =>
        NOT_HAVE.some((p) => findPhrase(c, p.split(" ")).some((at) => termsOf(a.key, a.label).some((t) => findPhrase(c, t).some((i) => i > at)))),
      );
      if (denied) reject.push({ item: 2, code: "nao_tem", detail: `"não tem" ${a.label} sem fato no` });
    }
  }

  // 2. Região: a dos fatos. Outra região, "centro" ou "coração" fora do centro reprovam.
  const ownRegion = input.region ? tokens(input.region.name) : [];
  const regionMasked = tokens(maskPhrases(text, own));
  for (const r of ctx.regionNames) {
    if (input.region && normalize(r) === normalize(input.region.name)) continue;
    if (findPhrase(regionMasked, tokens(r)).length) reject.push({ item: 2, code: "regiao", detail: `cita a região ${r}, mas a hospedagem fica em ${input.region?.name ?? "região desconhecida"}` });
  }
  const townCentre = (toks: string[]) =>
    toks.includes("coracao") || findPhrase(toks, ["centro"]).some((i) => !NOT_TOWN_CENTRE.some((p) => p.every((w, k) => toks[i + 1 + k] === w)));
  if (!ownRegion.includes("centro") && townCentre(regionMasked))
    reject.push({ item: 2, code: "regiao", detail: `"centro" ou "coração", mas a região dos fatos é ${input.region?.name ?? "desconhecida"}` });

  // 4. Cópia de oito palavras seguidas.
  // Enumeração de itens ("vegetariano, vegano ou sem glúten") não conta como cópia (guia).
  // Nomes de lugar (do destino e os escritos nas entradas) também ficam fora: "vista para a Serra de São José".
  // Só o texto do anúncio conta: usar o nome de um item da lista de comodidades não é cópia (guia).
  // A forma que um fato manda escrever também fica fora.
  const copyMask = [
    ...own,
    ...writingForms(input),
    ...ctx.regionNames,
    ...(ctx.placeNames ?? []),
    ...placeNamesIn([text, ...input.listings.map((l) => l.text ?? "")]),
  ];
  const textGrams = [...ngrams(tokens(maskPhrases(text, copyMask)), COPY_WORDS)].filter((g) => !onlyInEnumerations(text, g.split(" ")));
  for (const l of input.listings) {
    const sources = [tokens(maskPhrases(l.text ?? "", copyMask))];
    const copied = textGrams.find((g) => sources.some((src) => ngrams(src, COPY_WORDS).has(g)));
    if (copied) reject.push({ item: 4, code: "copia", detail: `"${copied}" igual ao anúncio do ${l.channel}; mude a construção da frase e mantenha o nome de cada coisa (ofurô continua ofurô)` });
  }

  // 1. Origens declaradas.
  const special = new Set(["tipo", "regiao", "cidade", "nome", "quartos"]);
  for (const c of draft.afirmacoes) {
    // Uma afirmação pode citar mais de uma origem ("fato:regiao, fato:cidade"): cada uma é conferida.
    const origins = c.origem.split(/\s*[,;]\s*/).filter(Boolean);
    if (!origins.length) reject.push({ item: 1, code: "origem", detail: `"${c.trecho}": sem origem` });
    for (const origem of origins) {
      const [kind, ref = ""] = origem.split(":", 2) as [string, string?];
      // Uma hospedagem pode ter mais de um anúncio no mesmo canal (quartos diferentes): vale qualquer um.
      const listings = input.listings.filter((l) => l.channel === ref);
      const inText = (apoio: string) => listings.some((l) => !!l.text && normalize(l.text).includes(normalize(apoio)));
      if (kind === "fato") {
        if (!special.has(ref) && !factKeys.has(ref)) reject.push({ item: 1, code: "origem", detail: `"${c.trecho}": fato ${ref} não está nas entradas` });
      } else if (kind === "servico") {
        if (!input.services.some((x) => x.key === ref)) reject.push({ item: 1, code: "origem", detail: `"${c.trecho}": serviço ${ref} não está nas entradas` });
      } else if (kind === "medicao") {
        if (!input.walks.some((w) => w.place === ref)) reject.push({ item: 1, code: "origem", detail: `"${c.trecho}": sem medição até ${ref}` });
      } else if (kind === "anuncio") {
        if (!listings.some((l) => l.text)) reject.push({ item: 1, code: "origem", detail: `"${c.trecho}": não há texto do anúncio do ${ref}` });
        else if (c.apoio && !inText(c.apoio))
          notes.push({ item: 1, code: "apoio", detail: `"${c.trecho}": trecho do anúncio não achado ("${c.apoio}")` });
      } else if (kind === "comodidade") {
        const item = c.apoio ? normalize(c.apoio) : "";
        const ok = !!item && listings.some((l) => l.amenities.some((a) => normalize(a) === item || normalize(a).includes(item) || item.includes(normalize(a))));
        // O escritor às vezes cita a lista quando o apoio está no texto do mesmo anúncio: a informação tem base.
        if (!ok && c.apoio && inText(c.apoio)) notes.push({ item: 1, code: "apoio", detail: `"${c.trecho}": "${c.apoio}" está no texto do anúncio do ${ref}, não na lista` });
        else if (!ok) reject.push({ item: 1, code: "origem", detail: `"${c.trecho}": "${c.apoio ?? ""}" não está na lista de comodidades do ${ref || "anúncio"}` });
      } else reject.push({ item: 1, code: "origem", detail: `"${c.trecho}": origem "${origem}" desconhecida` });
    }
  }
  // Sem afirmações, nada do texto foi conferido contra as entradas: reprova, como uma origem que falta.
  if (!draft.afirmacoes.length) reject.push({ item: 1, code: "origem", detail: "nenhuma afirmação com origem: liste cada informação do texto com a origem e o apoio" });

  // 10. Tamanho e forma. O tamanho certo depende do material (o avaliador julga); o código anota só os extremos.
  const words = wordCount(text);
  if (words < 40 || words > 220) notes.push({ item: 10, code: "tamanho", detail: `${words} palavras (de 40 a 220, conforme o material)` });
  if (paragraphs(text).length > 5) notes.push({ item: 10, code: "paragrafos", detail: `${paragraphs(text).length} parágrafos (até quatro)` });
  for (const s of sentences(text)) if (wordCount(s) > 30) notes.push({ item: 10, code: "frase_longa", detail: `${wordCount(s)} palavras: "${s}"` });
  // 5. "Escolha, não inventário": frase que enumera mais de quatro itens curtos.
  for (const s of sentences(text)) {
    const items = enumeratedItems(s);
    if (items > MAX_LISTED) notes.push({ item: 5, code: "enumeracao", detail: `${items} itens numa frase (até ${MAX_LISTED}): "${s}"` });
  }

  // 7. Palavras proibidas, superlativo e convite.
  const banned = ctx.bannedWords.filter((w) => has(masked, normalize(w)));
  if (banned.length) notes.push({ item: 7, code: "palavra_proibida", detail: `"${banned.join('", "')}"` });
  const superl = masked.filter((t) => /issim[oa]s?$/.test(t) || t === "melhor" || t === "melhores");
  if (superl.length) notes.push({ item: 7, code: "superlativo", detail: `"${superl.join('", "')}"` });
  const invite = INVITE.filter((t) => has(masked, t));
  if (invite.length || /[!?]/.test(text)) notes.push({ item: 7, code: "convite", detail: invite.length ? `"${invite.join('", "')}"` : "exclamação ou pergunta" });

  // 10. Primeira frase: o tipo e a cidade (a região entra onde ajudar, não precisa abrir o texto); 9. parecença com o anúncio.
  const first = tokens(sentences(text)[0] ?? "");
  const missing = [
    !findPhrase(first, tokens(input.kind).slice(0, 1)).length && "tipo",
    !findPhrase(first, tokens(input.city)).length && "cidade",
  ].filter(Boolean);
  if (missing.length) notes.push({ item: 10, code: "primeira_frase", detail: `a primeira frase não diz ${missing.join(", ")}` });
  const g5 = ngrams(masked, SIMILAR_NGRAM);
  for (const l of input.listings) {
    if (!l.text || !g5.size) continue;
    const lg = ngrams(tokens(maskPhrases(l.text, [...own, ...ctx.regionNames])), SIMILAR_NGRAM);
    const share = [...g5].filter((g) => lg.has(g)).length / g5.size;
    if (share > SIMILAR_MAX) notes.push({ item: 9, code: "parecido", detail: `${Math.round(share * 100)}% das sequências de cinco palavras estão no anúncio do ${l.channel}` });
  }

  // 5. Medida técnica (velocidade da internet, polegadas, fios): ficha técnica, que o texto não é.
  const tech = TECH_TERMS.filter((t) => has(masked, t));
  if (tech.length) notes.push({ item: 5, code: "medida_tecnica", detail: `"${tech.join('", "')}"` });

  // Sinal: o anúncio põe a hospedagem longe ou na zona rural, e a região dos fatos é urbana (dado a conferir).
  const far = farFromTown(input);
  if (far) signals.push({ item: 0, code: "regiao_anuncio", detail: `${input.region?.name}: "${far}"` });

  // Sinais: atributo do catálogo citado sem valor nas entradas ("a confirmar" na ficha).
  for (const a of ctx.catalog) {
    if (factKeys.has(a.key)) continue;
    if (a.key === "aceita_pets") continue;
    if (termsOf(a.key, a.label).some((t) => findPhrase(plain, t).length)) signals.push({ item: 0, code: "a_confirmar", detail: a.key });
  }

  return { reject, notes, signals };
}
