# ADR-0038 — Notícia do dia, escrita por IA e publicada sem aprovação

- **Status:** Aceita
- **Data:** 2026-12-28
- **Complementa:** [ADR-0010](0010-editorial-em-mdx.md) (conteúdo editorial só no repositório) e [ADR-0025](0025-ci-codeowners-ambientes.md) (produção só pela promoção): a notícia do dia é a exceção às duas.

## Contexto
O Google Notícias, o Discover e os assistentes de IA dão preferência a páginas recentes, com data, autor e fontes. Os guias só tinham conteúdo permanente. Escrever 30 notícias de uma vez não serve: ou são fatos velhos, ou são fatos que ainda não aconteceram. E uma notícia que espera PR, CI e promoção chega tarde.

## Decisão
- **Duas origens, uma seção.** `/noticias` junta as notícias com data marcada (`content/<destino>/noticias/*.mdx`, revisadas em PR, visíveis a partir de `publicar_em`) e as do dia, que o worker escreve e grava em `pub.news`. A seção entra no menu com 3 notícias no ar.
- **Dia sim, dia não.** Em cada destino, nunca há notícia em dois dias seguidos. O `news.daily` roda todo dia às 07:20 de Brasília, antes do IndexNow, porque também avisa o site da notícia com data marcada. No dia dela, na véspera e no dia seguinte a qualquer notícia, não procura nem gasta com IA. Se um dia de notícia termina sem fato bom, tenta no dia seguinte.
- **Dia sem notícia é normal.** Sem fato novo, ou com a conferência reprovada três vezes, não sai nada.
- **Sem aprovação antes.** Gabriel, que assina, decidiu publicar direto. A notícia chega a produção sem passar pela `main`: é só texto no banco, e nenhum código vai junto. Cada uma gera um aviso no Telegram com o link e o comando que a tira do ar (`pnpm qe news:withdraw`).
- **De onde vêm os fatos.** O RSS da busca de notícias do Bing acha as páginas dos últimos 5 dias, com as buscas de `destino.yaml › noticias.buscas`. O worker lê cada página no site do veículo, só em endereço público. A busca do Google foi descartada: devolve endereços que muitas vezes não chegam ao veículo.
- **Conferência.** O modelo aponta o trecho literal da fonte para cada fato. Regras fixas exigem dois sites diferentes, trechos e números presentes nas páginas citadas, e recusam cópia, preço, propaganda e assunto policial. Depois, um modelo de outra família compara a notícia com as páginas. Guia, avaliador e modelos ficam em `data/ia/noticias/`.
- **Texto do banco é texto puro.** Vem de páginas de terceiros, então nunca passa pelo MDX, que executa código.
- **Transparência.** A página traz autor, data, fontes com link e a informação de que o texto teve ajuda de IA. A página Sobre explica o processo.
- **Google.** `NewsArticle` no `schema.org`, `sitemap-noticias.xml` com as marcas de notícia nas dos últimos 2 dias e `max-image-preview:large` em produção.
- **Staging.** Com `QE_COLLECT=off` o job não roda. As de data marcada aparecem em até 24 horas.

Revisão de 2026-12-29: o intervalo passa a ser por destino, em `destino.yaml › noticias.intervalo_dias`. O padrão continua 2 (dia sim, dia não). Paraty e Gramado usam 3. São Miguel dos Milagres não busca notícias: o bloco `noticias` saiu do `destino.yaml` dele com a mudança para a praia mais próxima (ADR-0047). Ele vale para a busca do worker; os arquivos com data marcada seguem a data deles.

## Consequências
- Um erro pode ficar no ar até alguém ler o aviso. É o risco aceito com a publicação direta; a retirada leva um comando.
- O RSS do Bing não tem contrato nem garantia, e os termos dele restringem o uso automatizado. Se parar ou for vetado, só `packages/news/src/reader.ts` muda. Todas as buscas falhando vira alerta.
- Custo observado em dezembro de 2026: de US$ 0,05 (aprovada de primeira) a US$ 0,20 (três tentativas) por dia em que o worker procura notícia, em cada cidade.
- O build da promoção lê o banco antes de o worker aplicar a migração. Por isso o leitor trata `pub.news` inexistente como lista vazia.
- Aparecer no Google Notícias não é garantido: o Google decide.
