# Qual Estadia — instruções para agentes (e humanos)

Leia antes de mudar qualquer coisa: `docs/arquitetura.md` (visão geral) e `docs/adr/` (decisões). Enquanto nada estiver em produção, uma decisão de ADR pode ser alterada editando o próprio ADR (e `docs/arquitetura.md`, se for o caso). Depois do primeiro deploy em produção, mudar uma decisão exige um ADR novo que substitua o anterior.

## Mapa do repositório

| Pasta | O que é |
|---|---|
| `apps/web` | Next.js 16 multi-domínio (portal + guias). Só **lê** dados publicados. |
| `apps/backend` | NestJS: worker BullMQ (`main.worker.ts`) com descoberta semanal do Booking e do Airbnb, `ota.verify` e preços diários, Cadastur e Overture a cada revisão nova, fotos, medições, publicação e revalidação; chama as funções dos pacotes. Migrações no pré-deploy (`main.migrate.ts`). A API chega depois. |
| `packages/domain` | Tipos e regras puras (critérios, medições, portão de publicação). Sem I/O. |
| `packages/content` | Schemas zod + loaders de YAML/JSON/MDX. |
| `packages/db` | Schema Drizzle (Postgres + PostGIS), migrações SQL e tabelas `pub.*` da versão publicada. Testes em banco efêmero (PGlite), sem Docker. |
| `packages/curation` | `curation.sync`: curadoria (YAML) → afirmações por SHA → hospedagens resolvidas; catálogo de atributos e `collection_def`. O backend chama a mesma função. |
| `packages/sources` | Contrato de fontes (§4.3) e os adaptadores do ADR-0016: coleta Booking/Airbnb, Cadastur, Overture e site oficial. Cada um devolve um lote normalizado; política de uso por fonte em `policies.ts` (ADR-0018). |
| `packages/ingest` | Importador: lote → `import_run`, bruto (`raw.record`), `external_ref`, afirmações por revisão, portões de lote, casamento com desfazer (ADR-0029) e resolução. O backend chama as mesmas funções. |
| `packages/measure` | `measure.route` (ADR-0013): rota a pé com elevação (openrouteservice) de cada hospedagem com localização exata até as âncoras → `measurement`, com duração a 4,5 km/h e classe de ladeira. |
| `packages/describe` | `describe.property` (ADR-0015): descrição da hospedagem por IA pelo guia `data/ia/descricao/`, fiel ao texto e à lista de comodidades dos anúncios, com conferência fixa e avaliador; modelos do `config.yaml` pelo OpenRouter → `property_description`. |
| `packages/media` | `media.ingest` (ADR-0009): fotos dos anúncios vinculados → conferência, deduplicação (sha256 e dHash), R2 e `media_asset` com origem e crédito. |
| `packages/publish` | `publish.destination` (ADR-0005, ADR-0021): tabelas internas → documentos no formato publicado → portões → `pub.*`; slug que segue o nome com 301, encerradas com 410, desfazer e revalidação reenviada até o site confirmar. |
| `packages/ops` | Operação (ADR-0024): alertas gravados em `ops_alert` e enviados ao grupo do Telegram (`ops.notify` no worker); checagens de estado do `sweeper.reconcile` e o sinal de vida ao Healthchecks.io. |
| `packages/catalog` | `CatalogReader`: JSON fictício ou versão publicada no banco, por `CATALOG_SOURCE`; redirects e encerradas da versão no ar. Suíte de equivalência JSON × banco. |
| `sites/` | Um registro por site: domínio, tema, navegação. |
| `data/` | Catálogo de atributos, configuração de destino, dados fictícios. |
| `content/<site>/` | MDX editorial: home, visão do destino, seleções, comparações, passeios, roteiros, quando ir, como chegar, artigos. |
| `templates/` | Modelos para copiar ao criar página/destino. O `pnpm validate` confere cada um contra o schema. |
| `docs/` | `arquitetura.md`, `adr/` (decisões) e `research/` (pesquisas de fontes e relatórios dos pilotos). |
| `tools/cli` | `pnpm qe`: `validate` (roda na CI), dados fictícios, curadoria, importação, fotos, publicação e regiões. |
| `tools/source-pilot` | Piloto das fontes: roda os adaptadores de `packages/sources` para um destino, grava em `tools/source-pilot/.data/` (fora do git) e gera o relatório em `docs/research/`. |

## Regras que não se negociam

1. **Fato sem evidência não vira texto.** Ao escrever MDX, cite fatos só por componentes (`<ListaSelecao />`, `<Hospedagem slug="…" />`, `<Resposta />`). Não escreva à mão "tem hidro", "fica a 5 min" etc.
2. **`unknown` nunca vira "não".** Ausente/desconhecido aparece como "a confirmar" e nunca satisfaz um filtro.
3. **"X min a pé" só com medição de rota ou manual.** Linha reta nunca é exibida como tempo.
4. **Dados fictícios não vão para produção.** O web lê só o publicado; rascunhos só via `@qe/catalog/diagnostics`, proibido no `apps/web`. Produção (`QE_ENV=production` ou deploy de produção da Vercel) exige `CATALOG_SOURCE=db`; senão o build e o `pnpm validate` falham. No modo banco, em produção, versão fictícia no ar também derruba o build, as leituras e o `pnpm validate`. Na Vercel, `QE_ENV` é obrigatório.
5. **Saída para reserva só por Booking e Airbnb** (ADR-0028). WhatsApp e telefone não são destino. Site oficial pode ser cadastrado, mas está desligado (`ENABLED_CHANNELS`).
6. **Preço e nota** só vêm da coleta e aparecem pelos componentes, sempre com fonte e data: preço é faixa por noite calculada de estadias coletadas, com ocupação, quantidade de datas e período da coleta (ADR-0027); notas do Booking e do Airbnb lado a lado, nunca juntas (ADR-0017). Nunca em texto escrito à mão ou gerado por IA. Única exceção de texto: em `quando-ir.mdx`, a tendência das diárias no mês (baixas, médias ou altas), com fonte e sem valor, porcentagem ou “x vezes mais caro”.
7. **Patrocínio** é sempre sinalizado e nunca muda a ordem de uma seleção editorial.

## Como fazer as tarefas comuns

- **Nova seleção editorial:** copie `templates/selecao.mdx` para `content/<site>/selecoes/<slug>.mdx`. Os critérios usam o formato de `packages/content/src/schemas.ts` (`parseCriteria`). Rode `pnpm validate`: ele confere atributos, lugares e o mínimo de resultados.
- **Fato curado (hospedagem real):** copie `templates/curadoria.yaml` para `data/curadoria/<destino>/<hospedagem>.yaml` e leia `data/curadoria/AGENTS.md`. Todo fato cita evidência; para voltar a "a confirmar", apague o fato. Rode `pnpm validate`.
- **Comodidade de anúncio → atributo:** `data/fontes/comodidades.yaml` (expressão regular → atributo da hospedagem ou do entorno). Comodidade listada vira `yes`; ausente não vira nada; "não oferecido" do Airbnb vira `no`, só em anúncio da hospedagem inteira (o Booking nunca diz "não"). Para escolher o que mapear: `pnpm qe amenities:survey <destino>` lista as comodidades do cache da coleta com a frequência e a cobertura de cada atributo (`--md` grava em `docs/research/`). Rode `pnpm validate`.
- **Importar uma fonte:** o worker faz sozinho (descoberta semanal; Cadastur e Overture quando sai revisão nova). À mão: `DATABASE_URL=… pnpm qe import <fonte> <destino>`. Lote que falha nos portões (incompleto, falhas demais, contagem caiu > 10%, campo esvaziado) fica retido; confira o motivo e rode `pnpm qe import:promote <run>`. Junção errada: `pnpm qe import:undo-merge <id>` (o par não volta a juntar sozinho).
- **Verificar links do Booking e do Airbnb (`ota.verify`):** o worker faz todo dia sozinho. À mão: `DATABASE_URL=… pnpm qe verify <destino> [booking_coleta|airbnb_coleta]` relê os anúncios com checagem de 6 dias ou mais (`--all`: todos; `--dry-run`: só lista). 404 deixa o link quebrado; erro ou bloqueio não muda nada. A mesma leitura traz a nota do anúncio (`listing_rating`) e o texto da descrição (só no bruto, para a descrição por IA). Depois, `pnpm qe publish <destino>` (o worker publica sozinho).
- **Preços (ADR-0027):** o worker coleta todo dia às 6h, no Booking (Chrome com janela; no worker, sobre um Xvfb) e no Airbnb: 3 buscas com datas em rodízio por ocupação de `destino.yaml › precos.ocupacoes` (padrão: 2 adultos). À mão: `DATABASE_URL=… pnpm qe prices <destino> [booking_coleta|airbnb_coleta] [--dry-run]` (`--dry-run` busca e conta, sem gravar; no Mac, o Booking abre uma janela do Chrome). Faixa e nível saem das amostras válidas; nunca escreva preço no MDX. Depois, `pnpm qe publish <destino>` (o worker publica sozinho).
- **Alertas no Telegram (ADR-0024):** o worker grava cada alerta em `ops_alert` e envia ao grupo com `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` e `QE_ENV`; sem elas, só no log. Para conferir o bot e o grupo: `set -a && source .env.staging.local && set +a && QE_ENV=staging pnpm qe ops:alert-test`. Grupo novo ou que virou supergrupo (o id muda): mande `/start@qualestadia_ops_bot` no grupo e leia o `chat.id` em `https://api.telegram.org/bot<token>/getUpdates`. A cada 15 min, o `sweeper.reconcile` confere o que não é falha de job (lote retido, links sem verificação, revalidação, publicação parada, listas abaixo do mínimo, fila parada): `DATABASE_URL=… pnpm qe ops:check [destino]` mostra o que estaria aberto, sem gravar nada. Worker parado: quem avisa é o Healthchecks.io (`HEALTHCHECK_PING_URL`).
- **Worker local:** `pnpm --filter @qe/backend redis:up` e `DATABASE_URL=… REDIS_URL=redis://localhost:6380 pnpm --filter @qe/backend worker`. Ele recusa Redis sem AOF e `noeviction` (ADR-0007). Na subida, já roda o que estiver vencido para os destinos do banco (descoberta com 6 dias ou mais coleta de verdade); medição só com `ORS_API_KEY` e fotos só com as `R2_*`. Filas, horários e encadeamento em `apps/backend/README.md`.
- **Medir tempo a pé:** o worker mede sozinho depois de cada importação e todo dia. À mão: `DATABASE_URL=… ORS_API_KEY=… pnpm qe measure <destino>` mede o que falta (par novo ou coordenada que mudou > 25 m); `--all` mede tudo de novo e `--dry-run` só lista, sem chamar o ORS. Rota absurda e par sem rota ficam em `job_event`. Depois, `pnpm qe publish <destino>`.
- **Descrição por IA (ADR-0015):** as regras do texto estão só no guia `data/ia/descricao/guia.md` (e nos exemplos); os modelos, em `data/ia/descricao/config.yaml`. Mudou o guia, os exemplos ou a configuração: o worker escreve todas de novo. O worker escreve sozinho depois de cada mudança no destino e todo dia (com `OPENROUTER_API_KEY`; `MARITACA_API_KEY` se uma passada usa `provedor: maritaca`). À mão: `DATABASE_URL=… OPENROUTER_API_KEY=… pnpm qe describe <destino> --dry-run --out amostra.md` escreve sem gravar e gera a amostra para ler (`--plan` só conta, `--slug` escolhe, `--all` reescreve). Para escolher modelos: `pnpm qe describe:compare <destino> --configs a.yaml,b.yaml --out <pasta>` (configurações da rodada em `data/ia/descricao/comparacao/`; `--referencia data/ia/descricao/comparacao/referencia.yaml` roda a amostra de referência, com o que cada texto precisa acertar) (leitura às cegas em `leitura.md`, chave em `chave.md`). O texto só vai ao site com `destino.yaml › descricao.publicar: true`, ligado depois de ler a amostra do destino. Nunca escreva a descrição à mão: hospedagem com texto próprio usa `resumo` na curadoria.
- **Publicar um destino:** `DATABASE_URL=… R2_MEDIA_PUBLIC_URL=… pnpm qe publish <destino> --dry-run` mostra o que entraria (publicadas, rascunhos por motivo, diferenças, slugs trocados, listas abaixo do mínimo); sem `--dry-run`, põe no ar e revalida o site se `REVALIDATE_URL` e `REVALIDATE_SECRET` estiverem definidos. Conteúdo igual ao no ar não cria versão.
- **Desfazer uma publicação:** `pnpm qe publish:list <destino>` e `pnpm qe publish:undo <destino> [versão]`. Depois disso a publicação fica segura até você corrigir os dados e rodar `pnpm qe publish <destino> --force`.
- **Nova comparação:** copie `templates/comparacao.mdx` para `content/<site>/comparacoes/<slug>.mdx`. São dois lados, com os mesmos critérios das seleções; números, notas, mapa e hospedagens saem dos dados. Lado sem `criterios` = fora do guia (outra cidade). Para comparar de 3 a 6 opções (“qual a melhor piscina”), use `assunto` e nenhum `criterios`. Rode `pnpm validate`.
- **Novo passeio ou trilha:** copie `templates/passeio.mdx` para `content/<site>/passeios/<slug>.mdx`. Exige duas fontes e o dia da conferência; trilha exige também distância, dificuldade, situação do acesso e fonte. Rode `pnpm validate`.
- **Perguntas de “O que fazer”:** as básicas saem das fichas dos passeios; as escritas ficam em `home.mdx › perguntas_passeios`.
- **Como chegar:** copie `templates/como-chegar.mdx` para `content/<site>/como-chegar.mdx` (um por cidade). A página, o item do menu, a home e o sitemap aparecem sozinhos quando o arquivo existe. Rode `pnpm validate`.
- **Quando ir:** copie `templates/quando-ir.mdx` para `content/<site>/quando-ir.mdx` (um por cidade). Clima só da normal climatológica do INMET, com a estação e a distância; movimento e diárias são leitura do guia, com fontes. Os gráficos, o item do menu, a home e o sitemap saem do arquivo. Evento com data certa leva `de` e `ate`. Rode `pnpm validate`: ele avisa quando um evento já passou.
- **Roteiros:** toda cidade usa as mesmas durações: 1, 2, 3 e 5 dias. Copie `templates/roteiros.mdx` para `content/<site>/roteiros.mdx` (quantos dias ficar) e `templates/roteiro.mdx` para `content/<site>/roteiros/<n>-dias.mdx` (`1-dia`, `2-dias`…). Cada página é um plano próprio, com deslocamento medido e um plano B por dia; a tabela, os cartões, o mapa e a seção da home saem dos arquivos. Exige três fontes. Rode `pnpm validate`: ele avisa quando falta uma duração.
- **Mapa de um passeio:** `lugar` (onde é) e `pontos_no_mapa` (paradas, embarques) apontam para `geografia.yaml › lugares`. Coordenada só do OSM ou de outra fonte conferível, nunca de cabeça.
- **Menu dos guias:** um só para todos (`sites/index.ts › guideNav`). “O que fazer”, “Roteiros” e “Comparações” aparecem sozinhas quando a cidade tem 3 páginas ou mais na seção (“Roteiros” pede também o `roteiros.mdx`); “Quando ir” e “Como chegar”, quando têm o arquivo; “Hospedagens”, quando há versão publicada.
- **Novo artigo:** `templates/artigo.mdx` → `content/<site>/guia/<slug>.mdx`. Resposta, foto, `roteiro` (por dia e período, com link para os passeios), `dados`, perguntas e fontes são opcionais, e cada bloco some se faltar. Um artigo por pergunta real (“com chuva”, “sem carro”, “com crianças”, “à noite”), com a pergunta no título.
- **Hospedagens nas páginas de conteúdo:** todo artigo, roteiro, “Quando ir”, “Como chegar” e “O que fazer” mostra sozinho até 4 hospedagens, as mais perto da âncora principal. Para seguir o assunto da página, use `hospedagens` no frontmatter (`titulo`, `motivo`, `filtros` com os slugs de `destino.yaml`, `ate_min`). A ordem é sempre a do guia. Página nova de conteúdo no `apps/web` usa `<StayPicksSection />` (`components/stays.tsx`). Rode `pnpm validate`.
- **Levantamento da caminhada:** um artigo com `levantamento: { lugar: <slug> }` calcula dos dados publicados quantas hospedagens ficam a pé daquele lugar, por região e por ladeira. Não escreva os números no texto: eles mudam a cada publicação. Com menos de 20 medidas, a página não é publicada e o `pnpm validate` avisa.
- **Dados com fonte (home e passeio):** `dados` vira a tabela “X em dados”, um fato por linha com a sua fonte; `fonte` em uma pergunta mostra o link logo abaixo da resposta. `mesmo_que` leva o Wikidata ou a Wikipédia do mesmo lugar: confira se é ele mesmo antes de colar.
- **Metadados de página nova no `apps/web`:** use `pageMetadata` (`lib/metadata.ts`) e as entidades de `lib/entities.ts`. Nunca escreva `robots: undefined`: isso apaga o `noindex` do staging.
- **Novo filtro num destino:** o atributo precisa existir em `data/atributos.yaml`; depois adicione em `data/destinos/<slug>/destino.yaml › filtros`. Não mexe em código.
- **Novo atributo:** adicione em `data/atributos.yaml` (chave snake_case, escopo, tipo). Só muda código se for um **tipo** novo de valor.
- **Novo destino:** `templates/destino.yaml` + `templates/geografia.yaml` (regiões e lugares) + `templates/home.mdx` → `content/<slug>/home.mdx` + `destino.mdx` + registro em `sites/index.ts`. Critérios de aceite em `docs/arquitetura.md §6`.
- **Cidade só com conteúdo (sem hospedagens publicadas):** o guia entra no ar sozinho quando existem `home.mdx`, `destino.mdx` e 3 passeios ou o `como-chegar.mdx`, com o aviso “Hospedagens em breve”. Páginas de hospedagem respondem 404 e somem do menu e dos sitemaps até o primeiro `pnpm qe publish <destino>`. No texto, não prometa hospedagens que o guia ainda não lista. Página nova de hospedagem no `apps/web` usa `getStaysBundle` e `guidesWithStays`; de conteúdo, `getBundle` e `publishedGuides`.
- **Regiões de um destino:** em `data/destinos/<slug>/geografia.yaml`, cada região lista bairros do OSM; o contorno é gerado, não desenhado. `na_frase` diz como a região entra numa frase ("na zona rural de Tiradentes"), para a descrição por IA; o `pnpm validate` a exige quando o destino publica descrições. Mudou bairro ou raio: `pnpm qe geo:regions <slug>` e suba o `regioes.geojson` junto (o `pnpm validate` acusa contorno desatualizado). O `curation:sync` grava regiões e lugares e põe cada hospedagem na região da coordenada dela.
- **Hospedagem fictícia:** edite `data/demo/<slug>.json` (modelo em `templates/hospedagem.yaml`); volume extra com `pnpm qe demo:generate <slug>` e `DEMO_VOLUME=1`. O `id` da hospedagem e dos links é uuid; no demo, uuid v5 de `property:<destino>/<slug>` e `link:<destino>/<slug>/<canal>[/<quarto>]` (`demoUuid` em `tools/cli`).
- **Site lendo do banco, local:** `pnpm --filter @qe/db db:up`, `DATABASE_URL=postgres://qe:qe@localhost:5433/qe pnpm --filter @qe/db db:migrate`, `DATABASE_URL=… pnpm qe demo:load` (todos os destinos) e `CATALOG_SOURCE=db DATABASE_URL=… pnpm dev`. O `demo:load` recusa staging e produção. Guia sem versão publicada no banco abre só com o conteúdo (ver “Cidade só com conteúdo”).
- **Site de staging na Vercel:** https://qualestadia.vercel.app (portal; num guia, `?__site=tiradentes` na primeira página; os links entre o portal e os guias já levam o `?__site=`, `crossSiteUrl`), com a senha `STAGING_SITE_PASSWORD` do `.env.staging.local` (qualquer usuário). Cada merge na `main` atualiza; cada PR ganha um endereço próprio, com os mesmos dados. O worker avisa o site a cada publicação (`REVALIDATE_URL`). Enquanto não há produção, o deploy de produção da Vercel é o staging (ADR-0025).
- **Site local com os dados reais do staging:** `set -a && source .env.staging.local && set +a` e `CATALOG_SOURCE=db DATABASE_URL=$STAGING_WEB_URL pnpm dev`. Mostra a versão publicada no staging (`pnpm qe publish <destino>` com `DATABASE_URL=$STAGING_WORKER_URL`).

## Comandos

```bash
pnpm dev                      # http://localhost:3000 (portal) · http://tiradentes.localhost:3000 (guia)
pnpm validate                 # schemas, referências, mínimos — roda na CI
pnpm typecheck && pnpm test   # tipos e testes de domínio
pnpm --filter web build       # build de produção (com CATALOG_SOURCE=json, só fora de produção)
pnpm --filter @qe/db db:generate  # nova migração a partir do schema (nunca edite uma migração já aplicada)
pnpm --filter @qe/db db:up        # Postgres + PostGIS local em Docker (porta 5433)
pnpm qe demo:load [destino]       # publica o JSON fictício no banco de DATABASE_URL (só local); sem destino, todos
CATALOG_SOURCE=db DATABASE_URL=… pnpm validate  # confere o conteúdo contra a versão no ar do banco
DATABASE_URL=… pnpm qe curation:sync <sha> [destino] [--dry-run]  # curadoria DO COMMIT → banco (qe_worker); recusa commit antigo
DATABASE_URL=… pnpm qe import <fonte> <destino> [--from <lote.json>] [--dry-run]  # coleta e importa (qe_worker); cache em .cache/sources/
DATABASE_URL=… pnpm qe import:promote <run> | import:undo-merge <id>               # promove lote retido · desfaz junção
DATABASE_URL=… pnpm qe verify <destino> [fonte] [--limit n] [--all] [--dry-run]     # ota.verify: relê os anúncios vinculados (qe_worker)
DATABASE_URL=… pnpm qe prices <destino> [fonte] [--dry-run]                          # price.collect: buscas com datas do rodízio de hoje (qe_worker)
DATABASE_URL=… REDIS_URL=… pnpm --filter @qe/backend worker                       # worker BullMQ (descoberta, ota.verify, Cadastur/Overture, fotos, medições, publicação)
DATABASE_URL=… R2_…=… pnpm qe media:ingest <destino> [--limit n] [--all] [--dry-run]  # fotos dos anúncios → R2 (qe_worker); --all ignora a espera de 7 dias
DATABASE_URL=… ORS_API_KEY=… pnpm qe measure <destino> [--limit n] [--all] [--dry-run]  # tempo a pé até as âncoras (qe_worker)
DATABASE_URL=… OPENROUTER_API_KEY=… pnpm qe describe <destino> [--limit n] [--slug s] [--all] [--dry-run] [--plan] [--out amostra.md]  # descrição por IA (qe_worker)
DATABASE_URL=… OPENROUTER_API_KEY=… pnpm qe describe:compare <destino> --configs a.yaml,b.yaml [--limit 20] [--seed n] [--referencia r.yaml] --out <pasta>  # teste comparativo, sem gravar
DATABASE_URL=… pnpm qe publish <destino> [--dry-run] [--force]                     # monta e põe no ar a versão do destino (qe_worker)
DATABASE_URL=… pnpm qe publish:undo <destino> [versão] | publish:list <destino> | publish:revalidate
pnpm qe geo:regions <destino>     # contornos das regiões (regioes.geojson) a partir dos bairros do OSM listados no geografia.yaml
TELEGRAM_BOT_TOKEN=… TELEGRAM_CHAT_ID=… pnpm qe ops:alert-test [--db]  # confere o envio dos alertas; --db grava um alerta em DATABASE_URL e envia os pendentes
DATABASE_URL=… pnpm qe ops:check [destino]  # alertas de estado que o sweeper abriria agora (só lê)
pnpm qe amenities:survey <destino> [--md] [--min n]  # comodidades dos anúncios no cache da coleta: frequência e atributo do mapa
```

**Nada vai direto na `main`.** Toda mudança (código, conteúdo, curadoria, docs) sai de uma branch, passa no `pnpm check` e entra por PR com a CI verde. A `main` é o que o worker do staging roda e o que vai para produção; commit ou push direto nela, mesmo pequeno, fica sem revisão e pode quebrar o build de todos.

Antes de abrir PR: `pnpm check`. Texto público em português do Brasil, tom direto, sem superlativos.

**Idioma:** código em inglês (identificadores, nomes de arquivos e pastas, tipos, campos de dados internos, mensagens de log e de erro técnico). Português só em documentação (`docs/`, comentários), texto exibido no site e arquivos editados pela curadoria (`content/`, `data/*.yaml`).
