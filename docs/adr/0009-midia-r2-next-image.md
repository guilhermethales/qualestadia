# ADR-0009 — Mídia no R2 com next/image

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Fotos servidas em todos os domínios, com licença controlada.

## Decisão
Fotos entram automaticamente, sem pedido manual às hospedagens: site oficial da hospedagem, APIs externas, anúncios das OTAs ou outras fontes que forem adicionadas. O job `media.ingest` baixa, deduplica e guarda os originais. Originais e evidências privadas no Cloudflare R2. Entrega pelo next/image na Vercel (AVIF/WebP). Cada ativo registra origem (fonte e URL), crédito e, quando houver, licença e validade, para poder ser retirado por origem. Fotos do Google nunca são armazenadas.

## Alternativas consideradas
Vercel Blob; Cloudflare Images.

## Consequências
Sem custo de egress; otimização cobrada pela Vercel.

## Revisitar quando
Se a conta de otimização crescer: Cloudflare Images.

Ver também: [arquitetura.md](../arquitetura.md).
