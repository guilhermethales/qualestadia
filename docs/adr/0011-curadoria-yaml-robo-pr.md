# ADR-0011 — Fatos curados em YAML e robô de PR

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Não adicionar sistemas novos no MVP; manter revisão e histórico.

## Decisão
Fatos curados e dados de proprietários em `data/curadoria/<destino>/<hospedagem>.yaml`, com evidência por fato. O pipeline gera propostas e um robô abre ou atualiza um PR de curadoria por destino. Depois do merge, a Action chama `/internal/curation/sync {sha}`; até o backend existir, roda `pnpm qe curation:sync <sha>`, que usa a mesma função (`@qe/curation`). Mudanças sem conflito e de baixo risco seguem automáticas.

## Alternativas consideradas
Directus como painel; admin próprio; Google Sheets.

## Consequências
O dado vive no repo e no banco, sincronizado por SHA. Proprietários não enviam dados diretamente.

## Revisitar quando
Ver arquitetura §5.12 (painel na fase 2).

Ver também: [arquitetura.md](../arquitetura.md).
