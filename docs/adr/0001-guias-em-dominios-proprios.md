# ADR-0001 — Guias em domínios próprios

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Cada guia precisa de identidade local. Subdiretórios concentrariam autoridade e simplificariam analytics, mas enfraqueceriam a marca de cada cidade.

## Decisão
Cada guia tem domínio e marca local descritiva, e a marca é o próprio domínio ("Onde Ficar em Tiradentes" em `ondeficaremtiradentes.com.br`), com o selo "um guia Qual Estadia" no rodapé e no Sobre. O portal fica em `qualestadia.com.br`. Os links entre sites são só contextuais (portal → guia; guia → portal apenas em `/outros-destinos` e no selo da página Sobre; o selo do rodapé não tem link). Domínios registrados: `qualestadia.com.br`, `ondeficaremtiradentes.com.br`, `ondeficaremparaty.com.br`, `ondeficaremgramado.com.br` e `ondeficaremmilagres.com.br`. O nome de cada guia fica em `sites/index.ts`; cidade que ainda não abriu fica com `hosts.production` vazio e não responde na produção, mesmo com domínio registrado.

## Alternativas consideradas
Subdiretórios em `qualestadia.com.br/<destino>`; subdomínios.

## Consequências
Autoridade dividida entre os domínios; uma propriedade do Search Console por domínio; `distinct_id` propagado entre domínios. A aplicação resolve o site por host, então a migração continua possível (arquitetura §5.9).

Revisão de 2026-12-23: domínios registrados e marca de cada guia igual ao domínio ("Onde Ficar em <cidade>"), no lugar de "Pousadas de <cidade>".

Revisão de 2026-12-19: a alternativa de subdiretório (autoridade somada num domínio só) foi reavaliada e **mantida a decisão de domínio próprio**, pela marca local de cada guia.

Revisão de 2026-12-29: Paraty, Gramado e São Miguel dos Milagres abrem na produção nos domínios próprios, ainda sem hospedagens publicadas. O de São Miguel dos Milagres é `ondeficaremmilagres.com.br`, com a marca "Onde Ficar em Milagres" no lugar de "Pousadas dos Milagres".

## Revisitar quando
Guias sem tração orgânica após 6–9 meses enquanto o portal cresce.

Ver também: [arquitetura.md](../arquitetura.md).
