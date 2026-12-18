# ADR-0025 — CI por tipo de PR, CODEOWNERS e ambientes

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Páginas, curadoria e código pedem verificações diferentes.

## Decisão
CODEOWNERS: `content/`, `data/`, `sites/` → Gabriel; `apps/`, `packages/` → Guilherme. Checks separados para código, página, curadoria e destino (arquitetura §5.10), com acesso read-only ao staging. Railway staging e produção; preview da Vercel apontando para o staging; migrações antes de o worker subir. `AGENTS.md` por pasta, templates e exemplos de referência.

## Alternativas consideradas
—

## Consequências
—

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
