# ADR-0041 — Resumo do topo da ficha sem datas

- **Status:** Aceita
- **Data:** 2026-12-28
- **Substitui em parte:** [ADR-0027](0027-preco.md) (a data da coleta em toda exibição do preço), [ADR-0017](0017-booking-airbnb-coleta.md) e [ADR-0033](0033-google-maps-coleta-e-resumo.md) (a data da leitura em toda exibição das notas)

## Contexto
O resumo logo abaixo do nome da ficha mostra a nota do guia, as notas do Booking, do Airbnb e do Google Maps e o preço de fim de semana. Cada linha levava a sua data: "40 avaliações · nota lida até 25/12/2026", "2 adultos · coletado até 23/12/2026". No celular, o topo ficava cheio de datas miúdas antes da primeira foto, repetindo as mesmas datas que as seções de notas e de preço mostram mais abaixo, na mesma página.

A regra de sempre mostrar fonte e data existe para que preço e nota nunca apareçam sem como conferir de quando são. Na listagem, o ADR-0027 já resolve isso com a data uma vez no topo da lista, e não em cada cartão.

## Decisão
- **No resumo do topo da ficha**, nota e preço aparecem com a fonte (e o preço com a ocupação), sem data: "Booking 9,7/10 · 389 avaliações", "Fim de semana a partir de R$ 426/noite no Booking · 2 adultos".
- **A data continua na mesma página**, uma vez por dado: na seção das notas ("Lida no Booking em 24/12/2026") e no card "Onde reservar" (período da coleta). O resumo só existe na ficha, junto dessas seções.
- **O resto não muda:** em qualquer outro lugar (cartões, comparações, seleções, artigos), preço e nota seguem com fonte e data, como nos ADR-0017, ADR-0027 e ADR-0033. Nunca em texto escrito à mão ou por IA.

## Consequências
- O topo da ficha fica mais curto, sobretudo no celular.
- Quem lê só o topo não vê a data. Ela está na mesma página, alguns blocos abaixo.
- Um resumo de nota ou preço novo fora da ficha não pode usar esta exceção: precisa de outro ADR.

## Alternativas consideradas
- **Data curta no topo** ("lida até 24/12"): cumpre a regra ao pé da letra, mas mantém três datas repetidas antes da primeira foto.
- **Manter o texto de antes:** a data completa em cada linha, que é o que o topo tinha de mais carregado.
