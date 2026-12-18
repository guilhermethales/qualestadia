# ADR-0017 — Booking e Airbnb sem API: identidade, evidência e link

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Não há afiliado aprovado nem API, e os termos das duas plataformas proíbem acesso automatizado.

## Decisão
Os anúncios entram como `external_ref` (identidade), como evidência de fatos (sem copiar texto ou foto) e como link de saída. Ordem dos botões: Booking, Airbnb, site oficial. O link do Airbnb pode ser por quarto. Links de OTA são reverificados manualmente a cada 90 dias, via PR com checklist; sites oficiais são checados automaticamente toda semana.

## Alternativas consideradas
Checagem automática dos links de OTA (proibida).

## Consequências
Sem comissão no início; clique registrado para uso futuro.

## Revisitar quando
Afiliado ou API aprovados.

Ver também: [arquitetura.md](../arquitetura.md).
