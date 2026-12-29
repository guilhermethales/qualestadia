# ADR-0031 — Fotos do R2 direto do domínio de mídia, sem o otimizador da Vercel

- **Status:** Aceita; entrega das fotos editoriais substituída pelo [ADR-0051](0051-fotos-editoriais-em-versoes.md)
- **Data:** 2026-12-24
- **Substitui em parte:** [ADR-0009](0009-midia-r2-next-image.md), só na entrega das fotos (armazenamento, buckets e origem continuam valendo)

## Contexto
O ADR-0009 entregava as fotos do R2 pelo otimizador do `next/image` na Vercel (AVIF/WebP, várias larguras). Em 24/12/2026, depois que os cartões da lista passaram de 1 para até 3 fotos (cerca de 1.500 fotos novas, cada uma em várias larguras), a cota gratuita de otimização acabou: toda foto fora do cache da Vercel voltava com `402 OPTIMIZED_IMAGE_REQUEST_PAYMENT_REQUIRED` e aparecia quebrada no cartão, na galeria da ficha e no portal. As fotos no R2 estavam bem.

Os originais do `qe-media` têm de 1.280 a 1.440 px de largura e de 45 a 140 KB.

## Decisão
- **Fotos do R2 (endereço absoluto) vão direto de `midia.qualestadia.com.br`**, com `unoptimized` no `next/image` (`servedAsIs` em `apps/web/lib/images.ts`). O componente continua o mesmo: tamanho, `sizes`, carregamento tardio e prioridade da primeira foto.
- **Fotos editoriais locais (`public/fotos/…`) continuam no otimizador.** São poucas, já estão no cache e os originais têm de 400 a 700 KB.

## Alternativas consideradas
- **Plano pago da Vercel:** cota maior, sem mexer no código, mas o custo cresce com o número de fotos e de guias.
- **Redimensionamento da Cloudflare no domínio de mídia:** não está ligado (`/cdn-cgi/image/…` responde 404); gratuito até 5.000 transformações por mês e pago depois.
- **Tamanhos gerados no `media.ingest`** (cerca de 640 px para cartão e 1.280 px para galeria, escolhidos pelo componente): leve e sem cota; pede reprocessar as fotos que já existem. É o próximo passo.

## Consequências
- Cada foto pesa mais que a otimizada (o original, de 45 a 140 KB, contra cerca de 45 KB a 640 px), sobretudo no celular. A capa do cartão e a primeira da galeria continuam as únicas carregadas de imediato.
- Nenhuma foto do R2 depende mais da cota da Vercel.

## Revisitar quando
Os tamanhos forem gerados no `media.ingest` (aí o componente escolhe o arquivo pela largura) ou se o peso das páginas pesar no LCP.

Ver também: [arquitetura.md](../arquitetura.md).
