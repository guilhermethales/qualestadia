# ADR-0006 — Backend de escrita em NestJS com duas entradas

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Importação, rotas, mídia e sync são jobs longos e não cabem no deploy do site.

## Decisão
`apps/backend` com `main.api.ts` (`/internal/*`, health, Bull Board) e `main.worker.ts` (consumidores e agendadores BullMQ). Mesma imagem, dois serviços no Railway.

## Alternativas consideradas
Trigger.dev/Inngest; Vercel Workflows/Queues; Node puro + BullMQ; Temporal.

## Consequências
A equipe opera fila e worker; o histórico das execuções fica em tabelas próprias.

## Revisitar quando
Se operar fila e worker virar um fardo, a migração recomendada é para Trigger.dev.

Ver também: [arquitetura.md](../arquitetura.md).
