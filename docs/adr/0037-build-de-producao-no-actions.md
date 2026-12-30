# ADR-0037 — Build de produção no GitHub Actions e prévias só quando o site muda

- **Status:** Aceita; abertura das fichas depois do deploy removida pelo [ADR-0053](0053-deploy-sem-abrir-fichas.md)
- **Data:** 2026-12-28
- **Substitui em parte:** [ADR-0025](0025-ci-codeowners-ambientes.md) (quem constrói o site de produção)

## Contexto
No ADR-0025, a Vercel construía o site de produção a partir da branch `production`. No plano Hobby, ela roda um build por vez, numa máquina de 2 núcleos e 8 GB. Em 2026-12-28, do merge do PR #34 até o resultado do deploy de produção passaram 21 min: 4 min de CI da `main`, 7 min do build de produção na fila (atrás do build do staging do mesmo commit, que por sua vez esperou a prévia de outro PR) e 9,5 min de build. Toda prévia de PR, mesmo de documentação ou curadoria, ocupava a fila por 5 a 8 min. A promoção também esperava a CI da `main` rodar de novo sobre os mesmos arquivos que a CI do PR já tinha conferido.

## Decisão
- **Build de produção na Action de promoção.** A `promote.yml` confere o commit, faz o build com as variáveis do ambiente Production da Vercel (`vercel pull` e `vercel build --prod`), avança a `production` só se o build passar e sobe o build pronto num arquivo compactado (`vercel deploy --prebuilt --archive=tgz --prod`). Enviado arquivo por arquivo, o primeiro deploy passou do limite de 5.000 envios por dia do plano Hobby. O runner do GitHub, num repositório público, tem 4 núcleos e 16 GB, e não entra na fila da Vercel. A Vercel deixa de construir a branch `production` (`apps/web/vercel.json › git.deploymentEnabled`). Promover de novo um commit que já está na `production` refaz o build e publica, para o caso de o deploy anterior ter falhado.
- **Fichas abertas depois do deploy.** As fichas saem no primeiro acesso e cada deploy começa com o cache vazio; o último passo da promoção abre cada uma uma vez pelo sitemap (`pnpm qe warm`), para o primeiro visitante, ou o Google, não esperar a geração (de 2 a 6 s). Não falha a promoção.
- **CI do PR vale para o merge com a mesma árvore.** Se a CI do commit na `main` ainda não terminou, a promoção aceita a CI verde do PR que gerou o merge, desde que os arquivos sejam exatamente os mesmos (merge de PR em dia com a `main`).
- **Prévia só quando o site muda** (Ignored Build Step, `apps/web/scripts/ignore-build.sh`): a Vercel pula a prévia quando nada do que entra no site mudou desde o último deploy da branch (na primeira prévia, desde a ponta da `main`). O que entra: `apps/web`, os pacotes de que ele depende, `content/`, `data/` (menos `data/curadoria/`), `sites/` e a configuração do workspace. Na dúvida, constrói.
- **Cache remoto do Turborepo na CI**, o da Vercel (`TURBO_TOKEN`, `TURBO_TEAM`): checagem de tipos, testes e build de pacote que não mudou saem do cache.

Secrets e variáveis do GitHub: `VERCEL_TOKEN` (secret; build, deploy e cache do Turborepo), `PROD_WEB_DATABASE_URL` (secret, `qe_web`: o build lê a versão publicada, e o `vercel pull` não traz variáveis sensíveis), `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` e `TURBO_TEAM` (variáveis).

O que não muda: a `production` só avança por fast-forward até um commit da `main`; o worker do Railway e o `curation:sync` da produção acompanham o push dela; a promoção continua manual.

## Alternativas consideradas
- **Plano Pro da Vercel** (builds em paralelo e máquinas maiores): resolve a fila sem mudar o fluxo, com custo mensal. Fica como alternativa se o build no Actions der trabalho.
- **Promover o deploy da prévia:** não serve, porque o Next grava as variáveis no build e a prévia usa o staging.
- **Promoção automática depois da CI e do staging:** tiraria a espera de quem promove, mas a conferência no staging é de propósito. Fica para outra decisão.

## Consequências
- O build de produção sai da fila e de uma máquina com o dobro de núcleos e memória; a promoção passa a levar o tempo do build no Actions.
- Um `VERCEL_TOKEN` com acesso ao projeto fica nos secrets do GitHub. Workflows de PR de fork não recebem secrets.
- Build de produção que falha não avança a `production`: o worker e o site ficam no mesmo commit.
- O log do build de produção fica no GitHub Actions; na Vercel, só o deploy.

## Revisitar quando
- O build no Actions passar de 10 min ou de 16 GB.
- O projeto for para o plano Pro.

Ver também: [ADR-0025](0025-ci-codeowners-ambientes.md), `.github/workflows/promote.yml`, [arquitetura.md](../arquitetura.md) §5.10.
