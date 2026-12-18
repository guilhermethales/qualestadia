# ADR-0021 — ISR com revalidação por tags

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Correções e dados novos precisam chegar rápido às páginas afetadas, sem rebuild.

## Decisão
ISR com tags (`property`, `collection`, `poi`, `facet`, `destination`) e teto de 24 h. O worker revalida só as listas cuja composição ou ordem mudou (avaliação antes e depois). Filtros combinados dinâmicos com cache de 5 min na CDN. `/ir/` sem cache.

## Alternativas consideradas
SSR em tudo; rebuild por mudança.

## Consequências
Revalidação registrada em `job_event` e reenfileirada se falhar.

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
