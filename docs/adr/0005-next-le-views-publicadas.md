# ADR-0005 — O Next lê as views publicadas; o Nest escreve

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
O site é majoritariamente leitura e servido de cache. Uma API intermediária acrescentaria contrato e salto de rede sem um segundo cliente.

## Decisão
O Next consulta as views `pub.*` via `packages/catalog` (Drizzle), com usuário read-only e PgBouncer. A única escrita do web é `outbound_click`. Todas as demais escritas passam pelo backend. As funções do Next rodam na mesma região do Railway.

## Alternativas consideradas
Next → API NestJS em todas as páginas (BFF).

## Consequências
Lógica de leitura num pacote compartilhado; site no ar mesmo com o backend fora.

## Revisitar quando
Segundo cliente (app, parceiro) ou cotação ao vivo por data: aí o Nest expõe uma API reutilizando `packages/catalog`.

Ver também: [arquitetura.md](../arquitetura.md).
