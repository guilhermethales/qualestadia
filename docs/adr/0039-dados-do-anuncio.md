# ADR-0039 — Dados do anúncio: vaga perto, tamanho da unidade, regras da casa e até 30 fotos

- **Status:** Aceita
- **Data:** 2026-12-28
- **Substitui em parte:** [ADR-0009](0009-midia-r2-next-image.md) (teto de fotos por hospedagem), [ADR-0017](0017-booking-airbnb-coleta.md) (o Booking nunca gera `no`; o que a leitura do anúncio publica) e [ADR-0036](0036-descricao-por-ia.md) (os dados deste ADR ficam fora das entradas da descrição).

## Contexto
A ficha da Casa da Praça 43 em Tiradentes, comparada com o anúncio do Booking, mostrou dados que o guia já lia e jogava fora, ou lia errado:

- O anúncio diz "estacionamento gratuito e privativo disponível em localização próxima". A leitura via só "localização próxima" e publicava "Na rua ou nas proximidades".
- A página informa 3 quartos, 4 camas, 4 banheiros, 134 m², até 6 hóspedes e as camas de cada quarto. A ficha não mostrava nada disso, e a capacidade só aparecia para anúncio de quarto do Airbnb.
- A página tem as regras da casa: horários de entrada e saída, crianças, berço e cama extra, pets, festas e idade mínima. Elas também não apareciam. O "Pets não permitidos" escrito ali é um "não" explícito, diferente de comodidade ausente.
- O Booking tem 45 fotos da casa, e o teto do guia era 15.

## Decisão
1. **Vaga privativa perto da hospedagem.** O texto do Booking com "privativ" e "localização próxima" (ou "nas proximidades") vira o valor `privativo_proximo` do atributo `estacionamento` ("Vaga privativa perto da hospedagem"). Ele não satisfaz o filtro "Vaga no local", porque a vaga não fica na hospedagem.
2. **Tamanho e capacidade da unidade inteira.** Quatro atributos numéricos da hospedagem: `hospedes_max`, `quartos`, `banheiros` e `area_m2`.
   - **Booking:** os números saem da linha de destaques "3 quartos, 4 camas, 4 banheiros, 134 m²". A capacidade sai da tabela de quartos ("6 adultos"). Só entram quando a página diz "A acomodação inteira para você" e a tabela tem uma linha só.
   - **Airbnb:** os números saem do resumo do anúncio ("6 hóspedes · 2 quartos · 4 camas · 2 banheiros"), só no anúncio do espaço inteiro.
   - **Precedência:** a de sempre (Booking antes do Airbnb).
   - **Na ficha:** os números aparecem na linha do resumo ("Casa inteira · Centro Histórico · até 6 hóspedes · 3 quartos · 4 banheiros · 134 m²"), só em casa ou chalé com anúncio da casa toda. Número que o anúncio não informa fica de fora; nunca vira zero.
3. **Camas por quarto.** Na unidade inteira do Booking, a tabela de quartos vira uma categoria de quarto da hospedagem (`booking-<slug>`), com o nome, a capacidade e as camas de cada quarto ("Quarto 1: 2 camas de solteiro; Quarto 2: 1 cama de casal"). O anúncio continua sendo da hospedagem, e o link, o preço e as fotos não ficam presos a essa categoria. Pousada e hotel não criam categoria por esta regra.
4. **Regras da casa.** A leitura do Booking guarda as regras em campos: horários, crianças, berço e cama extra, pets, festas, fumar, idade mínima para o check-in e horário de silêncio. O texto do anúncio não é guardado nem publicado (ADR-0017): a ficha escreve o seu.
   - **Onde fica:** na mesma linha da lista de comodidades do anúncio (`listing_amenities.house_rules`), com as mesmas regras de leitura.
   - **Publicação:** em `Property.listingRules`, presa ao link, com a data da leitura e a mesma validade da lista de comodidades (14 dias).
   - **Na ficha:** seção "Regras da casa", com o anúncio e a data da leitura na nota de baixo ("Lido no anúncio do Booking em 20/12/2026"). Sem regras, a seção some. Campo que a página não informa não aparece.
5. **O "não" escrito nas regras.** "Pets não permitidos" vira `aceita_pets: no`. A comodidade "Pets permitidos" listada no mesmo anúncio vence. Fora disso, o Booking continua sem gerar `no`: comodidade ausente segue "a confirmar".
6. **Até 30 fotos por hospedagem**, somando as fontes, em vez de 15. O resto das regras de mídia do ADR-0009 continua.
   - A rodada de fotos (`media.ingest`) atende primeiro quem está abaixo do mínimo de publicação, com a espera de 7 dias entre leituras. Depois, até 100 por rodada, quem já tem o mínimo e ainda não tem 30, com 30 dias entre leituras.
   - É assim que as hospedagens que pararam no teto antigo, de 15, chegam a 30. A espera longa evita reler toda semana o anúncio que tem poucas fotos.
7. **Comodidades que se contradizem.** Na lista "Nos anúncios" da ficha, "Banheiro privativo" e "Banheiro compartilhado" no mesmo anúncio viram uma linha só: "Banheiro privativo ou compartilhado, conforme a unidade". O mesmo vale para cozinha e entrada. Em quartos diferentes, cada item continua com o seu quarto.

## Consequências
- Os dados novos só aparecem depois que cada anúncio é lido de novo (`pnpm qe verify <destino> --all`). Até lá, a ficha fica como estava.
- **Descrição por IA sem mudança.** As entradas da descrição (ADR-0036) mostram a hospedagem como antes destes dados: sem os números do tamanho, sem a categoria da unidade inteira do Booking, com a vaga privativa perto como "na rua ou nas proximidades" (o que a mesma frase do Booking dava) e sem o pets lido só nas regras da casa. Assim, a releitura dos anúncios não refaz nenhuma descrição aprovada (`packages/describe/src/inputs.ts`). A descrição só é refeita quando outro fato, o texto ou a lista de um anúncio mudam, como antes.
  - Consequência: uma descrição pode continuar dizendo "estacionamento na rua ou nas proximidades" enquanto a ficha mostra "Vaga privativa perto da hospedagem".
  - Caso raro: pets lido nas regras do Booking que discorda do Airbnb muda a entrada, porque o Booking vence na precedência.
- **Fotos aos poucos.** Em Tiradentes, cerca de 630 hospedagens publicadas estavam no teto de 15 (staging, 28/12/2026). Com 100 por rodada, a primeira passada leva alguns dias, depois das que estão abaixo do mínimo, que continuam na frente. São até 15 fotos novas no R2 por hospedagem. Depois disso, cada uma sem o teto relê os anúncios uma vez a cada 30 dias.
- O portão de campo esvaziado acompanha as regras da casa (`filled_house_rules`): elas sumindo de todas as páginas é layout novo, e o lote fica retido.
- Um anúncio do Airbnb de espaço inteiro dentro de uma pousada (um chalé, por exemplo) também grava os números na pousada. A ficha não os mostra fora de casa e chalé. Quem usar os atributos em outro lugar precisa considerar o tipo da hospedagem.

## Alternativas consideradas
- **Copiar as regras como o anúncio escreve:** mais simples, mas publicaria texto copiado do anúncio, o que o ADR-0017 não permite.
- **Camas por quarto num campo novo da hospedagem:** exigiria outro formato na ficha. A categoria de quarto já tem nome, capacidade e camas, e a ficha já mostra a seção "Quartos".
