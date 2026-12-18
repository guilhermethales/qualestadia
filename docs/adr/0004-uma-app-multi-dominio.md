# ADR-0004 — Uma aplicação Next multi-domínio

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Vários guias com identidade própria e infraestrutura compartilhada.

## Decisão
Um único `apps/web` num único projeto Vercel. O middleware resolve o site pelo host e reescreve para `app/[site]/…`. A configuração de cada site fica em `sites/<slug>.ts`. Sitemap e robots são gerados por host.

## Alternativas consideradas
Um projeto Vercel por guia com `SITE=<slug>`.

## Consequências
Um deploy atinge todos os guias, o que se mitiga com preview por PR e testes por site. Para abrir um destino, basta configuração e domínio.

## Revisitar quando
Necessidade de deploys isolados por guia.

Ver também: [arquitetura.md](../arquitetura.md).
