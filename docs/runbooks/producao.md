# Produção: checklist do primeiro envio (Tiradentes)

Lista do que falta para pôr no ar o ambiente de produção com o portal e o guia de Tiradentes, com banco próprio e o worker rodando sozinho. Paraty, Gramado e São Miguel dos Milagres abrem só com o conteúdo (seção 1); as hospedagens de cada uma vêm depois, no próprio envio (critérios em `docs/arquitetura.md §6.4`).

Criado em 2026-12-23. Marque cada item quando estiver feito e verificado.

## 1. Escopo e decisões

**Decidido:**

- Primeiro envio só com Tiradentes. Desde 2026-12-29, Paraty, Gramado e São Miguel dos Milagres têm domínio em `hosts.production` e abrem só com o conteúdo na próxima promoção; as demais cidades continuam com ele vazio e não abrem na produção.
- O nome de cada guia segue o domínio:

  | Site | Domínio | Nome |
  |---|---|---|
  | Portal | `qualestadia.com.br` | Qual Estadia |
  | Tiradentes | `ondeficaremtiradentes.com.br` | Onde Ficar em Tiradentes |
  | Paraty | `ondeficaremparaty.com.br` | Onde Ficar em Paraty |
  | Gramado | `ondeficaremgramado.com.br` | Onde Ficar em Gramado |
  | São Miguel dos Milagres | `ondeficaremmilagres.com.br` | Onde Ficar em Milagres |

- Vercel no plano Hobby, com um projeto só (`qualestadia`). Na Vercel, a produção é o ambiente Production; o staging é o ambiente Preview (fluxo "branch de staging como Preview", que a Vercel documenta para todos os planos).
- Branches:
  - `main`: o tronco e o staging. Os PRs continuam entrando nela; cada merge vai sozinho para o staging (Vercel Preview com os domínios de staging presos à `main`, e worker do staging no Railway).
  - `production`: a branch de produção da Vercel e a que o worker de produção no Railway acompanha. Só avança por fast-forward até um commit da `main` que já passou pelo staging, por uma Action manual "Promover para produção". Protegida contra push direto; correção urgente entra pela `main` e é promovida como qualquer outra.
  - Na Vercel, o build é sempre refeito por ambiente (o Next grava as variáveis no build), então a garantia é a produção receber o mesmo commit testado no staging, não o mesmo build.
- O staging deixa de coletar. Booking, Airbnb, fotos e medições rodam só na produção; o staging recebe uma cópia do banco da produção toda semana, e cada cópia conta como o teste de restauração de backup que o ADR-0025 pede.
- O `curation:sync` roda nos dois bancos: no staging depois do merge na `main`, na produção a cada promoção. O robô de junções (`curation-pr.yml`) passa a ler as propostas da produção.
- Os nameservers dos cinco domínios já estão na Cloudflare.
- Região da produção: Railway us-east4 (Virgínia) e funções da Vercel em `iad1` (Washington), a região dos EUA mais perto do Brasil; o Railway não tem região na América do Sul. Banco e funções ficam lado a lado (`arquitetura.md §2.3`). A região das funções vale para o projeto inteiro, então o staging (banco em us-west2) fica um pouco mais lento; aceito.
- Domínio de cidade que ainda não abriu fica sem nada: fora do projeto da Vercel, sem registro de DNS e sem redirecionamento. Os dois precisam estar prontos antes da promoção que preenche o `hosts.production` dela.
- A produção podia ficar fechada até a abertura: com `SITE_PASSWORD` no escopo Production, o site pede senha e manda `noindex` em tudo, como o staging, já nos domínios finais. Ela abriu no mesmo dia, 2026-12-23, logo depois da primeira publicação: os programas de parceiros (Booking, Airbnb) precisam ver o site, e o Search Console permite pedir um novo rastreio depois de cada correção. Os testes da seção 9 rodam com o site aberto.
- Backups automáticos do Postgres ficam para depois (seção 4).

## 2. Repositório (PRs)

- [x] `sites/index.ts`: nomes da tabela acima; `hosts.production` do portal (já preenchido) e de Tiradentes (`ondeficaremtiradentes.com.br`, `www.ondeficaremtiradentes.com.br`).
- [ ] Conferir como o portal mostra, na produção, um destino sem domínio (Ouro Preto e os demais): o `crossSiteUrl` devolve `undefined` para eles.
- [ ] Tirar o desvio `?__site=` do `crossSiteUrl` (`apps/web/lib/site.ts`) quando os subdomínios de staging apontarem para a Vercel (seção 3).
- [ ] Branch `production`:
  - [x] Action "Promover para produção" (`.github/workflows/promote.yml`): `gh workflow run promote.yml [-f sha=<commit>]`; sem commit, o último da `main`. Confere que o commit está na `main`, que a CI dele terminou verde e que é fast-forward, e empurra sem `--force`. Usa o `CURATION_BOT_TOKEN` (com o `GITHUB_TOKEN`, o push não dispararia o sync da produção).
  - [ ] Criar a branch: a primeira promoção cria a `production` no commit promovido.
  - [x] Ruleset "production: só a promoção" (alvo `refs/heads/production`): bloqueia criar, atualizar, apagar e force push, com bypass só para "Repository admin" (o token da Action é do dono do repositório). Num repositório de conta pessoal, o GitHub não deixa liberar só a Action: o admin ainda consegue empurrar à mão, e a regra do `AGENTS.md` vale para ele.
- [x] Actions:
  - [x] `curation-sync.yml`: job `sync-production`, no push da `production`, com o SHA promovido e `--existing` (secret `PROD_WORKER_URL`, `qe_worker`). Sem o secret, só avisa.
  - [x] `curation-pr.yml`: lê as propostas da produção quando `PROD_READONLY_URL` existe; antes, do staging.
  - [x] `ci.yml`: job `validate-production`, `CATALOG_SOURCE=db pnpm validate` contra a versão publicada da produção (`PROD_READONLY_URL`). Sem o secret, só avisa.
- [x] Web: na produção, `SITE_PASSWORD` fecha o site (senha e `noindex`) até a abertura (`apps/web/proxy.ts`).
- [x] Worker: `QE_COLLECT=off` desliga a coleta (descoberta, `ota.verify`, preços, fotos e medições) e o alerta de links envelhecendo; ficam publicação, revalidação, sweeper e alertas. Padrão `on`.
- [ ] Cópia semanal produção → staging (seção 7): PR próprio, depois de a produção subir, testado contra os dois bancos.
- [x] Merge do PR #16 (robô de junções e sync depois do merge); PR #15 fechado (repositório público: o deploy pelo Git da Vercel continua).
- [ ] Documentação:
  - [x] ADR-0001: nomes que seguem o domínio, domínios registrados.
  - [x] ADR-0025: um projeto na Vercel Hobby, com o staging no Preview; branch `production` com promoção por fast-forward; staging sem coleta e com cópia semanal.
  - [x] `AGENTS.md`: a regra "Nada vai direto na `main`" passa a valer também para a `production`, que só a Action de promoção avança.
  - [x] `docs/arquitetura.md §2.3` e `§5.10`: região, ambientes, branches, coleta só na produção e backup.
  - [x] `docs/arquitetura.md §5.10`, item "Acessos da CI ao staging": `PROD_READONLY_URL` e `PROD_WORKER_URL`.
  - [ ] `AGENTS.md`: endereço do staging, variáveis de produção e os comandos com `DATABASE_URL` da produção (na troca da Vercel, seção 6).
  - [x] `apps/backend/README.md`: `QE_COLLECT`.

Depois do primeiro deploy de produção, mudar uma decisão exige ADR novo (`AGENTS.md`). Feche os ADRs acima antes.

## 3. DNS (Cloudflare)

Os registros são criados pela API, com um token "Edit zone DNS" restrito às zonas `qualestadia.com.br` e `ondeficaremtiradentes.com.br` (`CLOUDFLARE_DNS_TOKEN` no `.env.production.local`). O login do `wrangler` não tem permissão de DNS. Os valores (IPs e CNAME) são os que a Vercel recomenda para o projeto (`GET /v6/domains/<domínio>/config`).

- [x] Portal: `qualestadia.com.br` (A `216.198.79.1` e `64.29.17.1`) e `www` (CNAME para a Vercel, 308 para o domínio sem `www`), no ambiente Production.
- [x] Tiradentes: `ondeficaremtiradentes.com.br` e `www`, como o portal, no ambiente Production. Substituíram o A de estacionamento do registrador (`2.57.91.91`); os registros de "domínio sem e-mail" (MX nulo, SPF `-all`, DMARC `reject`) ficaram.
- [x] São Miguel dos Milagres: `ondeficaremmilagres.com.br` e `www`, como o portal, no ambiente Production.
- [x] Staging: `staging.qualestadia.com.br` e `tiradentes.staging.qualestadia.com.br` (CNAME para a Vercel), no ambiente Preview e presos à branch `main`, um por um (a Vercel só aceita curinga com os nameservers dela). A Vercel recusa prender um domínio à branch que ainda é a de produção: eles só entram depois da troca da seção 6. Os demais guias de staging, quando forem testados.
- [x] Fotos: `midia.qualestadia.com.br` ligado ao bucket `qe-media-production` (domínio próprio do R2, certificado ativo).
- [x] Proxy da Cloudflare desligado (nuvem cinza) nos registros que apontam para a Vercel.

## 4. Railway: ambiente `production`

Feito em 2026-12-23. O ambiente `production` já existia no projeto (criado junto com ele, com um Postgres vazio em us-west2), e o Postgres foi movido com `railway scale -e production -s Postgres us-east=1 us-west=0`: o CLI só aceita `us-east`, que é a `us-east4-eqdc4a`. Redis e worker entraram pela API (`environmentPatchCommit` e `volumeCreate`, volumes na mesma região), e a ligação do worker à branch `production`, por `deploymentTriggerCreate`.

- [x] Ambiente `production` no projeto do Railway, na região us-east4, com Postgres (PostGIS), Redis e worker.
- [x] Banco, como em `arquitetura.md §5.10` (15 migrações, as mesmas 47 tabelas do staging):
  1. Rodar `packages/db/scripts/provision.sql` como `postgres`.
  2. Definir a senha do `qe_migrate`.
  3. Rodar as migrações como `qe_migrate`.
  4. Liberar o login de `qe_worker`, `qe_web` e `qe_readonly`, com senhas diferentes das do staging.
- [x] Redis com `--appendonly yes --maxmemory-policy noeviction` (o worker não sobe sem os dois).
- [x] Worker (sobe na primeira promoção, quando a `production` passa a existir):
  - imagem `apps/backend/Dockerfile`;
  - volume em `/data` e `QE_SOURCE_CACHE_ROOT=/data/sources`;
  - pré-deploy `./node_modules/.bin/tsx src/main.migrate.ts`;
  - ligado à branch `production` (o worker do staging continua na `main`), com deploy só depois da CI verde.
- [x] Variáveis do worker: `DATABASE_URL` (`qe_worker`, rede interna), `MIGRATE_DATABASE_URL` (`qe_migrate`), `REDIS_URL`, `QE_ENV=production`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_MEDIA_BUCKET`, `R2_MEDIA_PUBLIC_URL`, `ORS_API_KEY`, `REVALIDATE_URL` (`https://qualestadia.com.br/api/revalidate`), `REVALIDATE_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` e `HEALTHCHECK_PING_URL`.
- [ ] Backups automáticos do Postgres. Adiado: agendamento de backup no Railway só existe no plano Pro. Alternativas: assinar o Pro ou uma Action diária com `pg_dump` para o R2, junto da cópia semanal (seção 7).
- [x] Credenciais da produção em `.env.production.local` (coberto pelo `.env*.local` do `.gitignore`). Nunca no repositório, que é público.

## 5. Serviços externos da produção

- [x] R2: `qe-media-production` (público só por `midia.qualestadia.com.br`, `r2.dev` desligado) e `qe-evidence-production` (privado), na região ENAM, criados com o `wrangler`. Token Object Read & Write restrito aos dois (não lê os buckets do staging). Testados: escrita, leitura e leitura pública pelo domínio.
- [x] openrouteservice: a mesma chave do staging. Com `QE_COLLECT=off` o staging não mede mais, e a cota fica para a produção. Se apertar, chave própria.
- [x] Telegram: o mesmo bot e o mesmo grupo do staging; cada mensagem começa com `[produção]` ou `[staging]`. Conferido com `QE_ENV=production pnpm qe ops:alert-test`.
- [x] Healthchecks.io: monitor `worker production` (período de 15 min, 15 min de folga). Sem ping até o worker subir: o primeiro ping tira o monitor do estado "novo" e ele passa a avisar.
- [ ] PostHog: projeto, proxy e DNS prontos; faltam a conferência na produção e o painel (`docs/runbooks/analytics.md`). Conferir se o `distinct_id` segue o visitante do portal para o guia (ADR-0001).
- [x] Secrets do GitHub: `PROD_WORKER_URL` e `PROD_READONLY_URL` (seção 2). Conferido rodando o `curation-pr.yml` à mão: leu a produção (`QE_ENV=production`), sem propostas. Com eles, o sync da produção, o robô de junções lendo da produção e o `validate-production` passam a valer. O Postgres da produção é alcançado pelo proxy TCP público do Railway.

## 6. Vercel

Um projeto só (`qualestadia`). Até 2026-12-23 o ambiente Production dele fazia o papel de staging (ADR-0025). A troca foi feita pela API da Vercel, nesta ordem (a Vercel só aceita como branch de produção uma branch que já existe, e só prende domínio de Preview a uma branch que não é a de produção):

1. [x] Variáveis do staging no escopo Preview (já estavam: as mesmas 6 do Production).
2. [x] Cópia do banco do staging para a produção (seção 8) e primeira promoção pela Action, que criou a `production` no `74555ec`: o worker de produção subiu e o `sync-production` respondeu "já sincronizado".
3. [x] Branch de produção trocada para `production` (`PATCH /v9/projects/<id>/branch`) e funções em `iad1` (`resourceConfig.functionDefaultRegions`).
4. [x] Domínios de staging presos à `main` e um deploy de Preview da `main` para servi-los; conferidos com a senha. Worker do staging com `REVALIDATE_URL=https://staging.qualestadia.com.br/api/revalidate`.
5. [x] Variáveis do escopo Production trocadas para as da produção (abaixo), domínios finais ligados e deploy de produção da `production`.
6. [x] Primeira publicação de Tiradentes na produção (versão 11, 757 hospedagens). O primeiro build de produção falhou antes dela: sem versão publicada, as páginas de hospedagem não geravam nenhum parâmetro, e o Next recusa o build com Cache Components (corrigido: `staysParams` em `apps/web/lib/data.ts`).

**Escopo Production (branch `production`):**

- [x] `QE_ENV=production` e `CATALOG_SOURCE=db` (o build recusa qualquer outra combinação na produção).
- [x] `DATABASE_URL` com o `qe_web`, pelo proxy TCP público do Railway, com TLS.
- [x] `R2_MEDIA_PUBLIC_URL` da produção antes do primeiro build (o `next.config.ts` lê no build para liberar as imagens).
- [x] `REVALIDATE_SECRET` igual ao do worker. `NEXT_PUBLIC_POSTHOG_KEY` e `NEXT_PUBLIC_POSTHOG_HOST`, não sensíveis (`docs/runbooks/analytics.md`).
- [x] `SITE_PASSWORD` própria da produção (`PROD_SITE_PASSWORD`) enquanto a produção estava fechada; apagada na abertura (seção 10). Com ela, senha e `noindex` em tudo; sem ela, o proxy tira os dois.
- [x] Funções em `iad1`, ao lado do banco (Project Settings → Functions → Region).

**Escopo Preview (`main` e PRs):**

- [x] `QE_ENV=staging`, `CATALOG_SOURCE=db`, `SITE_PASSWORD`, o banco do staging (`qe_web`) e as demais variáveis que hoje estão no escopo Production.
- [x] Proteção de deploy da Vercel (login) desligada nos Previews, como hoje: quem fecha o staging é a `SITE_PASSWORD`. Com o login ligado, o domínio do staging pediria a conta da Vercel.
- [x] `qualestadia.vercel.app` passou a ser da produção (sem guia: responde "Site não encontrado"). Endereço do staging atualizado no `AGENTS.md`.

## 7. Staging depois da produção

- [ ] Worker do staging com `QE_COLLECT=off` (variável no Railway, ambiente `staging`). Continua rodando migrações, publicação, revalidação, sweeper e alertas.
- [ ] Cópia semanal: `pg_dump` da produção restaurado no banco do staging, automatizado. Os papéis (`qe_*`) existem nos dois bancos com senhas diferentes e não vão no dump.
- [ ] Depois de cada cópia: `pnpm qe publish:revalidate` no staging, para o site do staging mostrar a versão copiada.
- [ ] Fotos no staging: a versão copiada aponta para as fotos da produção. Defina `R2_MEDIA_PUBLIC_URL` do escopo Preview com o endereço público da produção (só leitura), ou as imagens não carregam.
- [ ] Alertas: a cópia traz o `ops_alert` da produção. Confira se o staging não reenvia alertas copiados para o grupo.
- [ ] A primeira cópia vale como o teste de restauração do ADR-0025: anote a data e o tempo da restauração.
- Regra nova de resolução (`RESOLVER_REVISION`, ADR-0032): o sweeper do staging reprocessa sem coleta, pelo bruto copiado, e publica; é aí que a mudança se confere antes da promoção. Cópia da produção feita antes da promoção volta o staging à revisão anterior, e o sweeper reprocessa de novo.

## 8. Dados de Tiradentes na produção

O banco da produção começou como uma cópia dos dados do staging (2026-12-23), em vez de refazer a coleta: o staging já tinha o ciclo completo de Tiradentes (1.350 hospedagens, 884 medições, 5.170 preços, 13.673 fotos), e refazer gastaria a cota do ORS, o histórico de preços e uma segunda varredura das fontes. Curadoria e decisões de junção estão no git e valem nos dois bancos.

1. [x] Cópia, com o banco da produção vazio e antes de o worker de produção subir:
   - `pg_dump` 18 (pelo Docker, `postgres:18`; o `pg_dump` 16 do Mac não lê o servidor 18) só com os dados (`--data-only --no-owner --no-privileges`), sem o esquema `drizzle` (as duas pontas estão nas mesmas migrações) e sem os dados de `spatial_ref_sys`, `publication`, `pub.*`, `ops_alert`, `job_event`, `pending_revalidation` e `outbound_click` (só do staging; a versão publicada grava o endereço das fotos do staging).
   - `pg_restore --data-only --disable-triggers --single-transaction` como `postgres` (há chaves estrangeiras em ciclo), e `destination.current_publication_id` zerado.
   - Contagem por tabela igual nas duas pontas. O último `curation:sync` copiado (`74555ec`) precisa ser ancestral do commit promovido.
   - Fotos: `qa-media-staging` → `qe-media-production`, com as mesmas chaves (12.934 arquivos, 2 GB, pelo disco local: os tokens não se cruzam). Toda `storage_key` do banco tem arquivo.
   - A cópia vale como o primeiro ensaio de `pg_dump` e restauração (cerca de 30 s para cada um, banco de 73 MB).
2. [ ] Deixar o worker rodar o primeiro ciclo na produção: descoberta Booking e Airbnb → `ota.verify` → medições → fotos → preços. Lote retido: conferir o motivo e rodar `pnpm qe import:promote <run>`.
3. [ ] Confirmar que a coleta de preços do Booking (Chrome sobre Xvfb) roda no worker da produção sem bloqueio no IP novo.
4. [ ] Decidir as junções no PR do robô, já lendo as propostas da produção (as decisões são tomadas depois do primeiro ciclo na produção, não no staging).
5. [ ] Ter pelo menos 3 seleções publicadas, todas acima do `min_results` (hoje são 2: `hidro-a-15-min-do-largo-das-forras` e `perto-do-largo-com-estacionamento`).
6. [ ] Rodar `CATALOG_SOURCE=db pnpm validate` contra a produção.
7. [ ] Rodar `pnpm qe publish tiradentes --dry-run` e revisar publicadas, rascunhos por motivo e listas abaixo do mínimo.
8. [ ] Conferir os critérios de dados do `arquitetura.md §6.4`:
   - pelo menos 40 hospedagens publicadas e pelo menos 60% das hospedagens com anúncio ativo no Booking ou no Airbnb;
   - pelo menos 80% das que estão no Booking com tempo a pé medido até o Largo das Forras;
   - pelo menos 90% dos atributos obrigatórios conhecidos;
   - pelo menos 95% dos links `ok`, nenhum com verificação vencida;
   - páginas `/perto-de/` para as 3 âncoras;
   - `pnpm qe ops:check tiradentes` sem alerta aberto.
9. [x] Rodar `pnpm qe publish tiradentes` (primeira publicação feita em 2026-12-23, versão 11, para o build de produção passar; os critérios acima seguem valendo para as próximas).

## 9. Testes antes de abrir

- [ ] Uma correção de curadoria aparece na ficha e nas listas afetadas em menos de 5 minutos (revalidação de ponta a ponta).
- [ ] Clique de saída (`/ir/`) registrado no banco e no PostHog com o mesmo `click_id`.
- [ ] `/ir/` com conexão fria e com o banco fora do ar (`arquitetura.md §5.10`).
- [ ] Lote com falha simulada (fonte vazia, queda de 30%) retido sem mudar o que está no ar.
- [ ] `publish:undo` e rollback da Vercel testados uma vez.
- [ ] Alertas de lote, portão e revalidação chegando no grupo; Healthchecks.io avisando com o worker parado.
- [ ] Core Web Vitals bons no p75 (LCP < 2,5 s, INP < 200 ms, CLS < 0,1) na ficha, na seleção e no catálogo.
- [ ] `robots.txt`, canonical e sitemaps com os domínios finais; combinações `?f=` com `noindex`.
- [ ] Recomendado: conferir no mapa algumas rotas de ladeira de Tiradentes, já que a classe aparece no site.

## 10. Abertura

- [x] Apagar a `SITE_PASSWORD` do escopo Production e refazer o deploy da produção (na Vercel, mudança de variável só vale num deploy novo). Feito em 2026-12-23: senha e `X-Robots-Tag: noindex` sumiram dos domínios finais; as combinações de filtro seguem com `noindex, follow` (ADR-0020).
- [ ] `sitemap.xml` respondendo nos dois domínios antes de enviar ao Search Console. Até 2026-12-23 dava 404 em todos os ambientes: o Next trata a pasta `app/[site]/sitemap.xml` como a convenção de metadados dele e a publica sem o site (`/-/sitemap.xml`). A rota virou `sitemap-index.xml`, e o proxy reescreve `/sitemap.xml` para ela.
- [ ] Search Console: propriedade de domínio para `qualestadia.com.br` e `ondeficaremtiradentes.com.br`, verificada por TXT na Cloudflare, com o `sitemap.xml` enviado.
- [ ] IndexNow: depois de promover, rodar a Action `indexnow.yml` uma vez à mão. Precisa mostrar as páginas enviadas dos dois domínios, sem o aviso de chave fora do ar.
- [ ] Primeiras 24 horas: conferir alertas, publicação diária das 06:30, `ota.verify` e preços do dia.

## 11. Depois do lançamento (não bloqueia)

- Alerta de erro do site (Sentry ou parecido). O worker já tem Telegram e Healthchecks.io; o site, não.
- Descrição por IA (frente D), quartos do Booking, propostas de conflito de valor, resumo diário no Telegram e `main.api.ts` (health e Bull Board).
- `purge:demo` não é necessário: a produção começa com o banco vazio e o `demo:load` recusa produção.
- Paraty e Gramado: importação, curadoria e seleções, cada cidade no próprio envio, seguindo o `arquitetura.md §6.4`.

## 12. Limpeza do Cadastur, do Overture e do site oficial (ADR-0045)

Roda uma vez por destino, **depois** de promover o commit que desliga as fontes: o worker antigo as importaria de novo.

1. [ ] Promover: `gh workflow run promote.yml`. Esperar o worker de produção subir com o commit novo e o `curation:sync` da produção terminar.
2. [ ] Preparar o terminal, na `main` atualizada, e guardar o estado de antes:
   ```bash
   set -a && source .env.production.local && set +a
   export QE_ENV=production R2_MEDIA_PUBLIC_URL=$PROD_R2_MEDIA_PUBLIC_URL
   DATABASE_URL=$PROD_READONLY_URL pnpm qe publish:list tiradentes
   DATABASE_URL=$PROD_WORKER_URL pnpm qe publish tiradentes --dry-run | tee antes.txt
   ```
   Se a prévia mostrar mudanças pendentes (curadoria nova, por exemplo), espere o worker publicar e repita, para comparar só o efeito da limpeza.
3. [ ] Prévia, com o usuário que só lê: `DATABASE_URL=$PROD_READONLY_URL pnpm qe sources:retire tiradentes --json previa.json`. Esperado em 2026-12-29, depois do `curation:sync` da promoção: 463 registros, 638 observações, 72 propostas, 260 rascunhos e 20 anúncios em revisão. Diferença pequena é normal (a coleta continua); fora disso, pare e confira.
4. [ ] Aplicar: `DATABASE_URL=$PROD_WORKER_URL pnpm qe sources:retire tiradentes --apply --json feito.json`.
5. [ ] Conferir: `DATABASE_URL=$PROD_WORKER_URL pnpm qe publish tiradentes --dry-run`. Precisa dar o mesmo número de publicadas e de redirects de `antes.txt`, `+0 −0` contra a versão no ar e nenhum slug trocado. Rodar o passo 4 de novo diz “nada a limpar”.
6. [ ] Se algo sair errado: `DATABASE_URL=$PROD_WORKER_URL pnpm qe sources:retire tiradentes --undo`.
7. [ ] Revisar os anúncios em revisão, sem pressa: `--release <slug,…>` para os que não são duplicata, `juntar` em `_juncoes.yaml` para os que são.

A cópia semanal da produção para o staging (seção 7) traz de volta os registros dessas fontes enquanto a produção não for limpa. Se acontecer, rode o mesmo comando no staging.

## 13. Abrir, retirar, pausar e ampliar uma cidade (ADR-0046)

Vale para toda cidade depois de Tiradentes. Enquanto não houver versão no ar, o worker coleta e não publica: o guia continua com “Hospedagens em breve”.

**A ordem importa.** O worker anterior a este ADR publica uma cidade nova sozinho, e o anterior a `descoberta: manual` busca sozinho todos os anúncios dela. Antes de cadastrar o destino no banco:

1. [ ] Promover pela Action (`promote.yml`).
2. [ ] No Railway, ambiente `production`: o deploy do worker com o commit promovido está ativo, o anterior saiu, e o log da subida mostra “agendado para …”. Os passos abaixo chamam isto de **worker conferido**.
3. [ ] Só então cadastrar o destino (`curation:sync` ou a primeira importação), preparar os dados e seguir para “Abrir”.

Prepare o terminal, na `main` promovida:

```bash
set -a && source .env.production.local && set +a
export QE_ENV=production DATABASE_URL=$PROD_WORKER_URL R2_MEDIA_PUBLIC_URL=$PROD_R2_MEDIA_PUBLIC_URL
export REVALIDATE_URL=https://qualestadia.com.br/api/revalidate REVALIDATE_SECRET=$PROD_REVALIDATE_SECRET
```

**Abrir**

1. [ ] `pnpm qe publish:list <destino>` não mostra nenhuma versão marcada `NO AR` (cidade nova: “nenhuma versão publicada”; cidade retirada: só as versões guardadas). Se houver, a cidade está aberta e o worker publica sozinho.
2. [ ] `pnpm qe publish <destino> --dry-run`: revisar publicadas, rascunhos por motivo e listas abaixo do mínimo. Numa cidade retirada, veja também quantas “já estiveram no ar e ficam de fora por falta de link válido”: elas só voltam com o link lido de novo. `pnpm qe verify <destino>` pula quem foi checado há menos de 6 dias; para reler todas na hora, `pnpm qe verify <destino> --all`, e repita a prévia.
3. [ ] `pnpm qe publish <destino>`. A partir daqui, a publicação automática vale para a cidade.
4. [ ] Abrir a home, uma lista, uma ficha e um botão de reserva. Se a revalidação falhar, o worker a reenvia; à mão, `pnpm qe publish:revalidate`.
5. [ ] Descrições por IA: a publicação pela CLI não as pede. O worker as escreve na rodada das 06:00 e publica; para não esperar, `OPENROUTER_API_KEY=… pnpm qe describe <destino>` e, depois, `pnpm qe publish <destino>`. O texto só aparece com `descricao.publicar: true`.

**Retirar do ar**

1. [ ] Worker conferido (o novo no ar e o anterior fora, como no começo desta seção). O anterior a este ADR publicaria a cidade de novo.
2. [ ] `pnpm qe publish:withdraw <destino>` só mostra a prévia: confira o ambiente, o banco e quantas hospedagens saem. Para valer, repita com `--confirm <destino>`. As hospedagens saem, o conteúdo fica e nada é apagado. O worker não publica de novo sozinho.
3. [ ] Conferir no site: “Hospedagens em breve” na home e 404 numa ficha. A primeira visita a cada página ainda pode mostrar a versão antiga, com botão de reserva que já responde 404: recarregue. Os redirects levam até um minuto para sair.
4. [ ] Para voltar, corrija os dados, releia os anúncios (`pnpm qe verify <destino> --all`) e repita os passos de “Abrir”.

Problema só na última versão, com uma anterior boa: use `pnpm qe publish:undo <destino>`, que mantém as hospedagens no ar.

**Pausar a coleta**

1. [ ] PR com `coleta: desligada` no `data/destinos/<destino>/destino.yaml`, merge e promoção.
2. [ ] Worker conferido (o novo no ar e o anterior fora, como no começo desta seção), e o log da subida lista a cidade em “desligado”. Antes disso, a pausa não vale: coleta que já estava rodando no worker anterior pode terminar. As que esperavam na fila terminam sem ler nada.
3. [ ] Pausa longa com a cidade no ar: 14 dias depois da última leitura, cada hospedagem perde o botão de reserva e sai das listas e do sitemap, até o catálogo ficar vazio. Os alertas de link avisam antes.
4. [ ] Para religar, apague a linha por PR e promova.

**Trazer mais hospedagens (cidade com `descoberta: manual`)**

É o caso de São Miguel dos Milagres. O worker cuida de quem já entrou e nunca busca anúncio novo; o resto só entra por aqui. Rode no computador de quem opera, com o Chrome instalado e o terminal preparado acima, sem outra coleta em andamento nele.

1. [ ] Worker conferido, e o log da subida mostra “descoberta de <destino>” em “desligado”.
2. [ ] Prévia, uma fonte por vez. Lê as páginas de verdade, com pausa entre elas, e não grava no banco:
   ```bash
   pnpm qe import booking_coleta <destino> --dry-run
   pnpm qe import airbnb_coleta <destino> --dry-run
   ```
   Confira `properties_created` (quantas entram) e guarde o caminho do arquivo do lote, que aparece na tela. Se parar no meio, rode de novo: as páginas já lidas ficam em `.cache/sources/<destino>/`. O lote do Booking inclui o que já está nesse cache.
3. [ ] Gravar os lotes conferidos, no mesmo dia, sem ler as páginas de novo:
   ```bash
   pnpm qe import booking_coleta <destino> --from <arquivo do lote do Booking>
   pnpm qe import airbnb_coleta <destino> --from <arquivo do lote do Airbnb>
   ```
   Lote retido não muda nada: confira o motivo e rode `pnpm qe import:promote <run>`. Enquanto ele for o último da fonte, o alerta “Lote retido” fica aberto.
4. [ ] **O que vai ao ar:** a importação não publica nada na hora. As novas entram em rascunho. Com a cidade aberta, o worker busca as fotos (às 05:00 ou na próxima subida) e publica sozinho, sem outra confirmação, **todas** as que passarem no portão. Cidade sem versão no ar continua esperando a primeira publicação manual. Para ver o que entraria, `pnpm qe publish <destino> --dry-run`; para não esperar a rotina, `pnpm qe publish <destino>`.
5. [ ] No dia seguinte, conferir quantas entraram (`pnpm qe publish:list <destino>`) e os alertas. Com centenas de hospedagens novas, a rodada de fotos pode passar de 3 h e abrir o alerta de fila parada do Booking. Se algo sair errado, `pnpm qe publish:undo <destino>` volta à versão anterior e segura a publicação automática até um `pnpm qe publish <destino> --force`.

Para trazer só uma parte, `--detail-limit <n>` lê no máximo n páginas novas por fonte. Se sobrarem páginas, o lote fica retido, por estar incompleto, e entra com `import:promote`. No Airbnb, os anúncios sem página lida também viram rascunho; eles não vão ao ar, mas o worker abre a página deles para buscar fotos.

Para voltar à busca semanal, apague a linha `descoberta: manual` por PR e promova: o worker busca, na subida, tudo o que falta e publica o que passar no portão.
