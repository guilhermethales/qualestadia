# ADR-0009 — Mídia no R2 com next/image

- **Status:** Aceita; entrega substituída pelo [ADR-0031](0031-fotos-do-r2-sem-otimizador.md); teto de fotos (30) substituído pelo [ADR-0039](0039-dados-do-anuncio.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Fotos servidas em todos os domínios, com licença controlada.

## Decisão
Fotos entram automaticamente, sem pedido manual às hospedagens: site oficial da hospedagem, APIs externas, anúncios das OTAs ou outras fontes que forem adicionadas. O job `media.ingest` baixa, deduplica e guarda os originais. Cloudflare R2 em **dois buckets**: `qe-media`, público, só com fotos aprovadas e servido por domínio próprio; `qe-evidence`, privado, com evidências e coleta bruta, aberto só pelo painel com link assinado de curta duração. Entrega pelo next/image na Vercel (AVIF/WebP), que só aceita o domínio do `qe-media`. Cada ativo registra origem (fonte e URL), crédito e, quando houver, licença e validade, para poder ser retirado por origem. Fotos do Google nunca são armazenadas.

Regras do `media.ingest`, sem revisão manual:

- **Quem entra:** hospedagem do destino com anúncio vinculado e menos fotos aprovadas que o mínimo de publicação (3). Ela é lida de novo até chegar ao mínimo.
- **De onde vêm as fotos:** da página de cada anúncio, lida na hora, com o Booking antes do Airbnb (precedência de mídia, §4.3). A ordem da página é mantida, e a primeira foto é a capa. Cada hospedagem fica com no máximo 15 fotos aprovadas, somando as fontes.
- **Licença:** foto de anúncio lida pela coleta tem a licença `ota_listing`. Não é licença da OTA, que seria `licensed_ota`, reservada para contrato como a Demand API. O risco foi aceito no ADR-0017, e a foto é retirável por origem. Crédito: "Foto: Booking.com" ou "Foto: Airbnb".
- **Conferência:**
  - É uma imagem: JPEG, PNG, WebP ou AVIF; o download pede JPEG.
  - Tem pelo menos 640 px no lado maior e 400 px no menor.
  - Tem no máximo 20 MB.
- **Deduplicação, por hospedagem:**
  - mesmo arquivo, pelo sha256;
  - mesma foto recomprimida ou em outro tamanho, por outra fonte: dHash de 64 bits a até 4 bits de distância.

  Só a foto aprovada é única por hospedagem e hash. A repetida fica oculta com o hash, para a origem das duas ficar registrada.
- **Foto que passa:** é aprovada. O original vai para o bucket com chave `media/<sha256>.<ext>`, que não muda quando hospedagens são juntadas. A foto guarda o anúncio de onde veio (`external_ref_id`).
- **Foto que não passa:**
  - Repetida, pequena ou grande demais: fica oculta, com o motivo e a origem, para não ser baixada de novo.
  - Arquivo que não é imagem (página de bloqueio), corrompido ou truncado, formato que não lemos, falha de download ou de envio: não grava nada, e a foto é tentada de novo na rodada seguinte. Uma foto com problema não interrompe a galeria.
  - O download para assim que passa de 20 MB, sem carregar o resto.
- **Identidade da página:** a galeria só vale se a página lida é a do próprio anúncio. No Airbnb, pelo id do anúncio; no Booking, pelo endereço final do hotel. Redirecionamento para outra página é falha de leitura.
- **Concorrência:** cada hospedagem é processada numa transação com uma trava própria (advisory lock). Outra rodada pula a hospedagem travada, e a contagem, as posições e o teto são relidos depois de travar. A junção de hospedagens usa a mesma trava e espera a rodada que estiver gravando fotos numa das duas.
- **Texto alternativo:** a legenda da fonte. Sem legenda, o cômodo ("Sala de estar em …"). Sem cômodo, "Foto n de <hospedagem>".

## Alternativas consideradas
Vercel Blob; Cloudflare Images.

## Consequências
Sem custo de egress; otimização cobrada pela Vercel. Um erro de permissão no bucket público não expõe evidências. Os buckets do staging são `qa-media-staging` e `qa-evidence-staging` (o R2 não renomeia bucket).

Junção de duas hospedagens com fotos:
- **Ativos:** a junção move os `media_asset` da absorvida para a sobrevivente.
- **Mesma foto aprovada nas duas:** a da absorvida fica oculta (`merge_duplicate`), com hash e origem.
- **Desfazer:** cada foto volta com o anúncio de onde veio, inclusive a coletada depois da junção, e a oculta por `merge_duplicate` volta a ser aprovada.
- **Na publicação:** a montagem da versão publicada (`@qe/publish`) ordena as fotos aprovadas pela precedência de mídia, descarta a mesma foto recomprimida vinda de outra fonte (dHash a até 4 bits) e corta em 15. A junção não precisa refazer a deduplicação: o que ela deixa passar não chega ao site.

## Revisitar quando
Se a conta de otimização crescer: Cloudflare Images.

Ver também: [arquitetura.md](../arquitetura.md).
