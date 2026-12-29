# ADR-0044 — Guias novos abrem em subdomínio do portal

- **Status:** Aceita
- **Data:** 2026-12-29
- **Complementa:** [ADR-0001](0001-guias-em-dominios-proprios.md) (domínio próprio por guia, que continua sendo o destino final)

## Contexto
Paraty, Gramado e São Miguel dos Milagres já têm conteúdo completo, sem hospedagens. Milagres não tem domínio registrado.

## Decisão
Por ora, as três cidades usam subdomínio do portal: `paraty.qualestadia.com.br`, `gramado.qualestadia.com.br` e `milagres.qualestadia.com.br`. Decisão do Gabriel. Nome, tema e selo de cada guia não mudam, e Tiradentes segue no domínio próprio.

## Consequências
- O DNS e o domínio na Vercel precisam existir antes da promoção que leva estes hosts: o portal passa a apontar para eles.
- Ao mudar para o domínio próprio, o subdomínio precisa de redirecionamento 301 página a página. Até lá, buscadores e IAs aprendem o endereço provisório.
- Sem `googleTagId`, estes guias não carregam o Google Analytics. O PostHog segue o ADR-0042.

## Revisitar quando
A cidade receber hospedagens publicadas ou o domínio próprio entrar no ar.
