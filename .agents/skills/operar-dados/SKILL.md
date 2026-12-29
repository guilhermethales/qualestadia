---
name: operar-dados
description: Opera os dados de um destino no staging ou na produção (importar, verificar links, medir, coletar preços, descrever, notícias, publicar, desfazer). Só quando o usuário chamar.
disable-model-invocation: true
---

# Operar os dados de um destino

O worker faz quase tudo sozinho (`apps/backend/README.md`). Isto é para adiantar, corrigir ou desfazer à mão.

## Roteiro

1. **Confirme ambiente, destino e operação.** Se o pedido não disser o ambiente, pergunte.
2. **Carregue a credencial sem mostrar o conteúdo** e rode tudo na mesma chamada:
   - Staging: `set -a && source .env.staging.local && set +a && DATABASE_URL=$STAGING_WORKER_URL QE_ENV=staging pnpm qe …`
   - Produção: `set -a && source .env.production.local && set +a && DATABASE_URL=$PROD_WORKER_URL QE_ENV=production pnpm qe …`
   - Para mudar o que está no ar na produção, acrescente, antes do `pnpm qe`, `R2_MEDIA_PUBLIC_URL` (no `publish`), `REVALIDATE_URL` e `REVALIDATE_SECRET` (em `publish`, `publish:undo`, `publish:withdraw`, `publish:revalidate`, `news` e `news:withdraw`). No `.env.production.local`, duas têm outro nome: `PROD_R2_MEDIA_PUBLIC_URL` e `PROD_REVALIDATE_SECRET`. O bloco pronto está em `docs/runbooks/producao.md` §13, "Prepare o terminal". Sem a primeira, o `publish` para. Sem as outras, o comando não avisa o site: na publicação, o worker reenvia o aviso; na notícia, não, e ela pode ficar até 24 h no ar mesmo depois de retirada.
   - Só leitura na produção (`ops:check`, `publish:list`): `PROD_READONLY_URL`.
3. **Simule** com `--dry-run`, quando o comando tiver, e mostre o que mudaria. **Exceção: `describe` e `news`.** Neles, o `--dry-run` chama a IA paga e só não grava: peça confirmação antes, em qualquer ambiente. Em `describe`, simule com `--plan`, que só conta e não gasta.
4. **Na produção, peça confirmação** com o comando exato. Uma confirmação vale para um comando.
5. **Execute** e mostre o resultado, inclusive lote retido ou falha parcial.
6. **Confira:** `pnpm qe ops:check <destino>`. Se a cidade já tem versão no ar, o worker publica sozinho em até 15 min; para já, `pnpm qe publish <destino>`.

O staging roda com `QE_COLLECT=off` e recebe cópias do banco da produção: o que for gravado lá se perde na cópia seguinte.

## Operações

`pnpm qe` sem argumentos mostra as opções de cada comando.

| Quero | Comando | Atenção |
|---|---|---|
| Importar uma fonte | `import <fonte> <destino>` | `booking_coleta` ou `airbnb_coleta` (ADR-0045). Lote que falha nos portões (incompleto, falhas demais, contagem caiu > 10%, campo esvaziado) fica retido |
| Promover lote retido | `import:promote <run>` | Só depois de entender o motivo |
| Desfazer junção errada | `import:undo-merge <id>` | O par não volta a juntar sozinho |
| Anúncios em revisão (ADR-0045) | `sources:retire <destino>` | Sem opção, só lê: mostra a prévia e quem está oculto à espera de revisão. Não é duplicata: `--release <slug,…>`. É duplicata: `juntar` em `_juncoes.yaml` (`data/curadoria/AGENTS.md`). `--apply` limpa e `--undo` desfaz; na produção, siga `docs/runbooks/producao.md` §12 |
| Reler anúncios | `verify <destino> [fonte]` | Checagem de 6 dias ou mais; `--all` relê todos. 404 deixa o link quebrado; erro ou bloqueio não muda nada. Traz também a nota, o tamanho da unidade inteira, as camas e as regras da casa (ADR-0039) |
| Preços de hoje | `prices <destino> [fonte]` | `--dry-run` busca de verdade, sem gravar. No Mac, o Booking abre uma janela do Chrome |
| Fotos | `media:ingest <destino>` | Exige as `R2_*`. Busca quem está abaixo do mínimo e, até 100 por rodada, quem não tem o teto de 30; `--all` ignora as esperas (7 e 30 dias) |
| Tempo a pé | `measure <destino>` | Exige `ORS_API_KEY`; mede par novo ou coordenada que mudou > 25 m. Rota absurda e par sem rota ficam em `job_event` |
| Google Maps | `reviews <destino>` | Pago; `--fast` leva minutos em vez de até 45, pelo dobro do preço. Teto de US$ 1 de IA por cidade e rodada |
| Lugar do Google incerto | `reviews:match <destino> [<slug> sim\|nao]` | Sem slug, lista |
| Descrição por IA | `describe <destino>` | Pago, também com `--dry-run` e com `descricao.publicar` desligado; `--plan` só conta. O worker só escreve nos destinos com a chave ligada (ADR-0054). Leia antes `references/descricao-ia.md` |
| Notícia do dia | `news <destino>` | Pago, também com `--dry-run`. Publica sem aprovação. `news:withdraw <destino> <slug>` tira do ar; com `REVALIDATE_URL` e `REVALIDATE_SECRET`, na hora |
| Regra nova de resolução | `resolve <destino>` | O sweeper faz sozinho |
| Levar a curadoria | `curation:sync <sha> <destino>` | Lê o commit, não a pasta. A Action já faz no merge e na promoção |
| Propostas de junção | `proposals:render <destino>` | Só lê; o robô já abre o PR todo dia |
| Publicar | `publish <destino>` | Exige `R2_MEDIA_PUBLIC_URL`; revalida o site com `REVALIDATE_URL` e `REVALIDATE_SECRET`. Conteúdo igual não cria versão. A primeira de uma cidade é sempre manual: sem versão no ar, o worker coleta e não publica (ADR-0046) |
| Tirar as hospedagens do ar | `publish:withdraw <destino>` | Só mostra a prévia; `--confirm <destino>` retira, e o guia volta a ser só conteúdo. Para voltar, `publish <destino>` (ADR-0046) |
| Pausar a coleta de uma cidade | `coleta: desligada` no `destino.yaml` | Por PR e promoção, não por comando (`data/AGENTS.md`) |
| Desfazer publicação | `publish:list <destino>`, `publish:undo <destino> [versão]` | A publicação fica segura até corrigir os dados e rodar `publish <destino> --force` |
