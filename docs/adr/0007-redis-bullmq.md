# ADR-0007 — Fila em Redis com BullMQ

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
A equipe conhece Redis e BullMQ. O volume é pequeno.

## Decisão
BullMQ para filas e agendamentos (job schedulers). Como a fila fica fora da transação do banco: jobs idempotentes e um `sweeper.reconcile` a cada 15 min que reenfileira trabalho pendente a partir do banco.

- **Idempotência no Postgres, não no Redis.** Chaves únicas no banco (`import_run` por fonte, destino e revisão; observação por revisão; medição por coordenadas usadas) garantem que repetir um job não muda nada. O `jobId` determinístico só evita execução simultânea, porque o BullMQ esquece o id quando o job é limpo. Separador `__`: o BullMQ não aceita `:` em id customizado.
- **Redis sem descarte:** `maxmemory-policy noeviction` e AOF. O worker confere na subida e não sobe se estiver errado.
- **Perda do Redis não perde trabalho:** agendamentos recriados na subida; pendências reenfileiradas pelo `sweeper.reconcile` a partir do banco.
- **Uma fila por fonte coletada, com concorrência global 1.** Tudo que abre páginas de uma fonte (descoberta, `ota.verify`, fotos) passa pela fila dela, então a pausa entre páginas vale para todo o tráfego da fonte. Concorrência global 1 (`setGlobalConcurrency`) em toda fila: no deploy, o contêiner novo sobe antes de o antigo sair, e os dois não rodam dois jobs da mesma fila.
- **Recuperação pela idade, não pela subida.** O worker sobe de novo a cada merge. Na subida, ele enfileira uma rodada de cada job, mas cada job decide pelo banco se há o que fazer: descoberta só com 6 dias ou mais desde a última, lista completa só com revisão nova, links e fotos só os vencidos. Job caro não se repete a cada deploy.

## Alternativas consideradas
pg-boss (fila no Postgres); RabbitMQ.

## Consequências
Mais um serviço gerenciado (Redis no Railway), com configuração de memória e persistência obrigatória.

## Revisitar quando
RabbitMQ: consumidores em vários serviços ou linguagens, fan-out para parceiros, ou throughput alto.

Ver também: [arquitetura.md](../arquitetura.md).
