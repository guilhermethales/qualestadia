# ADR-0029 — Identidade da hospedagem e junção automática com desfazer

- **Status:** Aceita; junção com Cadastur, Overture e site oficial removida pelo [ADR-0045](0045-so-booking-e-airbnb-como-fontes.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
As fontes do ADR-0016 descrevem coisas diferentes: empresa (Cadastur/CNPJ), ponto no mapa (Overture), anúncio da hospedagem inteira ou de um quarto (Booking, Airbnb). Um CNPJ pode cobrir várias hospedagens, e uma hospedagem pode não ter CNPJ. No Airbnb, uma pousada pode ter um anúncio por quarto. O slug muda quando a hospedagem troca de nome. O sistema é automatizado: junção não pode depender de revisão humana em cada caso.

## Decisão
1. **ID interno imutável** (uuid) para hospedagem, quarto, link de reserva e foto. Analytics, `/ir/`, cache e vínculos usam o ID. O **slug é só URL**: gerado automaticamente a partir do nome, com sufixo em caso de colisão (`pousada-do-largo-2`); se mudar, a URL antiga redireciona com 301.
2. **Uma hospedagem, vários vínculos externos** (`external_ref`): registro do Cadastur, ponto do Overture, anúncio do Booking, anúncios do Airbnb. Cada anúncio indica se é da hospedagem inteira ou de um quarto. Anúncios por quarto viram links do quarto na mesma ficha, nunca fichas separadas.
   **Várias casas, um link por casa** (2026-12-29): quando a curadoria junta anúncios de casa inteira do mesmo canal ("Chalés de São José, casa 1", "casa 2"…), cada anúncio fica com o seu link e o seu ID, e a ficha mostra todos.
   - O rótulo ("Casa 1") sai do nome do anúncio sem o nome da hospedagem, só quando sobra um tipo de unidade e um número ou uma letra; o resto do título nunca é copiado. Sem rótulo claro, ou com rótulo repetido: "Anúncio 1", "Anúncio 2" (`unitLabels` em `packages/domain/src/units.ts`, gravado em `BookingLink.unit` na publicação). Com um anúncio só no canal, nada muda.
   - O que é de uma casa não aparece como da hospedagem: nota, preço e comodidade levam o nome da casa e ficam fora do cartão, do resumo do topo e da nota do guia quando há um anúncio da hospedagem toda. Atributos e fotos continuam juntos na ficha, como em qualquer junção.
   - Link que uma rodada anterior tenha apagado volta com o ID original, guardado em `property_merge.moved`.
3. **Junção automática com dois sinais independentes**:
   - nome normalizado com similaridade ≥ 0,85 **e** distância ≤ 150 m;
   - **ou** mesmo domínio de site **e** distância ≤ 150 m;
   - **ou** mesmo CNPJ **e** mesmo endereço normalizado;
   - **ou** nome ≥ 0,85 **e** mesmo domínio de site, ou nome ≥ 0,85 **e** mesmo telefone, desde que coordenadas exatas dos dois lados (se houver) não estejam a mais de 150 m. O Cadastur, sem coordenada, casa com as outras fontes por aqui;
   - **ou** o site oficial aponta para o anúncio do Booking ou do Airbnb (sinal inequívoco, ADR-0017);
   - **ou**, entre anúncios por quarto do Airbnb, mesmo anfitrião **e** mesmo nome de hospedagem no título (similaridade ≥ 0,85 depois de tirar palavras de quarto e números: "Pousada X, Quarto 2" e "Suíte 20 - Pousada X") **e** pinos a até 1 km. O anfitrião sozinho não junta: no piloto de Tiradentes, juntava imóveis diferentes, com pinos a até 2,1 km. O limite de 1 km cobre o deslocamento proposital do pino do Airbnb (o mesmo imóvel chegou a 875 m) e separa casas de mesmo nome em lugares diferentes ("Recanto das Águas 1, 2, 3"). Título sem nome de hospedagem ("Suíte Standard", "Quarto 3") fica separado: duplicar é mais seguro do que misturar fotos e fatos de imóveis diferentes. O limite de 1 km vale para o **grupo inteiro**, medido entre os dois anúncios mais distantes, não para cada par: par a par, três anúncios a 830 m em sequência formariam um grupo com 1.660 m entre as pontas. Grupo mais largo que o limite não é juntado; os pares viram proposta para a curadoria.

   CNPJ sozinho não junta. A distância usa coordenadas independentes: a do Airbnb, aproximada, não conta. Par com score ≥ 0,6 que não atende a nenhuma regra → proposta.

   Mesmo com uma regra atendida, não juntam sozinhas: duas hospedagens com fatos da curadoria (vira proposta), duas com vínculo da mesma fonte (dois anúncios do Booking; dois pontos do Overture), salvo quartos do mesmo anfitrião, e um par cuja junção já foi desfeita. As regras ficam em `packages/domain/src/matching.ts`; o piloto e o importador usam as mesmas.

   **Proposta pendente segura só o lado sem coordenada exata.** A hospedagem com pino do Booking (ou coordenada da curadoria) publica enquanto a proposta espera; o outro lado (em geral, o anúncio do Airbnb de mesmo nome) fica retido. Aceita, o anúncio vira link da ficha; recusada, publica à parte. Assim a ficha duplicada nunca vai ao ar, e a proposta não esconde a hospedagem que já tem localização. No piloto de Tiradentes, segurar os dois lados retinha 41 das 136 hospedagens do Booking sem conflito.
4. **Histórico de junções com desfazer** (`property_merge`): cada junção registra o que foi unido, por qual regra e com qual score. Desfazer devolve a cada lado seus vínculos externos, fatos, quartos, links e fotos. Cliques continuam válidos, porque apontam para o ID do link. Um par desfeito não volta a ser juntado automaticamente (`pnpm qe import:undo-merge <id>`).

## Alternativas consideradas
Revisão humana sempre que faltar identificador inequívoco (proposta da revisão de arquitetura; não escala); CNPJ como chave de junção (rede e mesmo dono juntariam hospedagens diferentes); cada anúncio do Airbnb como ficha própria (duplica a pousada no catálogo); um link por canal também com várias casas (as outras casas ficavam sem saída).

## Consequências
Junções erradas vão ao ar até serem desfeitas. A taxa de junções desfeitas é a métrica de qualidade do casamento e calibra os limites (0,85, 150 m). Desfazer precisa de testes próprios. O formato publicado carrega os IDs (`Property.id` e `BookingLink.id`, uuid): o site manda o ID, nunca o slug, para o analytics e usa o ID do link no `/ir/`. Nos dados fictícios, os IDs são uuid v5 determinísticos a partir do destino e do slug (`demoUuid` em `tools/cli`), para não mudarem a cada geração; dados reais usam uuid aleatório, gerado no banco.

## Revisitar quando
Taxa de junções desfeitas alta; destino com outro perfil (ex.: muitas casas de temporada sem nome comercial).

Ver também: [arquitetura.md](../arquitetura.md) §4.5, [ADR-0016](0016-fontes-de-hospedagens.md).
