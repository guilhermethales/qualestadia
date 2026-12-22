# content/ — conteúdo editorial (MDX)

- Uma pasta por site: `content/<site>/` com `home.mdx`, `destino.mdx` (visão do destino no portal), `selecoes/*.mdx` e `guia/*.mdx`.
- Frontmatter validado por zod (`packages/content/src/schemas.ts`). `description` entre 30 e 170 caracteres.
- `home.mdx`: copie `templates/home.mdx`. Resposta curta, fotos, destaques, textos das regiões e perguntas são opcionais; números, gráficos e mapa saem dos dados.
- Componentes disponíveis: `<Resposta />` (resposta curta à pergunta da seleção, montada a partir dos dados), `<ListaSelecao />`, `<Hospedagem slug="…" />`.
- Fatos sobre hospedagens vêm dos dados, nunca do texto. Se precisar de um fato que não existe, cadastre o atributo/medição primeiro.
- Seleção com menos que `min_results` vira `noindex` e sai do sitemap — o `pnpm validate` avisa.
- Não cite hospedagem fictícia (`isDemo`) em conteúdo que vá para produção; a validação em modo produção barra.
