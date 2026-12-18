# ADR-0020 — Padrão de URLs e indexação de filtros

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
URLs são caras de mudar, e filtros combináveis geram páginas sem fim.

## Decisão
`/hospedagens`, `/hospedagens/<faceta>`, `/regioes/…`, `/perto-de/…`, `/hospedagem/…`, `/selecoes/…`, `/guia/…`, `/ir/…`. Indexáveis: facetas únicas marcadas como landing com resultados suficientes e seleções editoriais. Combinações em query string com `noindex,follow` e canonical para a faceta ou o catálogo, sem bloqueio no robots. Troca de slug gera 301 automático.

## Alternativas consideradas
Indexar combinações.

## Consequências
Combinações com demanda viram seleções editoriais.

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
