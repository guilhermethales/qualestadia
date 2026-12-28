# content/ — conteúdo editorial (MDX)

- Uma pasta por site: `content/<site>/` com `home.mdx`, `destino.mdx` (visão do destino no portal), `selecoes/*.mdx`, `comparacoes/*.mdx`, `passeios/*.mdx`, `como-chegar.mdx` e `guia/*.mdx`.
- Frontmatter validado por zod (`packages/content/src/schemas.ts`). `description` entre 30 e 170 caracteres.
- `home.mdx`: copie `templates/home.mdx`. Resposta curta, fotos, destaques, textos das regiões e perguntas são opcionais; números, gráficos e mapa saem dos dados.
- Componentes disponíveis: `<Resposta />` (resposta curta à pergunta da seleção, montada a partir dos dados), `<ListaSelecao />`, `<Hospedagem slug="…" />`.
- `comparacoes/*.mdx`: copie `templates/comparacao.mdx`. As linhas escritas falam da cidade (relevo, barulho, transporte), nunca do que uma hospedagem tem.
- `passeios/*.mdx`: copie `templates/passeio.mdx`. Não escreva valor de ingresso: diga se é pago e aponte o site oficial. Fontes que discordam: diga que discordam. O `pnpm validate` avisa quando a conferência passa de 180 dias.
- `como-chegar.mdx`: um por cidade, copie `templates/como-chegar.mdx`. Sem valor de passagem ou pedágio. Horário só com a fonte; se ela for revenda ou antiga, diga que muda. Aeroporto, trecho final e onde ficar são opcionais.
- `noticias/*.mdx`: copie `templates/noticia.mdx`. Notícia com data marcada (`publicar_em`), dia sim, dia não, com duas fontes de sites diferentes. Sem preço. Fato que pode mudar até o dia: não marque, deixe para a notícia do dia (ADR-0038).
- Trilha só entra bem pesquisada, com a situação do acesso no topo.
- Fatos sobre hospedagens vêm dos dados, nunca do texto. Se precisar de um fato que não existe, cadastre o atributo/medição primeiro.
- Seleção com menos que `min_results` vira `noindex` e sai do sitemap — o `pnpm validate` avisa.
- Não cite hospedagem fictícia (`isDemo`) em conteúdo que vá para produção; a validação em modo produção barra.
