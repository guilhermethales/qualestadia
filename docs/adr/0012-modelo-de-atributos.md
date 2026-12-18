# ADR-0012 — Modelo de atributos em três camadas

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Atributos compartilhados entre destinos, com filtros diferentes por cidade.

## Decisão
Colunas para o núcleo; `attribute_definition` + `destination_attribute` + `attribute_value` tipado com quatro estados (`yes`, `no`, `unknown`, `not_applicable`) e `claim_id`; JSONB só para dados brutos e extras sem filtro. Serviços em `service_offering` (fornecedor ≠ fonte).

## Alternativas consideradas
Atributos como colunas; só JSONB.

## Consequências
Abrir uma cidade é configuração; código muda só para novos tipos de valor, filtro ou regra.

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
