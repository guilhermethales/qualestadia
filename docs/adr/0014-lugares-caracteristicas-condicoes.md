# ADR-0014 — Lugares: características, sazonalidade e observações

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Praias e embarques têm características estáveis e condições que variam por data.

## Decisão
Características em `attribute_value` com escopo de lugar; `place_seasonality` (mês → valor típico, exibido com "costuma"); `place_observation` com `observed_at` e `valid_until`, exibida só dentro da validade e sempre com a data. Regras de elegibilidade por destino.

## Alternativas consideradas
Atributo fixo para condições variáveis.

## Consequências
Tiradentes usa só características; Milagres e Paraty usam as três camadas.

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
