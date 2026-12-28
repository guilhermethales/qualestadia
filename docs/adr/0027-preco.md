# ADR-0027 — Preço: faixa por noite a partir de datas coletadas, sempre com fonte e período

- **Status:** Aceita (substitui a versão "Preço: decisão adiada" e a de cotação por data fixa) — o resumo do topo da ficha mostra o preço sem a data, pelo [ADR-0041](0041-resumo-da-ficha-sem-datas.md)
- **Data:** 2026-12-22

## Contexto
O produto quer preço. Não há API de preço acessível (Booking Demand API e Expedia Rapid exigem aprovação), mas a coleta do Booking e do Airbnb já está ligada (ADR-0017). Preço muda a toda hora, e um número sem data engana.

Quem lê a ficha quase nunca vai viajar na data que a coleta escolheu: "R$ 1.034 para 08–10/01" é verdadeiro, mas não ajuda quem vai em março. O que ajuda a escolher é saber o nível de preço da hospedagem e quanto ele muda entre fim de semana e dia de semana.

O teste de 22/12/2026 em Tiradentes mostrou:
- **Airbnb:** a busca do mapa com datas (a mesma da descoberta, com `checkin`, `checkout` e `adults`) traz o total de cada anúncio para a estadia, já com desconto e "oferta especial", e o detalhe "2 noites x R$ 517". Funciona com requisição comum, sem navegador.
- **Booking:** com o Chrome headless da coleta, a busca da cidade com datas responde "0 propriedades com disponibilidade" e ignora as datas, com nome ou código da cidade e depois de passar por uma página comum. A página do hotel aberta com datas perde as datas e não mostra preço; nela, o Booking marca o navegador como robô. É o bloqueio silencioso já visto no piloto.
- **Booking com janela (E2, 22/12/2026):** o mesmo Chrome, com janela em vez de headless, abre a busca com datas sem marca de robô. Cada cartão traz "2 diárias, 2 adultos", o total da estadia já com desconto e as taxas ("Impostos e taxas incluídos" ou "+R$ 94 em impostos e taxas"). Rolando a lista até o fim ("Ver mais resultados"), 3 buscas seguidas trouxeram 311, 296 e 304 hospedagens com preço, em 34 requisições, 4 MB e 4 min. Com as mesmas opções em headless, a busca volta para a página da cidade e o hotel marca robô: o que muda é a janela.

## Decisão
Preço aparece como **faixa por noite, calculada a partir de estadias reais coletadas**, separada por fonte, por tipo de dia e por ocupação. Nunca é "o preço da hospedagem" e nunca aparece sem fonte, ocupação, quantidade de datas e período da coleta.

**Coleta (`price.collect`)**
- Job diário por fonte e destino, na fila da fonte. Cada dia faz 3 buscas com datas, em rodízio pelos próximos 60 dias: 1 estadia de fim de semana e 2 de dia de semana. As datas escolhidas são as que têm menos amostras válidas. Em uma semana, cada anúncio encontrado soma cerca de 20 datas, sem aumentar o número de buscas por dia.
- **Fim de semana:** 2 noites de sexta a domingo. **Dia de semana:** 2 noites com check-in de domingo a quarta. Outras combinações (quinta a sábado, sábado a segunda) misturam os dois e não são coletadas.
- **Ocupação:** configurada por destino em `destino.yaml › precos.ocupacoes`, com padrão `2 adultos`. Destino com família de 4 ligada faz as buscas das duas ocupações; a de 4 pessoas só vale para anúncios que aceitam 4 ou mais.
- Cada resultado de anúncio já vinculado vira uma **amostra** em `price_quote` (`kind = quote`): datas, ocupação, total da estadia em centavos, taxas (`yes | no | unknown`), quarto quando houver, `collected_at` e `valid_until`. Anúncio não vinculado é ignorado (a descoberta é outro job).
- **Validade da amostra:** 14 dias depois da coleta, e nunca depois do check-in. Coleta que falhou não apaga nada e não estende validade. Coleta com zero amostras vira alerta (provável bloqueio).
- **Histórico:** nenhuma amostra é apagada. Vencida, sai do site e do rodízio, mas fica em `price_quote` como histórico de preços do anúncio, para funções que leiam a série (sazonalidade, tendência, comparação entre anos). A mesma estadia coletada em dias diferentes vira linhas diferentes.

**Fontes**
- **Airbnb:** a busca do mapa com datas. As taxas ficam `unknown` ("taxas a confirmar"). Na conferência de 22/12/2026, o total da busca era igual ao "Total" do anúncio aberto com as mesmas datas, e o detalhamento do anúncio trazia só "2 noites x R$ 326,50", sem taxa de serviço, limpeza ou imposto em linha separada. O valor final só aparece no checkout, que pede login; por isso as taxas continuam a confirmar.
- **Booking:** a busca da cidade com datas, num Chrome com janela (no worker, sobre um Xvfb que ele mesmo sobe), rolada até o fim. Mesmas regras do Airbnb. As taxas vêm do cartão: "incluídos" vira `yes`; "+R$ X em impostos e taxas" vira `no`, e o total fica sem elas. O cartão mostra só a opção mais barata para a ocupação, não as categorias de quarto: a amostra vale para o anúncio, sem quarto. Se a busca voltar a ser bloqueada (sem datas ou com marca de robô), a rodada para, as amostras anteriores valem até vencer e o job vira alerta; aí o Booking espera a Demand API ou o afiliado.

**Exibição**
- **Faixa:** para cada anúncio publicado e cada tipo de dia, o menor e o maior preço por noite entre as amostras válidas. O preço por noite é o total da estadia dividido pelo número de noites, arredondado para reais. Com menos de 3 amostras num tipo de dia, aquela linha não aparece.
- **Ficha**, no bloco "Onde reservar", uma faixa por anúncio e ocupação, a primeira em destaque: "R$ 480 a R$ 560 /noite · Fim de semana no Airbnb · 2 adultos · Dia de semana: R$ 320 a R$ 380", com o nível como etiqueta ("Abaixo da média em Tiradentes"). A origem fica na nota do fim do card: "De 11 estadias de 2 noites (05/01 a 28/02), coletadas de 15 a 22/12. Taxas a confirmar. Preço final, taxas e vagas para as suas datas no Airbnb." Um botão por plataforma, que leva as datas e os adultos escolhidos no próprio card (ADR-0022). Anúncio de quarto leva o nome do quarto.
- **Seção "Quanto custa uma noite?"** (28/12/2026): na ficha, na coluna principal, com um bloco por anúncio. Traz a resposta em texto, a faixa de fim de semana e a de dia de semana, o preço de cada data coletada e a comparação com o destino. O bloco "Onde reservar" (item acima) tem um link para ela. A comparação usa a mediana de cada anúncio, sempre na mesma fonte, ocupação e tipo de dia: contra o destino (pelo menos 20 anúncios), o tipo e a região (pelo menos 5 cada). Os gráficos são HTML com o valor escrito em cada barra. Conteúdo de cada bloco: "Preço por noite no Airbnb, 2 adultos · Fim de semana (sex–dom): R$ 480 a R$ 560 · Dia de semana: R$ 320 a R$ 380 · Em Tiradentes: Abaixo da média · 11 estadias de 2 noites, de 05/01 a 28/02, coletadas de 15 a 22/12. Taxas a confirmar" e o botão "Ver preço para as suas datas". Anúncio de quarto leva o nome do quarto.
- **Cartão:** só "A partir de R$ 480/noite no fim de semana · Airbnb", sem o nível. Com as duas fontes, vale a primeira na ordem dos canais (ADR-0028). A ocupação e a data da coleta aparecem uma vez, no topo da lista, e não em cada cartão.
- **Nível de preço ($ a $$$$):** calculado por fonte, para a primeira ocupação do destino. Usa a mediana do preço de fim de semana por noite de cada anúncio com faixa de fim de semana, comparada com os outros anúncios do destino na mesma fonte: até o 1º quartil é $, até a mediana $$, até o 3º quartil $$$, acima $$$$. Só existe com pelo menos 20 anúncios com faixa na fonte. Os quartis usam só os anúncios da cidade; os de região vizinha (ADR-0003) são comparados com eles. Na ficha aparece em palavras, na linha "Em Tiradentes": "Entre as mais baratas", "Abaixo da média", "Acima da média" ou "Entre as mais caras". Os cifrões confundiam ("$$$$ de $$$$" parecia erro).
- **Nunca combinadas:** Booking e Airbnb aparecem separados, cada um com a sua fonte.
- **Sem amostras válidas:** nenhum número, só "Ver preço e disponibilidade".
- **Disponibilidade:** nada é dito. Anúncio fora da busca de uma data não prova que está lotado.
- Preço **não muda a ordem** das listas e não entra em seleção editorial. Filtro por faixa de preço fica para depois.
- **Sem `schema.org/Offer`** enquanto o preço vier da coleta.

**Formato publicado:** cada anúncio publicado leva as suas amostras válidas (datas, ocupação, preço por noite, taxas, `collectedAt`, `validUntil`), e a faixa é calculada na leitura por uma regra pura de `@qe/domain`, com a mesma validade que o leitor do catálogo já aplica aos links e às notas. O nível de preço é calculado na publicação, porque depende do destino inteiro, e some junto com a faixa de fim de semana do anúncio. O contrato da frente 0 (`priceQuotes[]`, validade de 48 h) muda para este formato na implementação.

**Faixa informada pela pousada** (`observed_range`, via YAML, validade de 60 dias) continua prevista na arquitetura §4.8, mas não entra agora.

## Alternativas consideradas
- **Cotação de datas fixas** (próximo fim de semana, +30 e +60 dias; versão anterior deste ADR): serve só a quem viaja nessas datas.
- **Preço médio:** esconde a variação, e uma média alta por causa de um feriado engana sem mostrar por quê.
- **Ocupação pela capacidade do anúncio:** ajuda grupos, mas impede a comparação e o nível de preço.
- **Preço para as datas do visitante:** é o de maior valor, mas exige consulta em tempo real e API própria. Fica para a evolução.
- **Esperar uma API de preço:** deixa o produto sem preço por tempo indeterminado e não resolve o Airbnb.
- **Faixa informada à mão:** trabalho manual recorrente, contra a automação.
- **Juntar Booking e Airbnb num número só:** anúncios e taxas diferentes, comparação enganosa.
- **Apagar as amostras 7 dias depois de vencidas** (`price.expire`, versão anterior desta decisão): limpeza herdada da faixa com validade de 60 dias. A validade já é conferida na publicação e na leitura, e apagar perde o histórico que funções futuras vão consumir.

## Consequências
- 3 buscas com datas por dia, por fonte e por ocupação. No Airbnb de Tiradentes, cerca de 95 páginas por busca (a busca divide o mapa quando passa de ~270 resultados; com datas, ~730 anúncios na área): ~280 páginas, ~250 MB e ~12 min por dia, na fila do Airbnb. No Booking, uma página por busca e ~11 cliques em "Ver mais resultados": ~35 requisições, ~4 MB e ~4 min por dia, na fila do Booking.
- `price_quote` cresce sem limite: ~2 mil linhas por dia nas duas fontes em Tiradentes, ~250 MB por ano com os índices (estimativa de 22 e 23/12/2026). A tabela guarda só números derivados da busca (datas, ocupação, total, taxas), não o texto nem o bruto da página. Se o volume pesar, as amostras antigas viram um resumo por anúncio e mês, sem perder a série.
- Feriados e eventos entram na faixa como qualquer data. Se distorcerem demais, as datas de evento do destino passam a ficar fora da faixa e ganham exibição própria.
- O site é publicado de novo todo dia depois da coleta. Amostras vencidas saem na leitura, sem esperar a publicação.
- Política de uso: `publicar_preco` ligado para `booking_coleta` e `airbnb_coleta` (ADR-0018). Mais páginas lidas por dia: mais risco de bloqueio e de atrito com o futuro afiliado do Booking (mesmo risco aceito no ADR-0017).

## Revisitar quando
Booking Demand API ou afiliado aprovados (passa a ser a fonte do preço do Booking); busca com datas do Airbnb ou do Booking (com janela) bloqueada com frequência; visitantes pedindo preço para as próprias datas (exige rota no `backend-api` com cache curto, §4.8); destino com muita casa para grupos (ligar a família de 4 em `precos.ocupacoes`).

Ver também: [arquitetura.md §4.8](../arquitetura.md#48-preço-faixa-por-noite-a-partir-de-datas-coletadas), [ADR-0017](0017-booking-airbnb-coleta.md), [ADR-0018](0018-politica-de-uso-por-fonte.md), [ADR-0028](0028-saida-so-booking-e-airbnb.md).
