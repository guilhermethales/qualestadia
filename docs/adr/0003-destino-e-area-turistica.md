# ADR-0003 — Destino é área turística com regiões internas

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Destinos turísticos nem sempre coincidem com municípios (Rota dos Milagres, Gramado + Canela).

## Decisão
`destination` tem polígono e slug comerciais e lista seus municípios (IBGE). Slugs: `tiradentes`, `sao-miguel-dos-milagres` (Porto de Pedras e Passo de Camaragibe como regiões), `gramado` (Canela como região até merecer guia próprio) e `paraty`.

## Alternativas consideradas
Destino = município.

## Consequências
Importação do Cadastur por lista de municípios; regiões por polígono.

## Revisitar quando
Canela atingir volume e demanda para um guia próprio.

Ver também: [arquitetura.md](../arquitetura.md).
