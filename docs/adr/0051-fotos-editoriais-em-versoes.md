# ADR-0051 — Fotos editoriais em versões prontas, geradas no build, sem o otimizador da Vercel

- **Status:** Aceita
- **Data:** 2026-12-29
- **Substitui em parte:** [ADR-0031](0031-fotos-do-r2-sem-otimizador.md), só na entrega das fotos editoriais (as do R2 continuam indo direto do domínio de mídia)

## Contexto
O ADR-0031 deixou as fotos editoriais no otimizador da Vercel porque eram poucas. Hoje são 178 (39 MB) em nove guias, e a cota gratuita, de [5.000 transformações por mês](https://vercel.com/docs/image-optimization/limits-and-pricing), acabou: toda foto fora do cache volta com `402 OPTIMIZED_IMAGE_REQUEST_PAYMENT_REQUIRED` e aparece quebrada. Entregar o original resolveria a cota, mas ele tem em média 220 KB e chega a 700 KB.

Há outro limite por perto. O build de produção sobe pela CLI (ADR-0037), e a Vercel documenta [100 MB por envio no plano gratuito](https://vercel.com/docs/limits). Em 29/12/2026 o envio já tinha 89,7 MB, 39 MB deles de fotos originais. O limite provavelmente não vale para o nosso envio: segundo a Vercel, o [arquivo dividido](https://vercel.com/changelog/cli-archive-deployments-are-now-up-to-30-faster-with-split-tgz-archive) evita o limite de tamanho e [virou o padrão](https://vercel.com/changelog/split-tgz-is-now-the-default-cli-archive-deployment-behavior) do `--archive=tgz`, que a promoção usa. Como nenhum envio nosso passou de 100 MB, isso não está provado, e a decisão não conta com isso.

## Decisão
- **Versões geradas antes de cada build** por `apps/web/scripts/photos.mts`, com o `sharp`, que já era dependência do projeto: 384, 640 e 1.280 px, em WebP, sem aumentar foto menor. Qualidade 75, a mesma do otimizador, e 65 na maior, que só telas densas ou grandes pedem.
- **O `next/image` continua**, com um loader próprio (`apps/web/lib/images.ts`): mesmas proporções, corte, `sizes`, carregamento tardio e prioridade da primeira foto. O navegador escolhe a largura. Com loader próprio, nenhuma página aponta para `/_next/image`, e `localPatterns` vazio recusa quem chamar esse endereço à mão.
- **Originais em `apps/web/photos/`, fora do ar.** `public/fotos/` só tem versões geradas e não entra no git. No conteúdo, o campo `arquivo` continua `/fotos/<pasta>/<nome>.jpg`.
- **Endereço que muda com a foto:** `/fotos/<pasta>/<nome>-640.webp?v=<hash>`, com cache de um ano. O hash cobre o original, as larguras e a qualidade. O caminho não muda, então uma página antiga ainda aberta não perde a foto depois de um deploy.
- **Compartilhamento e schema.org** usam a versão de 1.280 px. O endereço antigo, `/fotos/….jpg`, redireciona (301) para ela, por causa dos buscadores e dos links já compartilhados.
- **Conferências:**
  - o `pnpm validate` falha se o conteúdo cita uma foto sem original em `apps/web/photos/`;
  - o build falha se há em `public/fotos/` um arquivo que o script não gerou (ele não apaga), se uma página pede foto sem versão, usa o original ou volta a `/_next/image` (`scripts/check-photos.mts`, em todas as páginas geradas);
  - um teste falha se o loader sair da configuração.
- **Tarefa própria no Turborepo** (`photos`): junto com o `.next`, o pacote do build passava do limite do cache remoto da Vercel, e o build deixava de ser reaproveitado.

## Alternativas consideradas

| | Gerar no build (escolhida) | Guardar as versões no repositório |
|---|---|---|
| Repositório | Não cresce: só os originais, como hoje | +41 MB agora e cerca de 230 KB por foto nova; foto trocada fica para sempre no histórico |
| Tempo de build | Sem cache, 15 s na CI e de 23 a 36 s na Vercel; com cache, menos de 1 s (medido localmente). O cache é o `.next/cache`, que a Action de promoção guarda, e o remoto do Turborepo, na Vercel. A CI gera tudo a cada vez | Nenhum |
| Esquecer de gerar | Não acontece: o build gera | Possível; precisaria de uma conferência a mais |

- **Guardar as versões no R2:** tira também o peso do envio e do tráfego da Vercel, mas exige enviar arquivos a cada foto nova, com credenciais no build. É o próximo passo se o envio ou o tráfego apertarem.
- **Manter os originais no ar junto com as versões:** o envio passaria de 100 MB.
- **AVIF:** mais leve, mas bem mais lento para gerar, e navegador antigo ficaria sem foto.

## Consequências
- O peso para quem visita é praticamente o mesmo de quando o otimizador funcionava: no celular, a home de Tiradentes tem 1,09 MB de fotos antes e depois; a de Milagres, 0,92 e 0,94 MB, com a página rolada até o fim.
- As fotos contam no tráfego da Vercel (100 GB e 1 milhão de requisições [por mês no plano gratuito](https://vercel.com/docs/plans/hobby)), como já contavam as otimizadas. A 1,1 MB por página vista inteira, 100 GB dão cerca de 90 mil páginas por mês.
- As versões (41 MB) ocupam no envio quase o mesmo que os originais ocupavam (39 MB). O envio cresce cerca de 2 MB, para perto de 92 MB. Só em 29/12 ele subiu de 76 para 89 MB, com páginas e fotos novas: se o limite de 100 MB valer, ele fica perto com ou sem esta decisão.
- O cartão de compartilhamento passa de JPG para WebP. Facebook, WhatsApp e X aceitam; a documentação do LinkedIn não cita o formato.
- As sete fotos com mais de 1.280 px de largura perdem os pixels extras, que só apareciam em tela grande e densa.

## Revisitar quando
- O envio do build de produção passar de 95 MB, ou o tráfego do mês passar de 70 GB.
- A geração passar de 2 min na CI.

Ver também: [arquitetura.md](../arquitetura.md).
