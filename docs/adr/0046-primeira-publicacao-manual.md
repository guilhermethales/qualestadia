# ADR-0046 — Primeira publicação manual, retirada do ar e coleta por cidade

- **Status:** Aceita
- **Data:** 2026-12-29
- **Substitui em parte:** [ADR-0005](0005-next-le-views-publicadas.md) (a publicação automática passa a exigir uma versão no ar) e [ADR-0025](0025-ci-codeowners-ambientes.md) (a coleta também se desliga por cidade, não só por ambiente)

## Contexto
O worker publica sozinho depois de cada coleta, foto, preço ou medição, e na conferência das 06:30. Isso serve para Tiradentes, que já está no ar.

Numa cidade nova, a mesma regra põe as hospedagens no ar cerca de 15 minutos depois da primeira importação, antes de alguém conferir. E não havia como voltar atrás: o `publish:undo` precisa de uma versão anterior, que a primeira publicação não tem.

Também não havia como parar a coleta de uma cidade só. O `QE_COLLECT=off` desliga o ambiente inteiro.

## Decisão
1. **Cidade sem versão no ar só publica pela mão de uma pessoa** (`pnpm qe publish <destino>`). A regra fica em `publishDestination`, por onde passa toda publicação: qualquer motivo diferente de `manual` devolve `awaiting_first`, mesmo com `force`. O motivo é obrigatório, sem valor padrão, e o worker confere o de cada job: sem motivo válido, ou com `manual`, o job falha sem publicar.
2. **O pedido automático recusado conta como atendido.** O `sweeper.reconcile` não o repete a cada 15 minutos.
3. **Depois da primeira, tudo segue como antes:** a cidade publica sozinha a cada mudança.
4. **`pnpm qe publish:withdraw <destino> --confirm <destino>` tira as hospedagens do ar.** Sem o `--confirm`, só mostra o ambiente, o banco e quantas sairiam. O destino fica sem versão, o guia volta a mostrar só o conteúdo e o site é revalidado. As versões guardadas ficam, e as hospedagens voltam a rascunho. Como não há versão no ar, vale a regra 1: só outra publicação manual as traz de volta, sem `--force`.
5. **`coleta: desligada` no `destino.yaml`** (padrão: `ligada`) faz com uma cidade o que o `QE_COLLECT=off` faz com o ambiente: saem descoberta, releitura, preços, fotos, medições, Google Maps, descrição por IA e notícia; fica a publicação. Job que já estava na fila termina sem coletar. Os comandos da CLI continuam funcionando, porque alguém os pediu.

## Alternativas consideradas
- **Chave `publicar: true` no `destino.yaml`:** exigiria PR e promoção para abrir ou fechar uma cidade, e seria mais um lugar a manter igual ao banco. O ponteiro da versão no ar já diz se a cidade foi aberta.
- **Travar só os agendamentos do worker:** sobrariam os pedidos por evento e os do sweeper. Na função de publicação, nenhum caminho novo escapa.
- **Apagar as versões na retirada:** perderia o histórico sem ganho.
- **Desligar a coleta pelo banco ou por variável:** mudaria mais rápido, mas sem registro nem revisão.

## Consequências
- Abrir uma cidade ganha um passo: conferir com `--dry-run` e publicar à mão. Enquanto espera, o log do worker diz que falta a primeira publicação; não há alerta no Telegram.
- Banco recriado sem a versão no ar também espera a publicação manual. A cópia semanal da produção para o staging traz a versão junto.
- Retirar e publicar de novo não traz de volta quem estava no ar sem link válido: sem versão no ar, a exceção do ADR-0020 não vale. O relatório da publicação diz quantas ficaram de fora por isso.
- Depois da retirada, a primeira visita a cada página ainda pode mostrar a versão antiga, com botão de reserva que já responde 404. Os redirects têm cache próprio, de um minuto.
- A primeira publicação sai pela CLI, que não pede as descrições por IA. Com `descricao.publicar: true` no `destino.yaml`, elas vêm na rodada diária das 06:00 ou à mão (runbook, seção 13); sem a chave, o worker não as escreve ([ADR-0054](0054-descricao-so-onde-aparece.md)).
- Na retirada, as fichas respondem 404, como em toda cidade só com conteúdo. Ao voltar, todas ganham a data de atualização do dia, porque não há versão no ar com que comparar.
- Com a coleta desligada, os links envelhecem: 14 dias depois da última leitura, a hospedagem perde o botão de reserva e sai das listas e do sitemap (ADR-0017, ADR-0020). Numa pausa longa, o catálogo da cidade esvazia. Os alertas de link envelhecendo continuam, de propósito.
- Notícia com data marcada (MDX) entra no ar pela rodada diária de notícias. Com a coleta desligada, ela espera a próxima revalidação, em até 24 h.
- `coleta` só vale depois do merge e do deploy do worker.

## Revisitar quando
Cidades novas abrirem com frequência e a conferência antes da primeira publicação deixar de encontrar problemas.

Ver também: [ADR-0019](0019-portoes-de-publicacao.md), [ADR-0021](0021-renderizacao-isr-tags.md), [ADR-0024](0024-observabilidade.md) e [o runbook de produção](../runbooks/producao.md).
