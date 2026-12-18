# ADR-0018 — Política de uso por fonte; coleta própria ou de terceiros adiada

- **Status:** Aceita (coleta: adiada)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
A equipe quer manter a opção de usar scraping ou APIs de terceiros com dados de OTAs, sem ter decidido.

## Decisão
Cada fonte declara `access`, `uses` (`descobrir`, `sugerir`, `publicar_*`), `raw_ttl`, `storage` e `enabled`. Fontes `coleta_*` ficam previstas e desligadas. Se forem ligadas, o padrão é só `descobrir` e `sugerir`, nunca mídia, descrições ou avaliações, com o bruto em schema separado por 30 dias, fila própria com limite de taxa e `purge-source`. Ligar exige ADR com quem decidiu e o parecer; usos `publicar_*` exigem ADR novo. Não haverá mecanismos para contornar bloqueios.

## Alternativas consideradas
Ligar a coleta já no MVP.

## Consequências
Risco contratual (Booking A15.2, Airbnb 11.1), de direito autoral e de prejudicar o afiliado futuro, documentado.

## Revisitar quando
Decisão de negócio com parecer jurídico.

Ver também: [arquitetura.md](../arquitetura.md).
