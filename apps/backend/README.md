# apps/backend

NestJS com BullMQ (ADR-0006, ADR-0007). Hoje só existe o worker (`src/main.worker.ts`); a API (`main.api.ts`: health, Bull Board, rotas internas) chega depois. O worker não tem regra própria: chama as mesmas funções dos pacotes que a CLI (`pnpm qe …`) usa.

## O que o worker faz

| Fila | Job | Quando | O que faz |
|---|---|---|---|
| `ota-verify-booking` | `ota.verify` | Todo dia às 04:00 (Brasília) e na subida | Relê os anúncios do Booking com checagem de 6 dias ou mais (`verifyListings` de `@qe/ingest`) |
| `ota-verify-airbnb` | `ota.verify` | Todo dia às 04:30 e na subida | O mesmo para o Airbnb |
| `publish` | `publish.destination` | 15 min depois da primeira mudança e todo dia às 06:30 (conferência) | Publica o destino (`publishDestination`) e revalida o site. Sem mudança, não cria versão |
| `publish` | `publish.revalidate` | A cada 10 min | Reenvia ao site as revalidações pendentes |

- Cada fila processa um job por vez. A pausa entre as páginas de uma fonte fica garantida, e o Booking e o Airbnb não esperam um pelo outro.
- Cada link é relido uma vez por semana. Se a leitura falhar, o worker tenta de novo nos dias seguintes, bem antes dos 14 dias de validade (ADR-0017).
- Os agendamentos são recriados a cada subida para os destinos que têm configuração em `data/destinos/` e já existem no banco. Agendamento de destino que saiu é removido.
- Mudanças seguidas no mesmo destino caem numa só publicação. Mudança que chega durante uma publicação gera mais uma no fim dela.
- O `ota.verify` grava no banco antes de pedir a publicação. Se o pedido se perder (Redis fora do ar, worker caiu), a nova tentativa do job pede a publicação mesmo sem mudança nova, e a publicação das 06:30 leva ao site o que ainda faltar.

## Variáveis

| Variável | Obrigatória | Para quê |
|---|---|---|
| `DATABASE_URL` | sim | Postgres com o usuário `qe_worker`, conexão direta |
| `REDIS_URL` | sim | Redis com `appendonly yes` e `maxmemory-policy noeviction`. Sem os dois, o worker não sobe |
| `R2_MEDIA_PUBLIC_URL` | quando há fotos | Endereço público das fotos, usado na publicação |
| `REVALIDATE_URL`, `REVALIDATE_SECRET` | não | Revalidação do site. Sem elas, a revalidação fica pendente no banco e o teto de 24 h do ISR leva a versão ao ar |
| `QE_SOURCE_CACHE_ROOT` | não | Cache das fontes (padrão `.cache/sources` na raiz do repositório) |
| `QE_PUBLISH_DELAY_MS` | não | Janela que junta as mudanças numa publicação (padrão 15 min) |

## Local

```bash
pnpm --filter @qe/backend redis:up      # Redis na porta 6380, com AOF e noeviction
DATABASE_URL=postgres://qe:qe@localhost:5433/qe REDIS_URL=redis://localhost:6380 pnpm --filter @qe/backend worker
```

O Chrome do Booking é o mesmo da coleta pela CLI (Playwright, `channel: "chrome"`).

## Railway

- **Serviço `worker`** (projeto do staging, região us-west2, a mesma do Postgres): ligado à `main`, com deploy só depois da CI ("Wait for CI"); diretório raiz `/` (o contexto de build é a raiz do repositório), Dockerfile `apps/backend/Dockerfile`, uma réplica, reinício em falha e 60 s para o job em andamento terminar no deploy. A configuração fica no serviço (o `railway.json` foi descontinuado pelo Railway). Para refazer: aba Settings do serviço, ou `railway api` com `serviceInstanceUpdate` (`dockerfilePath`, `restartPolicyType: ON_FAILURE`, `drainingSeconds: 60`) e `deploymentTriggerUpdate` (`checkSuites: true`).
- **Variáveis do worker no Railway:** `DATABASE_URL` com `qe_worker` em `postgres.railway.internal:5432`, `REDIS_URL=${{Redis.REDIS_URL}}` e `R2_MEDIA_PUBLIC_URL`.
- **Imagem:** `apps/backend/Dockerfile`. Leva o Chrome e as bibliotecas do sistema (`playwright install --with-deps chrome`, só amd64). O Chrome não roda no Docker emulado do Mac (QEMU); só dá para conferir numa máquina amd64.
- **Redis:** modelo Redis do Railway (com volume em `/data`), com `--appendonly yes --maxmemory-policy noeviction` acrescentados ao comando de início do modelo:
  `/bin/sh -c "rm -rf $RAILWAY_VOLUME_MOUNT_PATH/lost+found/ && exec docker-entrypoint.sh redis-server --requirepass $REDIS_PASSWORD --save 60 1 --appendonly yes --maxmemory-policy noeviction --dir $RAILWAY_VOLUME_MOUNT_PATH"`
- **Migrações:** rodam à parte, com `qe_migrate`, antes de subir uma versão que precise delas. Ainda não rodam no deploy.
- **Deploy:** no SIGTERM, o worker espera o job em andamento por até 60 s. Se o job não terminar a tempo, volta para a fila e roda de novo. O `ota.verify` só grava o lote no fim da rodada: rodada interrompida é relida inteira na nova tentativa. A rodada do Booking leva cerca de 12 s por anúncio (uns 30 min em Tiradentes); evite deploy durante ela (04:00 às 05:00).
