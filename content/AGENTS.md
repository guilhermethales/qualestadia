# content/: conteúdo editorial (MDX)

Uma pasta por site. Todo arquivo nasce de um modelo de `templates/`, com o frontmatter validado por zod (`packages/content/src/schemas.ts`). Rode `pnpm validate` no fim: ele confere atributos, lugares, mínimos, datas vencidas e durações que faltam.

## Regras de texto

- **Fato sobre hospedagem vem dos dados, nunca do texto.** Use `<Resposta />` (resposta curta montada dos dados), `<ListaSelecao />` e `<Hospedagem slug="…" />`. Faltou um fato, cadastre o atributo ou a medição primeiro.
- **Sem valores:** nada de preço de diária, ingresso, passagem ou pedágio. Diga se é pago e aponte o site oficial. Exceção: a tendência das diárias em `quando-ir.mdx` (baixas, médias ou altas), com fonte.
- **Nunca escreva nota, colocação ou contagem de hospedagens:** mudam a cada publicação.
- **Fontes que discordam:** diga que discordam. Horário só com a fonte; se ela for revenda ou antiga, diga que muda.
- **Uma pergunta, uma página.** "Onde ficar em <cidade>" é da home. O artigo responde a uma dúvida mais específica e leva o link para a home.
- **Visita ou vivência** só com o que o autor confirmou: conhecer a cidade não prova que ele fez um passeio.
- `description` entre 30 e 170 caracteres. Não cite hospedagem fictícia (`isDemo`).

## Tipos de página

| Página | Modelo → destino | Regras próprias |
|---|---|---|
| Home | `home.mdx` → `home.mdx` | Blocos opcionais; números, gráficos e mapa saem dos dados. Perguntas de "O que fazer" escritas à mão ficam em `perguntas_passeios`; as básicas saem das fichas |
| Visão no portal | sem modelo → `destino.mdx` | Copie de um destino existente |
| Seleção | `selecao.mdx` → `selecoes/<slug>.mdx` | Critérios no formato de `parseCriteria`. Abaixo de `min_results`, vira `noindex` e sai do sitemap |
| Comparação | `comparacao.mdx` → `comparacoes/<slug>.mdx` | Dois lados, com os critérios das seleções. Lado sem `criterios` = fora do guia. De 3 a 6 opções: `assunto` e nenhum `criterios`. As linhas escritas falam da cidade, nunca do que uma hospedagem tem. Toda comparação é tratada como opinião |
| Passeio ou trilha | `passeio.mdx` → `passeios/<slug>.mdx` | Duas fontes e o dia da conferência (aviso depois de 180 dias). Trilha só bem pesquisada: distância, dificuldade e situação do acesso no topo, com fonte. Mudou horário ou dia de funcionamento: mude também em `quiz.yaml › paradas › abre`, se a cidade tem quiz |
| Evento | `passeio.mdx` com `tipo: evento` | Datas da edição em `evento` (`de`, `ate`). Sai da lista de passeios e ganha seção em `/o-que-fazer` |
| Como chegar | `como-chegar.mdx` → `como-chegar.mdx` | Um por cidade. Aeroporto, trecho final e onde ficar são opcionais |
| Quando ir | `quando-ir.mdx` → `quando-ir.mdx` | Um por cidade. Clima só da normal do INMET, com estação e distância; movimento e diárias são leitura do guia, com fontes. Evento com data certa leva `de` e `ate` |
| Roteiros | `roteiros.mdx` → `roteiros.mdx`; `roteiro.mdx` → `roteiros/<n>-dias.mdx` | Toda cidade: 1, 2, 3 e 5 dias (`1-dia`, `2-dias`…). Cada um é um plano próprio, com deslocamento medido, um plano B por dia e três fontes |
| Artigo | `artigo.mdx` → `guia/<slug>.mdx` | Um por pergunta real, com a pergunta no título. Blocos opcionais somem se faltarem. Com `secao`, aparece também naquela página de "O que fazer" |
| Artigo de opinião | `artigo.mdx` com `opiniao: true` | Veredito em `resposta`. Aparece em "Comparações", com aviso e cartão do autor |
| Notícia com data marcada | `noticia.mdx` → `noticias/<slug>.mdx` | ADR-0038. `publicar_em` nunca em dois dias seguidos, só fato confirmado em dois sites. Fato que pode mudar até o dia fica para a notícia do dia, que o worker escreve sozinho; ele não escreve outra nesse dia nem nos dias de folga em volta (um de cada lado no padrão; dois com `noticias.intervalo_dias: 3`) |

A página, o item do menu, o bloco da home e o sitemap aparecem sozinhos quando o arquivo existe. `/o-que-fazer` leva a `/eventos`, `/passeios`, `/trilhas` e `/roteiros`, iguais em todas as cidades; cada uma só existe com 3 itens ou mais, e a de roteiros pede também o `roteiros.mdx`.

## Blocos comuns

- **Hospedagens:** artigo, roteiro, "Quando ir", "Como chegar" e "O que fazer" mostram sozinhos até 4, as mais perto da âncora principal. Para seguir o assunto da página, use `hospedagens` (`titulo`, `motivo`, `filtros` com os slugs de `destino.yaml`, `ate_min`). A ordem é sempre a do guia.
- **Mapa:** `lugar` e `pontos_no_mapa` apontam para `geografia.yaml › lugares`. Coordenada só do OSM ou de outra fonte conferível, nunca de cabeça.
- **Foto editorial (ADR-0051):** ponha o original em `apps/web/photos/<destino>/<nome>.jpg` (minúsculas e hífens, cerca de 1.280 px de largura) e cite como `/fotos/<destino>/<nome>.jpg`, com autor, licença e página de origem. Só foto própria ou com licença livre. As versões em WebP saem sozinhas no `pnpm dev` e no build; com o `dev` já aberto, rode `pnpm --filter web photos`. Nunca ponha foto em `public/fotos/`, que é gerada.
- **Gráfico:** `<Grafico>` desenha barras a partir de `linhas={[["rótulo", número]]}` e sai no HTML como tabela. Uma medida por gráfico, com `unidade`, `fonte` e, se houver, `url`. Texto pronto no lugar do número: terceiro item da linha. Exemplo em `templates/artigo.mdx`.
- **Destino de praia (ADR-0047):** escreva "Praia mais próxima: Patacho", nunca "na praia". "Para quem é" cada praia fica em `home.mdx › regioes`.
- **Dados com fonte** (home e passeio): `dados` vira a tabela "X em dados", um fato por linha com a sua fonte. `fonte` em uma pergunta mostra o link abaixo da resposta. `mesmo_que` leva o Wikidata ou a Wikipédia do mesmo lugar: confira se é ele mesmo.
- **Levantamento da caminhada:** `levantamento: { lugar: <slug> }` num artigo calcula quantas hospedagens ficam a pé dali. Não escreva os números. Com menos de 20 medidas, a página não é publicada.

## Cidade só com conteúdo

O guia entra no ar com `home.mdx`, `destino.mdx` e 3 passeios ou o `como-chegar.mdx`, com o aviso "Hospedagens em breve". As páginas de hospedagem só existem depois da primeira publicação: no texto, não prometa o que o guia ainda não lista.
