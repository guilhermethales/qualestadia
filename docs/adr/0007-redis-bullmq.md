# ADR-0007 — Fila em Redis com BullMQ

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
A equipe conhece Redis e BullMQ. O volume é pequeno.

## Decisão
BullMQ para filas e agendamentos (job schedulers). Como a fila fica fora da transação do banco: `jobId` determinístico, jobs idempotentes e um `sweeper.reconcile` a cada 15 min que reenfileira trabalho pendente a partir do banco.

## Alternativas consideradas
pg-boss (fila no Postgres); RabbitMQ.

## Consequências
Mais um serviço gerenciado (Redis no Railway).

## Revisitar quando
RabbitMQ: consumidores em vários serviços ou linguagens, fan-out para parceiros, ou throughput alto.

Ver também: [arquitetura.md](../arquitetura.md).
