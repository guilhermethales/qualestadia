# ADR-0027 — Preço: cotação coletada por data, sempre datada

- **Status:** Aceita (substitui a versão "Preço: decisão adiada")
- **Data:** 2026-12-22

## Contexto
O produto quer preço. Não há API de preço acessível (Booking Demand API e Expedia Rapid exigem aprovação), mas a coleta do Booking e do Airbnb já está ligada (ADR-0017), e a busca por cidade **com datas** devolve o preço de dezenas de hospedagens por página. Preço muda a toda hora; um número sem data engana.

## Decisão
Preço entra como **cotação coletada por data**, nunca como valor da hospedagem.

- **Coleta:** job diário `price.collect` por fonte e destino, na fila da fonte. Busca por cidade no Booking e no Airbnb para 3 estadias de referência de 2 noites e 2 adultos: o próximo fim de semana (sexta a domingo), +30 dias e +60 dias. Cada resultado vira uma linha de `price_quote` (`kind = quote`) ligada ao `external_ref` do anúncio, com datas, ocupação, valor em centavos, `per` (`total` da estadia), taxas incluídas (`yes | no | unknown`), quarto quando houver, `collected_at` e `valid_until`.
- **Validade:** uma cotação vale 48 h depois da coleta e nunca depois do check-in. Coleta que falhou não apaga nada, mas também não estende a validade.
- **Exibição:** por fonte, nunca combinada: "A partir de R$ 980 para 13–15/02, 2 adultos, taxas incluídas · Booking, coletado em 12/02 às 6h". Sem cotação válida: nenhum número, só o CTA "Ver preço e disponibilidade". Taxas `unknown` → "taxas a confirmar".
- **Preço não muda a ordem** das listas nem entra em seleção editorial. Filtro por faixa de preço fica para depois.
- **Sem `schema.org/Offer`** enquanto a cotação vier da coleta.
- **Quartos:** no Booking, a mesma busca com datas traz as categorias de quarto, que seguem as regras de quartos do ADR-0017.
- **Faixa informada pela pousada** (`observed_range`, via YAML, validade de 60 dias) continua prevista na arquitetura §4.8, mas não entra agora.

## Alternativas consideradas
Esperar uma API de preço (deixa o produto sem preço por tempo indeterminado e não resolve o Airbnb); faixa observada informada à mão (trabalho manual recorrente, contra a automação); juntar Booking e Airbnb num só número (anúncios e taxas diferentes, comparação enganosa).

## Consequências
- Mais páginas lidas por dia (algumas dezenas por destino, 3 datas × 2 fontes): mais risco de bloqueio e de atrito com o futuro afiliado do Booking (mesmo risco aceito no ADR-0017).
- O site precisa revalidar quando uma cotação vence; o componente também esconde o preço no cliente depois de `valid_until`.
- Política de uso: `publicar_preco` ligado para `booking_coleta` e `airbnb_coleta` (ADR-0018).

## Revisitar quando
Booking Demand API ou afiliado aprovados (passa a ser a fonte da cotação); taxa de bloqueio da busca com datas alta; visitantes pedindo preço para as próprias datas (exige rota no `backend-api` com cache curto, §4.8).

Ver também: [arquitetura.md §4.8](../arquitetura.md#48-preço-cotação-coletada-por-data), [ADR-0017](0017-booking-airbnb-coleta.md), [ADR-0018](0018-politica-de-uso-por-fonte.md).
