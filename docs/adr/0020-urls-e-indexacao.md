# ADR-0020 — Padrão de URLs e indexação de filtros

- **Status:** Aceita; encerramento automático removido pelo [ADR-0045](0045-so-booking-e-airbnb-como-fontes.md); filtros liberados no `robots.txt` substituído pelo [ADR-0052](0052-robos-fora-dos-filtros.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
URLs são caras de mudar, e filtros combináveis geram páginas sem fim.

## Decisão
`/hospedagens`, `/hospedagens/<faceta>`, `/regioes/…`, `/perto-de/…`, `/hospedagem/…`, `/selecoes/…`, `/guia/…`, `/ir/…`. Indexáveis: facetas únicas marcadas como landing com resultados suficientes e seleções editoriais. Combinações em query string com `noindex,follow` e canonical para a faceta ou o catálogo, sem bloqueio no robots. Troca de slug gera 301 automático.

Hospedagem fora do ar:
- **Encerrada** → 410 com aviso e as 5 publicadas mais próximas (com botão de reserva); fora do sitemap. Encerramento automático só com dois sinais independentes: anúncios removidos no Booking e no Airbnb **e** ausência em 2 revisões do Cadastur ou "fechada" no Overture. Pode ser desfeito.
- **Sem link válido no momento** → ficha no ar (200), sem botão, "Reserva indisponível no momento", `noindex`; fora das listas, contagens e sitemap até o link voltar.

## Alternativas consideradas
Indexar combinações. Para encerrada: 301 para a região (sem aviso para o visitante; o Google trata como página inexistente). Para sem link: 404 (perderia a posição por uma falha temporária de coleta).

## Consequências
Combinações com demanda viram seleções editoriais.

## Revisitar quando
—

Ver também: [arquitetura.md](../arquitetura.md).
