# ADR-0019 — Três portões de publicação

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Uma falha de coleta não pode sobrescrever dado válido nem publicar um lote incompleto.

## Decisão
Portão por hospedagem (mínimo configurável por destino), por lote (término completo, queda menor que 10%, sem esvaziamento em massa) e por lista (mínimo de resultados → `noindex` e alerta). Resposta vazia não gera claim; remoção só com evidência.

A coordenada conta como verificada quando a curadoria confirma ou quando duas fontes independentes concordam a até 50 m (`corroborated`, arquitetura §4.7). Discordância vira proposta.

## Alternativas consideradas
Publicação direta.

## Consequências
Lotes retidos geram alertas.

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
