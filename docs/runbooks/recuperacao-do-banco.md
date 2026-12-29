# Backup e recuperação do banco da produção (ADR-0050)

Todo dia, a Action `backup.yml` copia o banco para um bucket privado do R2, restaura a cópia num Postgres descartável e compara com a origem. Este runbook liga a rotina, trata os avisos e recupera a produção.

## 1. Ligar a rotina

Sem os secrets, a Action só avisa que está desligada.

1. [ ] **Bucket privado**, na região das fotos, com trava contra apagar e sobrescrever:
   ```bash
   npx wrangler r2 bucket create qe-backup-production --location enam
   npx wrangler r2 bucket lock add qe-backup-production guarda "" --retention-days 28
   npx wrangler r2 bucket dev-url get qe-backup-production   # precisa estar desligado
   npx wrangler r2 bucket domain list qe-backup-production   # precisa estar vazio
   ```
2. [ ] **Token do R2** no painel da Cloudflare: “Object Read & Write”, restrito ao `qe-backup-production`. Não reaproveite o das fotos.
3. [ ] **Usuário do banco**, como `postgres`, com a `main` atualizada. O script pode rodar de novo sem efeito no que já existe:
   ```bash
   set -a && source .env.production.local && set +a
   docker run --rm -i -e PROD_DATABASE_URL postgres:18 sh -c 'psql "$PROD_DATABASE_URL" -v ON_ERROR_STOP=1' < packages/db/scripts/provision.sql
   docker run --rm -it -e PROD_DATABASE_URL postgres:18 sh -c 'psql "$PROD_DATABASE_URL"'
   ```
   No `psql`: `\password qe_backup` e, depois, `ALTER ROLE qe_backup LOGIN;`.
4. [ ] **Monitor no Healthchecks.io**: “backup production”, período de 1 dia, folga de 6 horas, avisando no grupo do Telegram.
5. [ ] **Secrets do GitHub**, um por vez (`gh secret set <nome>` pede o valor sem mostrá-lo):

   | Secret | Valor |
   |---|---|
   | `PROD_BACKUP_URL` | endereço público do banco, com `qe_backup` |
   | `BACKUP_R2_ENDPOINT` | `https://<conta>.r2.cloudflarestorage.com` |
   | `BACKUP_R2_BUCKET` | `qe-backup-production` |
   | `BACKUP_R2_ACCESS_KEY_ID` e `BACKUP_R2_SECRET_ACCESS_KEY` | o token do passo 2 |
   | `BACKUP_HEALTHCHECK_PING_URL` | a URL do monitor |

   Guarde os `BACKUP_R2_*` também no `.env.production.local`: a recuperação precisa deles com o GitHub fora do ar.
6. [ ] **Primeira rodada:** `gh workflow run backup.yml`. Confira a Action verde, o monitor verde e `pnpm qe backup:list` (seção 3, passo 1) com a cópia “conferida”.
7. [ ] **Teste do aviso:** `curl <URL do monitor>/fail` precisa chegar ao grupo. Rode a Action de novo para o monitor voltar ao verde.
8. [ ] No dia seguinte, conferir que a rodada agendada aconteceu.

## 2. Quando chegar um aviso

- **“backup falhou: …”**: a mensagem diz a causa. Corrija e rode `gh workflow run backup.yml`. As cópias anteriores continuam no bucket.
- **“restored different from the source”**: a cópia existe, mas não confere, e fica marcada como não conferida. Veja o que a mensagem cita. Extensão diferente quer dizer que a produção mudou de versão: troque a imagem em `packages/backup/src/sandbox.ts`.
- **Atraso** (nenhum sinal em 30 horas): veja a Action. O GitHub desliga o agendamento de repositório sem atividade há 60 dias: `gh workflow enable backup.yml`.

## 3. Recuperar

**Antes, veja se é o caso.** Restaurar perde tudo o que foi gravado depois da cópia, em todas as cidades. Problema só na versão publicada se resolve com `pnpm qe publish:undo <destino>`; junção errada, com `pnpm qe import:undo-merge <id>`.

**O que a cópia não traz:**

| Fora da cópia | De onde vem |
|---|---|
| Papéis (`qe_migrate`, `qe_worker`, `qe_web`, `qe_readonly`, `qe_backup`) | recriados no passo 4; as permissões de cada um vêm na cópia |
| Senhas dos papéis | `.env.production.local` ou senhas novas |
| Fotos e evidências (R2) | continuam nos buckets, que não têm cópia. Se o bucket das fotos se perder, só dá para coletar de novo (`pnpm qe media:ingest`) o que ainda estiver nos anúncios |
| Filas e agendamentos (Redis) | o worker recria os agendamentos na subida e a cada 15 min; o que falta fazer sai do banco |
| Variáveis do Railway, da Vercel e do GitHub | os próprios serviços |
| Curadoria e conteúdo | o git |

Os passos 1, 2, 4, 5 e a leitura do site foram ensaiados num contêiner, com os dados reais de 2026-12-29. **A restauração no Railway e a troca de endereços (passos 3, 6 e 7) nunca foram ensaiadas.**

1. [ ] **Escolher a cópia**, com Docker aberto:
   ```bash
   set -a && source .env.production.local && set +a
   export QE_ENV=production
   pnpm qe backup:list
   pnpm qe backup:verify <id>                         # restaura num contêiner e compara
   pnpm qe backup:download <id> ~/qe-recuperacao      # confere o sha256
   ```
2. [ ] **Olhar os dados antes de decidir**, se a dúvida é o que se perdeu: restaure num contêiner local com os passos 4 e 5 e compare com a produção.
3. [ ] **Parar e preparar.** Pare o worker no Railway, para nada gravar durante a troca. Crie um Postgres **novo**, com Postgres 18 e PostGIS 3.7. Não restaure por cima do atual: ele é a única fonte do que veio depois da cópia.
4. [ ] **Papéis no banco novo**, antes de restaurar:
   ```bash
   export PGHOST=… PGPORT=… PGUSER=postgres PGDATABASE=railway PGSSLMODE=require
   read -rs PGPASSWORD && export PGPASSWORD
   pg() { docker run --rm -i -e PGHOST -e PGPORT -e PGUSER -e PGDATABASE -e PGSSLMODE -e PGPASSWORD -v ~/qe-recuperacao:/b:ro postgres:18 "$@"; }
   pg psql -v ON_ERROR_STOP=1 < packages/db/scripts/provision.sql
   pg psql -v ON_ERROR_STOP=1 <<'SQL'
   SET ROLE qe_migrate;
   CREATE ROLE qe_web NOLOGIN; CREATE ROLE qe_worker NOLOGIN; CREATE ROLE qe_readonly NOLOGIN;
   SQL
   ```
5. [ ] **Restaurar**, com donos e permissões. Qualquer erro para tudo; nesse caso, apague o banco novo e recomece:
   ```bash
   pg pg_restore --dbname=railway --exit-on-error /b/production-<id>.dump
   ```
   Se a imagem do Postgres já veio com a extensão `postgis_topology`, ela sobra no banco novo e não atrapalha.
6. [ ] **Senhas e login:** no `psql`, `\password <papel>` para cada um e `ALTER ROLE <papel> LOGIN;`. Com as mesmas senhas de antes, só o endereço muda. Confira com o usuário que só lê:
   ```bash
   CATALOG_SOURCE=db DATABASE_URL=<banco novo, qe_readonly> pnpm validate
   DATABASE_URL=<banco novo, qe_readonly> pnpm qe publish:list tiradentes
   ```
7. [ ] **Apontar tudo para o banco novo:**
   - Railway, worker: `DATABASE_URL` (`qe_worker`) e `MIGRATE_DATABASE_URL` (`qe_migrate`);
   - Vercel, Production: `DATABASE_URL` (`qe_web`);
   - GitHub: `PROD_WORKER_URL`, `PROD_READONLY_URL`, `PROD_WEB_DATABASE_URL` e `PROD_BACKUP_URL`;
   - `.env.production.local`.
8. [ ] **Voltar ao ar.** Promova de novo o commit atual (`gh workflow run promote.yml`), que refaz o build e leva a curadoria ao banco. Ligue o worker e rode `pnpm qe publish:revalidate` com `REVALIDATE_URL` e `REVALIDATE_SECRET`.
9. [ ] **Conferir:** home, uma lista, uma ficha, um botão de reserva e `pnpm qe ops:check`. O grupo pode receber de novo avisos que estavam pendentes na hora da cópia.
10. [ ] **Fechar:** rode o backup do banco novo, apague `~/qe-recuperacao` e só remova o banco antigo depois de salvar o que interessar dele. Anote aqui a data e o tempo que levou.

## 4. Ensaios

| Data | O quê | Resultado |
|---|---|---|
| 2026-12-29 | Cópia manual da produção (156 MB, 29 MB compactada), restaurada em contêiner | Igual à origem; 55 s para copiar e 62 s para restaurar, num Mac com a imagem emulada |
| 2026-12-29 | `backup:run` sobre essa cópia, com armazenamento S3 local, e o banco refeito pelos passos 4 e 5 | Igual à origem; `pnpm validate` sem erros |
