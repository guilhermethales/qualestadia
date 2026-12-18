# ADR-0024 — Observabilidade sem painel próprio

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Duas pessoas precisam saber quando importação, publicação ou revalidação falham.

## Decisão
Sentry (web e backend), Bull Board, tabelas `import_run`/`job_event`, views `ops_*` (cobertura, frescor, matching, falhas, portões), resumo diário e alertas imediatos no Slack. Metabase só se necessário.

## Alternativas consideradas
Grafana ou Metabase desde o início.

## Consequências
—

## Revisitar quando
O resumo no Slack não bastar.

Ver também: [arquitetura.md](../arquitetura.md).
