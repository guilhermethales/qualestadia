# ADR-0025 — CI por tipo de PR, CODEOWNERS e ambientes

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Páginas, curadoria e código pedem verificações diferentes.

## Decisão
CODEOWNERS: `content/`, `data/`, `sites/` → Gabriel; `apps/`, `packages/` → Guilherme. Checks separados para código, página, curadoria e destino (arquitetura §5.10), com acesso read-only ao staging. Railway staging e produção; preview da Vercel apontando para o staging; migrações antes de o worker subir, com o usuário `qe_migrate` (ADR-0005).

Ambiente explícito: na Vercel, `QE_ENV` é obrigatório; valor inválido ou produção sem `CATALOG_SOURCE=db` derrubam o build (`resolveQeEnv`).

Vercel enquanto não há produção: um projeto só (`qualestadia`, conta pessoal, plano Hobby), ligado à `main`. O deploy de produção da Vercel (cada merge na `main`, em `qualestadia.vercel.app`) e os de cada PR rodam com `QE_ENV=staging` e o banco do staging: senha própria do site (`SITE_PASSWORD`), `noindex` e sem o login da Vercel. Por isso o build aceita `QE_ENV=staging` num deploy de produção da Vercel. O que segue valendo: o deploy de produção da Vercel conta como produção para o catálogo (`isProductionEnv`), então dados fictícios e `CATALOG_SOURCE=json` continuam recusados nele. No lançamento, as variáveis de produção do projeto passam a apontar para a produção (`QE_ENV=production`, banco e domínios), e o staging precisa de outro lugar (ambiente próprio no plano Pro ou outro projeto), decidido nesse momento.

Com banco, a CI valida MDX e critérios contra a **versão publicada** do ambiente-alvo (staging, leitura com `qe_readonly`): `CATALOG_SOURCE=db pnpm validate` lê regiões, lugares e hospedagens da versão no ar de `DATABASE_URL`, não dos JSON fictícios. Os testes de equivalência e de integração usam um banco de teste próprio, com os dados fictícios; dados fictícios nunca entram no staging nem na produção reais.

Antes do lançamento: restauração de backup testada em staging. `AGENTS.md` por pasta, templates e exemplos de referência.

## Alternativas consideradas
—

## Consequências
CI de páginas depende do staging estar no ar; falha do staging bloqueia merge de MDX (aceito).

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
