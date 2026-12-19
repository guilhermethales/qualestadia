# ADR-0009 — Mídia no R2 com next/image

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Fotos servidas em todos os domínios, com licença controlada.

## Decisão
Fotos entram automaticamente, sem pedido manual às hospedagens: site oficial da hospedagem, APIs externas, anúncios das OTAs ou outras fontes que forem adicionadas. O job `media.ingest` baixa, deduplica e guarda os originais. Cloudflare R2 em **dois buckets**: `qe-media`, público, só com fotos aprovadas e servido por domínio próprio; `qe-evidence`, privado, com evidências e coleta bruta, aberto só pelo painel com link assinado de curta duração. Entrega pelo next/image na Vercel (AVIF/WebP), que só aceita o domínio do `qe-media`. Cada ativo registra origem (fonte e URL), crédito e, quando houver, licença e validade, para poder ser retirado por origem. Fotos do Google nunca são armazenadas.

## Alternativas consideradas
Vercel Blob; Cloudflare Images.

## Consequências
Sem custo de egress; otimização cobrada pela Vercel. Um erro de permissão no bucket público não expõe evidências.

## Revisitar quando
Se a conta de otimização crescer: Cloudflare Images.

Ver também: [arquitetura.md](../arquitetura.md).
