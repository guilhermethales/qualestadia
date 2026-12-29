import type { ListingAmenities, Property } from "@qe/domain";
import { SOURCE_NAME } from "./listing-facts";

/**
 * Comodidades dos anúncios na ficha (ADR-0017): uma lista só, somando os anúncios da hospedagem, sem
 * repetir item e nos grupos do guia (os do Booking e os do Airbnb não batem). Item que não está em
 * todos os quartos leva a indicação de onde está ("só no quarto Suíte verde", "em 2 dos 4 quartos").
 * Função pura: a lista é um componente de cliente e recebe só texto.
 */

export type AmenityCategoryKey =
  | "clima"
  | "internet"
  | "cozinha"
  | "estacionamento"
  | "externo"
  | "vista"
  | "lazer"
  | "quarto"
  | "banheiro"
  | "familia"
  | "entretenimento"
  | "lavanderia"
  | "chegada"
  | "servicos"
  | "seguranca"
  | "acessibilidade"
  | "regras"
  | "idiomas"
  | "outros";

interface CategoryDef {
  key: AmenityCategoryKey;
  label: string;
  /** Expressão aplicada ao texto normalizado (minúsculas, sem acento). */
  re?: RegExp;
  /** Títulos de grupo da página (normalizados) que caem aqui quando o texto não casa com nenhuma expressão. */
  groups?: string[];
}

/** Ordem de exibição: o que mais pesa na escolha primeiro; regras, idiomas e o resto no fim. */
const CATEGORIES: CategoryDef[] = [
  {
    key: "clima",
    label: "Aquecimento e ventilação",
    re: /^(ar-? ?condicionado|aquecimento|aquecedor|calefacao|ventilador|lareira(?! (externa|ao ar livre)))/,
    groups: ["aquecimento e refrigeracao"],
  },
  {
    key: "internet",
    label: "Internet e trabalho",
    re: /wi-?fi|internet|ethernet|espaco de trabalho|mesa de trabalho|escrivaninha|impressora|computador/,
    groups: ["internet", "internet e escritorio", "instalacoes e servicos para negocios"],
  },
  {
    key: "cozinha",
    label: "Cozinha e refeições",
    re: /cozinha(?! (ao ar livre|externa))|cooktop|fogao|forno|micro-?ondas|geladeira|refrigerador|frigobar|minibar|freezer|congelador|cafeteira|maquina de cafe|chaleira|^cafe$|^cha |liquidificador|torradeira|lava-?loucas?|lavar louca|assadeira|maquina de pao|lixeira|minimercado|pratos|talheres|tacas|copos|utensilios|panelas?\b|itens basicos de cozinha|mesa de jantar|area para refeicoes|^area de jantar$|sala de jantar|cafe da manha|restaurante|^bar$|lanchonete|agua (engarrafada|mineral)|garrafa de agua|vinho|espumante|frutas|chocolate|biscoito|mercearia|cardapio|refeic/,
    groups: ["cozinha", "cozinha e sala de jantar", "alimentos e bebidas"],
  },
  {
    key: "estacionamento",
    label: "Estacionamento",
    re: /estacionamento|garagem|manobrista|carregador .*(carro|veiculo|eletric)/,
    groups: ["estacionamento"],
  },
  {
    key: "externo",
    label: "Área externa",
    re: /jardim|quintal|varanda|sacada|terraco|patio|area externa|ao ar livre|externa\b|moveis na area|churrasqueira|\bredes?\b|fogueira|fogo de chao|deque|espreguicadeira|solario|piquenique|gazebo|pergolado|rede de descanso/,
    groups: ["area ao ar livre", "ao ar livre", "exterior"],
  },
  {
    key: "vista",
    label: "Vista e localização",
    re: /^vista|^na beira|beira da agua|^acesso (a|ao) (praia|lago|rio)|centro da cidade|localizacao/,
    groups: ["vista", "caracteristicas da localizacao", "localizacao"],
  },
  {
    key: "lazer",
    label: "Piscina e bem-estar",
    re: /piscina|sauna|banho turco|\bspa\b|hidromassagem|jacuzzi|ofuro|banheira de imersao|tina de agua quente|academia|exercicio|fitness|massagem|bem-estar|solarium|itens basicos de praia/,
    groups: ["piscina", "bem-estar", "piscina e bem-estar"],
  },
  {
    key: "quarto",
    label: "Quarto",
    re: /roupas? de cama|lencois|cobertor|travesseiro|cabide|guarda-?roupa|armario|closet|local para guardar|blackout|tomada perto da cama|cofre|area de estar|sofa|poltrona|\bcamas?\b|mosquiteiro|hipoalergenico|antialergico|sala de estar|isolamento acustico|^piso|carpete|despertador|^mesa$|cadeira|espelho|quarto/,
    groups: ["quarto", "comodidades do quarto", "area de estar"],
  },
  {
    key: "banheiro",
    label: "Banheiro",
    re: /banheir|chuveiro|ducha|toalha|secador de cabelo|xampu|shampoo|condicionador|sabonete|produtos de (banho|higiene)|agua quente|\bbide\b|papel higienico|roupao|chinelo|vaso sanitario|^itens basicos$|banho/,
    groups: ["banheiro"],
  },
  {
    key: "familia",
    label: "Crianças",
    re: /berco|cercadinho|cadeira alta|cadeirao|crianca|infantil|bebe|baba|brinquedo|playground|parquinho|para familias|trocador|protetor(es)? de (tomada|janela)|portao de seguranca|(portoes|grades) de seguranca|protecao de janela|protetores de lareira|seguranca infantil/,
    groups: ["familia", "entretenimento e servicos para familias"],
  },
  {
    key: "entretenimento",
    label: "Entretenimento e atividades",
    re: /\btv\b|televis|streaming|netflix|canais|livros|leitura|jogos|videogame|console|som\b|toca-?discos|radio|piano|sinuca|bilhar|pingue|fliperama|cinema|dvd|tela plana|karaoke|biblioteca|passeio|\btours?\b|bicicleta|ciclismo|caminhada|trilha|pesca|cavalgada|degustacao|\baulas?\b|musica|happy hour|tematic|equitacao|tenis\b|hdtv/,
    groups: ["entretenimento", "midia / tecnologia", "atividades"],
  },
  {
    key: "lavanderia",
    label: "Limpeza e lavanderia",
    re: /maquina de lavar(?! louca)|lavadora|passar roupa|secadora|varal|ferro de passar|tabua de passar|produtos de limpeza|lavanderia|limpeza|lavagem a seco|passadoria/,
    groups: ["limpeza", "servicos de limpeza"],
  },
  {
    key: "chegada",
    label: "Chegada e recepção",
    re: /check-?in|check-?out|entrada privada|chaveiro|fechadura|(mini)?cofre (de|para) chaves|teclado numerico|funcionario do predio|entrada privativa|recepcao|anfitriao recebe|bagage|guarda-?volumes|porteiro|concierge/,
    groups: ["servicos de recepcao"],
  },
  {
    key: "servicos",
    label: "Serviços",
    re: /servico|room service|traslado|transfer|aluguel|loja|entrega|jornal|fax|fotocopia|sala de reunioes|mensageiro|cambio|caixa eletronico/,
    groups: ["servicos"],
  },
  {
    key: "seguranca",
    label: "Segurança",
    re: /detector|alarme|monitores de ruido|extintor|primeiros socorros|camera|seguranca|tranca|vigilancia|cartao de acesso|acesso com cartao/,
    groups: ["seguranca", "seguranca domestica"],
  },
  {
    key: "acessibilidade",
    label: "Acessibilidade",
    re: /acessiv|cadeira de rodas|barras? de apoio|elevador|terreo|rampa|deficien|braille|corrimao|sem degraus/,
    groups: ["acessibilidade"],
  },
  {
    key: "regras",
    label: "Regras da casa",
    re: /permitid|proibid|fumantes|fumar|\bpets?\b|animais|longa duracao|festa|somente adultos|apenas (para )?adultos/,
    groups: ["pets", "politicas", "regras da casa"],
  },
  {
    key: "idiomas",
    label: "Idiomas falados",
    re: /^(portugues|ingles|espanhol|frances|italiano|alemao|hebraico|arabe|japones|chines|russo|holandes)$/,
    groups: ["idiomas falados"],
  },
  { key: "outros", label: "Outros" },
];

/**
 * Ordem em que as expressões são testadas (não é a de exibição): o mais específico primeiro. Ex.:
 * "Tranca na porta do quarto" é segurança, não quarto; "Toalhas de piscina" é piscina, não banheiro;
 * "Talheres para crianças" é crianças, não cozinha; "Detector de fumaça" não é regra de fumar;
 * "É permitido deixar as bagagens" é chegada, não regra; "Vista para o jardim" é vista.
 */
const MATCH_ORDER: AmenityCategoryKey[] = [
  "idiomas",
  "vista",
  "familia",
  "seguranca",
  "acessibilidade",
  "chegada",
  "regras",
  "lazer",
  "clima",
  "estacionamento",
  "externo",
  "internet",
  "lavanderia",
  "cozinha",
  "banheiro",
  "entretenimento",
  "servicos",
  "quarto",
];

const BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]));

/** Minúsculas, sem acento e sem pontuação no fim: a chave para juntar o mesmo item de anúncios diferentes. */
export function normalizeAmenity(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!;:]+$/, "");
}

/** Grupo do guia de uma comodidade: pelo texto; se nada casar, pelo título do grupo na página; senão, "Outros". */
export function amenityCategory(text: string, pageGroup?: string): AmenityCategoryKey {
  const t = normalizeAmenity(text);
  for (const key of MATCH_ORDER) if (BY_KEY.get(key)!.re!.test(t)) return key;
  const g = pageGroup ? normalizeAmenity(pageGroup) : undefined;
  if (g) for (const c of CATEGORIES) if (c.groups?.includes(g)) return c.key;
  return "outros";
}

/** Texto como o anúncio escreve, sem o ponto final e com a primeira letra maiúscula. */
function displayText(text: string): string {
  const t = text.trim().replace(/\s+/g, " ").replace(/[.;:]+$/, "");
  return t.charAt(0).toLocaleUpperCase("pt-BR") + t.slice(1);
}

export interface AmenityItem {
  text: string;
  /** Onde está, quando não está em todos os quartos ("só no quarto Suíte verde", "em 2 dos 4 quartos"). */
  note?: string;
  /** Os anúncios que listam o item, por extenso (para o `title`). */
  where?: string;
}

export interface AmenityCategory {
  key: AmenityCategoryKey;
  label: string;
  items: AmenityItem[];
}

export interface AmenitySummary {
  categories: AmenityCategory[];
  total: number;
  /** De onde vem a lista: "o anúncio do Booking", "os anúncios do Airbnb (4 quartos)". */
  source: string;
}

const CHANNEL_ORDER = { booking: 0, airbnb: 1 } as const;

/**
 * Nome curto do quarto: o Airbnb costuma repetir o nome da hospedagem ("Pouso Nobre (Suíte verde)").
 * Tira o nome da hospedagem quando ele vem antes, com parênteses ou traço; o nome da hospedagem vale
 * também sem o parêntese do fim, porque às vezes ela leva o nome de um dos quartos.
 */
export function shortRoomName(propertyName: string, roomName: string): string {
  const full = normalizeAmenity(propertyName);
  const names = new Set([full, full.replace(/\s*\([^)]*\)$/, "")]);
  const room = roomName.trim().replace(/\s+/g, " ");
  const m = /^(.+?)\s*\((.+)\)$/.exec(room) ?? /^(.+?)\s+[-–—|]\s+(.+)$/.exec(room);
  return m && names.has(normalizeAmenity(m[1]!)) ? capitalize(m[2]!.trim()) : room;
}

const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase("pt-BR") + s.slice(1);

interface Listing {
  channel: ListingAmenities["channel"];
  /** Nome curto do quarto, quando o anúncio é de um quarto. */
  room?: string;
  /** Qual casa é, quando cada uma tem o seu anúncio ("Casa 1"). */
  unit?: string;
  list: ListingAmenities;
}

function listingsOf(property: Property): Listing[] {
  return (property.listingAmenities ?? [])
    .map((list): Listing => {
      const link = property.links.find((l) => l.id === list.linkId);
      if (link?.unit) return { channel: list.channel, unit: link.unit, list };
      const slug = link?.roomType;
      const room = slug ? shortRoomName(property.name, property.rooms.find((r) => r.slug === slug)?.name ?? slug) : undefined;
      return { channel: list.channel, room, list };
    })
    .sort(
      (a, b) =>
        CHANNEL_ORDER[a.channel] - CHANNEL_ORDER[b.channel] ||
        (a.unit ?? "").localeCompare(b.unit ?? "", "pt-BR", { numeric: true }) ||
        (a.room ?? "").localeCompare(b.room ?? "", "pt-BR"),
    );
}

const joinPt = (parts: string[]) => (parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} e ${parts.at(-1)}`);

function sourceText(listings: Listing[]): string {
  const channels = [...new Set(listings.map((l) => l.channel))];
  const parts = channels.map((ch) => {
    const of = listings.filter((l) => l.channel === ch);
    const rooms = of.filter((l) => l.room);
    if (!rooms.length && of.length === 1) return of[0]!.unit ? `do ${SOURCE_NAME[ch]} (${of[0]!.unit})` : `do ${SOURCE_NAME[ch]}`;
    if (of.length === 1) return `do ${SOURCE_NAME[ch]} (quarto ${rooms[0]!.room})`;
    return `do ${SOURCE_NAME[ch]} (${of.length} ${rooms.length === of.length ? "quartos" : "anúncios"})`;
  });
  return `${listings.length === 1 ? "o anúncio" : "os anúncios"} ${joinPt(parts)}`;
}

/**
 * Onde está um item que não está em todos os anúncios. Entre Booking e Airbnb não diz nada: as duas
 * escrevem diferente ("Wi-Fi" × "Acesso Wi-Fi disponível…"), e "só no Booking" seria quase sempre só
 * redação. Diz só de quartos e de casas com anúncio próprio: num canal, em quais está; com os dois
 * canais, quando só anúncios de uma parte da hospedagem listam o item.
 */
function noteFor(holders: Listing[], all: Listing[]): Pick<AmenityItem, "note" | "where"> {
  if (holders.length === all.length) return {};
  const mixed = new Set(all.map((l) => l.channel)).size > 1;
  const partial = (l: Listing) => !!l.room || !!l.unit;
  const label = (l: Listing) => l.unit ?? (l.room ? `quarto ${l.room}` : SOURCE_NAME[l.channel]);
  const where = joinPt(holders.map((l) => (mixed && partial(l) ? `${SOURCE_NAME[l.channel]}, ${label(l)}` : label(l))));
  const only = (l: Listing) => (l.unit ? `só no anúncio ${l.unit}` : `só no ${label(l)}`);
  if (mixed) {
    if (!holders.every(partial)) return {};
    return { note: holders.length === 1 ? only(holders[0]!) : `só em ${holders.length} ${holders.every((l) => l.room) ? "quartos" : "anúncios"}`, where };
  }
  if (holders.length === 1) return { note: only(holders[0]!), where };
  return { note: `em ${holders.length} dos ${all.length} ${all.every((l) => l.room) ? "quartos" : "anúncios"}`, where };
}

/**
 * Pares que se contradizem na mesma hospedagem (o Booking lista os dois quando as unidades diferem):
 * viram uma linha só, sem afirmar nenhum dos dois para a hospedagem toda.
 */
const CONFLICTS: { a: string; b: string; text: string }[] = [
  { a: "banheiro privativo", b: "banheiro compartilhado", text: "Banheiro privativo ou compartilhado, conforme a unidade" },
  { a: "cozinha privativa", b: "cozinha compartilhada", text: "Cozinha privativa ou compartilhada, conforme a unidade" },
  { a: "entrada privativa", b: "entrada compartilhada", text: "Entrada privativa ou compartilhada, conforme a unidade" },
];

/** A lista da ficha: todos os anúncios juntos, sem repetir item, nos grupos do guia. */
export function amenitySummaryOf(property: Property): AmenitySummary | undefined {
  const listings = listingsOf(property).filter((l) => l.list.groups.some((g) => g.items.length));
  if (!listings.length) return undefined;
  const seen = new Map<string, { text: string; category: AmenityCategoryKey; holders: Set<Listing> }>();
  for (const l of listings)
    for (const g of l.list.groups)
      for (const raw of g.items) {
        const key = normalizeAmenity(raw);
        if (!key) continue;
        const hit = seen.get(key);
        if (hit) hit.holders.add(l);
        else seen.set(key, { text: displayText(raw), category: amenityCategory(raw, g.name), holders: new Set([l]) });
      }
  // Contradição de verdade: o mesmo anúncio lista os dois, ou os dois valem para a hospedagem (anúncio
  // que não é de quarto). Cada um num quarto diferente não se contradiz: fica cada um com o seu quarto.
  for (const c of CONFLICTS) {
    const a = seen.get(c.a);
    const b = seen.get(c.b);
    if (!a || !b) continue;
    const together = [...a.holders].some((l) => b.holders.has(l));
    const wide = (x: typeof a) => [...x.holders].some((l) => !l.room && !l.unit);
    if (!together && !(wide(a) && wide(b))) continue;
    // No lugar do primeiro, para a linha ficar onde o anúncio a pôs.
    seen.set(c.a, { text: c.text, category: a.category, holders: new Set([...a.holders, ...b.holders]) });
    seen.delete(c.b);
  }
  const categories = CATEGORIES.map((c) => ({
    key: c.key,
    label: c.label,
    // O que está em mais anúncios primeiro (em todos, sem indicação, no topo); empate, na ordem da página.
    items: [...seen.values()]
      .filter((i) => i.category === c.key)
      .sort((a, b) => b.holders.size - a.holders.size)
      .map((i) => ({ text: i.text, ...noteFor(listings.filter((l) => i.holders.has(l)), listings) })),
  })).filter((c) => c.items.length);
  return { categories, total: seen.size, source: sourceText(listings) };
}

/** Comodidades que mais pesam na escolha, na ordem da linha "Principais" da ficha. */
const KEY_AMENITIES: { key: string; label: string; re: RegExp }[] = [
  { key: "wifi", label: "Wi-Fi", re: /wi-?fi|internet/ },
  { key: "estacionamento", label: "Estacionamento", re: /estacionamento|garagem/ },
  { key: "piscina", label: "Piscina", re: /^(?!vista\b).*piscina/ },
  { key: "cafe", label: "Café da manhã", re: /cafe da manha/ },
  { key: "ar", label: "Ar-condicionado", re: /ar-? ?condicionado/ },
  { key: "cozinha", label: "Cozinha", re: /^cozinha\b(?! (ao ar livre|externa))|cozinha compartilhada|cozinha completa/ },
];

/**
 * Linha "Principais" da ficha: as comodidades-chave que valem para a hospedagem toda. Ausente não vira
 * "não" (regra 2): só aparece o que está listado. Não contam termos negativos ("sem", "não"), "vista da
 * piscina" nem item que só um quarto lista (`note`): esse fica na lista completa, com o quarto.
 * `shown`: textos que a ficha já mostra acima (destaques do `StayOverview` e fatos confirmados da
 * seção); o que já está lá não se repete.
 */
export function keyAmenities(summary: AmenitySummary, shown: string[] = []): { key: string; label: string }[] {
  const texts = summary.categories
    .flatMap((c) => c.items.filter((i) => !i.note).map((i) => normalizeAmenity(i.text)))
    .filter((t) => !/^(sem|nao)\b/.test(t));
  const above = shown.map(normalizeAmenity);
  return KEY_AMENITIES.filter((k) => texts.some((t) => k.re.test(t)) && !above.some((t) => k.re.test(t))).map(({ key, label }) => ({ key, label }));
}
