# ADR-0015 — Precedência por grupo de campo; a IA só sugere

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Várias fontes podem discordar sobre o mesmo campo.

## Decisão
Ordem por grupo de campo em `packages/sources/precedence.ts`, fácil de mudar. Fonte de nível maior substitui e registra. Mesmo nível em desacordo, ou fonte automática contradizendo uma curadoria recente, gera proposta e mantém o valor publicado. Extração por IA e fontes de coleta ficam em `suggested` e nunca publicam sozinhas.

## Alternativas consideradas
Ordem global única.

## Consequências
Revisão humana para tudo o que vier de IA.

## Revisitar quando
Novas fontes entram editando a configuração e o adaptador.

Ver também: [arquitetura.md](../arquitetura.md).
