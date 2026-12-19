# ADR-0021 — ISR com revalidação do destino inteiro

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
Correções e dados novos precisam chegar às páginas sem rebuild. Revalidar só as listas cuja composição ou ordem mudou deixa passar mudanças no cartão (foto, link, tempo a pé) e exige calcular diferenças a cada publicação.

## Decisão
ISR com teto de 24 h. Cada publicação de um destino (ADR-0005) revalida a tag `destination:{slug}`, que cobre home, catálogo, facetas, regiões, pontos-âncora, seleções, fichas e sitemap do destino. A revalidação é registrada na mesma transação da publicação e reenviada até o site confirmar. Filtros combinados são dinâmicos, com cache de 5 min na CDN. `/ir/` não tem cache e confere a validade do link na hora do clique.

## Alternativas consideradas
SSR em tudo; rebuild por mudança; tags por hospedagem, seleção, ponto e faceta, revalidando só o que mudou (mais trabalho, perde mudanças de cartão).

## Consequências
Simples e correto para qualquer mudança. Cada publicação regenera sob demanda as páginas do destino visitadas depois dela; com no máximo uma publicação a cada 15 minutos e 100–600 hospedagens, o custo é baixo.

## Revisitar quando
Custo de regeneração ou tempo de resposta medidos indicarem que vale granularizar por página.

Ver também: [arquitetura.md](../arquitetura.md) §5.4, [ADR-0005](0005-next-le-views-publicadas.md).
