# ADR-0015 — Precedência por grupo de campo; a IA só sugere

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Várias fontes podem discordar sobre o mesmo campo.

## Decisão
Ordem por grupo de campo em `packages/sources/precedence.ts`, fácil de mudar. Fonte de nível maior substitui e registra. Mesmo nível em desacordo, ou fonte automática contradizendo uma curadoria recente, gera proposta e mantém o valor publicado. Extração por IA fica em `suggested` e nunca publica sozinha. Fontes de coleta de OTAs publicam direto quartos e comodidades (ADR-0017); os demais campos dessas fontes ficam em `suggested`.

## Alternativas consideradas
Ordem global única; toda fonte automática só sugerir (exigia confirmação humana para cada comodidade).

## Consequências
Revisão humana para tudo o que vier de IA. Comodidades de OTA aparecem no site sem confirmação humana, com o anúncio como evidência; curadoria e proprietário continuam acima na precedência.

## Revisitar quando
Novas fontes entram editando a configuração e o adaptador.

Ver também: [arquitetura.md](../arquitetura.md).
