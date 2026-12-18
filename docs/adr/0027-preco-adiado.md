# ADR-0027 — Preço: decisão adiada

- **Status:** Adiada
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Não há API de preço acessível (Booking Demand API e Expedia Rapid exigem aprovação). O produto quer preço.

## Decisão
Nada de preço no MVP. O schema reserva `price_quote` e `availability_snapshot` (capacidades separadas). A proposta (faixa observada datada, validade de 60 dias, etiqueta a partir do dia 45, ocultar se faltar um corte, sem `Offer` no schema.org) está documentada na arquitetura §4.8 e aguarda decisão.

## Alternativas consideradas
—

## Consequências
—

## Revisitar quando
Decisão do Guilherme ou aprovação de uma API de preço.

Ver também: [arquitetura.md](../arquitetura.md).
