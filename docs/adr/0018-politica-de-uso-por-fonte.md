# ADR-0018 — Política de uso por fonte

- **Status:** Aceita; regra sobre trechos de anúncios substituída em parte pelo [ADR-0036](0036-descricao-por-ia.md); políticas do Cadastur, do Overture e do site oficial removidas pelo [ADR-0045](0045-so-booking-e-airbnb-como-fontes.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
O sistema combina fontes com condições diferentes de acesso, armazenamento e exibição: dados abertos (Cadastur, OSM), APIs oficiais (Google, ORS, futura Booking Demand API) e coleta por scraping ou APIs de terceiros com dados de OTAs.

## Decisão
Cada fonte declara `access`, `uses` (`descobrir`, `verificar`, `sugerir`, `publicar_*`), `raw_ttl`, `storage` e `enabled`. O resolvedor recusa qualquer claim cujo uso não esteja declarado.

Fontes `coleta_*` (scraping próprio ou API de terceiros) estão **ligadas** para Booking e Airbnb, com usos `descobrir`, `verificar`, `sugerir`, `publicar_fato` (quartos, comodidades e notas — ADR-0017) e `publicar_preco` (amostras de preço por data, exibidas como faixa por noite — ADR-0027). Regras para fontes de coleta:
- bruto em schema separado, TTL de 30 dias;
- amostras de preço (datas, ocupação, total e taxas lidos na busca com datas) ficam sem prazo, como histórico de preços (ADR-0027); o bruto da busca de preço não é gravado;
- fila própria com limite de taxa;
- `purge-source` (apagar tudo o que veio de uma fonte): previsto, ainda não implementado;
- sem publicação de textos copiados: o texto de descrição do anúncio fica só no bruto e entra apenas como fonte da descrição escrita por IA (ADR-0036);
- `publicar_midia` permitido, com origem registrada por foto (ADR-0009).

Ligar uma fonte nova ou um uso novo é feito editando a política da fonte e registrando a decisão no ADR da fonte.

## Alternativas consideradas
Manter a coleta desligada até haver API oficial.

## Consequências
Risco contratual (Booking A15.2, Airbnb 11.1) e de prejudicar o afiliado futuro, aceito em troca de automação (ADR-0017). Direito autoral: textos de anúncios não são publicados; o risco de publicar fotos de terceiros é aceito e rastreável pela origem de cada foto.

## Revisitar quando
Parecer jurídico desfavorável; API oficial disponível para a fonte.

Ver também: [arquitetura.md](../arquitetura.md).
