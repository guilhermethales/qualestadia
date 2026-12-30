# ADR-0052 — Robôs fora das combinações de filtro

- **Status:** Aceita
- **Data:** 2026-12-29
- **Substitui em parte:** [ADR-0020](0020-urls-e-indexacao.md) (as combinações de filtro deixam de ficar liberadas no `robots.txt`)

## Contexto
O ADR-0020 deixou `/hospedagens?f=…&ate=…` aberta aos robôs para que lessem o `noindex`. As combinações não têm fim, e cada uma é montada a cada pedido. Em 2026-12-29, em 29 minutos, o site recebeu 1.625 pedidos de filtro. Nesse ritmo, o processamento que o plano grátis da Vercel inclui no mês acabaria em cerca de 10 horas (estimativa).

## Decisão
1. **O `robots.txt` de produção barra `/hospedagens` com `f` ou `ate`**, em qualquer ordem de parâmetros. `/hospedagens` sem filtro, as facetas com endereço próprio, as seleções, as fichas e os sitemaps continuam liberados.
2. **`noindex,follow` e canonical ficam na página**, para quem não segue o `robots.txt`.
3. **Link interno para um filtro leva `rel="nofollow"`**, também no "Onde ficar" das páginas de conteúdo.

## Alternativas consideradas
- **Manter aberto:** o `noindex` tira a página da busca, mas não evita a visita, que é o que custa.
- **Só o firewall da Vercel:** segura os robôs que ignoram o `robots.txt`, mas a regra fica fora do repositório e não diz ao Google o que não visitar. Os dois se somam.
- **Filtros depois do `#`:** o robô não os segue, mas a lista filtrada deixaria de funcionar sem JavaScript.

## Consequências
- O Google recomenda barrar no `robots.txt` as combinações de filtro que não devem aparecer na busca ([documentação](https://developers.google.com/crawling/docs/faceted-navigation)).
- Sem poder abrir a página, o Google não lê mais o `noindex`. Um endereço de filtro com link de outro lugar pode aparecer na busca só com o endereço, sem descrição ([documentação](https://developers.google.com/search/docs/crawling-indexing/robots/intro)). O risco é baixo: nenhum está nos sitemaps e os links internos têm `nofollow`.

## Revisitar quando
O Search Console mostrar endereços com `?f=` ou `?ate=` como "Indexada, mas bloqueada pelo robots.txt".

Ver também: [arquitetura.md](../arquitetura.md) §5.2.
