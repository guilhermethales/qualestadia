# ADR-0035 — Google Analytics 4, só com consentimento

- **Status:** Aceita
- **Data:** 2026-12-28

## Contexto
O ADR-0023 escolheu o PostHog e deixou o GA4 de fora. O Gabriel (produto) pediu o GA4 nos sites de produção. A tag do Google grava cookies (`_ga`) assim que carrega, e a regra do projeto é não usar cookies até o visitante consentir (LGPD).

## Decisão
- **GA4 ao lado do PostHog.** O ADR-0023 continua valendo para os eventos do produto; muda só a recusa do GA4.
- **Uma tag por domínio**, em `sites/index.ts › googleTagId`. Site sem ID não tem tag nem aviso.
- **Nada do Google carrega antes do aceite.** Quem recusa não envia nada. O aceite vale só para medição: os sinais de publicidade ficam negados.
- **Recusar é tão fácil quanto aceitar**: botões iguais, lado a lado. A escolha fica no `localStorage` de cada domínio (`qe_consent`) e pode ser mudada em “Preferências de cookies”, no rodapé. Ao retirar o aceite, os cookies `_ga` são apagados.
- **Só em produção.** No staging o aviso aparece, para conferência, mas a tag não carrega.
- O aviso não vai no HTML do servidor: robôs de busca e IAs leem a página sem ele.

## Alternativas consideradas
- **Tag direto no `<head>`, sem aviso:** grava cookies sem consentimento.
- **Carregar a tag com o consentimento negado (Consent Mode avançado):** envia dados ao Google mesmo de quem recusou, e a modelagem que compensa isso exige mais tráfego do que os sites têm.

## Consequências
O GA4 conta menos visitas do que o real: só quem aceitou. Serve para tendência e comparação, não para o total.

## Revisitar quando
O tráfego justificar a modelagem do Consent Mode, ou se entrar publicidade (exige outro consentimento).

Ver também: [ADR-0023](0023-analytics-posthog.md) e [arquitetura.md](../arquitetura.md).
