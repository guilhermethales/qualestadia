# packages/db: schema, migrações e resolução

- **Schema** em `src/schema/` (Drizzle, Postgres + PostGIS). As tabelas `pub.*` são a versão publicada, a única que o web lê.
- **Migração nova:** mude o schema e rode `pnpm --filter @qe/db db:generate`. A CI falha se schema e migrações divergirem.
- **Migração que já está na `main` não muda** (nem `migrations/meta/`): crie outra. O worker aplica as migrações antes de subir, no staging e na produção.
- **Número de migração repetido ao trazer a `main`:** use a skill `integrar-main`.
- **Papéis do banco** (ADR-0005): `qe_web` lê `pub.*`, `qe_worker` escreve e publica, `qe_migrate` altera o schema, `qe_readonly` diagnostica. Tabela nova herda as permissões (padrões da migração `0002`); o `qe_web` só enxerga `pub`, então leitura ou escrita dele fora daí pede `GRANT` na migração.
- **Testes** em banco efêmero (PGlite), sem Docker, rodando as migrações como `qe_migrate`.

## Regra nova de resolução

Quando o resultado muda sem que as fontes mudem (ex.: o tipo pelo nome, ADR-0032), suba `RESOLVER_REVISION` em `src/resolve.ts`. O `sweeper.reconcile` reprocessa em até 15 min depois do deploy, com ou sem coleta, e pede a publicação. Para ver antes: `DATABASE_URL=… pnpm qe resolve <destino> --dry-run`.

## Banco local

```bash
pnpm --filter @qe/db db:up       # Postgres + PostGIS em Docker, porta 5433
export DATABASE_URL=postgres://qe:qe@localhost:5433/qe
pnpm --filter @qe/db db:migrate
pnpm qe demo:load                # catálogo fictício de todos os destinos; recusa staging e produção
CATALOG_SOURCE=db pnpm dev
```

Guia sem versão publicada no banco abre só com o conteúdo.
