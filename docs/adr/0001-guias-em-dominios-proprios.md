# ADR-0001 — Guias em domínios próprios

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Cada guia precisa de identidade local. Subdiretórios concentrariam autoridade e simplificariam analytics, mas enfraqueceriam a marca de cada cidade.

## Decisão
Cada guia tem domínio e marca local descritiva (ex.: "Pousadas de Tiradentes"), com o selo "um guia Qual Estadia" no rodapé e no Sobre. O portal fica em `qualestadia.com.br`. Os links entre sites são só contextuais (portal → guia; guia → portal apenas em `/outros-destinos` e no selo da página Sobre; o selo do rodapé não tem link). Os domínios ainda serão registrados.

## Alternativas consideradas
Subdiretórios em `qualestadia.com.br/<destino>`; subdomínios.

## Consequências
Autoridade dividida entre os domínios; uma propriedade do Search Console por domínio; `distinct_id` propagado entre domínios. A aplicação resolve o site por host, então a migração continua possível (arquitetura §5.9).

Revisão de 2026-12-19: a alternativa de subdiretório (autoridade somada num domínio só) foi reavaliada e **mantida a decisão de domínio próprio**, pela marca local de cada guia.

## Revisitar quando
Guias sem tração orgânica após 6–9 meses enquanto o portal cresce.

Ver também: [arquitetura.md](../arquitetura.md).
