# apps/backend

NestJS com BullMQ (ADR-0006, ADR-0007). Hoje só existe o worker (`src/main.worker.ts`); a API (`main.api.ts`: health, Bull Board, rotas internas) chega depois. O worker não tem regra própria: chama as mesmas funções dos pacotes que a CLI (`pnpm qe …`) usa.

## O que o worker faz

| Fila | Job | Quando | O que faz |
|---|---|---|---|
| `source-booking` | `ota.discover` | Conferido todo dia às 02:00 (Brasília) e na subida; coleta quando a última descoberta tem 6 dias ou mais | Busca por cidade no Booking e importa o lote (`collect` de `@qe/sources` → `importBatch` de `@qe/ingest`) |
| `source-booking` | `ota.verify` | Todo dia às 04:00 e na subida | Relê os anúncios do Booking com checagem de 6 dias ou mais (`verifyListings`) |
| `source-booking` | `media.ingest` | Depois de uma importação, todo dia às 05:00 e na subida | Fotos de quem está abaixo do mínimo (`ingestMedia` de `@qe/media`); quem já teve anúncio lido espera 7 dias. Depois, até 100 por rodada que já têm o mínimo e ainda não têm o teto de 30 (ADR-0039), com 30 dias entre leituras. Só com o R2 configurado |
| `source-airbnb` | `ota.discover`, `ota.verify` | 02:00 e 04:30, e na subida | O mesmo para o Airbnb |
| `source-booking`, `source-airbnb` | `price.collect` | Todo dia às 06:00 e na subida, uma vez por dia | 3 buscas com datas em rodízio por ocupação do destino (ADR-0027, `collectPrices` de `@qe/ingest`): grava as amostras de preço dos anúncios vinculados; as vencidas saem do site e ficam no banco como histórico. Em Tiradentes, cada busca leva ~1,5 min no Booking (uma página, rolada até o fim, num Chrome com janela sobre um Xvfb que o worker sobe) e ~4 min e 95 páginas no Airbnb. Nenhum preço lido é erro (vira alerta depois das tentativas) |
| `measure` | `measure.route` | Depois de uma importação ou `ota.verify` com mudança, todo dia às 05:30 e na subida; varredura completa no dia 1 às 03:00 | Rotas a pé que faltam (`measureDestination` de `@qe/measure`). Só com `ORS_API_KEY` |
| `describe` | `describe.property` | Depois de uma importação, de um `ota.verify` com mudança, de uma medição nova ou de uma publicação com hospedagens novas, todo dia às 06:00 e na subida | Descrição das hospedagens publicadas por IA (rascunho espera entrar no ar) (ADR-0036, `describeDestination` de `@qe/describe`), pelo guia `data/ia/descricao/` e os modelos do `config.yaml`, via OpenRouter (ou a API da Maritaca, com `provedor: maritaca`). Só escreve o que mudou (guia, entradas ou modelos). Reprovada 3 vezes vira `job_event` de registro, e a rodada manda um aviso só no fim, com o resumo das reprovadas; todas falhando, o job falha. Só com a coleta ligada (`QE_COLLECT`) e com `OPENROUTER_API_KEY` ou `MARITACA_API_KEY`. Sem `descricao.publicar: true` no `destino.yaml`, o job termina sem chamar a IA (ADR-0054) |
| `reviews` | `reviews.refresh` | Todo dia às 07:00 e na subida | Nota, contagem e comentários do Google Maps de quem foi lida há 15 dias ou mais, e o resumo por IA (`refreshReviews` de `@qe/reviews`, ADR-0033). Só nos destinos com `avaliacoes_google` e com `DATAFORSEO_*` e `OPENROUTER_API_KEY` |
| `news` | `news.daily` | Todo dia às 07:20 e na subida, depois das 8h | Notícia, dia sim, dia não (`publishDailyNews` de `@qe/news`, ADR-0038), aviso no Telegram e revalidação de `news:<destino>`, que também põe no ar a de data marcada. Só nos destinos com `noticias.buscas` e com `OPENROUTER_API_KEY` |
| `publish` | `publish.destination` | 15 min depois da primeira mudança e todo dia às 06:30 (conferência) | Publica o destino (`publishDestination`) e revalida o site. Sem mudança, não cria versão. Destino sem versão no ar não publica: a primeira é manual (`pnpm qe publish <destino>`, ADR-0046) |
| `publish` | `publish.revalidate` | A cada 10 min | Reenvia ao site as revalidações pendentes |
| `ops` | `ops.notify` | Logo depois de cada alerta novo, a cada minuto e na subida | Envia ao grupo do Telegram os alertas pendentes em `ops_alert` (`dispatchAlerts` de `@qe/ops`). Sem o Telegram configurado, só no log |
| `ops` | `sweeper.reconcile` | A cada 15 min (relógio do processo) e na subida | Recria agendamentos que sumiram, pede de novo a publicação perdida, abre e resolve os alertas de estado e manda o sinal de vida ao Healthchecks.io |

- **Uma fila por fonte**, com tudo que abre páginas dela: na do Booking ficam descoberta, `ota.verify`, preços e fotos (todos usam o Chrome; os preços, com janela). Cada fila processa um job por vez, com concorrência global 1 (`setGlobalConcurrency`). Por isso a pausa entre as páginas vale para todo o tráfego da fonte, mesmo quando, no deploy, o contêiner novo sobe antes de o antigo sair. O Booking e o Airbnb não esperam um pelo outro.
- **Encadeamento por evento:**
  - importação promovida pede medição, fotos, descrição e publicação do destino;
  - `ota.verify` com mudança pede medição, descrição e publicação (a releitura pode mover o pino ou trazer outro texto do anúncio);
  - medição nova pede descrição e publicação;
  - foto, amostra de preço ou descrição nova pede publicação.

  Cada job olha o destino inteiro e calcula, a partir do banco, o que falta. Pedidos seguidos caem no mesmo job, com 2 min de janela para medição, fotos e descrição e 15 min para a publicação.
- **Recuperação pela idade, não pela subida:** o worker sobe de novo a cada merge na `main`, e a rodada de recuperação só faz o que está vencido.
  - A descoberta (cerca de 30 a 45 min por fonte) só coleta quando a última tem 6 dias ou mais. Assim ela fica semanal, no mesmo dia da semana, e uma semana perdida é recuperada no dia seguinte.
  - Os preços só são coletados uma vez por dia (dia de Brasília).
- Cada link é relido uma vez por semana. Se a leitura falhar, o worker tenta de novo nos dias seguintes, bem antes dos 14 dias de validade (ADR-0017).
- **Agendamentos:** recriados a cada subida para os destinos que têm configuração em `data/destinos/` e já existem no banco. Agendamento fora do plano é removido (destino que saiu, medição sem `ORS_API_KEY`, descrição sem `OPENROUTER_API_KEY`, fotos sem R2). As filas antigas (`ota-verify-*` e `datasets`) são esvaziadas na subida.
- **Alertas (ADR-0024):** job que esgota as tentativas (ou falha com erro que não admite nova tentativa) vira alerta. O alerta é gravado em `ops_alert` antes do envio; se o Telegram falhar, vai no envio seguinte. O mesmo problema (fila, job, fonte e destino) soma ocorrências e só é reavisado depois de 24 h. A tentativa que ainda vai ser repetida fica só no log. As falhas da própria fila `ops` não viram alerta (seria um laço); ficam no log.
- **Pedido perdido:** todo job grava no banco antes de pedir o passo seguinte. Se o pedido se perder (Redis fora do ar, worker caiu), a nova tentativa do job pede de novo mesmo sem mudança nova. O pedido de publicação também fica no banco (`destination.publish_requested_at`): se nenhuma publicação o atender em 25 min, o sweeper pede de novo. A publicação das 06:30 continua como conferência.
- **Sweeper (`sweeper.reconcile`, ADR-0024):** disparado por um relógio do próprio processo, não por um agendamento do Redis, porque é ele quem recria os agendamentos se o Redis perder os dados. A cada 15 min:
  - recria o agendamento que sumiu, com a rodada de recuperação da fila. Não remove nada (isso fica com a subida). Se sumiu o `notify` ou o `revalidate`, que existem desde a subida, avisa que o Redis perdeu os dados;
  - pede de novo a publicação cujo pedido se perdeu;
  - reprocessa o destino com hospedagem resolvida por regra anterior (`RESOLVER_REVISION`, ADR-0032): refaz o tipo de cada fonte pelo rótulo guardado no bruto, resolve de novo e pede a publicação. Roda também com `QE_COLLECT=off`; depois da primeira rodada, não há o que fazer até a próxima regra. À mão: `pnpm qe resolve [destino] [--dry-run]`;
  - confere os alertas de estado de `@qe/ops` e a fila parada (job rodando, ou pronto e esperando, há mais de 3 h). Cada um é avisado uma vez e resolvido quando a condição acaba;
  - manda o sinal de vida ao Healthchecks.io (`HEALTHCHECK_PING_URL`); rodada que falha manda `/fail`, e o Healthchecks.io avisa no grupo. Sem sinal por 30 min (worker caído, travado, sem Redis ou sem banco), também avisa.

  Para ver o que estaria aberto, sem gravar nem enviar: `DATABASE_URL=… pnpm qe ops:check [destino]`.

## Variáveis

| Variável | Obrigatória | Para quê |
|---|---|---|
| `DATABASE_URL` | sim | Postgres com o usuário `qe_worker`, conexão direta |
| `REDIS_URL` | sim | Redis com `appendonly yes` e `maxmemory-policy noeviction`. Sem os dois, o worker não sobe |
| `R2_MEDIA_PUBLIC_URL` | quando há fotos | Endereço público das fotos, usado na publicação |
| `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_MEDIA_BUCKET` | não | Envio de fotos (`media.ingest`), junto com a `R2_MEDIA_PUBLIC_URL`. Vão todas juntas; sem elas, o job não é agendado |
| `ORS_API_KEY` | não | Rotas a pé (`measure.route`). Sem ela, o job não é agendado |
| `OPENROUTER_API_KEY` | não | Descrição por IA (`describe.property`). Sem ela e sem a da Maritaca, o job não é agendado. Na conta do OpenRouter: limite de gasto na chave e fornecedores que não guardam os dados |
| `MARITACA_API_KEY` | não | Descrição por IA quando uma passada do `config.yaml` usa `provedor: maritaca`. Falta a chave de um provedor usado: o job falha e alerta |
| `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, `OPENROUTER_API_KEY` | não | Google Maps e o resumo por IA (`reviews.refresh`). Sem as três, o job não é agendado. Com elas, só num banco local ou com `QE_ENV=production`: a leitura é paga, e o staging não a faz |
| `REVALIDATE_URL`, `REVALIDATE_SECRET` | não | Revalidação do site. Sem elas, a revalidação fica pendente no banco e o teto de 24 h do ISR leva a versão ao ar |
| `QE_SOURCE_CACHE_ROOT` | não | Cache das fontes (padrão `.cache/sources` na raiz do repositório). No Railway, um volume |
| `QE_PUBLISH_DELAY_MS` | não | Janela que junta as mudanças numa publicação (padrão 15 min) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | não | Alertas no grupo do Telegram (bot `@qualestadia_ops_bot`). Vão juntas; sem elas, os alertas ficam no banco e no log. Para conferir: `pnpm qe ops:alert-test` |
| `QE_ENV` | com o Telegram | `production`, `staging` ou `development`: abre cada mensagem, para um alerta do staging nunca parecer da produção |
| `HEALTHCHECK_PING_URL` | não | Vigia externo: monitor do Healthchecks.io do ambiente (período de 15 min, 15 min de folga). Sem ela, nada sai. A URL é credencial |
| `QE_COLLECT` | não | `on` (padrão) ou `off`. Com `off`, o worker não agenda descoberta, `ota.verify`, preços, fotos, medições, Google Maps nem descrições por IA, remove na subida os agendamentos deles e não avisa links envelhecendo; ficam a publicação, a revalidação, os alertas e o sweeper. É o staging depois da produção, que recebe a cópia semanal do banco da produção (ADR-0025). Para desligar uma cidade só: `coleta: desligada` no `destino.yaml` dela (ADR-0046) |
| `MIGRATE_DATABASE_URL` | só no pré-deploy | Postgres com o usuário `qe_migrate`, para `pnpm --filter @qe/backend migrate` |

## Local

```bash
pnpm --filter @qe/backend redis:up      # Redis na porta 6380, com AOF e noeviction
DATABASE_URL=postgres://qe:qe@localhost:5433/qe REDIS_URL=redis://localhost:6380 pnpm --filter @qe/backend worker
```

Com destinos no banco local, a subida já dispara a recuperação: descoberta vencida coleta de verdade no Booking e no Airbnb. O Chrome do Booking é o mesmo da coleta pela CLI (Playwright, `channel: "chrome"`).

## Railway

- **Serviço `worker`** (projeto do staging, região us-west2, a mesma do Postgres): ligado à `main`, com deploy só depois da CI ("Wait for CI"); diretório raiz `/` (o contexto de build é a raiz do repositório), Dockerfile `apps/backend/Dockerfile`, uma réplica, reinício em falha e 60 s para o job em andamento terminar no deploy. A configuração fica no serviço (o `railway.json` foi descontinuado pelo Railway). Para refazer: aba Settings do serviço, ou `railway api` com `serviceInstanceUpdate` (`dockerfilePath`, `restartPolicyType: ON_FAILURE`, `drainingSeconds: 60`, `preDeployCommand`) e `deploymentTriggerUpdate` (`checkSuites: true`).
- **Variáveis do worker no Railway:**
  - `DATABASE_URL` com `qe_worker` em `postgres.railway.internal:5432`;
  - `MIGRATE_DATABASE_URL` com `qe_migrate`, no mesmo endereço;
  - `REDIS_URL=${{Redis.REDIS_URL}}`;
  - as `R2_*`, a `ORS_API_KEY` e `QE_SOURCE_CACHE_ROOT` apontando para o volume;
  - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (grupo do staging) e `QE_ENV=staging`;
  - `HEALTHCHECK_PING_URL` (monitor `worker staging` no Healthchecks.io).
- **Volume** para o cache das fontes (`QE_SOURCE_CACHE_ROOT`). Sem ele, cada deploy apaga os detalhes já lidos, e a descoberta seguinte relê centenas de páginas.
- **Imagem:** `apps/backend/Dockerfile`. Leva o Chrome e as bibliotecas do sistema (`playwright install --with-deps chrome`, só amd64). O Chrome não roda no Docker emulado do Mac (QEMU); só dá para conferir numa máquina amd64.
- **Redis:** modelo Redis do Railway (com volume em `/data`), com `--appendonly yes --maxmemory-policy noeviction` acrescentados ao comando de início do modelo:
  `/bin/sh -c "rm -rf $RAILWAY_VOLUME_MOUNT_PATH/lost+found/ && exec docker-entrypoint.sh redis-server --requirepass $REDIS_PASSWORD --save 60 1 --appendonly yes --maxmemory-policy noeviction --dir $RAILWAY_VOLUME_MOUNT_PATH"`
- **Migrações no deploy:** comando de pré-deploy `./node_modules/.bin/tsx src/main.migrate.ts`, na mesma imagem e antes de o worker novo subir, com `MIGRATE_DATABASE_URL`. Se a migração falhar, o deploy é cancelado e o worker antigo continua no ar.
- **Deploy:** no SIGTERM, o worker espera o job em andamento por até 60 s. Se o job não terminar a tempo, volta para a fila e roda de novo.
  - O `ota.verify` só grava o lote no fim da rodada: rodada interrompida é relida inteira na nova tentativa. A rodada do Booking leva cerca de 12 s por anúncio (uns 30 min em Tiradentes).
  - A descoberta interrompida coleta de novo: com o volume, reaproveita os detalhes já lidos.
  - Evite deploy das 02:00 às 05:00.
