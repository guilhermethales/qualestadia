# ADR-0022 — Clique de saída registrado no servidor

- **Status:** Aceita — WhatsApp removido pelo [ADR-0028](0028-saida-so-booking-e-airbnb.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
O clique é a métrica central e a base da atribuição futura.

## Decisão
Todo CTA passa por `/ir/{link}`, tanto na ficha quanto nos cartões das listas (com `page_type` e `position`). O clique é gravado em `outbound_click` (com `click_id`) e no PostHog pelo servidor, com o `click_id` como id do evento, e o visitante recebe um 302. UTM quando o link permite (site oficial, quando habilitado). Com afiliado, o `click_id` vai como label ou sub-id. Quando o visitante escolhe datas e adultos na ficha, o link leva `ci`, `co` e `a`, e o 302 abre o anúncio com essa busca (Booking: `checkin`, `checkout`, `group_adults`; Airbnb: `check_in`, `check_out`, `adults`). Sem escolha, ou com data inválida ou passada, o link segue sem datas. A escolha fica no navegador (`sessionStorage` e `?entrada=&saida=&adultos=` na ficha), e a página não diz nada sobre disponibilidade (ADR-0027).

## Alternativas consideradas
Só eventos no cliente.

## Consequências
O banco é a fonte dos relatórios para as pousadas.

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
