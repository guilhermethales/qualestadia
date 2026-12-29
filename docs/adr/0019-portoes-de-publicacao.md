# ADR-0019 — Três portões de publicação

- **Status:** Aceita; conflito de localização removido pelo [ADR-0045](0045-so-booking-e-airbnb-como-fontes.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Uma falha de coleta não pode sobrescrever dado válido nem publicar um lote incompleto.

## Decisão
Portão por hospedagem (mínimo configurável por destino), por lote (término completo, queda menor que 10%, sem esvaziamento em massa) e por lista (mínimo de resultados → `noindex` e alerta). Resposta vazia não gera claim; remoção só com evidência.

**Localização** (arquitetura §4.7):
- **O pino do anúncio do Booking basta** (`listing`). É a coordenada que a própria hospedagem marca, e com ela se mede o tempo a pé.
- **Conflito:** outra fonte com coordenada traz o mesmo nome (≥ 0,85) a mais de 150 m do pino → a ficha fica retida e o Google Places desempata. Se ele concordar com o pino (≤ 50 m), publica; se concordar com a outra fonte, vira proposta para a curadoria.
- **Só no Airbnb** (`approx`): publica com a região e sem tempo a pé ("a confirmar"). Fica fora dos filtros de tempo a pé e no fim da ordenação. Ganha `listing` quando aparecer no Booking.
- **Curadoria prevalece** (`entrance`/`rooftop`). Sem coordenada (`unknown`) não publica.

**Junção pendente** segura só o lado sem coordenada exata: com `listing` ou coordenada da curadoria, a hospedagem publica enquanto a proposta espera (ADR-0029).

## Alternativas consideradas
- Publicação direta.
- Exigir duas fontes concordando a ≤ 50 m (Booking + Overture): no piloto de Tiradentes, passavam 28 de 870 hospedagens com anúncio. O Overture não tem 82 dos hotéis do Booking e põe outros 39 a mais de 50 m (até 1,8 km); a coordenada dele vem quase toda do Facebook.
- Não publicar quem só está no Airbnb: deixaria de fora 719 das 870 hospedagens com anúncio, a maior parte das casas da cidade.

## Consequências
Lotes retidos geram alertas. Um pino errado no Booking vira tempo a pé errado até a curadoria corrigir. Fichas `approx` não aparecem em filtros nem seleções por tempo a pé. O Google Places passa a ser usado sob demanda (15 consultas por rodada completa em Tiradentes).

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
