# ADR-0025 — CI por tipo de PR, CODEOWNERS e ambientes

- **Status:** Aceita; regra de coleta por ambiente substituída em parte pelo [ADR-0036](0036-descricao-por-ia.md); build do site de produção substituído pelo [ADR-0037](0037-build-de-producao-no-actions.md); coleta também se desliga por cidade ([ADR-0046](0046-primeira-publicacao-manual.md)); teste de restauração do backup substituído pelo [ADR-0050](0050-backup-diario-do-banco.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Páginas, curadoria e código pedem verificações diferentes.

## Decisão
CODEOWNERS: `content/`, `data/`, `sites/` → Gabriel; `apps/`, `packages/` → Guilherme. Checks separados para código, página, curadoria e destino (arquitetura §5.10), com acesso read-only ao staging. Railway staging e produção; preview da Vercel apontando para o staging; migrações antes de o worker subir, com o usuário `qe_migrate` (ADR-0005).

Ambiente explícito: na Vercel, `QE_ENV` é obrigatório; valor inválido ou produção sem `CATALOG_SOURCE=db` derrubam o build (`resolveQeEnv`).

Vercel enquanto não há produção: um projeto só (`qualestadia`, conta pessoal, plano Hobby), ligado à `main`. O deploy de produção da Vercel (cada merge na `main`, em `qualestadia.vercel.app`) e os de cada PR rodam com `QE_ENV=staging` e o banco do staging: senha própria do site (`SITE_PASSWORD`), `noindex` e sem o login da Vercel. Por isso o build aceita `QE_ENV=staging` num deploy de produção da Vercel. O que segue valendo: o deploy de produção da Vercel conta como produção para o catálogo (`isProductionEnv`), então dados fictícios e `CATALOG_SOURCE=json` continuam recusados nele.

**Com a produção** (decidido em 2026-12-23; passo a passo em `docs/runbooks/producao.md`):

- **Vercel:** continua um projeto só, no plano Hobby. A produção é o ambiente Production, ligado à branch `production`, com `QE_ENV=production`, o banco da produção e os domínios finais. O staging é o ambiente Preview: a `main`, com os domínios `*.staging.qualestadia.com.br` presos a ela, e os PRs, todos com `QE_ENV=staging`, o banco do staging, `SITE_PASSWORD` e sem o login da Vercel. Até a abertura, a produção também tem `SITE_PASSWORD` (senha e `noindex` em tudo, já nos domínios finais), para os dados e os testes rodarem nela antes de o site abrir; na abertura, a variável sai.
- **Branches:** a `main` é o tronco e o staging; os PRs entram nela. A `production` só avança por fast-forward até um commit da `main` que já passou pelo staging, por uma Action manual de promoção, e é protegida contra push direto. Correção urgente entra pela `main` e é promovida como qualquer outra. A Vercel refaz o build por ambiente (o Next grava as variáveis no build), então a garantia é o mesmo commit, não o mesmo build. A promoção é a Action `promote.yml` (manual): confere que o commit está na `main`, que a CI dele passou e que é fast-forward, e empurra com o `CURATION_BOT_TOKEN`, para o push disparar o sync da produção. A proteção da branch é um ruleset do GitHub (sem atualização direta, sem apagar, sem force push; bypass só do dono).
- **Railway:** ambientes `staging` (worker na `main`) e `production` (worker na `production`), cada um com Postgres, Redis e credenciais próprios. Produção em us-east4, com as funções da Vercel em `iad1`, a região dos EUA mais perto do Brasil (o Railway não tem região na América do Sul). A região das funções vale para o projeto inteiro, então o staging, com o banco em us-west2, fica um pouco mais lento.
- **Coleta só na produção:** Booking, Airbnb, Cadastur, Overture, fotos e medições rodam só no worker da produção, para não dobrar o acesso às fontes. No staging, `QE_COLLECT=off` no worker. O staging recebe uma cópia do banco da produção toda semana, e cada cópia é o teste de restauração de backup.
- **Curadoria:** o `curation:sync` roda no staging depois do merge na `main` e na produção a cada promoção. O robô de PR de junções lê as propostas da produção; as decisões usam fonte e id na fonte, então valem nos dois bancos. A CI de páginas valida contra a versão publicada da produção.

Com banco, a CI valida MDX e critérios contra a **versão publicada** do ambiente-alvo (até a produção, o staging; depois, a produção; leitura com `qe_readonly`): `CATALOG_SOURCE=db pnpm validate` lê regiões, lugares e hospedagens da versão no ar de `DATABASE_URL`, não dos JSON fictícios. Os testes de equivalência e de integração usam um banco de teste próprio, com os dados fictícios; dados fictícios nunca entram no staging nem na produção reais.

Antes do lançamento: restauração de backup testada em staging (a primeira cópia semanal da produção). `AGENTS.md` por pasta, templates e exemplos de referência.

## Alternativas consideradas
—

## Consequências
CI de páginas depende do staging estar no ar; falha do staging bloqueia merge de MDX (aceito).

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
