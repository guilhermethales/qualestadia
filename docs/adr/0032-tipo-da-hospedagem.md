# ADR-0032 — Tipo da hospedagem: o nome publicado antes das fontes, e rótulo genérico não informa

- **Status:** Aceita; Cadastur e Overture saíram das fontes pelo [ADR-0045](0045-so-booking-e-airbnb-como-fontes.md)
- **Data:** 2026-12-24
- **Substitui em parte:** [ADR-0015](0015-precedencia-e-ia.md), só no tipo da hospedagem (`core:kind`); os outros campos de identidade continuam com a ordem do ADR-0015

## Contexto
Pelo ADR-0015, o tipo (pousada, hotel, chalé, hostel, casa) seguia a ordem de identidade: curadoria, proprietário, Cadastur, Booking, Overture, Airbnb. Em Tiradentes (staging, 23/12/2026), isso deixava muitas hospedagens com o tipo errado:
- O Overture dá a categoria "hotel" a qualquer hospedagem. Era a única fonte de tipo de pousadas como "Pousada Pequena Tiradentes" e "Pousada Xica da Silva", que apareciam como hotel; a descrição por IA chegou a escrever "a Pousada Pequena Tiradentes é um hotel".
- O Booking parou de trazer o nome do tipo (`accommodationTypeName`). A página traz só o código (`accommodationTypeId`), e o código "Hotel" (204) vem também para pousada: das 14 páginas lidas em 23/12/2026, 7 vieram como Hotel, 5 delas pousadas. Sem tipo, a hospedagem criada pelo Booking entrava como pousada, inclusive casas de temporada.
- O Cadastur registra a categoria que quem cadastra escolhe ("Pousada Mãe D'Água" está como hotel).
- No Airbnb, "Espaço inteiro: flat" virava hotel.

Já o nome publicado costuma dizer o tipo ("Pousada…", "Pouso…", "Hotel…", "Chalé…", "Hostel…"). E o filtro "Tipo" (§5.3) já segue o tipo do anúncio, não a descrição escrita pelo anfitrião.

## Decisão
O tipo se resolve nesta ordem (`resolveKind`, `packages/domain/src/kind.ts`):
1. **Curadoria e proprietário.**
2. **O nome publicado:** a primeira palavra de tipo, inteira, sem acento nem caixa. Pousada, Pouso → pousada; Hotel → hotel; Chalé, Chalés → chalé; Hostel, Albergue → hostel ("Casa de Violeta Pousada" → pousada). "Casa", "Flat", "Apartamento" e "Loft" não contam: aparecem em nome de hospedagem que não é casa ("Casa Trindade", pousada).
3. **As fontes**, pela ordem de identidade do ADR-0015.

**Exceção: a fonte diz casa.** Quando a fonte vencedora diz casa, o nome só pode trocar para chalé, no anúncio da casa inteira ou de um quarto. Vale o tipo do anúncio, não o título escrito pelo anfitrião, como no filtro "Tipo". "Pouso Elohim / Casa para 6 pessoas" continua casa. O quarto de "Quarto 5 - Pouso Alice Laura" ("Quarto privativo em apartamento") continua casa e aparece como quarto privativo. "Chalé 1, Vila das Ânforas" vira chalé. Quartos do mesmo anfitrião que formam uma pousada se corrigem pela curadoria (`tipo`).

**O nome vem antes do Cadastur:** a categoria do cadastro é escolha de quem cadastra e muitas vezes não é a que o hóspede vê.

**Rótulo genérico não informa.** O "hotel" do Overture (também "accommodation" e "lodging") e o "Hotel" do Booking (código 204) não viram afirmação de tipo. As categorias específicas valem: no Overture, "bed_and_breakfast", "guest_house", "inn", "hostel", "cabin", "resort"…; no Booking, a tabela `BOOKING_TYPES` (`packages/sources/src/adapters/booking.ts`), com "Pousada", "Casa de hóspedes", "Casa de temporada", "Apartamento", "Chalé"… Detalhe do Booking guardado antes do código, só com o nome do tipo, passa pela mesma tabela. "Espaço inteiro: flat" do Airbnb é casa.

**Sem tipo nenhum:** a hospedagem fica com o tipo que tinha. A criada pelo Booking sem tipo entra como pousada; a do Airbnb, como casa.

**Regra nova chega a todas, com ou sem coleta.** `RESOLVER_REVISION` (`packages/db/src/resolve.ts`) numera as regras; cada hospedagem guarda a revisão com que foi resolvida (`property.resolver_revision`, migração 0015), e a criada depois já nasce na revisão atual. A cada 15 min, o `sweeper.reconcile` reprocessa os destinos com hospedagem na revisão anterior (`reprocessDestination`, `@qe/ingest`), também no staging com `QE_COLLECT=off`:
- refaz a afirmação de tipo de cada fonte pelo rótulo guardado no bruto (`fields.kindLabel` do `raw.record` mais recente do anúncio), com as regras de hoje (`kindFromLabel`, `@qe/sources`): rótulo genérico encerra a afirmação; o específico que mudou de tipo ("Espaço inteiro: flat") encerra e grava a nova, com a mesma data de observação; sem bruto, fica como está;
- resolve de novo, marca a revisão atual e pede a publicação.

À mão: `pnpm qe resolve [destino] [--dry-run]`.

## Alternativas consideradas
- **Tipo só pelas fontes**, como antes: o "hotel" genérico do Overture e do Booking punha pousadas como hotel.
- **O nome vencendo sempre**, inclusive sobre a casa: punha casas de temporada chamadas "Pouso…" como pousada, e quartos privativos como pousada pelo título do anfitrião, contra a regra do filtro "Tipo".
- **Esperar a próxima leitura de cada fonte:** o Overture só é importado de novo numa release nova, e o staging não coleta. Ficariam os tipos antigos até lá, e a primeira conferência da mudança seria na produção.
- **Corrigir as afirmações antigas numa migração SQL:** a regra de rótulo ficaria duplicada em SQL e não serviria para a próxima regra.

## Consequências
Em Tiradentes, pela simulação com os dados do staging (24/12/2026): 70 publicadas mudam de tipo (33 casas e 15 pousadas viram chalé, 10 hotéis viram pousada, 8 flats do Airbnb passam de hotel a casa, 2 pousadas viram hotel, 1 hotel vira chalé, 1 casa sem tipo de fonte vira pousada); nos rascunhos, 82. O slug não muda; a publicação gera uma versão nova, e as descrições por IA dessas hospedagens são refeitas pelas entradas novas.

Nome com palavra de tipo que não diz o tipo erra: título de quarto vindo da junção por anfitrião, ou nome descritivo de anúncio ("Loft a 5 min do Hotel X"). A exceção da casa cobre a maior parte; o resto se corrige pela curadoria.

A primeira rodada do sweeper depois do deploy resolve de novo todas as hospedagens de cada destino (cerca de 1.200 em Tiradentes), numa transação com o destino travado.

## Revisitar quando
Nome que não diz o tipo aparecendo com frequência, ou uma fonte nova com rótulo de tipo próprio.

Ver também: [ADR-0015](0015-precedencia-e-ia.md), [ADR-0029](0029-identidade-e-juncao.md), [arquitetura.md](../arquitetura.md).
