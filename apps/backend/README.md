# apps/backend (F1)

NestJS com dois entrypoints no mesmo código: `main.api.ts` (escritas, curadoria, webhooks) e `main.worker.ts` (BullMQ: importação, medições ORS, publicação).
Deploy no Railway, com Postgres + PostGIS e Redis. Ver `docs/arquitetura.md` §1 e ADRs 0002–0005.

Ainda não existe: a F0 roda só com o catálogo JSON (`CATALOG_SOURCE=json`).
