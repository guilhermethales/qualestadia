# ADR-0008 — Postgres + PostGIS no Railway, com Drizzle

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
O modelo depende de SQL espacial, índices parciais e views.

## Decisão
Postgres com PostGIS no Railway (staging e produção) e PgBouncer. Drizzle com migrações SQL versionadas, revisadas em PR. Consultas espaciais em SQL explícito.

## Alternativas consideradas
TypeORM (experiência da equipe), Prisma, Kysely; Neon ou Supabase.

## Consequências
Um único pacote `packages/db` serve Next e Nest.

## Revisitar quando
Se branches de banco por PR forem necessárias: Neon.

Ver também: [arquitetura.md](../arquitetura.md).
