import type { ListingChannel, TriState } from "@qe/domain";

/**
 * Entradas de uma hospedagem para a descrição (ADR-0036, "De onde vem cada informação" no guia): os
 * fatos como a ficha publica, as medições a pé e, de cada anúncio ligado, o texto e a lista de
 * comodidades. Nota, preço e datas de leitura ficam fora.
 */
export interface DescribeInput {
  propertyId: string;
  slug: string;
  name: string;
  /** Tipo como a ficha escreve ("pousada", "casa para temporada"). */
  kind: string;
  /**
   * `kind`: o tipo da região em `geografia.yaml` (centro_historico, bairro, arredores…). `phrase`: como
   * a região entra numa frase (`na_frase`), quando a curadoria disse e ela traz a cidade da hospedagem.
   */
  region?: { slug: string; name: string; kind?: string; phrase?: string };
  /** Município da hospedagem; sem ele, o nome do destino. */
  city: string;
  /** `approx`: só a região, sem rua (em geral, só no Airbnb). */
  locationPrecision: string;
  facts: Fact[];
  rooms: RoomInput[];
  services: ServiceInput[];
  walks: WalkInput[];
  listings: ListingInput[];
  /** Ressalvas achadas nos anúncios (cobrado à parte, fora da reserva, só para adultos, só por escada). */
  caveats?: Caveat[];
}

/** Frase de um anúncio (texto ou item da lista) com uma condição que muda a escolha; o texto deve trazê-la. */
export interface Caveat {
  channel: ListingChannel;
  /** Do texto do anúncio ou da lista de comodidades. */
  source: "anuncio" | "comodidade";
  /** A frase ou o item, como está na entrada (com o grupo da lista, quando houver). */
  quote: string;
}

export interface Fact {
  key: string;
  /** Nome do atributo para o texto: `na_descricao.nome` do catálogo ou, sem ele, o `rotulo`. */
  label: string;
  state: Extract<TriState, "yes" | "no">;
  /** O que o valor quer dizer, quando o catálogo explica (`na_descricao.sim`/`nao`). */
  note?: string;
  /** O mesmo, para a hospedagem de um quarto só (`na_descricao.um_quarto`). */
  singleRoomNote?: string;
  /** Rótulo do valor, para atributos com opções. */
  value?: string;
}

export interface RoomInput {
  name: string;
  capacityAdults?: number;
  beds?: string;
  access?: string;
  facts: Fact[];
}

export interface ServiceInput {
  key: string;
  label: string;
  included: TriState;
  providedBy: "property" | "third_party";
}

/** Tempo a pé medido pela rota até um lugar de referência (ADR-0013), em minutos como a ficha mostra. */
export interface WalkInput {
  place: string;
  name: string;
  article?: "o" | "a" | "os" | "as";
  minutes: number;
  /** Lugar de referência principal do destino. */
  main: boolean;
}

export interface ListingInput {
  channel: ListingChannel;
  /** Nome do quarto, quando o anúncio é de um quarto e não da hospedagem toda. */
  room?: string;
  /** Qual casa é, quando a hospedagem tem várias e cada uma tem o seu anúncio ("Casa 1"). */
  unit?: string;
  /** Texto do anúncio, da última leitura dentro da validade do bruto. */
  text?: string;
  /** Itens da lista de comodidades do anúncio, como a ficha mostra em "Nos anúncios". */
  amenities: string[];
  /** Os mesmos itens com o grupo da página ("Quarto", "Banheiro", "Piscina"…), que diz o escopo. */
  amenityGroups?: { name?: string; items: string[] }[];
}

/** Afirmação do texto com a origem declarada pelo escritor (saída estruturada). */
export interface Claim {
  trecho: string;
  /** `fato:<chave>`, `fato:tipo|regiao|cidade|nome|quartos`, `servico:<chave>`, `medicao:<lugar>`, `anuncio:<canal>`, `comodidade:<canal>`. */
  origem: string;
  /** Trecho do anúncio ou item da lista que sustenta a afirmação. */
  apoio?: string;
}

export interface Draft {
  texto: string;
  afirmacoes: Claim[];
}

/** Item do "Antes de entregar" do guia: 1 a 4 reprovam; 5 a 10 são as notas de qualidade, que só anotam. */
export interface Finding {
  item: number;
  code: string;
  detail: string;
}

export interface JudgeAnswer {
  n: number;
  sim: boolean;
  motivo: string;
}

/** Nota de qualidade do avaliador (itens 5 a 10 do guia), de 0 a 4. */
export interface JudgeScore {
  n: number;
  nota: number;
  motivo: string;
}

/** O que o avaliador devolve: as perguntas que reprovam, as notas e a melhoria de maior efeito. */
export interface JudgeVerdict {
  answers: JudgeAnswer[];
  scores: JudgeScore[];
  improvement: string;
}

/** Tokens e custo de uma chamada ou de uma rodada (`@qe/llm`). */
export type { Usage } from "@qe/llm";
