# Guia de escrita: descrição da hospedagem

> **Rascunho para a equipe ajustar.** É o texto que a IA lê antes de escrever cada descrição e o critério do avaliador que confere o resultado (ADR-0015). Mudou este arquivo ou os exemplos, todas as descrições são escritas de novo. Os exemplos ficam em `exemplos/`. Cada destino pode complementar em `data/destinos/<slug>/descricao.md`.

## Para que serve

A descrição é o primeiro parágrafo da ficha. Ela conta a quem está escolhendo onde ficar **como é o lugar**: o tipo de hospedagem, a rua e o entorno, a construção, os quartos e as áreas comuns. O leitor sai sabendo se o lugar combina com a viagem dele.

Ela não repete o resto da ficha. Tempo a pé, notas, preço, comodidades e quartos já aparecem nos blocos próprios, com fonte e data. A descrição dá o contexto que os blocos não dão.

## Tamanho e forma

- De 60 a 110 palavras, em um ou dois parágrafos. Com poucas entradas, pode ter de 30 a 60: texto curto e correto é melhor que longo e genérico.
- Frases curtas, de até 25 palavras.
- Texto corrido: sem título, sem lista, sem negrito, sem emoji, sem aspas de citação.
- Português do Brasil, em terceira pessoa. Nunca "você vai", "venha", "reserve".

## Estrutura

1. **O que é e onde fica.** Tipo de hospedagem e região, com um traço concreto do entorno quando houver: "Pousada de seis quartos numa rua de pedra sem carros, no Centro Histórico."
2. **Como é o lugar.** Construção, decoração, quartos, áreas comuns, vista. Só o que as entradas dizem, de forma concreta: "casarão de dois andares", "quartos térreos voltados para o jardim", "sala com lareira".
3. **O que considerar** (quando houver). Escada até o quarto, quartos pequenos, barulho de rua ou de praça, acesso por ladeira. Dito sem rodeio e sem julgamento: "Os quartos ficam no segundo andar, com acesso por escada."

Nem toda hospedagem tem as três partes. Faltou entrada, o texto fica mais curto. Nunca complete com frase genérica.

## Tom

- Direto e concreto. Cada frase diz algo que só vale para esta hospedagem.
- Sem superlativo e sem adjetivo vazio. Troque o adjetivo pelo fato que o justifica: em vez de "quartos aconchegantes", "quartos com piso de madeira e manta na cama".
- Sem marketing: nada de promessa, convite, exclamação ou pergunta.
- Sem julgamento de valor. Diga o que existe; quem lê decide se é bom.

**Palavras e expressões que não entram:** aconchegante, charmoso, encantador, incrível, perfeito, ideal, paraíso, refúgio, cantinho, privilegiado, imperdível, inesquecível, mágico, único, exclusivo, sofisticado, requinte, luxuoso, espetacular, deslumbrante, paradisíaco, "experiência", "bem localizado", "ótima localização", "pertinho", "a poucos passos", "tudo o que você precisa", "longe da agitação", "em meio à natureza".

## De onde vem cada informação

A IA recebe dois tipos de entrada:

- **Fatos aceitos da hospedagem:** tipo, região, atributos com valor `yes`, quartos (nome, capacidade, acesso) e serviços. Valem mais que qualquer texto de anúncio.
- **Textos dos anúncios:** a descrição do Booking, do Airbnb e do site oficial. Servem para o que os fatos não cobrem: a construção, o ambiente, a decoração, a vista, o tipo de rua.

Regras:

- Comodidade só entra se o atributo estiver `yes` nos fatos. Se o anúncio fala de piscina e o fato não está `yes`, a piscina não entra.
- Nunca escreva que a hospedagem **não tem** algo, a menos que o fato esteja `no`. Desconhecido não vira "não".
- Os anúncios se contradizem ou contradizem um fato: vale o fato. Sem fato, fica de fora.
- O anúncio exagera ("a melhor vista da cidade"): aproveite só o fato por trás ("vista para a Serra de São José"), se houver.
- Escreva com as suas palavras. Nunca copie frase do anúncio: oito palavras seguidas iguais a uma entrada reprovam o texto.

## O que nunca entra

- Preço, valor, desconto, "custo-benefício".
- Nota, avaliações, prêmios, selos ("Preferido dos hóspedes", "Superhost").
- Tempo ou distância, em qualquer forma: "5 minutos a pé", "a 300 m", "perto de", "próximo a", "a uma curta caminhada", "ao lado do centro". O tempo a pé medido aparece na ficha. Pode citar a rua em que a hospedagem fica ou o lugar para o qual ela está voltada, se a entrada disser: "na Rua Direita", "de frente para o Largo das Forras".
- Distância ou tempo até aeroporto, rodoviária ou outra cidade.
- Nome de anfitrião, funcionário ou dono; telefone, e-mail, site, WhatsApp.
- Regras da casa e horários: check-in, check-out, animais, festas, crianças.
- Booking, Airbnb ou qualquer outra plataforma.
- Comparação com outras hospedagens ("uma das melhores da cidade").
- Informação sobre o destino que não é da hospedagem (história da cidade, festivais, passeios).

## Antes de entregar

O avaliador confere cada ponto. Um "não" reprova o texto.

1. Tem entre 30 e 110 palavras (abaixo de 60, só se as entradas não dão mais), em um ou dois parágrafos de texto corrido?
2. Cada afirmação vem de um fato aceito ou de um texto de anúncio, sem contradizer um fato?
3. Toda comodidade citada está `yes` nos fatos?
4. Está livre de preço, nota, tempo, distância, "perto" e plataformas?
5. Está livre das palavras proibidas, de superlativos, de promessa e de convite?
6. Nenhum trecho de oito palavras seguidas é igual a uma entrada?
7. Quem lê fica sabendo como é o lugar, e não só que ele é "bom"?

## Exemplo de reescrita

**Trecho de anúncio:** "Venha se hospedar no nosso cantinho aconchegante no coração de Tiradentes! A apenas 3 minutos da Matriz, com café da manhã delicioso e a melhor vista da Serra de São José. Ótimo custo-benefício!"

**Fatos aceitos:** pousada · região Centro Histórico · café da manhã incluído (`yes`) · vista para a serra (`yes`) · 4 quartos, 2 no térreo e 2 no segundo andar, com escada.

**Descrição:** "Pousada de quatro quartos no Centro Histórico, com vista para a Serra de São José. O café da manhã está incluído na diária. Dois quartos ficam no térreo e dois no segundo andar, com acesso por escada."

O que mudou: saíram o convite, os adjetivos, o tempo até a Matriz, o "melhor" e o custo-benefício. Ficaram os fatos que ajudam a escolher. Nada foi acrescentado além das entradas (os fatos não dizem quais quartos têm a vista, então o texto não diz). Com poucas entradas, ficou com 37 palavras, e está certo assim.
