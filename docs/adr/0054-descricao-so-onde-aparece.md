# ADR-0054 — Descrição por IA só nos destinos que a mostram

- **Status:** Aceita
- **Data:** 2026-12-29
- **Substitui em parte:** [ADR-0036](0036-descricao-por-ia.md) (a trava `descricao.publicar` passa a valer também para a escrita, não só para a publicação)

## Contexto
No ADR-0036, `descricao.publicar` no `destino.yaml` decide só se o site mostra a descrição. O worker escrevia para toda hospedagem publicada, com a chave ligada ou não.

Com uma cidade só, a diferença não aparecia. Uma cidade nova que abre sem descrições pagaria por textos que ninguém vê, cerca de US$ 0,01 cada, e pelas reescritas a cada mudança nos anúncios.

## Decisão
O worker só escreve descrições nos destinos com `descricao.publicar: true`. O job `describe.property` confere a chave antes de chamar a IA. Sem ela, ou com `false`, registra uma linha no log e termina sem erro, sem alerta e sem pedir publicação.

A conferência fica no job, por onde passam todos os pedidos do worker: a rodada das 06:00, a subida, as mudanças no destino, a publicação com hospedagem nova e o que já estava na fila.

`pnpm qe describe` e `pnpm qe describe:compare` não dependem da chave: a equipe precisa ler uma amostra antes de ligá-la.

## Alternativas consideradas
- **Não agendar nem enfileirar o job:** a conferência teria de se repetir em cada lugar que pede a descrição, e o que já estivesse na fila escaparia.
- **Travar a função que escreve, comum ao worker e à CLI:** impediria gerar a amostra.

## Consequências
- Ligar ou desligar um destino exige PR e promoção: o worker lê o `destino.yaml` da própria imagem, uma vez por processo. Não depende do `curation:sync`.
- Ao ligar, o worker escreve o que falta ao subir. Se o worker anterior ainda estiver no ar e pegar esse job, ele termina sem escrever, e as descrições ficam para a próxima mudança no destino ou para a rodada das 06:00.
- As descrições já gravadas de um destino desligado deixam de ser atualizadas. Como a publicação não confere se o texto está em dia, um texto antigo pode aparecer logo depois de ligar a chave. Se o destino já tem descrições gravadas, rode `pnpm qe describe <destino>` antes de ligar.

## Revisitar quando
Mais destinos ligarem a descrição e a troca por promoção atrapalhar.

Ver também: [ADR-0046](0046-primeira-publicacao-manual.md) e [o runbook de produção](../runbooks/producao.md).
