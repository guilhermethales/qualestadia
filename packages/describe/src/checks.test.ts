/** Conferência fixa da descrição. */
import { describe, expect, it } from "vitest";
import { checkDraft, farFromTown, type CheckContext } from "./checks";
import { parseNumberForTest } from "./test-helpers";
import type { DescribeInput, Draft } from "./types";

const input: DescribeInput = {
  propertyId: "00000000-0000-0000-0000-000000000001",
  slug: "pousada-ouro-velho",
  name: "Pousada Ouro Velho",
  kind: "pousada",
  region: { slug: "centro-historico", name: "Centro Histórico", kind: "centro_historico" },
  city: "Tiradentes",
  locationPrecision: "listing",
  facts: [
    { key: "cafe_da_manha_incluso", label: "Café da manhã incluso", state: "yes" },
    { key: "piscina", label: "Piscina", state: "no" },
  ],
  rooms: [],
  services: [],
  walks: [
    { place: "largo-das-forras", name: "Largo das Forras", article: "o", minutes: 9, main: true },
    { place: "matriz-de-santo-antonio", name: "Matriz de Santo Antônio", article: "a", minutes: 6, main: false },
    { place: "estacao-maria-fumaca", name: "Estação Maria Fumaça", article: "a", minutes: 14, main: false },
  ],
  listings: [
    {
      channel: "booking",
      text: "Venha se hospedar no nosso cantinho aconchegante no coração de Tiradentes! A apenas 3 minutos da Matriz, nosso casarão colonial foi restaurado com muito carinho, mantendo o piso de tábuas largas e as paredes de pau a pique. Os quartos têm camas king, enxoval de algodão e decoração com peças de artesãos da região, e alguns têm lareira. O café da manhã delicioso é servido na varanda, com pão de queijo, bolos caseiros e frutas da estação, de frente para a melhor vista da Serra de São José. Ótimo custo-benefício!",
      amenities: ["Toalhas", "Wi-Fi gratuito", "Café da manhã", "Jardim", "Terraço", "Sala de estar compartilhada", "Biblioteca", "Estacionamento privativo", "Papel higiênico", "Serviço de despertar"],
    },
  ],
};

const ctx: CheckContext = {
  bannedWords: ["aconchegante", "charmoso", "refúgio", "paraíso", "bem localizado", "pertinho"],
  regionNames: ["Centro Histórico", "Canjica e Parque das Abelhas", "Estação, Várzea e Bandeirantes"],
  catalog: [
    { key: "piscina", label: "Piscina" },
    { key: "lareira", label: "Lareira no quarto ou em área comum" },
    { key: "jardim", label: "Jardim" },
    { key: "cafe_da_manha_incluso", label: "Café da manhã incluso" },
    { key: "aceita_pets", label: "Aceita pets" },
    { key: "sauna", label: "Sauna" },
  ],
};

// Uma descrição fiel às entradas de teste: a Pousada Ouro Velho do exemplo de reescrita do guia, copiada
// aqui para o teste não depender do texto do guia.
const GOOD_TEXT = `A Pousada Ouro Velho ocupa um casarão colonial restaurado no Centro Histórico de Tiradentes, a nove minutos a pé do Largo das Forras.

A restauração manteve as paredes de pau a pique e o piso de tábuas largas. Os hóspedes dividem a sala de estar, a biblioteca, o jardim e o terraço.

São quatro quartos, com camas king, enxoval de algodão e peças de artesãos da região na decoração. Alguns têm lareira. Dois ficam no térreo e os outros dois no segundo andar, com acesso por escada.

O café da manhã está incluído e chega à mesa da varanda, voltada para a Serra de São José, com pão de queijo, bolos caseiros e frutas da estação. A pousada tem estacionamento privativo e Wi-Fi gratuito.`;

// Uma afirmação neutra por padrão: sem nenhuma, o rascunho reprova (item 1).
const NAME_CLAIM: Draft["afirmacoes"] = [{ trecho: "Pousada Ouro Velho", origem: "fato:nome", apoio: "" }];
const draft = (texto: string, afirmacoes: Draft["afirmacoes"] = NAME_CLAIM): Draft => ({ texto, afirmacoes });
const codes = (texto: string, over: Partial<DescribeInput> = {}, claims: Draft["afirmacoes"] = NAME_CLAIM) =>
  checkDraft(draft(texto, claims), { ...input, ...over }, ctx).reject.map((f) => f.code);

describe("checkDraft", () => {
  it("uma descrição fiel às entradas passa sem reprovação nem anotação de forma", () => {
    const r = checkDraft(
      draft(GOOD_TEXT, [
        { trecho: "nove minutos a pé do Largo das Forras", origem: "medicao:largo-das-forras", apoio: "" },
        { trecho: "estacionamento privativo", origem: "comodidade:booking", apoio: "Estacionamento privativo" },
        { trecho: "Alguns têm lareira", origem: "anuncio:booking", apoio: "alguns têm lareira" },
        { trecho: "O café da manhã está incluído", origem: "fato:cafe_da_manha_incluso", apoio: "" },
      ]),
      input,
      ctx,
    );
    expect(r.reject).toEqual([]);
    expect(r.notes.filter((n) => n.item !== 1)).toEqual([]);
    // Lareira e jardim citados sem fato: a ficha mostra "a confirmar".
    expect(r.signals.map((s) => s.detail)).toEqual(["lareira", "jardim"]);
  });

  it("tempo a pé: igual à medição passa; o do anúncio, outro valor ou sem lugar reprovam", () => {
    expect(codes("A pousada fica a seis minutos a pé da Matriz.")).not.toContain("tempo");
    expect(codes("A pousada fica a três minutos da Matriz.")).toContain("tempo");
    expect(codes("Fica a nove minutos a pé da Matriz de Santo Antônio.")).toContain("tempo");
    expect(codes("Fica a poucos minutos de tudo.")).toContain("tempo");
    expect(codes("Fica a dez minutos a pé do centro.", { region: { slug: "centro-historico", name: "Centro Histórico" } })).toContain("tempo");
    expect(codes("Dá para ir a pé a tudo.")).toContain("tempo");
    expect(codes("A Matriz fica a seis minutos a pé. A estação, a catorze minutos a pé da Estação Maria Fumaça.")).not.toContain("tempo");
    expect(codes("Fica a vinte e três minutos a pé do Largo das Forras.", { walks: [{ ...input.walks[0]!, minutes: 23 }] })).not.toContain("tempo");
    // Dois tempos na mesma frase: cada um vale para o lugar que vem logo depois dele.
    expect(codes("A pousada fica a nove minutos a pé do Largo das Forras e a seis minutos a pé da Matriz de Santo Antônio.")).not.toContain("tempo");
    expect(codes("A pousada fica a seis minutos a pé do Largo das Forras e a nove minutos a pé da Matriz de Santo Antônio.")).toContain("tempo");
    // Sem "do/da" logo depois, o tempo é do lugar citado antes (Pousada Recanto de Minas, rodada 19).
    expect(codes("A Matriz de Santo Antônio está a seis minutos a pé, e a Estação Maria Fumaça, a catorze.")).not.toContain("tempo");
    expect(codes("A Matriz de Santo Antônio está a catorze minutos a pé, e a Estação Maria Fumaça, a seis.")).toContain("tempo");
    expect(codes("Fica a seis minutos a pé até a Matriz.")).not.toContain("tempo");
  });

  it("quadra: de esporte passa; como distância reprova", () => {
    expect(codes("Há quadra poliesportiva e uma quadra de vôlei.")).not.toContain("distancia");
    expect(codes("A pousada fica a uma quadra da Matriz.")).toContain("distancia");
    expect(codes("A casa fica a duas quadras do largo.")).toContain("distancia");
  });

  it("cópia: o nome sem o complemento e os nomes de lugar não contam", () => {
    const listing = { channel: "airbnb" as const, amenities: [], text: "A Casa de Campo vista verde é uma casa de pedra com varanda e vista para a Serra de São José ao fundo." };
    const over = { name: "Casa de Campo vista verde (Privativa)", listings: [listing] };
    expect(codes("A Casa de Campo vista verde é uma casa de pedra na região.", over)).not.toContain("copia");
    expect(codes("A sala tem varanda e vista para a Serra de São José ao fundo.", over)).not.toContain("copia");
    // Fora dos nomes, oito palavras iguais continuam reprovando.
    expect(codes("Ela é uma casa de pedra com varanda e piscina.", over)).toContain("copia");
  });

  it("com um quarto só, \"quartos\" reprova", () => {
    const listings = [{ channel: "booking" as const, text: "O chalé conta com 1 quarto e sala.", amenities: [] }];
    expect(codes("O chalé tem um quarto, e há quartos com ar-condicionado.", { listings })).toContain("quarto_unico");
    expect(codes("O chalé tem um quarto, com ar-condicionado.", { listings })).not.toContain("quarto_unico");
    expect(codes("Há quartos com ar-condicionado.")).not.toContain("quarto_unico");
  });

  it('"ao lado dela" fala de algo da hospedagem, não de um lugar', () => {
    expect(codes("A área externa tem piscina e, ao lado dela, churrasqueira.")).not.toContain("perto");
    expect(codes("A pousada fica ao lado da Estação Maria Fumaça.")).toContain("perto");
  });

  it('"perto" só com medição de até dez minutos', () => {
    expect(codes("A pousada fica perto da Matriz de Santo Antônio.")).not.toContain("perto");
    expect(codes("A pousada fica perto da Estação Maria Fumaça.")).toContain("perto");
    expect(codes("A pousada fica perto de tudo.")).toContain("perto");
    expect(codes("Fica próxima ao Largo das Forras.", { walks: [] })).toContain("perto");
  });

  it("a região escrita sem a cidade é nome, não superlativo (Studio Travessias)", () => {
    const region = { slug: "santissima-trindade-e-pacu", name: "Santíssima Trindade e Pacu", phrase: "na região da Santíssima Trindade e do Pacu, em Tiradentes" };
    const notes = checkDraft(draft("A pousada fica em Tiradentes, na região da Santíssima Trindade e do Pacu."), { ...input, region }, ctx).notes;
    expect(notes.map((f) => f.code)).not.toContain("superlativo");
  });

  it("algarismo reprova, menos no nome próprio", () => {
    expect(codes("A pousada tem 4 quartos.")).toContain("algarismo");
    // O aviso diz qual número, para o escritor achar ("24 horas" ficou nas três tentativas da rodada 19).
    expect(checkDraft(draft("A recepção funciona 24 horas."), input, ctx).reject.find((f) => f.code === "algarismo")?.detail).toContain('"24"');
    expect(codes("A Pousada 7 Montanhas tem quatro quartos.", { name: "Pousada 7 Montanhas" })).not.toContain("algarismo");
    // O nome do quarto também ("Quarto 21", de "Pousada Candonga da Serra, Quarto 21 - anexo").
    const rooms = [{ name: "Pousada Candonga da Serra, Quarto 21 - anexo", facts: [] }];
    expect(codes("O Quarto 21 recebe até dois adultos.", { rooms })).not.toContain("algarismo");
    expect(codes("O Quarto 22 recebe até dois adultos.", { rooms })).toContain("algarismo");
  });

  it("o que nunca entra: preço, nota, plataforma, contato, distância, regras da casa", () => {
    expect(codes("Tem ótimo custo-benefício.")).toContain("preco");
    // "Grátis" e "gratuito" podem entrar (guia).
    expect(codes("O estacionamento é gratuito.")).not.toContain("preco");
    // "Sem custo" reprova, e a dica manda dizer "gratuito".
    const free = checkDraft(draft("A vaga de estacionamento fica na propriedade, sem custo extra."), input, ctx).reject.find((f) => f.code === "preco");
    expect(free?.detail).toContain("gratuito");
    expect(codes("A diária custa R$ 300.")).toContain("preco");
    expect(codes("Tem nota alta no Booking.")).toEqual(expect.arrayContaining(["nota", "plataforma"]));
    expect(codes("Fale pelo WhatsApp.")).toContain("contato");
    expect(codes("Fica a quinhentos metros da praça.")).toContain("distancia");
    expect(codes("Fica a uma hora de Belo Horizonte.")).toContain("distancia");
    expect(codes("Os quartos têm vinte metros quadrados.")).not.toContain("distancia");
    expect(codes("O check-in é a partir das duas da tarde.")).toContain("regras_da_casa");
  });

  it("cobrado à parte, sem valor, passa; cobrado sem ser à parte e taxa reprovam", () => {
    expect(codes("O café da manhã é cobrado à parte.")).not.toContain("preco");
    expect(codes("A lenha da lareira é paga à parte.")).not.toContain("preco");
    expect(codes("O café da manhã é cobrado por pessoa.")).toContain("preco");
    expect(codes("O café tem taxa extra.")).toContain("preco");
  });

  it("falar da fonte reprova; 'segundo andar' e a lista do texto não", () => {
    for (const t of [
      "Os anúncios descrevem sete suítes.",
      "O café da manhã é descrito como tipicamente mineiro.",
      "A vista das montanhas também aparece entre as comodidades.",
      "Todos oferecem banheiro privativo, segundo a lista de comodidades.",
      "A unidade anunciada como casa de temporada tem um quarto.",
    ])
      expect(codes(t), t).toContain("fonte");
    expect(codes("Dois quartos ficam no segundo andar, e o café tem uma lista de geleias caseiras.")).not.toContain("fonte");
  });

  it("hora: como distância reprova; como duração, não", () => {
    expect(codes("Fica a duas horas de Belo Horizonte.")).toContain("distancia");
    expect(codes("Fica a meia hora de São João del-Rei.")).toContain("distancia");
    expect(codes("São duas horas de carro até a capital.")).toContain("distancia");
    expect(codes("O serviço de limpeza, de três horas por dia, é cobrado à parte.")).not.toContain("distancia");
  });

  it("a forma que o fato manda escrever não conta como cópia", () => {
    const listings = [{ channel: "booking" as const, text: "Oferecemos quartos com ar-condicionado e TV de tela plana.", amenities: [] }];
    const text = "Há quartos com ar-condicionado e TV de tela plana.";
    const ac = { key: "ar_condicionado", label: "Ar-condicionado", state: "yes" as const };
    expect(codes(text, { listings, facts: [{ ...ac, note: 'No texto: "há quartos com ar-condicionado", sem dizer quantos nem quais.' }] })).not.toContain("copia");
    expect(codes(text, { listings, facts: [ac] })).toContain("copia");
  });

  it("nome de um item da lista de comodidades não é cópia", () => {
    const listings = [{ channel: "airbnb" as const, text: "Casa com rede.", amenities: ["Câmeras de segurança na parte externa da propriedade"] }];
    expect(codes("A casa tem câmeras de segurança na parte externa da propriedade.", { listings })).not.toContain("copia");
  });

  it("rótulo da lista com 'ou' copiado reprova", () => {
    const listings = [{ channel: "airbnb" as const, text: "Casa com rede na varanda.", amenities: ["Pátio ou varanda", "Banheira ou chuveiro", "Wi-Fi"] }];
    expect(codes("A casa tem pátio ou varanda privativa, com rede.", { listings })).toContain("rotulo_ou");
    expect(codes("A varanda tem rede.", { listings })).not.toContain("rotulo_ou");
  });

  it("uma opção do rótulo com 'ou' escrita como certa reprova, a menos que outra entrada a confirme", () => {
    const listings = [{ channel: "booking" as const, text: "Casa com rede.", amenities: ["Guarda-roupa ou armário", "Livros, DVDs ou música para crianças", "Banheira ou chuveiro", "Chuveiro"] }];
    expect(codes("O quarto tem guarda-roupa.", { listings })).toContain("rotulo_ou");
    expect(codes("Há jogos de tabuleiro e livros infantis.", { listings })).toContain("rotulo_ou");
    // "Chuveiro" também vem sozinho na lista; o texto do anúncio confirma o armário.
    expect(codes("O banheiro tem chuveiro.", { listings })).not.toContain("rotulo_ou");
    const withText = [{ ...listings[0]!, text: "O quarto tem armários embutidos." }];
    expect(codes("O quarto tem armário embutido.", { listings: withText })).not.toContain("rotulo_ou");
  });

  it("medida técnica só anota", () => {
    const r = checkDraft(draft("O Wi-Fi é de trezentos megabits, e a TV tem cinquenta polegadas."), input, ctx);
    expect(r.reject.map((f) => f.code)).not.toContain("medida_tecnica");
    expect(r.notes.map((f) => f.code)).toContain("medida_tecnica");
  });

  it("sinal quando o anúncio põe a hospedagem longe e a região dos fatos é urbana", () => {
    const far = { name: "Fazenda histórica com piscina de 12km Tiradentes", listings: [{ channel: "airbnb" as const, text: "Fica a 12 km de Tiradentes.", amenities: [] }] };
    expect(farFromTown({ ...input, ...far })).toBe("12km Tiradentes");
    expect(farFromTown({ ...input, listings: [{ channel: "airbnb", text: "Casa na zona rural, com pomar.", amenities: [] }] })).toBe("zona rural");
    expect(farFromTown({ ...input, ...far, region: { slug: "arredores", name: "Arredores e zona rural", kind: "arredores" } })).toBeUndefined();
    expect(farFromTown({ ...input, listings: [{ channel: "airbnb", text: "A 1,4 km do centro.", amenities: [] }] })).toBeUndefined();
    // A distância do aeroporto ou de outra cidade não diz nada da região.
    expect(farFromTown({ ...input, listings: [{ channel: "booking", text: "O aeroporto mais próximo fica a 170 km da acomodação. Belo Horizonte está a 210 km.", amenities: [] }] })).toBeUndefined();
    // Bairro: só a partir de cinco quilômetros do centro.
    const bairro = { region: { slug: "estacao", name: "Estação, Várzea e Bandeirantes", kind: "bairro" } };
    expect(farFromTown({ ...input, ...bairro, listings: [{ channel: "airbnb", text: "Apto a 3km do centro.", amenities: [] }] })).toBeUndefined();
    expect(farFromTown({ ...input, ...bairro, listings: [{ channel: "airbnb", text: "Casa a 6km do centro histórico.", amenities: [] }] })).toBe("6km do centro");
    const signals = checkDraft(draft("A fazenda fica no Centro Histórico de Tiradentes."), { ...input, ...far }, ctx).signals.map((f) => f.code);
    expect(signals).toContain("regiao_anuncio");
  });

  it("fato no: contradizer reprova; dizer que não tem passa; 'não tem' sem fato no reprova", () => {
    expect(codes("A pousada tem piscina e jardim.")).toContain("fato_no");
    expect(codes("A pousada não tem piscina.")).not.toContain("fato_no");
    expect(codes("A pousada não tem sauna.")).toContain("nao_tem");
  });

  it("região: outra região, 'centro' ou 'coração' fora do centro reprovam", () => {
    const canjica = { region: { slug: "canjica", name: "Canjica e Parque das Abelhas" } };
    expect(codes("Casa na Canjica e Parque das Abelhas, em Tiradentes.", canjica)).not.toContain("regiao");
    expect(codes("Casa no coração de Tiradentes.", canjica)).toContain("regiao");
    expect(codes("Casa no Centro Histórico de Tiradentes.", canjica)).toContain("regiao");
    expect(codes("Pousada no Centro Histórico de Tiradentes.")).not.toContain("regiao");
    expect(codes("A pousada tem spa e centro de bem-estar.", canjica)).not.toContain("regiao");
  });

  it("região com frase: a frase conta como a região na checagem", () => {
    const rural = { region: { slug: "arredores", name: "Arredores e zona rural", kind: "arredores", phrase: "na zona rural de Tiradentes" } };
    const r = checkDraft(draft("A pousada fica na zona rural de Tiradentes. Tem jardim."), { ...input, ...rural }, ctx);
    expect(r.reject.map((f) => f.code)).not.toContain("regiao");
    expect(r.notes.map((f) => f.detail).join(" ")).not.toContain("região");
  });

  it("animais: só com o fato aceita_pets, sem condição", () => {
    const yes = { facts: [...input.facts, { key: "aceita_pets", label: "Aceita pets", state: "yes" as const }] };
    const no = { facts: [...input.facts, { key: "aceita_pets", label: "Aceita pets", state: "no" as const }] };
    expect(codes("Aceita animais de estimação.")).toContain("animais");
    expect(codes("Aceita animais de estimação.", yes)).toEqual([]);
    expect(codes("Aceita animais de pequeno porte.", yes)).toContain("animais");
    expect(codes("Não aceita animais.", yes)).toContain("fato_no");
    expect(codes("Não aceita animais de estimação.", no)).toEqual([]);
    expect(codes("Aceita animais de estimação.", no)).toContain("fato_no");
    // A negação de outra oração não vale para os animais.
    expect(codes("Aceita animais de estimação, e nenhum quarto tem ar-condicionado.", yes)).not.toContain("fato_no");
  });

  it("frase com mais de quatro itens enumerados fica anotada (item 5), sem reprovar", () => {
    const long = checkDraft(draft("A cozinha tem fogão, forno, micro-ondas, geladeira, liquidificador e cafeteira."), input, ctx);
    expect(long.notes.map((n) => n.code)).toContain("enumeracao");
    expect(long.reject.map((n) => n.code)).not.toContain("enumeracao");
    expect(checkDraft(draft("A cozinha é completa, com fogão a lenha e adega."), input, ctx).notes.map((n) => n.code)).not.toContain("enumeracao");
  });

  it("falar do que não se sabe reprova; o que é certo passa", () => {
    expect(codes("Há quartos com ar-condicionado, sem que se saiba quais.")).toContain("incerteza");
    expect(codes("Há ar-condicionado em pelo menos um quarto.")).toContain("incerteza");
    expect(codes("Tem lareira, mas não se sabe se no quarto.")).toContain("incerteza");
    expect(codes("Há quartos com ar-condicionado.")).not.toContain("incerteza");
  });

  it("fumar é regra da casa", () => {
    expect(codes("A casa aceita animais de estimação e permite fumar.")).toContain("regras_da_casa");
  });

  it("cópia de oito palavras seguidas do anúncio reprova", () => {
    expect(codes("O café da manhã delicioso é servido na varanda todos os dias.")).toContain("copia");
    expect(codes("Tem vista para a Serra de São José.")).not.toContain("copia");
  });

  it("enumeração de itens igual ao anúncio não conta como cópia", () => {
    const listing = { channel: "booking" as const, text: "Servimos café da manhã vegetariano, vegano ou sem glúten. A pousada fica numa rua tranquila do centro antigo.", amenities: [] };
    expect(codes("O café da manhã vegetariano, vegano ou sem glúten é servido na varanda.", { listings: [listing] })).not.toContain("copia");
    expect(codes("A pousada fica numa rua tranquila do centro antigo.", { listings: [listing] })).toContain("copia");
    // O verbo "é" não separa itens: frase copiada continua cópia.
    const cafe = { channel: "booking" as const, text: "O café é servido na varanda, com pão de queijo.", amenities: [] };
    expect(codes("O café é servido na varanda, com pão de queijo.", { listings: [cafe] })).toContain("copia");
  });

  it("condições em sequência copiadas do anúncio são cópia, não enumeração (Petite Province A, rodada 17)", () => {
    const listing = {
      channel: "airbnb" as const,
      amenities: [],
      text: "Nosso Self CAFÉ DA MANHÃ, oferecido mediante reserva e cobrado à parte, proporciona privacidade e liberdade para começar o dia.",
    };
    const c = codes("A casa fica em Tiradentes. Há café da manhã, oferecido mediante reserva e cobrado à parte.", { listings: [listing] });
    expect(c).toContain("copia");
    expect(codes("A casa fica em Tiradentes. O café da manhã precisa ser reservado e é cobrado à parte.", { listings: [listing] })).not.toContain("copia");
  });

  it("fato no, oração a oração: negação de outra oração não vale; enumeração negada vale", () => {
    const over = { facts: [{ key: "piscina", label: "Piscina", state: "no" as const }, { key: "sauna", label: "Sauna", state: "yes" as const }] };
    // "sem" de outro item não nega a piscina.
    expect(codes("A casa tem piscina e jardim sem muros.", over)).toContain("fato_no");
    // A negação da piscina não diz que não há sauna.
    expect(codes("A casa não tem piscina e oferece sauna.", over)).toEqual([]);
    expect(codes("A casa não tem piscina, mas tem sauna.", over)).toEqual([]);
    // Enumeração depois do "não tem": a negação vale para todos.
    const allNo = { facts: [{ key: "piscina", label: "Piscina", state: "no" as const }, { key: "sauna", label: "Sauna", state: "no" as const }] };
    expect(codes("A casa não tem piscina, sauna ou academia.", allNo)).toEqual([]);
    // "Não tem" vale para a enumeração dele, não para a oração seguinte.
    expect(codes("A casa não tem piscina nem sauna, e o jardim é amplo.", allNo)).toEqual([]);
    expect(codes("A casa não tem piscina, sauna nem jardim.", allNo)).toContain("nao_tem");
    expect(codes("Nenhum quarto tem lareira, e a casa não tem piscina.", allNo)).toEqual([]);
    expect(codes("A piscina não está disponível.", over)).not.toContain("fato_no");
  });

  it("fato no de um quarto vale para o quarto: não apaga o yes da hospedagem nem reprova o 'não tem' dele", () => {
    const over = {
      facts: [{ key: "sauna", label: "Sauna", state: "yes" as const }],
      rooms: [{ name: "Suíte Ouro Preto", facts: [{ key: "sauna", label: "Sauna", state: "no" as const }] }, { name: "Suíte Diamantina", facts: [] }],
    };
    expect(codes("A pousada tem sauna.", over)).not.toContain("fato_no");
    expect(codes("A Suíte Ouro Preto não tem sauna.", over)).not.toContain("nao_tem");
    // Origem de fato do quarto vale.
    expect(codes("A pousada tem sauna.", over, [{ trecho: "sauna", origem: "fato:sauna", apoio: "" }])).not.toContain("origem");
  });

  it('"ao lado" entre espaços da hospedagem fica com o avaliador; de um lugar da cidade, exige medição', () => {
    expect(codes("A piscina fica ao lado do espaço gourmet, com churrasqueira.")).not.toContain("perto");
    expect(codes("A pousada fica ao lado de outras pousadas.")).toContain("perto");
    expect(codes("A pousada fica ao lado da Igreja do Rosário.")).toContain("perto");
    expect(codes("A casa fica ao lado do centro.")).toContain("perto");
  });

  it("sem nenhuma afirmação com origem, reprova", () => {
    expect(checkDraft(draft("A Pousada Ouro Velho fica em Tiradentes.", []), input, ctx).reject.map((f) => f.code)).toContain("origem");
  });

  it("origens: fato, medição e comodidade que não estão nas entradas reprovam", () => {
    const t = "A pousada tem jardim.";
    expect(codes(t, {}, [{ trecho: "jardim", origem: "fato:jardim", apoio: "" }])).toContain("origem");
    expect(codes(t, {}, [{ trecho: "jardim", origem: "comodidade:booking", apoio: "Jardim" }])).not.toContain("origem");
    expect(codes(t, {}, [{ trecho: "sauna", origem: "comodidade:booking", apoio: "Sauna" }])).toContain("origem");
    // Apoio citado como lista, mas que está no texto do mesmo anúncio: tem base, só anota.
    const cited = checkDraft(draft(t, [{ trecho: "alguns têm lareira", origem: "comodidade:booking", apoio: "alguns têm lareira" }]), input, ctx);
    expect(cited.reject.map((f) => f.code)).not.toContain("origem");
    expect(cited.notes.map((f) => f.code)).toContain("apoio");
    // Dois anúncios no mesmo canal (quartos diferentes): vale a lista de qualquer um.
    const two = { listings: [...input.listings, { channel: "booking" as const, room: "Suíte", amenities: ["Banheira"] }] };
    expect(codes(t, two, [{ trecho: "banheira", origem: "comodidade:booking", apoio: "Banheira" }])).not.toContain("origem");
    expect(codes(t, {}, [{ trecho: "x", origem: "medicao:igreja-do-rosario", apoio: "" }])).toContain("origem");
    expect(codes(t, {}, [{ trecho: "x", origem: "anuncio:airbnb", apoio: "" }])).toContain("origem");
    // Mais de uma origem na mesma afirmação: cada uma conferida.
    expect(codes(t, {}, [{ trecho: "na região, em Tiradentes", origem: "fato:regiao, fato:cidade", apoio: "" }])).not.toContain("origem");
    expect(codes(t, {}, [{ trecho: "x", origem: "fato:regiao, fato:sauna", apoio: "" }])).toContain("origem");
  });

  it("formato: marcação e texto vazio reprovam", () => {
    expect(codes("")).toContain("formato");
    expect(codes("**Pousada** no centro.")).toContain("formato");
    expect(codes("- jardim\n- terraço")).toContain("formato");
  });

  it("anotações: tamanho, palavras proibidas, convite e primeira frase", () => {
    const notes = checkDraft(draft("Venha conhecer o nosso refúgio! Tem jardim."), input, ctx).notes.map((n) => n.code);
    expect(notes).toEqual(expect.arrayContaining(["tamanho", "palavra_proibida", "convite", "primeira_frase"]));
    // A região pode vir depois da primeira frase: basta o tipo e a cidade.
    const later = checkDraft(draft("A pousada de quatro quartos em Tiradentes ocupa um casarão. Fica no Centro Histórico."), input, ctx).notes;
    expect(later.map((n) => n.code)).not.toContain("primeira_frase");
    // Palavra proibida dentro do nome próprio não conta.
    const named = checkDraft(draft("O Refúgio da Serra é uma pousada no Centro Histórico de Tiradentes."), { ...input, name: "Refúgio da Serra" }, ctx).notes.map((n) => n.code);
    expect(named).not.toContain("palavra_proibida");
  });

  it("números por extenso", () => {
    expect(parseNumberForTest("vinte e tres minutos")).toBe(23);
    expect(parseNumberForTest("seis minutos")).toBe(6);
    expect(parseNumberForTest("duas minutos")).toBe(2);
  });
});
