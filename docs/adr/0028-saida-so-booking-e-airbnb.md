# ADR-0028 — Saída para reserva: só Booking e Airbnb no lançamento

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)
- **Altera:** [ADR-0017](0017-booking-airbnb-coleta.md) (ordem dos botões) e [ADR-0022](0022-clique-de-saida.md) (WhatsApp)

## Contexto
O plano original previa botões para Booking, Airbnb, site oficial/motor de reservas e WhatsApp. No primeiro momento, a decisão de produto é mandar o visitante só para Booking e Airbnb.

## Decisão
- **Canais habilitados:** `booking` e `airbnb`, nessa ordem. São os únicos exibidos e os únicos aceitos em `/ir/`.
- **WhatsApp e telefone saem do modelo** (tipo, schema, dados e URL de saída). Contato da pousada por WhatsApp continua existindo como **fonte de evidência** na curadoria, não como destino.
- **Site oficial e motor de reservas** continuam no modelo (`official_site`, `booking_engine`), podem ser cadastrados e ficam guardados, mas estão **desligados**: não aparecem e `/ir/` responde 404 para eles.
- O portão de publicação conta só canais habilitados: toda hospedagem publicada precisa de pelo menos um link `ok` de Booking ou Airbnb.
- O interruptor é `ENABLED_CHANNELS` em `packages/domain/src/rules.ts`.
- **A URL precisa ser do canal:** HTTPS e domínio do Booking ou do Airbnb (`CHANNEL_DOMAINS`, mesmo arquivo). Conferido na entrada (curadoria, publicação, catálogo demo) e na saída (botões e `/ir/`). Só os dados fictícios aceitam `example.com`.

## Alternativas consideradas
Manter todos os canais; manter site oficial ligado desde o início.

## Consequências
- Hospedagem sem anúncio no Booking nem no Airbnb não entra no guia, mesmo com site próprio.
- Sem UTM de site oficial no começo; atribuição limitada ao clique registrado.
- `links.check_official` só passa a rodar quando o site oficial for habilitado.

## Revisitar quando
Houver pousadas relevantes fora das OTAs, acordo direto com pousadas ou motor de reservas com relatório de origem. Para habilitar o site oficial: novo ADR + incluir o canal em `ENABLED_CHANNELS`.

Ver também: [arquitetura.md](../arquitetura.md).
