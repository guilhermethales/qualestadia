# ADR-0023 — Analytics no PostHog

- **Status:** Aceita — forma de envio detalhada e substituída em parte pelo [ADR-0042](0042-posthog-em-producao.md); saída válida redefinida pelo [ADR-0043](0043-saida-exige-id-do-visitante.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
A equipe já usa PostHog.

## Decisão
Um projeto para todos os sites. Propriedades `site`, `destination`, `page_type`, `page_slug`. Eventos `destination_searched`, `portal_to_guide`, `filter_applied`, `collection_viewed`, `property_viewed`, `outbound_click` e `broken_link_reported`. Modo sem cookies até o consentimento. Search Console por domínio.

Métrica central: **saídas humanas válidas por 100 visitas** (sem robô, sem fictício, link válido, o mesmo visitante no mesmo link conta uma vez a cada 30 min). Definição e view em `arquitetura.md §5.5`.

## Alternativas consideradas
GA4.

## Consequências
—

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
