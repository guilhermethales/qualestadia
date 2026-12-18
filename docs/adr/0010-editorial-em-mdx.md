# ADR-0010 — Conteúdo editorial em MDX no repositório

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
O Gabriel publica páginas com IA e revisão em PR.

## Decisão
MDX em `content/<slug>/`. Seleções declaram critérios, não listas. Hospedagens são citadas só via `<Hospedagem slug>`. Preview da Vercel e CI de conteúdo.

## Alternativas consideradas
CMS headless (Sanity, Payload); Directus.

## Consequências
Cada edição é um deploy; quem edita precisa usar git.

## Revisitar quando
Editor sem git com frequência semanal.

Ver também: [arquitetura.md](../arquitetura.md).
