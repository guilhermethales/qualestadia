# ADR-0026 — Dados fictícios em JSON atrás do CatalogReader

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Criar páginas antes de existirem dados reais, sem reescrever as páginas depois.

## Decisão
Interface `CatalogReader` com `JsonCatalogReader` (`data/demo/<slug>.json`, no formato publicado e validado por zod) e `DbCatalogReader`, escolhidos por `CATALOG_SOURCE`. Critérios declarativos avaliados em memória ou em SQL, com suíte de equivalência ao ligar o banco. Pontos reais, as 7 pousadas do protótipo, casos-limite e gerador opcional. `is_demo`, faixa "Dados fictícios", só em local e staging; o build de produção falha com JSON ou demo.

## Alternativas consideradas
Fonte `demo` no pipeline (mais lenta de montar); SQL direto; mocks soltos.

## Consequências
Duas implementações de critérios, mantidas iguais pelos testes.

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
