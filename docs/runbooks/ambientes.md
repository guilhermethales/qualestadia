# Ambientes: local, staging e produção

Como abrir cada ambiente e conferir a operação. A decisão está no [ADR-0025](../adr/0025-ci-codeowners-ambientes.md); o envio inicial à produção, em [`producao.md`](producao.md). Para gravar dados no staging ou na produção, use a skill `operar-dados`; para promover, a `promover-producao`.

## Endereços

| Ambiente | Site | Muda quando |
|---|---|---|
| Local | http://localhost:3000 (portal), http://tiradentes.localhost:3000 (guia) | `pnpm dev` |
| Staging | https://staging.qualestadia.com.br, https://tiradentes.staging.qualestadia.com.br | Cada merge na `main` (Preview da Vercel preso à `main`) |
| PR | Endereço próprio por PR, com os dados do staging | Cada push que mexe no site |
| Produção | https://qualestadia.com.br, https://ondeficaremtiradentes.com.br, https://ondeficaremparaty.com.br, https://ondeficaremgramado.com.br, https://ondeficaremmilagres.com.br | Só pela promoção (`promote.yml`) |

- O staging pede senha: `STAGING_SITE_PASSWORD` do `.env.staging.local`, com qualquer usuário.
- Na prévia de um PR, abra um guia com `?__site=tiradentes` na primeira página; os links entre o portal e os guias levam o parâmetro (`crossSiteUrl`).
- `qualestadia.vercel.app` é da produção e não abre guia.
- O worker avisa o site a cada publicação (`REVALIDATE_URL`).

## Credenciais

Ficam em `.env.staging.local` e `.env.production.local`, fora do git. Carregue sem mostrar o conteúdo:

```bash
set -a && source .env.staging.local && set +a      # STAGING_WORKER_URL, STAGING_WEB_URL…
set -a && source .env.production.local && set +a   # PROD_WORKER_URL, PROD_READONLY_URL, PROD_WEB_URL…
```

Na produção, todo comando leva também `QE_ENV=production`. Para só ler, prefira a `PROD_READONLY_URL`.

O bloqueio de leitura do Claude Code cobre a ferramenta de leitura e comandos como `cat`, `grep` e `awk` no arquivo. Não cobre `grep -r` na pasta, scripts que abrem o arquivo nem `echo` depois do `source`: nesses casos vale a regra de não mostrar o conteúdo.

## Site local

- **Dados fictícios (padrão):** `pnpm dev`. Volume extra: `pnpm qe demo:generate <destino>` e `DEMO_VOLUME=1`.
- **Dados reais do staging:** carregue o `.env.staging.local` e rode `CATALOG_SOURCE=db DATABASE_URL=$STAGING_WEB_URL pnpm dev`. Mostra a versão publicada no staging.
- **Banco local:** ver `packages/db/AGENTS.md`.
- **Worker local:** ver `apps/backend/README.md`. Com destinos no banco, a subida já coleta de verdade o que estiver vencido.
- **Conferir o conteúdo contra a versão no ar:** `CATALOG_SOURCE=db DATABASE_URL=… pnpm validate`.

Produção (`QE_ENV=production` ou deploy de produção da Vercel) exige `CATALOG_SOURCE=db`: com dados fictícios, o build, as leituras e o `pnpm validate` falham. Na Vercel, `QE_ENV` é obrigatório.

## Alertas (ADR-0024)

- O worker grava cada alerta em `ops_alert` e envia ao grupo do Telegram com `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` e `QE_ENV`. Sem elas, só no log.
- **O que estaria aberto agora, sem gravar:** `DATABASE_URL=… pnpm qe ops:check [destino]` (lote retido, links sem verificação, revalidação, publicação parada, listas abaixo do mínimo). A fila parada só o worker confere.
- **Conferir o bot e o grupo:** com o `.env.staging.local` carregado, `QE_ENV=staging pnpm qe ops:alert-test`. Com `--db`, grava um alerta no banco e envia os pendentes.
- **Grupo novo, ou que virou supergrupo (o id muda):** mande `/start@qualestadia_ops_bot` no grupo e leia o `chat.id` em `https://api.telegram.org/bot<token>/getUpdates`.
- **Worker parado:** quem avisa é o Healthchecks.io (`HEALTHCHECK_PING_URL`).

## Aviso aos buscadores (IndexNow)

A Action `indexnow.yml` roda todo dia às 8h e avisa o Bing e os outros buscadores do protocolo quais páginas mudaram na produção, comparando o sitemap no ar com o do último aviso. Site novo entra sozinho quando ganha domínio em `sites/index.ts › hosts.production`. À mão: `gh workflow run indexnow.yml`, ou `pnpm qe indexnow --dry-run` para só ver. O Google não participa: lê o sitemap pelo Search Console.

## Proteção das branches

- **`main`:** só por PR com os checks `ci` e `db-reads` verdes; sem force push nem exclusão (ruleset "main: só por PR com CI verde").
- **`production`:** só a promoção avança, por fast-forward (ruleset "production: só a promoção"). Admin pode contornar esta regra, e a promoção depende disso: um push de admin por engano passaria.
