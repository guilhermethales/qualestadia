# Arquitetura do Qual Estadia — MVP

> Versão 1 · 2026-12-18 · Decisões fechadas no grilling de arquitetura (Guilherme).
> Cada decisão tem um ADR curto em [`docs/adr/`](adr/README.md). Este documento é a visão de conjunto; os ADRs são a referência quando algo for questionado.

## Sumário

0. [Contexto, premissas e decisões adiadas](#0-contexto-premissas-e-decisões-adiadas)
1. [Arquitetura e stack do MVP](#1-arquitetura-e-stack-do-mvp)
2. [Diagramas: fluxo de dados, topologia, deploy e monorepo](#2-diagramas)
3. [Modelo de dados, filtros e consultas](#3-modelo-de-dados-filtros-e-consultas)
4. [Importação, curadoria e publicação](#4-importação-curadoria-e-publicação)
5. [URLs, renderização, indexação, analytics e colaboração com IA](#5-urls-renderização-indexação-analytics-e-colaboração-com-ia)
6. [Plano incremental e fatia completa em Tiradentes](#6-plano-incremental)

---

## 0. Contexto, premissas e decisões adiadas

**Produto.** `qualestadia.com.br` é o portal: o visitante busca um destino, lê uma visão geral e segue para o guia da cidade. Cada guia tem domínio e marca próprios, catálogo, filtros locais, fichas de hospedagem, seleções editoriais e saída para reserva (Booking e Airbnb no lançamento; site oficial previsto e desligado — ADR-0028). Destinos iniciais: Tiradentes, São Miguel dos Milagres e Gramado; Paraty serve de teste do modelo.

**Equipe.** Guilherme lidera tecnologia; Gabriel lidera produto e relacionamento com hospedagens e contribui tecnicamente. Ambos trabalham com IA. O Gabriel publica páginas e fatos curados por pull request.

**Premissas assumidas**

| Premissa | Consequência |
|---|---|
| pt-BR e BRL apenas | Sem `hreflang` nem multi-moeda no MVP |
| 100–600 hospedagens por destino (Cadastur 3º tri/2026: Tiradentes 92, Milagres 67 + Porto de Pedras 46 + Passo de Camaragibe 24, Gramado 164 + Canela 40, Paraty 224) | Filtros em SQL bastam; sem busca dedicada |
| Tráfego inicial baixo e majoritariamente orgânico | Páginas estáticas com revalidação; custo de infraestrutura mínimo |
| Sem contas de usuário | Sem autenticação pública |
| Receita futura: clique afiliado e slots "Patrocinado" (sinalizados, nunca alteram a ordem de uma seleção editorial) | O clique de saída é a métrica central desde o dia 1 |
| Sem afiliado aprovado e sem API de Booking/Airbnb | Sem comissão no lançamento; preço só como faixa por noite a partir de datas coletadas, com fonte e período ([ADR-0027](adr/0027-preco.md)) |
| O sistema deve ser principalmente automatizado | Anúncios do Booking e do Airbnb são encontrados e verificados por coleta (API de terceiros ou scraping), apesar de os termos proibirem acesso automatizado (Booking A15.2; Airbnb 11.1) — risco aceito no [ADR-0017](adr/0017-booking-airbnb-coleta.md) |
| Google Maps Platform só permite guardar `place_id` (lat/lng por até 30 dias; sem nomes, endereços, avaliações, fotos nem durações de rota) | Google Places entra **sob demanda** (ADR-0016): só desempata conflito de localização (ADR-0019) |

**Decisões adiadas (não implementar sem nova decisão)**

| Tema | Situação | Onde está a proposta |
|---|---|---|
| Licença ODbL (Cadastur/OSM) | Exige atribuição e, possivelmente, compartilhar a parte derivada da base. **Validação jurídica antes do lançamento público.** | [ADR-0016](adr/0016-fontes-de-hospedagens.md) |
| Domínios e marcas dos guias | A registrar quando os nomes forem escolhidos (padrão: marca local descritiva + selo "um guia Qual Estadia") | [ADR-0001](adr/0001-guias-em-dominios-proprios.md) |
| Programas de afiliados (Booking via CJ/Awin, Expedia, Decolar) | Ainda não aprovados. **Pedir a adesão do Booking já**: é a receita do clique. Risco: a coleta automatizada do Booking (ADR-0017) pode atrapalhar a aprovação ou levar a descredenciamento | [§5.6](#56-atribuição-de-reservas-e-comissões) |

---

## 1. Arquitetura e stack do MVP

### 1.1 Proposta principal

| Camada | Escolha | Por quê |
|---|---|---|
| Web (portal + guias) | **Next.js (App Router), uma aplicação multi-domínio, um projeto Vercel** | Experiência da equipe; ISR com revalidação por tag; abrir um destino = config + domínio |
| Leitura de dados pelo web | **Leitura direta da versão publicada** de cada destino (tabelas `pub.*`, ADR-0005) via `packages/catalog` (Drizzle), usuário read-only | Site majoritariamente leitura, servido de cache; sem salto de rede nem contrato extra; o site fica de pé se o backend cair |
| Backend de escrita | **NestJS** em `apps/backend`, duas entradas: `main.api.ts` (rotas internas, health, Bull Board) e `main.worker.ts` (consumidores e agendadores) | Jobs longos (importação, rotas, mídia) fora do deploy do site; módulos e DI do Nest encaixam no contrato de fontes |
| Fila e agendamento | **Redis + BullMQ** (job schedulers do próprio BullMQ) | Tecnologia conhecida; retries, concorrência, prioridades e painel prontos |
| Banco | **PostgreSQL + PostGIS** no Railway | Espacial nativo (`geography`, `ST_DWithin`, KNN); mesma rede do worker |
| Acesso a dados | **Drizzle** com migrações SQL versionadas | Tipos + SQL explícito para PostGIS; funciona no Next e no Nest |
| Mídia | **Cloudflare R2** em dois buckets (fotos públicas aprovadas; evidências privadas) + **next/image** (fotos do R2 direto do domínio de mídia, sem o otimizador da Vercel, ADR-0031; fotos editoriais locais otimizadas) | Sem custo de egress; um pipeline de imagem para todos os domínios; evidência nunca fica no bucket público |
| Conteúdo editorial | **MDX no repositório** | PR + preview + CI; a IA edita com naturalidade |
| Fatos curados | **YAML no repositório**, com evidência por fato, sincronizado pelo worker | Sem sistema novo; histórico e revisão em PR |
| Analytics | **PostHog** (já usado pela equipe) + tabela própria de cliques | Funil por destino/página/hospedagem/canal; relatórios para pousadas a partir do banco |
| Erros e operação | **Sentry**, Bull Board, tabelas `import_run`/`job_event`, views `ops_*`, alertas e resumo diário num grupo do Telegram | Observabilidade sem painel próprio |
| Rotas a pé e elevação | **OpenRouteService** (foot-walking, `elevation=true`) | Durações podem ser guardadas (Google proíbe); dá subida/descida para inclinação |

Unidades de deploy: **3 serviços** — `web` (Vercel), `backend-api` e `backend-worker` (Railway, mesma imagem) — mais **Postgres/PostGIS** e **Redis** gerenciados no Railway, **R2** na Cloudflare. Dois ambientes: `staging` e `production` (§5.10).

### 1.2 Alternativas decisivas comparadas

| Decisão | Escolhida | Alternativa | Por que não agora | O que faria mudar |
|---|---|---|---|---|
| Topologia | Domínio próprio por guia | Subdiretórios em `qualestadia.com.br/tiradentes` | Subdiretório concentra autoridade e simplifica analytics, mas enfraquece a marca local. A decisão foi pela identidade local. | Guias sem tração orgânica após 6–9 meses enquanto o portal cresce → migrar para subdiretório com 301 página a página (§5.9) |
| Web ↔ dados | Next lê a versão publicada | Next → API Nest em toda página | Camada extra, DTOs versionados e acoplamento de disponibilidade, sem ganho com um único cliente | Surgir um 2º cliente (app, parceiro) ou cotação ao vivo por data → Nest expõe API reutilizando `packages/catalog` |
| Fila | Redis/BullMQ | pg-boss (fila no Postgres); Trigger.dev/Inngest | pg-boss enfileira na mesma transação, mas a equipe prefere BullMQ. Trigger.dev tiraria Railway e Redis, mas adiciona fornecedor e custo por execução. | Operar fila e worker virar fardo → migrar jobs para Trigger.dev |
| Curadoria | YAML no repo + PR | Directus sobre o mesmo Postgres; admin próprio | Sem sistema novo no MVP | Curadoria semanal por alguém sem git, ou > ~300 PRs de curadoria/mês → painel (§5.12) |
| ORM | Drizzle | TypeORM (experiência da equipe), Prisma, Kysely | TypeORM e Prisma são fracos com PostGIS e no Next; Kysely não gera migrações | — |

### 1.3 Componentes adiados e gatilhos de adoção

| Componente | Status | Gatilho para adotar |
|---|---|---|
| API pública | Adiada | 2º cliente (app, parceiro, widget para pousadas) |
| RabbitMQ / broker | Adiado | Consumidores em vários serviços/linguagens, fan-out de eventos para parceiros, ou throughput sustentado que BullMQ não atenda |
| Cache distribuído | Adiado (Redis existe só para filas) | Cotações por data consultadas ao vivo, ou rate limit compartilhado entre réplicas |
| CMS | Adiado | Editor sem git com frequência semanal |
| Busca dedicada (Meilisearch/Typesense) | Adiada | Busca textual entre destinos, tolerância a erro de digitação, > ~5 mil hospedagens, ou contagem de facetas com p95 > 300 ms |
| Painel de curadoria | Adiado | Ver §5.12 |
| Metabase | Adiado | Quando o resumo no Telegram não bastar |

---

## 2. Diagramas

### 2.1 Fluxo dos dados até as páginas

```mermaid
flowchart LR
  subgraph Fontes
    OTA[Booking · Airbnb<br/>coleta*: hospedagens da cidade,<br/>link, quartos, comodidades, fotos]
    CAD[Cadastur XLSX<br/>trimestral]
    OVT[Overture Places<br/>release mensal]
    SITE[Site oficial<br/>scraping + IA]
    ORS[OpenRouteService<br/>rotas + elevação sobre OSM]
    YAML[data/curadoria/*.yaml<br/>fatos + evidências]
    MDX[content/**/*.mdx<br/>editorial + critérios]
    FUT[Futuro: Booking Demand API<br/>Reserva: Google Places]
  end

  subgraph Worker[backend-worker · NestJS + BullMQ]
    DISC[descobrir] --> NORM[normalizar] --> MATCH[casar<br/>duplicatas] --> ENR[enriquecer<br/>sugestões]
    ENR --> PROP[propostas]
    SYNC[sync curadoria<br/>por SHA] --> RES[resolver<br/>precedência]
    MEAS[medições] --> RES
    RES --> GATE{portões}
    GATE --> PUB[(pub.* versão publicada<br/>por destino)]
    PUB --> REVAL[revalidar tags]
  end

  OTA & CAD & OVT --> DISC
  SITE & OTA --> ENR
  ORS --> MEAS
  PROP -->|robô abre PR| GH[GitHub PR<br/>Gabriel + IA revisam]
  GH -->|merge| YAML
  YAML --> SYNC
  MDX -->|deploy| WEB
  MDX -->|critérios| SYNC

  PUB --> CAT[packages/catalog<br/>CatalogReader]
  CAT --> WEB[apps/web · Next ISR]
  REVAL -->|/api/revalidate| WEB
  WEB --> IR[/ir/:link → outbound_click + PostHog/]
  IR --> OUT[Booking · Airbnb]
```

`*` coleta por API de terceiros ou scraping próprio; ligada para Booking e Airbnb (ADR-0017, ADR-0018). Fontes de hospedagens: ADR-0016.

### 2.2 Topologia dos sites

```mermaid
flowchart TB
  U((Visitante)) --> P[qualestadia.com.br<br/>portal: escolher destino]
  U --> G1[pousadasdetiradentes.com.br*<br/>guia: escolher hospedagem]
  U --> G2[guia de São Miguel dos Milagres*]
  U --> G3[guia de Gramado*]
  P -- link contextual + distinct_id --> G1 & G2 & G3
  G1 -- página "outros destinos" --> P
  subgraph Vercel[1 projeto Vercel · apps/web]
    MW[middleware: host → site] --> APP["app/[site]/..."]
  end
  P & G1 & G2 & G3 --> MW
```

`*` nomes ilustrativos; domínios ainda não registrados. Staging: `<slug>.staging.qualestadia.com.br`, protegido e `noindex`.

### 2.3 Unidades de deploy

```mermaid
flowchart LR
  subgraph Vercel
    WEB[web · Next.js<br/>região de funções = região do Railway]
  end
  subgraph Railway[Railway · staging e production]
    API[backend-api<br/>/internal/*, health, Bull Board]
    WK[backend-worker<br/>BullMQ consumers + schedulers]
    PG[(Postgres + PostGIS<br/>+ PgBouncer)]
    RD[(Redis)]
  end
  subgraph Cloudflare
    R2[(R2 · qe-media público<br/>+ qe-evidence privado)]
    DNS[DNS]
  end
  GHA[GitHub Actions] -->|curation sync, import manual| API
  WEB -->|read-only| PG
  WEB -->|insert outbound_click| PG
  API --> RD --> WK
  WK --> PG & R2
  WK -->|revalidate| WEB
  WEB -->|next/image| R2
```

O Railway não tem região na América do Sul: as funções do Next rodam na mesma região do banco. Produção no Railway us-east4, com as funções da Vercel em `iad1` (ADR-0025). O visitante recebe páginas da CDN, então a distância não aparece para ele.

### 2.4 Árvore do monorepo (pnpm + Turborepo)

```
qualestadia/
├─ apps/
│  ├─ web/                    Next: portal + guias (multi-domínio)
│  │  ├─ proxy.ts             host → site; 301 de slug antigo e 410 de encerrada (§5.2)
│  │  └─ app/[site]/…         rotas (§5.1); /ir, /encerrada, /api/revalidate, sitemaps
│  └─ backend/                NestJS
│     ├─ src/main.api.ts      /internal/*, health, Bull Board (ainda não existe)
│     ├─ src/main.worker.ts   consumidores e agendadores BullMQ
│     ├─ src/services.ts      ota.verify, publicação, revalidação e agendamentos
│     └─ src/processors.ts    um consumidor por fila
├─ packages/
│  ├─ db/                     schema Drizzle, migrações SQL, tabelas pub.* versionadas
│  ├─ catalog/                CatalogReader (json | db), filtros, coleções, rankings
│  ├─ curation/               curation.sync: curadoria → afirmações → valores resolvidos
│  ├─ domain/                 tipos e regras puras: precedência (precedence.ts), elegibilidade, validade, portões
│  ├─ sources/                contrato (contract.ts), política por fonte (policies.ts) e adaptadores
│  ├─ ingest/                 importador: lote → import_run, bruto, external_ref, afirmações, casamento, resolução
│  ├─ describe/               describe.property: escrita e conferência da descrição da ficha (ADR-0036)
│  ├─ news/                   news.daily: notícia do dia, escrita e conferida contra as páginas (ADR-0038)
│  ├─ media/                  media.ingest: fotos dos anúncios → R2 e media_asset (ADR-0009)
│  ├─ publish/                publish.destination: tabelas internas → portões → pub.*; redirects, desfazer, revalidação
│  ├─ ops/                    alertas (ops_alert), envio pelo Telegram e checagens do sweeper (ADR-0024)
│  ├─ content/                schemas zod de MDX/YAML, loaders, validadores de CI
│  └─ ui/                     componentes compartilhados + temas por site
├─ sites/                     <slug>.ts: domínio, tema, nav, páginas extras
├─ content/<slug>/            MDX: home, destino (portal), guia/, selecoes/, comparacoes/, passeios/, roteiros/, roteiros, quando-ir, como-chegar
├─ data/
│  ├─ destinos/<slug>/        destino.yaml (filtros, âncoras, regras)
│  ├─ curadoria/<slug>/       <hospedagem>.yaml (fatos + evidências)
│  ├─ fontes/comodidades.yaml comodidade de anúncio → atributo (lido pelo importador)
│  └─ demo/<slug>.json        catálogo fictício no formato publicado
├─ templates/                 hospedagem.yaml, curadoria.yaml, selecao.mdx, comparacao.mdx, passeio.mdx, roteiros.mdx, roteiro.mdx, quando-ir.mdx, como-chegar.mdx, artigo.mdx, home.mdx, destino.yaml (validados pelo `pnpm validate`)
├─ tools/
│  ├─ cli/                    `pnpm qe`: validate, demo:*, curation:sync, import*, media:ingest, publish*, geo:regions, ops:alert-test, ops:check
│  └─ source-pilot/           piloto de fontes por destino (saída bruta em .data/, fora do git)
├─ docs/                      arquitetura.md, adr/, research/ (pesquisas e pilotos), runbooks/
├─ AGENTS.md                  (+ AGENTS.md por pasta)
└─ .github/                   workflows, CODEOWNERS, templates de PR
```

---

## 3. Modelo de dados, filtros e consultas

### 3.1 Princípios

1. **Três camadas de armazenamento** (ADR-0012): colunas relacionais para o núcleo comum; relações tipadas e configuráveis para atributos; JSONB só para payload bruto e extras sem filtro.
2. **Afirmação → valor resolvido → view publicada.** Toda informação entra como `claim` (afirmação com fonte, evidência e data). O resolvedor escolhe o valor vigente por precedência e grava nas tabelas resolvidas com ponteiro para o `claim`. A publicação copia o resultado que passou nos portões para as tabelas `pub.*`, numa versão por destino. O web lê só a versão publicada.
3. **Quatro estados explícitos** para todo atributo: `yes`, `no`, `unknown`, `not_applicable`. A ausência de linha equivale a `unknown`. Nada é inferido de zero ou de vazio.
4. **Unidades canônicas no banco**: distância em metros (`int`), duração em segundos (`int`), desnível em metros (`int`), inclinação em % (`numeric(5,2)`), dinheiro em centavos de BRL (`bigint`). Conversão só na exibição.

### 3.2 Entidades e relações

```mermaid
erDiagram
  destination ||--o{ destination_municipality : abrange
  destination ||--o{ region : contém
  destination ||--o{ place : contém
  destination ||--o{ destination_attribute : habilita
  destination ||--o{ place_rule : define
  attribute_definition ||--o{ destination_attribute : "é habilitado em"
  attribute_definition ||--o{ attribute_value : tipa
  property ||--o{ room_type : tem
  property ||--o{ attribute_value : "atributo (propriedade/entorno)"
  room_type ||--o{ attribute_value : "atributo (quarto)"
  place ||--o{ attribute_value : "característica (lugar)"
  property ||--o{ service_offering : oferece
  property ||--o{ measurement : "medida a partir de"
  place ||--o{ measurement : "alvo de"
  place ||--o{ place_observation : "observado em"
  place ||--o{ place_seasonality : "costuma ter"
  property ||--o{ media_asset : tem
  property ||--o{ booking_link : "reserva via"
  property ||--o{ external_ref : "é conhecido como"
  source ||--o{ external_ref : identifica
  source ||--o{ claim : afirma
  claim }o--o| evidence : comprova
  external_ref ||--o{ price_quote : "amostras de preço"
  external_ref ||--o| listing_rating : "nota"
  booking_link ||..o{ outbound_click : "registra (sem FK)"
```

| Grupo | Tabelas |
|---|---|
| Geografia | `destination` (slug, nome, polígono, status), `destination_municipality` (código IBGE, usado no filtro do Cadastur), `region` (polígono; tipo: centro histórico, bairro, praia, município), `place` (pontos de interesse e lugares: igreja, praça, estação, cais, praia, embarque, supermercado; ponto ou polígono; `is_anchor`; `osm_ref`), `route` (rotas turísticas como LineString, ex.: Rota Ecológica dos Milagres) |
| Hospedagem | `property` (núcleo), `room_type` (categoria de quarto **ou** unidade inteira), `service_offering`, `booking_link`, `media_asset` |
| Atributos | `attribute_definition`, `attribute_enum_value`, `destination_attribute`, `attribute_value` |
| Medições | `measurement`, `place_rule` (regras como "praia de banho mais próxima"), view `measurement_effective` |
| Lugares variáveis | `place_observation`, `place_seasonality` |
| Proveniência | `source`, `external_ref`, `property_merge` (histórico de junções, ADR-0029), `raw.record` (schema separado, com TTL), `claim`, `evidence`, `proposal` |
| Publicação | `publication` (versões por destino), `pending_revalidation`, tabelas `pub.*` com `publication_id`, `collection_def` (critérios sincronizados do MDX), `pub.redirect` |
| Dados dos anúncios | `listing_rating` (nota atual por anúncio), `price_quote` (amostras de preço, ADR-0027), `property_description` (descrição gerada, ADR-0036) |
| Operação | `import_run`, `job_event`, `outbound_click`, views `ops_*` |
| Adiado | `availability_snapshot` |

### 3.3 Tabelas centrais (SQL de referência)

```sql
CREATE TYPE attr_scope  AS ENUM ('property','room_type','location','service','place');
CREATE TYPE value_type  AS ENUM ('boolean','enum','number');
CREATE TYPE tri_state   AS ENUM ('yes','no','unknown','not_applicable');

CREATE TABLE property (
  id            uuid PRIMARY KEY,
  destination_id uuid NOT NULL REFERENCES destination(id),
  region_id     uuid REFERENCES region(id),
  slug          text NOT NULL,            -- só URL; o ID é o uuid (ADR-0029). Mudou → 301
  name          text NOT NULL,
  kind          text NOT NULL,            -- pousada | hotel | chale | hostel | casa (curadoria, nome publicado, fontes: ADR-0032)
  cnpj          text,
  location      geography(Point,4326),
  location_precision text NOT NULL DEFAULT 'unknown', -- entrance | rooftop | listing | approx | unknown
  status        text NOT NULL DEFAULT 'draft',        -- draft | published | hidden | closed (410, encerramento por dois sinais)
  is_demo       boolean NOT NULL DEFAULT false,
  name_claim_id uuid, location_claim_id uuid,         -- proveniência dos campos núcleo
  resolver_revision int NOT NULL DEFAULT 0,           -- revisão das regras da última resolução (migração 0015): menor que RESOLVER_REVISION = o sweeper reprocessa (ADR-0032)
  published_at  timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (destination_id, slug)
);
CREATE INDEX property_location_gix ON property USING gist (location);
CREATE INDEX property_dest_status   ON property (destination_id, status);

CREATE TABLE attribute_definition (
  id          uuid PRIMARY KEY,
  key         text UNIQUE NOT NULL,       -- banheira_hidromassagem
  scope       attr_scope NOT NULL,
  value_type  value_type NOT NULL,
  unit        text,                       -- m | s | pct | count (só number)
  min_value   numeric, max_value numeric,
  evidence_required boolean NOT NULL DEFAULT true,
  reverify_months   int NOT NULL DEFAULT 12,
  derived_by  text                        -- null | 'spatial:region:centro-historico' | 'rule:...'
);

CREATE TABLE destination_attribute (
  destination_id uuid REFERENCES destination(id),
  attribute_id   uuid REFERENCES attribute_definition(id),
  label          text NOT NULL,           -- rótulo local ("Hidro no quarto")
  filter_kind    text,                    -- null (só ficha) | toggle | enum_multi | range | walk_time
  facet_group    text, facet_order int,
  is_landing     boolean NOT NULL DEFAULT false,
  landing_slug   text,                    -- com-estacionamento
  min_results    int NOT NULL DEFAULT 3,
  required_for_publish boolean NOT NULL DEFAULT false,
  PRIMARY KEY (destination_id, attribute_id)
);

CREATE TABLE attribute_value (
  id            uuid PRIMARY KEY,
  attribute_id  uuid NOT NULL REFERENCES attribute_definition(id),
  property_id   uuid REFERENCES property(id),
  room_type_id  uuid REFERENCES room_type(id),
  place_id      uuid REFERENCES place(id),
  state         tri_state NOT NULL,       -- para boolean; para enum/number, 'yes' = valor presente
  value_enum    text,
  value_num     numeric,
  claim_id      uuid NOT NULL REFERENCES claim(id),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(property_id, room_type_id, place_id) = 1),
  CHECK (state = 'yes' OR (value_enum IS NULL AND value_num IS NULL))
  -- coerência entre value_type da definição e a coluna preenchida: validada no domínio (zod)
);
CREATE UNIQUE INDEX av_prop  ON attribute_value (attribute_id, property_id)  WHERE property_id  IS NOT NULL;
CREATE UNIQUE INDEX av_room  ON attribute_value (attribute_id, room_type_id) WHERE room_type_id IS NOT NULL;
CREATE UNIQUE INDEX av_place ON attribute_value (attribute_id, place_id)     WHERE place_id     IS NOT NULL;
CREATE INDEX av_filter_yes   ON attribute_value (attribute_id, value_enum) INCLUDE (property_id, room_type_id)
  WHERE state = 'yes';

CREATE TABLE service_offering (
  id            uuid PRIMARY KEY,
  property_id   uuid NOT NULL REFERENCES property(id),
  attribute_id  uuid NOT NULL REFERENCES attribute_definition(id), -- scope = 'service'
  provided_by   text NOT NULL,            -- property | third_party
  provider_name text,                     -- "Barraca do Zé" quando terceiro
  place_id      uuid REFERENCES place(id),-- onde o serviço acontece (praia X)
  included      tri_state NOT NULL DEFAULT 'unknown', -- incluso na diária?
  claim_id      uuid NOT NULL REFERENCES claim(id)
);

CREATE TABLE measurement (
  id              uuid PRIMARY KEY,
  property_id     uuid NOT NULL REFERENCES property(id),
  target_place_id uuid REFERENCES place(id),       -- alvo resolvido (âncora ou vencedora da regra)
  rule_key        text,                            -- NULL = âncora; 'praia_banho_mais_proxima' = regra
  mode            text NOT NULL,                   -- walk | drive | boat
  method          text NOT NULL,                   -- straight_line | route_osm | manual
  -- Sem medição = sem linha. "Desconhecido" nunca é gravado como medição.
  state           tri_state NOT NULL CHECK (state IN ('yes','not_applicable')), -- not_applicable: só por barco
  from_location   geography(Point,4326) NOT NULL,  -- coordenada da hospedagem usada no cálculo
  to_location     geography(Point,4326),           -- coordenada do lugar usada no cálculo
  distance_m      int  CHECK (distance_m  >= 0),
  duration_s      int  CHECK (duration_s  >= 0),
  ascent_m        int  CHECK (ascent_m    >= 0),
  descent_m       int  CHECK (descent_m   >= 0),
  max_grade_pct   numeric(5,2) CHECK (max_grade_pct BETWEEN 0 AND 100),
  slope_class     text,                            -- flat | gentle | steep (faixas por destino)
  geometry        geography(LineString,4326),
  engine_version  text, computed_at timestamptz NOT NULL,
  is_current      boolean NOT NULL DEFAULT true,
  claim_id        uuid REFERENCES claim(id),       -- manual vem da curadoria
  CHECK (state <> 'yes' OR (target_place_id IS NOT NULL AND to_location IS NOT NULL
                            AND (duration_s IS NOT NULL OR distance_m IS NOT NULL)))
);
-- Âncora e regra em índices separados (sem misturar nome de regra e id de lugar num mesmo texto).
CREATE UNIQUE INDEX measurement_anchor_current ON measurement (property_id, target_place_id, mode, method)
  WHERE is_current AND rule_key IS NULL;
CREATE UNIQUE INDEX measurement_rule_current ON measurement (property_id, rule_key, mode, method)
  WHERE is_current AND rule_key IS NOT NULL;
CREATE INDEX measurement_rank ON measurement (target_place_id, mode, duration_s) WHERE is_current AND rule_key IS NULL;
CREATE INDEX measurement_rule ON measurement (rule_key, mode, duration_s) WHERE is_current AND rule_key IS NOT NULL;

-- manual > route_osm; linha reta nunca vira "X min".
-- 1) A precedência vem ANTES do estado: se a vencedora for state='not_applicable', não há fallback
--    para a rota; leitores só exibem e filtram state='yes' (espelha effectiveMeasurement no domínio).
-- 2) A vencedora só vale se foi calculada a partir das coordenadas atuais (tolerância de 25 m).
--    Coordenada mudou → a medição some ("a confirmar") até ser recalculada; também sem fallback.
CREATE VIEW measurement_effective AS
SELECT w.*
FROM (
  SELECT DISTINCT ON (m.property_id, m.rule_key, CASE WHEN m.rule_key IS NULL THEN m.target_place_id END, m.mode) m.*
  FROM measurement m
  WHERE m.is_current AND m.method IN ('manual','route_osm')
  ORDER BY m.property_id, m.rule_key, CASE WHEN m.rule_key IS NULL THEN m.target_place_id END, m.mode,
           CASE m.method WHEN 'manual' THEN 0 ELSE 1 END, m.computed_at DESC
) w
JOIN property p ON p.id = w.property_id
LEFT JOIN place pl ON pl.id = w.target_place_id
WHERE ST_DWithin(w.from_location, p.location, 25)
  AND (w.target_place_id IS NULL OR ST_DWithin(w.to_location, pl.location, 25));

CREATE TABLE claim (
  id            uuid PRIMARY KEY,
  subject_type  text NOT NULL,            -- property | room_type | place | service_offering | booking_link | media_asset
  subject_id    uuid NOT NULL,
  field_key     text NOT NULL,            -- core:name | core:location | attr:banheira_hidromassagem | link:booking
  value         jsonb NOT NULL,           -- {"state":"yes"} | {"lat":..,"lng":..} | {"url":".."}
  value_hash    text NOT NULL,
  source_id     uuid NOT NULL REFERENCES source(id),
  external_ref_id uuid REFERENCES external_ref(id),
  evidence_id   uuid REFERENCES evidence(id),
  -- Observação datada de uma execução da fonte (ADR-0015)
  source_revision text NOT NULL,          -- checksum do Cadastur | release do Overture | id da coleta | SHA do YAML
  observed_at   timestamptz NOT NULL,
  -- Decisão e vigência são colunas separadas
  decision      text NOT NULL,            -- suggested | accepted | rejected
  valid_from    timestamptz NOT NULL,
  valid_to      timestamptz,              -- null = atual; preenchido quando a fonte deixa de afirmar ou muda o valor
  verified_by   text, run_id uuid,
  -- idempotência: mesma revisão = no-op; por registro externo (dois anúncios da mesma fonte numa ficha)
  UNIQUE NULLS NOT DISTINCT (subject_type, subject_id, field_key, source_id, external_ref_id, source_revision)
);
-- Valor atual de cada fonte (e registro externo) por campo: a observação vigente mais recente
CREATE UNIQUE INDEX claim_current ON claim (subject_type, subject_id, field_key, source_id,
  coalesce(external_ref_id, '00000000-0000-0000-0000-000000000000')) WHERE valid_to IS NULL;

CREATE TABLE external_ref (
  id uuid PRIMARY KEY, source_id uuid NOT NULL REFERENCES source(id),
  external_id text NOT NULL,              -- CNPJ | id Overture | slug do hotel no Booking | id do anúncio do Airbnb | domínio do site | ChIJ… (Google, reserva)
  property_id uuid REFERENCES property(id),
  room_type_id uuid REFERENCES room_type(id), -- anúncio de um quarto (ex.: Airbnb por quarto); null = hospedagem inteira
  url text, content_hash text,
  first_seen_at timestamptz, last_seen_at timestamptz,
  -- Ausência contada por revisão distinta da fonte (competência do Cadastur, release do Overture),
  -- nunca por execução: reimportar o mesmo arquivo não conta de novo.
  missing_revisions int NOT NULL DEFAULT 0, last_missing_revision text,
  signals jsonb,                          -- o que o registro informa para o casamento (nome, coordenada, site, telefone…)
  match_method text, match_score numeric(4,3),
  UNIQUE (source_id, external_id)
);

-- Histórico de junções com desfazer (ADR-0029)
CREATE TABLE property_merge (
  id            uuid PRIMARY KEY,
  survivor_id   uuid NOT NULL REFERENCES property(id),
  absorbed_id   uuid NOT NULL REFERENCES property(id),  -- fica inativa, nunca apagada
  rule          text NOT NULL,            -- name_distance | domain_distance | cnpj_address | airbnb_same_host_rooms+name | manual
  score         numeric(4,3),
  moved         jsonb NOT NULL,           -- ids de external_ref, claim, room_type, booking_link, media_asset movidos
  merged_at     timestamptz NOT NULL DEFAULT now(),
  undone_at     timestamptz
);
```

**Publicação versionada (ADR-0005, ADR-0021):**

```sql
CREATE TABLE publication (
  id             bigserial PRIMARY KEY,
  destination_id uuid NOT NULL REFERENCES destination(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  reason         text NOT NULL,           -- coleta | curadoria | links | fotos | desfazer
  counts         jsonb NOT NULL           -- publicadas, rascunhos por motivo, diferenças contra a anterior
);
ALTER TABLE destination ADD COLUMN current_publication_id bigint REFERENCES publication(id);

-- Tabelas de leitura: uma linha por (publicação, entidade), apagadas junto com a publicação.
CREATE TABLE pub.property (
  publication_id bigint NOT NULL REFERENCES publication(id) ON DELETE CASCADE,
  id             uuid NOT NULL,           -- ID interno (ADR-0029)
  slug           text NOT NULL,
  name           text NOT NULL,
  region_slug    text NOT NULL,
  location       geography(Point,4326),
  data           jsonb NOT NULL,          -- a hospedagem no formato publicado (`Property` de @qe/domain)
  PRIMARY KEY (publication_id, id),
  UNIQUE (publication_id, slug)
);
-- Também por versão: pub.destination (regiões e lugares), pub.booking_link (id do link → hospedagem,
-- para o /ir/), pub.closed_property (410) e pub.redirect (301 de slugs trocados). Os redirects também
-- são versionados: desfazer uma publicação desfaz os que ela criou, e nunca sobra 301 para slug inexistente.

-- Todo slug que já esteve no ar e a hospedagem que o usou por último (fonte dos redirects; só cresce)
CREATE TABLE property_public_slug (
  destination_id     uuid NOT NULL REFERENCES destination(id),
  slug               text NOT NULL,
  property_id        uuid NOT NULL REFERENCES property(id),
  first_published_at timestamptz NOT NULL,
  last_published_at  timestamptz NOT NULL,
  PRIMARY KEY (destination_id, slug)
);

-- Revalidação registrada na mesma transação da publicação; reenviada até confirmar
CREATE TABLE pending_revalidation (
  publication_id bigint PRIMARY KEY REFERENCES publication(id),
  tags           text[] NOT NULL,         -- {destination:tiradentes}
  attempts       int NOT NULL DEFAULT 0,
  confirmed_at   timestamptz
);
```

Ficam guardadas as **últimas 10 publicações** por destino; as mais antigas são apagadas. Desfazer = apontar `current_publication_id` para uma anterior e registrar nova revalidação (`pnpm qe publish:undo`). `publication.content_hash` guarda o hash do conteúdo: conteúdo igual ao da versão no ar não cria versão nova.

Os nomes das tabelas e colunas acima são a referência inicial; o schema real fica em `packages/db` e evolui por migração revisada em PR.

**`pub.property.data` é o mesmo formato dos JSON fictícios** (ADR-0026). Cada hospedagem publicada é um documento pronto; o banco não tem uma segunda cópia relacional para o site.

- **Leitura:** o `DbCatalogReader` (`packages/catalog/src/db.ts`) lê as hospedagens publicadas do destino, aplica a validade dos links com o relógio da requisição e filtra com o mesmo código do modo JSON (`applyCriteria`). Os filtros têm uma implementação só, e a equivalência JSON × banco depende apenas de a publicação gravar o mesmo formato. Em produção, versão fictícia no ar é erro em qualquer leitura (páginas, sitemap e `/ir/`): a carga do demo olha o ambiente de quem a roda, não o banco, e o leitor é a última barreira.
- **Destino sem versão publicada, com conteúdo:** o guia abre só com o conteúdo quando tem `home.mdx`, `destino.mdx` e 3 passeios ou o `como-chegar.mdx` (`hasCityContent` em `packages/content`). Entra no portal, na busca e nos sitemaps com o aviso “Hospedagens em breve”; home, passeios, comparações, como chegar e artigos funcionam. As páginas de hospedagem (listas, filtros, seleções, regiões, pontos e fichas) respondem 404 e ficam fora do menu e dos sitemaps. Regiões e lugares vêm do `geografia.yaml`, se houver. Na primeira publicação, a tag `destination:{slug}` revalida e as hospedagens entram sozinhas.
- **Destino sem versão publicada nem conteúdo suficiente:** não existe para o site. Fica fora do portal, da busca, dos sitemaps e das páginas geradas no build, e o site do guia responde 404. Os destinos entram no ar um de cada vez.
- **Formato conferido na publicação:** antes de gravar, a publicação (`publish` em `packages/db`, usada pelo worker e pelo `pnpm qe demo:load`) valida cada `data` com o mesmo schema zod dos JSON fictícios (`propertySchema` em `packages/content`). Documento inválido barra a versão inteira antes de qualquer gravação; erro no meio da gravação desfaz a transação. Nos dois casos, a versão atual continua no ar. A transação começa bloqueando a linha do destino (`FOR UPDATE`): publicações do mesmo destino entram uma de cada vez, e a recusa do demo sobre uma versão real é conferida já com o destino bloqueado.
- **Cache no site:** a lista publicada de cada destino fica no cache do Next com a tag `destination:{slug}`, a mesma que a publicação revalida. Filtros combinados (dinâmicos) não vão ao banco a cada requisição.
- **Quando mudar:** p95 de uma lista filtrada acima de 300 ms (§6.4) ou destino com mais de ~1.000 hospedagens publicadas. Aí os critérios passam a ser traduzidos para SQL sobre tabelas `pub.*` relacionais. As tabelas internas não mudam, e a suíte de equivalência garante o mesmo resultado.

### 3.4 Separação pedida no briefing, com exemplos

| Categoria | Onde vive | Exemplos (destino) |
|---|---|---|
| **Atributo da propriedade** (`scope=property`) | `attribute_value.property_id` | `casarao_colonial_original` (Tiradentes, Paraty), `imovel_tombado` (Tiradentes), `vista_serra` enum `{sao_jose, …}` (Tiradentes), `cachoeira_na_propriedade` (Tiradentes, Paraty), `pier_privativo` (Paraty), `estrutura_casamentos` (Milagres), `lareira_area_comum` (Gramado) |
| **Atributo do quarto** (`scope=room_type`) | `attribute_value.room_type_id` | `banheira_hidromassagem`, `banheira_imersao`, `lareira_no_quarto` (Gramado), `quarto_terreo_sem_degraus`, `vista_mar` (Milagres) |
| **Entorno e localização** (`scope=location`) | `attribute_value.property_id` com `derived_by` quando calculável | `no_centro_historico` (derivado: ponto dentro do polígono da região), `em_mata_atlantica` (derivado de polígono), `estacionamento_proximo` enum `{na_propriedade, rua_facil, rua_dificil, pago_ate_200m}` (curado), `acesso_so_por_barco` (Paraty), `acesso_praia_isolada` (Paraty) |
| **Serviço reutilizável** (`scope=service`) | `service_offering` | `espreguicadeiras`, `guarda_sol`, `caiaque`, `servico_de_praia` (Milagres). `provided_by=third_party` + `provider_name` + `place_id` quando o serviço vem de uma barraca parceira |
| **Medição geográfica** | `measurement` | Caminhada até o Largo das Forras, até a Matriz de Santo Antônio e até a estação da Maria Fumaça, com inclinação (Tiradentes); praia de banho mais próxima (Paraty); embarque para as piscinas naturais e supermercado mais próximos (Milagres) |
| **Característica recorrente de lugar** | `attribute_value.place_id` | `praia_de_banho`, `adequada_criancas`, `tipo_de_mar` enum `{piscinas_naturais, mar_calmo, ondas}`, `praia_isolada` |
| **Condição sazonal** | `place_seasonality` (mês → valor típico) | "algas costumam aparecer de abr a jul", "movimento alto em jan e jul" (Milagres) |
| **Condição observada** | `place_observation` (`observed_at`, `valid_until`) | "algas presentes em 14/12 (foto de parceiro local)", "mar agitado em 02/01" |

**De quem é o dado de um serviço.** O *fornecedor* do serviço (`provided_by`) e a *fonte* da afirmação (`claim.source`) são coisas diferentes. "A pousada oferece guarda-sol da barraca parceira na Praia do Toque" tem fornecedor `third_party` ("Barraca do Zé") e fonte `proprietário`. A reverificação pergunta a quem fez a afirmação. Se o terceiro mudar, a pousada continua responsável pelo que anunciou.

### 3.5 O que é configuração e o que exige código

| Ao abrir uma cidade, **configura-se** (PR em `data/destinos/<slug>/` e `sites/<slug>.ts`) | **Exige código** |
|---|---|
| Municípios do destino (para Cadastur); regiões como listas de bairros do OSM (`geografia.yaml`), com contornos gerados por `pnpm qe geo:regions` | Novo `value_type` (ex.: intervalo de datas, horário) |
| Lugares e pontos-âncora (`geografia.yaml › lugares`) | Novo `filter_kind` (componente de UI novo) |
| Quais atributos globais ficam ativos, rótulos locais, ordem, grupo, quais viram landing e obrigatórios para publicar | Novo tipo de regra (ex.: "a até X min do embarque mais próximo **com maré baixa**") |
| Regras de "mais próximo elegível" usando tipos de regra existentes | Novo modo de medição calculado (ex.: barco com rota) — barco começa como medição manual |
| Faixas de inclinação (plano / ladeira leve / ladeira forte) | Novo adaptador de fonte |
| Tema, logo, navegação, páginas extras em MDX | Template de página novo (ex.: tábua de marés) |
| Novos atributos **globais** (entrada em `attribute_definition` via YAML + validação de CI) | — |

Exemplo de `data/destinos/tiradentes/destino.yaml`:

```yaml
destino: tiradentes
municipios: [{ uf: MG, nome: Tiradentes }]   # filtro do Cadastur (UF + nome); ibge opcional
inclinacao: { plano_ate_pct: 5, leve_ate_pct: 10 }   # acima: ladeira forte
ancoras: [largo-das-forras, matriz-santo-antonio, estacao-maria-fumaca]
atributos:
  - { chave: banheira_hidromassagem, rotulo: "Hidro no quarto", filtro: toggle, grupo: quarto }
  - { chave: estacionamento_proximo, rotulo: "Estacionamento", filtro: enum_multi, landing: com-estacionamento, obrigatorio: true }
  - { chave: casarao_colonial_original, rotulo: "Casarão colonial", filtro: toggle }
  - { chave: imovel_tombado, rotulo: "Imóvel tombado", filtro: toggle }
  - { chave: vista_serra, rotulo: "Vista para a Serra de São José", filtro: toggle, valor: sao_jose }
  - { chave: cachoeira_na_propriedade, rotulo: "Cachoeira na propriedade", filtro: toggle }
  - { chave: no_centro_historico, rotulo: "No centro histórico", filtro: toggle, landing: no-centro-historico }
filtros_tempo: [{ ancora: largo-das-forras, opcoes_min: [5, 10, 15] }]
publicacao_minima: { fotos: 3, canais: 1, atributos_obrigatorios: true }
```

Paraty e Milagres acrescentam `regras`:

```yaml
regras:
  - chave: praia_banho_mais_proxima        # Paraty
    tipo_lugar: praia
    condicoes: [{ atributo: praia_de_banho, estado: yes }]
    modo: walk
  - chave: embarque_piscinas_mais_proximo  # Milagres
    tipo_lugar: embarque
    condicoes: [{ atributo: destino_passeio, valor: piscinas_naturais }]
    modo: drive
  - chave: supermercado_mais_proximo       # Milagres
    tipo_lugar: supermercado
    modo: drive
```

### 3.6 Colunas × relações tipadas × JSONB

| Critério | Colunas | Relações tipadas (escolhido para atributos) | JSONB |
|---|---|---|---|
| Atributo novo | Migração | Linha de configuração | Nenhuma mudança |
| Tipagem e validação | Forte (DB) | Forte (definição + CHECK + zod) | Fraca (só no código) |
| Proveniência por campo | Exige coluna extra por campo | Natural (`claim_id` por valor) | Difícil |
| Índice e filtro | Excelente | Bom (índices parciais por `attribute_id`) | GIN; consultas menos legíveis |
| Uso aqui | Núcleo comum (nome, tipo, coordenada, status) | Atributos de propriedade, quarto, entorno e lugar | Payload bruto de fonte; extras exibidos sem filtro |

### 3.7 Ausente, não se aplica, negativo e validação

- **Ausente** (`unknown` ou sem linha) nunca satisfaz um filtro positivo nem negativo. A ficha mostra "não informado" só para atributos marcados como relevantes no destino.
- **Não se aplica** (`not_applicable`) também não satisfaz filtros. Exemplos: "caminhada até o centro" para uma hospedagem com acesso só por barco; "banheira" para uma unidade de camping.
- **Negativo** só existe onde tem sentido físico. Distância, duração, desnível e contagens têm `CHECK >= 0`. A inclinação é guardada como `max_grade_pct >= 0` mais `ascent_m`/`descent_m` separados, no sentido hospedagem → ponto. Um valor negativo vindo de uma fonte é rejeitado na normalização e registrado em `job_event`.
- Validação em três pontos: zod na normalização e no CI (YAML/MDX); `CHECK`/`FK` no banco; regras de domínio no resolvedor (ex.: `value_enum` precisa existir em `attribute_enum_value`).
- **Enum do Postgres × texto tipado.** Listas estáveis que o banco precisa conferir (status, canal, precisão, estado de medição) são `ENUM`, alinhados em tempo de compilação com os tipos de `@qe/domain`. Listas que crescem com o código (`source.key`, regra de junção, tipo de proposta, motivo da publicação) ficam como `text` no banco e tipadas só no código (`packages/db/src/schema/vocab.ts`): acrescentar um valor não exige migração.

### 3.8 Medições: linha reta × rota, quando calcular, guardar e atualizar

| | Linha reta | Rota (ORS foot-walking com elevação) | Manual |
|---|---|---|---|
| Cálculo | `ST_Distance` no PostGIS | API ORS (matriz para pré-lista, directions para desnível) | Curadoria (YAML) |
| Para quem | Todo par hospedagem × lugar do destino | Pontos-âncora + regras de "mais próximo elegível" | Correções e casos que o OSM erra |
| Exibido como | Nunca como minutos; no máximo "≈ 400 m em linha reta" | "12 min a pé · ladeira forte" | Igual à rota, com "medido no local" |
| Uso | Pré-filtro com índice (`ST_DWithin`) e ordenação provisória | Filtros, rankings, coleções | Exceção: corrige o OSM e marca acesso só por barco. Não é rotina |
| Recalcular quando | Coordenada da hospedagem ou do lugar mudar | Coordenada mudar (> 25 m), âncora nova, lugar entrar ou sair de uma regra, varredura mensal (OSM muda) | Não vence por calendário. Deixa de valer se a coordenada da hospedagem ou do lugar mudar mais de 25 m (alerta no painel) |

**Regras da medição (ADR-0013):**

- **Coordenada mudou ≠ roteador fora.** Cada medição guarda `from_location` e `to_location`. Se a hospedagem ou o lugar se moverem mais de 25 m, a medição deixa de valer na hora e a página mostra "a confirmar" até o recálculo; não há fallback para outra medição do mesmo alvo. Se só o ORS falhar, a medição anterior continua valendo, porque as coordenadas não mudaram.
- **Sem raio fixo.** Âncoras têm rota para todas as hospedagens do destino; filtros por tempo usam a própria medição (índice `measurement_rank`). Pré-filtro por linha reta, quando usado, tem raio derivado do critério: `max_min × 60 × velocidade máxima do perfil` (a pé: 6 km/h, com folga sobre os 4,5 km/h da duração).
- **"Mais próximo" sem chute.** Ver §3.9 (c): depois das 5 primeiras rotas, toda candidata que ainda pode vencer também é roteada.
- **Lugar novo numa regra** (praia vira "de banho", embarque novo): recalcula só as hospedagens a até `duração atual × velocidade máxima` dele em linha reta. Lugar que sai da regra: recalcula as hospedagens que apontam para ele.
- **Desempate** fixo: menor duração, depois menor distância, depois `slug` do lugar. O resultado não oscila entre recálculos e não gera republicação à toa.
- **Zero é medida válida** (hospedagem no próprio ponto): exibida como "1 min a pé". Só a ausência de duração deixa de virar texto.
- **Rota absurda é descartada**: rota mais curta que a linha reta menos 30 m (erro de encaixe na rua) não vira medição; fica em `job_event`. Rota muito mais longa que a linha reta é legítima (rio, morro) e vale.
- **Duração a 4,5 km/h**: a duração é a distância da rota dividida por 4,5 km/h, a velocidade que a ficha e a página "Como medimos" informam (`WALK_SPEED_MPS` em `@qe/domain`). A duração devolvida pelo ORS não é usada.
- **Inclinação máxima**: o maior |desnível| ÷ distância horizontal entre dois pontos da rota a pelo menos 100 m um do outro (`maxGradePct` em `@qe/measure`). A elevação do ORS vem de um modelo de terreno com células de dezenas de metros, e em trechos mais curtos o desnível é ruído: com 50 m, 58 de 126 hospedagens de Tiradentes saíram "ladeira forte" até o Largo, com os mesmos valores repetidos em muitas rotas. Subida e descida contam igual. A classe (plano, ladeira leve, ladeira forte) sai das faixas do destino (`inclinacao`).
- **Varredura sem republicar à toa**: rota igual à medição atual, com as mesmas coordenadas, não grava linha nova.

O ORS tem limites diários: no plano gratuito, 2.000 directions por dia (conferido em 2026-12-21 pelo cabeçalho `x-ratelimit-limit`, que volta a zero a cada 24 h), cerca de 500 matrizes e 40 chamadas por minuto. O endereço da API é `api.heigit.org/openrouteservice`; o antigo `api.openrouteservice.org` foi desligado em 2026. A página de restrições da API hospedada confirma o encaixe na rua a até 350 m e matrizes de até 3.500 pares (50×50). Âncoras usam uma chamada de directions com elevação por par (o desnível só vem do directions); a matriz fica para as regras de "mais próximo" (F3). O job chama uma vez por vez, a no máximo 40 por minuto; cota esgotada ou chave recusada param a rodada, e o resto fica para a próxima. Tiradentes: 157 hospedagens com localização exata × 3 âncoras = 471 chamadas (cerca de 12 min). A atribuição "© openrouteservice.org · © colaboradores do OpenStreetMap" aparece na página "Como medimos".

### 3.9 Consultas de referência

**(a) Ordenar por tempo a pé até o Largo das Forras** (página `/perto-de/largo-das-forras`):

```sql
SELECT p.slug, p.name, me.duration_s, me.distance_m, me.slope_class
FROM pub.property p
JOIN place a ON a.destination_id = p.destination_id AND a.slug = 'largo-das-forras'
LEFT JOIN measurement_effective me
       ON me.property_id = p.id AND me.target_place_id = a.id AND me.mode = 'walk'
WHERE p.destination_id = $1
ORDER BY me.duration_s ASC NULLS LAST, p.name;   -- sem medição: ao fim, sem "X min"
```

**(b) Seleção "pousadas com hidro a até 15 minutos a pé do Largo das Forras"**: âncoras têm rota para todas as hospedagens, então o filtro usa a própria medição, sem pré-filtro por raio.

```sql
WITH a AS (SELECT id, location FROM place WHERE destination_id = $1 AND slug = 'largo-das-forras')
SELECT p.slug, p.name, me.duration_s, me.slope_class,
       array_agg(rt.name ORDER BY rt.name) AS quartos_com_hidro
FROM pub.property p
CROSS JOIN a
JOIN room_type rt        ON rt.property_id = p.id
JOIN attribute_value av  ON av.room_type_id = rt.id AND av.state = 'yes'
                        AND av.attribute_id = (SELECT id FROM attribute_definition WHERE key = 'banheira_hidromassagem')
JOIN measurement_effective me ON me.property_id = p.id AND me.target_place_id = a.id AND me.mode = 'walk'
WHERE p.destination_id = $1
  AND p.kind = 'pousada'
  AND me.duration_s <= 15 * 60          -- sem raio fixo: toda hospedagem tem rota até a âncora
GROUP BY p.slug, p.name, me.duration_s, me.slope_class
ORDER BY me.duration_s;
```

**(c) Paraty: praia de banho elegível mais próxima.** O cálculo é feito pelo job, não na leitura:

```sql
-- 1. candidatas iniciais por KNN (5 praias elegíveis mais próximas em linha reta)
SELECT p.id AS property_id, c.id AS place_id
FROM property p
CROSS JOIN LATERAL (
  SELECT pl.id
  FROM place pl
  JOIN attribute_value av ON av.place_id = pl.id AND av.state = 'yes'
   AND av.attribute_id = (SELECT id FROM attribute_definition WHERE key = 'praia_de_banho')
  WHERE pl.destination_id = p.destination_id AND pl.kind = 'praia'
  ORDER BY pl.location <-> p.location
  LIMIT 5
) c
WHERE p.destination_id = $paraty;
-- 2. worker roteia (ORS matriz) cada par e acha a menor duração T.
-- 3. completa: toda praia elegível a até T × velocidade máxima do perfil em linha reta e ainda não
--    roteada também é roteada (a rota nunca é mais curta que a linha reta; nenhuma de fora pode vencer).
--    Repete até não sobrar candidata.
-- 4. vencedora: menor duração; empate → menor distância → slug. Grava
--    measurement(rule_key='praia_banho_mais_proxima', target_place_id=<vencedora>, method='route_osm',
--                from_location=<hospedagem>, to_location=<praia>)
```

Leitura (filtro "praia de banho a até 10 min a pé"):

```sql
SELECT p.slug, me.duration_s, pl.name AS praia
FROM pub.property p
JOIN measurement_effective me ON me.property_id = p.id
 AND me.rule_key = 'praia_banho_mais_proxima' AND me.mode = 'walk'
JOIN place pl ON pl.id = me.target_place_id
WHERE p.destination_id = $paraty AND me.duration_s <= 600
ORDER BY me.duration_s;
```

Se uma praia deixar de ser "de banho", o resolvedor reenfileira `measure.rule` para as hospedagens cuja medição derivada aponta para ela. Se uma praia passar a ser "de banho", reenfileira só as hospedagens a até `duração atual × velocidade máxima` dela em linha reta. Para hospedagens com acesso só por barco, a medição `walk` fica com `state='not_applicable'` e há uma medição `boat` manual.

**(d) Milagres: embarque para as piscinas naturais mais próximo** usa a mesma consulta com `rule_key='embarque_piscinas_mais_proximo'` e `mode='drive'`. As condições do mar aparecem por sazonalidade ("costuma") e por observação datada, nunca como atributo fixo da hospedagem.

**(e) Tiradentes, filtros combinados** "com estacionamento" + "até 10 min do Largo" + "casarão colonial": `packages/catalog` traduz os critérios declarados em SQL com `EXISTS` por atributo, usando o índice parcial `av_filter_yes`, e `JOIN` com `measurement_effective`. A mesma árvore de critérios é avaliada em memória no modo JSON (§6.1).

---

## 4. Importação, curadoria e publicação

### 4.1 Fluxo ao selecionar uma cidade para importar

`pnpm qe import tiradentes` (ou `workflow_dispatch` no GitHub) chama `POST /internal/import {destino}` e cria um `import_run`:

```mermaid
flowchart TB
  A[1. Descobrir<br/>Booking/Airbnb por cidade · Cadastur por município IBGE · Overture no polígono] --> B[2. Coletar<br/>raw.record com hash, TTL]
  B --> C[3. Normalizar<br/>zod: nomes, CNPJ, telefone E.164, domínio, coordenada]
  C --> D[4. Casar duplicatas<br/>dois sinais independentes = automático · resto = proposta]
  D --> E[5. Enriquecer<br/>agente lê site oficial → claims 'suggested'; rotas ORS; regiões por polígono]
  E --> F[6. Avaliar conflitos<br/>resolvedor + precedência por grupo de campo]
  F --> G{7. Portões do lote}
  G -- passou --> H[8. Promover: claims automáticas de baixo risco publicadas]
  G -- falhou --> X[lote fica em staging · alerta]
  F --> P[propostas: candidatas, junções prováveis, conflitos, sugestões]
  P --> R[9. Robô abre/atualiza PR de curadoria]
  R --> S[Gabriel + IA revisam, editam YAML, merge]
  S --> T[10. Sync por SHA → resolver → portões por hospedagem → publicar → revalidar]
```

### 4.2 Cadastro manual, proprietários e sites oficiais

| Origem | Como entra no MVP | Status do claim |
|---|---|---|
| Curadoria (Gabriel, IA assistida) | `data/curadoria/<destino>/<hospedagem>.yaml` via PR | `accepted` no sync |
| Proprietário | O Gabriel registra no YAML com evidência `owner_message` (WhatsApp, e-mail, formulário) | `accepted` quando a curadoria confirma |
| Site oficial | Agente de enriquecimento sugere; curadoria confirma no YAML | `suggested` → `accepted` via PR |
| Cadastur / Overture | Automático (identidade, CNPJ, nome, endereço, site; a coordenada do Overture só serve para detectar conflito de localização) | `accepted` para grupos de baixo risco; conflitos viram proposta |
| Google Places (**sob demanda**, ADR-0016) | `place_id` e coordenada temporária para desempatar conflito de localização | Nunca vira conteúdo publicado |
| Google Maps pela DataForSEO (`google_coleta`, ADR-0033) | Nota, contagem e comentários das hospedagens publicadas com localização exata | Nota e resumo por IA na ficha; o texto dos comentários fica só no bruto, por 30 dias |
| Booking / Airbnb (coleta) | Automático: descobre as hospedagens da cidade, acha o anúncio de cada candidata, verifica o link toda semana, traz quartos e comodidades (ADR-0017) | Link: automático se o casamento for certo, senão proposta. Quartos e comodidades: `accepted` direto (ausente no anúncio = `unknown`, nunca `no`) |

Exemplo de arquivo de curadoria (`templates/curadoria.yaml`; regras em `data/curadoria/AGENTS.md`):

```yaml
# Modelo de arquivo de CURADORIA: data/curadoria/<destino>/<hospedagem>.yaml (ADR-0011, docs/arquitetura.md §4.2).
# O nome do arquivo é o slug da hospedagem. Todo fato cita uma ou mais evidências declaradas em `evidencias`.
# Estados: yes | no | not_applicable. Para voltar a "a confirmar", apague o fato (ausência nunca vira "não").
hospedagem: pousada-exemplo-das-forras
identidade:
  nome: Pousada Exemplo das Forras
  tipo: pousada                     # pousada | hotel | chale | hostel | casa
  evidencia: ev-visita-2026-12
  coordenada: { lat: -21.1105, lng: -44.1770, precisao: entrance, evidencia: ev-visita-2026-12 }   # entrance (portão) | rooftop
resumo: Casarão de dois andares a uma quadra do Largo das Forras, com café servido no quintal.   # texto editorial, sem superlativos
atributos:
  casarao_colonial_original: { estado: yes, evidencia: ev-site-historia }
  estacionamento: { valor: na_propriedade, evidencia: ev-owner-0412 }       # enum: valor implica estado yes
quartos:
  standard: { nome: Standard, capacidade: 2, evidencia: ev-owner-0412, atributos: { banheira_hidromassagem: { estado: no, evidencia: ev-owner-0412 } } }
  superior: { nome: Superior, capacidade: 2, evidencia: ev-owner-0412, atributos: { banheira_hidromassagem: { estado: no, evidencia: ev-owner-0412 } } }
  luxo: { nome: Luxo, capacidade: 2, evidencia: ev-owner-0412, atributos: { banheira_hidromassagem: { estado: yes, evidencia: [ev-site-luxo, ev-owner-0412] } } }
links:                              # canal: booking | airbnb | site | motor (site e motor ficam guardados, desligados — ADR-0028)
  - { canal: booking, url: "https://www.booking.com/hotel/br/exemplo.html", verificado_em: 2026-12-10 }
  - { canal: site, url: "https://exemplo.com.br/reservas", verificado_em: 2026-12-10, utm: true }
evidencias:                         # tipo: url | listing | dataset | owner_message | site_visit | document
  ev-site-luxo: { tipo: url, url: "https://exemplo.com.br/quartos/luxo", arquivo: "evidencias/exemplo/luxo.png", em: 2026-12-10 }
  ev-site-historia: { tipo: url, url: "https://exemplo.com.br/historia", em: 2026-12-10 }
  ev-owner-0412: { tipo: owner_message, resumo: "Proprietária confirmou: só o Luxo tem hidro; vaga para 6 carros", em: 2026-12-04 }
  ev-visita-2026-12: { tipo: site_visit, por: gabriel, em: 2026-12-08 }
verificado_por: gabriel
```

### 4.3 Contrato de fontes

```ts
// packages/sources/src/contract.ts (resumo; o arquivo é a referência)
export type CapabilityStatus = 'documented' | 'needs_approval' | 'to_validate' | 'unavailable';
export type Access = 'oficial' | 'licenciado' | 'dado_aberto' | 'curadoria' | 'coleta_terceiro' | 'coleta_propria';
export type Use = 'descobrir' | 'sugerir' | 'publicar_fato' | 'publicar_midia' | 'publicar_preco';

export interface SourcePolicy {
  access: Access;
  uses: Use[];
  rawTtlDays: number;          // bruto apagado após o prazo
  enabled: boolean;
  license?: string;            // 'ODbL-1.0', 'contrato Booking', …
  attribution?: string;        // texto exibido no site quando aplicável
  storage: { content: 'allowed' | 'ids_only' | 'ttl'; ttlDays?: number };
  decisionAdr?: string;        // ADR que registra a decisão (obrigatório para 'coleta_*')
}

export interface SourceAdapter {
  key: string;                 // 'booking_coleta' | 'airbnb_coleta' | 'cadastur' | 'overture' | 'site_oficial' | 'google_places' (reserva) | 'booking_demand' (futuro)
  policy: SourcePolicy;
  capabilities: {
    discover?:     Capability<DiscoverInput, ExternalRecord>;
    details?:      Capability<ExternalId, ExternalRecord>;
    rooms?:        Capability<ExternalId, RoomRecord[]>;
    media?:        Capability<ExternalId, MediaRecord[]>;
    prices?:       Capability<QuoteRequest, QuoteRecord[]>;      // busca com datas: amostras de preço (ADR-0027)
    availability?: Capability<QuoteRequest, AvailabilityRecord[]>; // separado de preço
  };
}

export interface Capability<I, O> {
  status: CapabilityStatus;
  mode: 'full_list' | 'cursor' | 'search' | 'lookup';
  rateLimit?: { perMinute: number; perDay?: number };
  run(input: I, ctx: RunContext): AsyncIterable<O>;
}

export interface ExternalRecord {
  externalId: string;          // identidade estável na fonte
  url?: string;
  fetchedAt: Date;
  contentHash: string;         // detecta mudança em fontes de lista completa
  fields: Partial<NormalizedFields>;  // cada campo vira um claim com esta fonte
  raw: unknown;                // vai para raw.record (TTL)
}
```

A **proveniência por campo** sai de graça: cada campo de `fields` vira um `claim` (`source_id`, `external_ref_id`, `run_id`). Apagar tudo o que veio de uma fonte é `pnpm qe purge-source <fonte>`.

A **precedência** fica em `packages/domain/src/precedence.ts` (regra pura, usada pelo resolvedor), por grupo de campo:

```ts
export const precedence = {
  nome:         ['curadoria', 'proprietario', 'booking_coleta', 'cadastur', 'overture', 'airbnb_coleta', 'google_places'],
  identidade:   ['curadoria', 'proprietario', 'cadastur', 'booking_coleta', 'overture', 'airbnb_coleta', 'google_places'],
  atributos:    ['curadoria', 'proprietario', 'site_oficial', 'booking_demand', 'booking_coleta', 'airbnb_coleta'],
  quartos:      ['curadoria', 'proprietario', 'booking_demand', 'booking_coleta', 'airbnb_coleta', 'site_oficial'],
  midia:        ['proprietario', 'propria', 'site_oficial', 'booking_demand', 'booking_coleta', 'airbnb_coleta'],
  links:        ['curadoria', 'booking_demand', 'booking_coleta', 'airbnb_coleta'],
} as const;
// nome: o nome comercial do Booking vence o do Cadastur (razão social ou nome fantasia, ex.: "… Ltda");
// CNPJ e demais campos de identidade continuam com o Cadastur à frente.
// tipo: curadoria e proprietário; depois, o nome publicado ("Pousada…", "Pouso…", "Hotel…", "Chalé…",
// "Hostel…"); depois, a ordem de identidade. Fonte dizendo casa: o nome só leva a chalé. O "hotel"
// genérico do Overture e do Booking não informa (`resolveKind`, ADR-0032).
// Regras: fonte de nível maior substitui e registra; mesmo nível em desacordo, ou automática
// contradizendo curadoria dentro do prazo de reverificação → proposta, valor publicado mantido.
// 'sugerir' (IA) nunca publica; só gera proposta. coleta_* de OTA publica quartos, comodidades e notas (ADR-0017).
// Exceção: a descrição por IA só entra com aprovação automática, publicação ligada no destino
// e sem `resumo` da curadoria (ADR-0015, ADR-0036).
// Notas e amostras de preço não passam por precedência: cada fonte é exibida à parte (ADR-0017, ADR-0027).
```

**Fontes com condições de acesso, armazenamento ou exibição.** A `policy` é verificada em tempo de execução. O resolvedor recusa um claim cujo uso não esteja em `uses`. O job `raw.purge` aplica `rawTtlDays`. O renderizador exibe `attribution` quando um campo publicado vem daquela fonte. Fontes `coleta_*` declaram o ADR da decisão; hoje estão ligadas para Booking e Airbnb (ADR-0017, ADR-0018).

### 4.4 Matriz de capacidades por fonte

`documentado` = disponível e descrito publicamente · `aprovação` = exige contrato ou aprovação · `validar` = a equipe precisa confirmar · `—` = não existe ou não usamos.

| Fonte | Acesso | Descobrir | Detalhes | Quartos | Mídia | Preço | Disponib. | Armazenamento | Status no MVP |
|---|---|---|---|---|---|---|---|---|---|
| Curadoria (YAML) | curadoria | — | ✔ | ✔ | ✔ (com licença) | — | — | total | **ativo** |
| Proprietário (via YAML) | curadoria | — | ✔ | ✔ | ✔ licença concedida | faixa (prevista) | — | total | **ativo** |
| Site oficial (agente) | sugerir | — | sugestão | sugestão | ✔ fotos (origem registrada) | — | — | evidência privada | **ativo (só sugere)** |
| Cadastur | dado aberto, ODbL | documentado, lista completa trimestral | nome, CNPJ, endereço, tipo, UHs, contato | contagem | — | — | — | total + atribuição; **ODbL a validar** | **ativo** |
| Overture Places | dado aberto (CDLA Permissive 2.0 / Apache 2.0) | documentado, lista completa por release | nome, coordenada, site, telefone, status | — | — | — | — | total + avisos de licença | **ativo** (ADR-0016) |
| OSM (Overpass/Geofabrik) | dado aberto, ODbL | — (não é fonte de hospedagens) | lugares e pontos de referência; rede de vias para rotas | — | — | — | — | total + atribuição | **ativo** (rotas e lugares) |
| Google Places | oficial | documentado (Text Search) | só para desempatar conflito de localização | — | proibido guardar | — | — | **só `place_id`**; lat/lng ≤ 30 dias | **sob demanda** (ADR-0016) |
| OpenRouteService | oficial | — | medições | — | — | — | — | resultados CC-BY 4.0 + OSM; **validar** cotas e termos | **ativo** |
| Booking afiliado (CJ/Awin) | oficial | — | — | — | — | — | — | — | aprovação (links com `aid`) |
| Booking Demand API | licenciado | aprovação | aprovação | aprovação | aprovação (cache sem prazo publicado) | aprovação ("estimado/a partir de") | aprovação | conforme contrato | futuro |
| Expedia Rapid | licenciado | aprovação | aprovação | aprovação | aprovação | aprovação | aprovação | refresh diário | futuro |
| Expedia Group Affiliate | oficial | — | — | — | — | validar | — | — | futuro (links) |
| Booking (coleta) | coleta_* | ✔ hospedagens da cidade; acha o anúncio | verifica o link; publica comodidades, nota, tamanho da unidade inteira, camas por quarto e regras da casa (ADR-0039); lê a descrição (só entrada da IA) | ✔ publica (busca com datas) | ✔ fotos (origem registrada) | ✔ busca com datas num Chrome com janela (Xvfb no worker; ADR-0027) | — | raw 30 dias, schema isolado | **ativo** (ADR-0017) até a Demand API |
| Airbnb (coleta) | coleta_* | ✔ hospedagens da cidade; acha o anúncio (vínculo por proposta) | verifica o link; publica comodidades (com "não oferecido"), nota e tamanho do espaço inteiro (ADR-0039); lê a descrição (só entrada da IA) | ✔ publica | ✔ fotos (origem registrada) | ✔ amostras de preço pela busca com datas (ADR-0027) | — | raw 30 dias, schema isolado | **ativo** (ADR-0017); sem API nem programa aberto |

### 4.5 Atualização incremental, listas completas e reconciliação

- **Com cursor/delta** (futuras APIs que aceitem `updated_since`): `source_cursor(source, destination, cursor)` só avança depois que o lote é promovido. Se o lote falha, o próximo recomeça do cursor anterior.
- **Busca por cidade no Booking/Airbnb** é paginada e varia entre execuções: serve para descobrir, nunca como sinal de encerramento. O que tira um link do ar é a verificação semanal (ADR-0017).
- **Com lista completa** (Cadastur, Overture): compara-se `content_hash` por `external_id` com o último lote **completo**.
  - Novo → candidato.
  - Cada revisão nova da fonte registra observações (`claim` com `source_revision`), mesmo com valor igual; reaplicar a mesma revisão não faz nada.
  - Valor mudou → a observação anterior daquela fonte é encerrada (`valid_to`) e a nova fica vigente. O histórico fica completo, então A → B → A funciona.
  - Campo sumiu da fonte (ex.: comodidade fora do anúncio, fato apagado do YAML) → a observação daquela fonte é encerrada. O resolvedor usa a próxima fonte na precedência; sem nenhuma, o campo fica `unknown`, nunca `no`.
  - Ausente → `missing_revisions += 1`, **uma vez por revisão distinta da fonte** (competência do Cadastur, release do Overture), guardada em `last_missing_revision`. Reimportar a mesma revisão ou rodar o job de novo não conta. Depois de 2 revisões completas seguidas ausente, conta como um dos sinais de encerramento (§5.2). Sozinha, não muda nada: encerramento automático só com dois sinais independentes.
- **Casar duplicatas** (`property_merge.rule/score`, ADR-0029; regras puras em `packages/domain/src/matching.ts`, aplicadas por `packages/ingest`). Junção automática com **dois sinais independentes**:
  - nome normalizado (sem "pousada", acentos, stopwords) com similaridade ≥ 0,85 **e** distância ≤ 150 m;
  - **ou** mesmo domínio de site **e** distância ≤ 150 m;
  - **ou** mesmo CNPJ **e** mesmo endereço normalizado;
  - **ou** nome ≥ 0,85 **e** mesmo domínio, ou nome ≥ 0,85 **e** mesmo telefone, desde que as duas coordenadas exatas (se houver) não estejam a mais de 150 m. É como o Cadastur, que não tem coordenada, casa com as outras fontes;
  - **ou** o site oficial aponta para o anúncio (link do site para o Booking/Airbnb);
  - **ou** anúncios por quarto do mesmo anfitrião no Airbnb, com o mesmo nome no título e o grupo inteiro a até 1 km.
  - CNPJ sozinho não junta (rede ou mesmo dono). A coordenada do Airbnb é aproximada e não conta como distância.
  - Não junta automaticamente: duas hospedagens com fatos da curadoria (vira proposta); duas com vínculo da mesma fonte (dois anúncios do Booking são duas hospedagens; ponto duplicado do Overture não junta duas fichas), salvo quartos do mesmo anfitrião; par cuja junção já foi desfeita.
  - Nome ≥ 0,85 com coordenada aproximada a até 500 m, ou nome ≥ 0,6 com outro sinal (domínio, telefone ou nome ≥ 0,85) e sem coordenadas a mais de 300 m → proposta. Proposta decidida não reabre; proposta aberta cujo par deixou de parecer igual fica `superseded`.
  - Toda junção vai para `property_merge` e pode ser desfeita (`pnpm qe import:undo-merge`). A taxa de junções desfeitas é a métrica de qualidade do casamento.
  - **Decisões da curadoria** (`data/curadoria/<destino>/_juncoes.yaml` → `merge_decision`, ADR-0011): o robô de PR escreve cada proposta aberta como `pendente`; a curadoria troca para `juntar` ou `separar`. Cada lado é a fonte e o id na fonte, e a decisão vale também para registro importado depois. Elas vêm antes das regras: `juntar` junta com a regra `manual` (mesmo par desfeito, com curadoria nos dois lados ou da mesma fonte) e aceita a proposta; `separar` impede que as duas hospedagens juntem por qualquer regra e recusa a proposta. `import:undo-merge` recusa desfazer o que um `juntar` em vigor cobre.
  - Anúncios por quarto (comum no Airbnb) viram links do quarto na mesma hospedagem, nunca fichas separadas.

### 4.6 Idempotência, retries, reprocessamento, concorrência e falhas

| Mecanismo | Como |
|---|---|
| Idempotência | **A garantia fica no Postgres**, não no Redis: `import_run` único por `(fonte, destino, revisão da fonte)`; upsert por `(source, external_id)`; observação única por `(sujeito, campo, fonte, registro externo, revisão da fonte)` (depois de uma junção, dois anúncios da mesma fonte na mesma hospedagem têm cada um a sua); medição atual única por alvo e válida só para as coordenadas usadas (ADR-0013); publicação com lock por destino. Reaplicar a mesma revisão (arquivo, release, coleta ou SHA) é no-op. O `jobId` determinístico só evita o mesmo job duas vezes **ao mesmo tempo**: o BullMQ esquece o id quando o job é limpo. O BullMQ não aceita `:` em id customizado; o separador é `__` (`import__cadastur__tiradentes__2026-12`, `sync__{sha}`, `measure__{property}__{alvo}`) |
| Retries | Backoff exponencial, 3–5 tentativas conforme o job. Depois disso → `failed` + alerta no Telegram |
| Reprocessamento | `pnpm qe rerun <run-id>` reprocessa a partir de `raw.record` (dentro do TTL), sem buscar a fonte de novo |
| Concorrência | Concorrência por fila e limitador por fonte (BullMQ); advisory lock do Postgres por destino em `sync` e `publish`; `updated_at` com checagem otimista no resolvedor |
| Fila fora da transação | Job `sweeper.reconcile` a cada 15 min: recria os agendamentos que sumiram do Redis, pede de novo a publicação cujo pedido se perdeu (`destination.publish_requested_at` mais novo que `publish_checked_at`) e confere os alertas de estado (ADR-0024). Medições e fotos pendentes ficam com a rodada diária (reenfileirar a cada 15 min gastaria a cota do ORS esgotada). Depois: claims aceitos sem resolução, com o `curation.sync` no worker |
| Falha não sobrescreve dado válido | Resposta vazia ou erro **não gera claim**. Remoção só com evidência ou proposta aceita. Medição que falha (ORS fora) mantém a anterior, que segue válida; coordenada que muda invalida a medição na hora (ADR-0013) |
| Lote incompleto não publica | Todo `import_run` grava em staging. A promoção exige término completo + portões (§4.7) |
| Acompanhamento | `import_run` (contagens: vistos, novos, alterados, ausentes, falhas), `job_event`, Sentry, Bull Board, alerta imediato e resumo diário |

**Agendador + worker bastam** porque o volume é de centenas a poucos milhares de jobs por dia, há um único consumidor (o worker Nest) e não há eventos para terceiros. O próprio BullMQ agenda (job schedulers), sem cron separado. Broker dedicado (RabbitMQ) só nos gatilhos da §1.3.

### 4.7 Portões de publicação

1. **Por hospedagem** (configurado em `destino.yaml`):
   - identidade sem junção pendente. Exceção: com pino do Booking (`listing`) ou coordenada da curadoria, publica enquanto a proposta espera; a proposta segura só o outro lado (ex.: o anúncio do Airbnb de mesmo nome). Aceita, o anúncio vira link da ficha; recusada, publica à parte (ADR-0029);
   - localização sem conflito: `entrance`/`rooftop` (curadoria), `listing` (pino do Booking) ou `approx` (só Airbnb, sem tempo a pé), ver abaixo;
   - dentro de uma das regiões do destino (a que contém a coordenada);
   - pelo menos 1 canal de reserva válido para entrar no ar. Quem já está no ar e perde o link continua publicada, sem botão e com `noindex` (ADR-0020);
   - pelo menos 3 fotos (com origem registrada);
   - atributos obrigatórios diferentes de `unknown`;
   - documento válido no formato publicado.

   Sem isso, a hospedagem fica em `draft`. O motivo vai para o relatório da publicação e para `publication.counts`.
2. **Por lote**:
   - o lote terminou por completo;
   - a contagem por fonte e destino não caiu mais de 10%;
   - nenhum campo obrigatório foi esvaziado em massa;
   - a taxa de erro está abaixo do limite.

   Se falhar, o lote fica retido e um alerta é enviado.
**Localização (automática, ADR-0019).** O pino do anúncio do Booking basta: é a coordenada que a própria hospedagem marca. O piloto de Tiradentes mostrou que exigir uma segunda fonte a ≤ 50 m aprovava 28 de 870 hospedagens, porque o Overture não tem muitas delas e põe outras a centenas de metros.

| Precisão | Quando | Tempo a pé |
|---|---|---|
| `entrance` / `rooftop` | Curadoria confirmou (sempre prevalece) | Medido |
| `listing` | Pino do anúncio do Booking, sem conflito | Medido |
| `approx` | Só coordenada aproximada: em geral, só no Airbnb (a coordenada exata só aparece depois da reserva); também anúncio do Booking sem pino junto com um do Airbnb | "A confirmar"; fora dos filtros de tempo a pé e no fim da ordenação |
| `unknown` | Sem coordenada | Não publica |

- **Conflito:** outra fonte com coordenada (Overture, OSM, endereço do site oficial ou do Cadastur geocodificado) traz o mesmo nome (similaridade ≥ 0,85) a mais de 150 m do pino. A hospedagem fica em rascunho e o Google Places desempata: concorda com o pino (≤ 50 m) → publica com `listing`; concorda com a outra fonte → proposta para a curadoria. Só o resultado da comparação é guardado (ADR-0016). No piloto, foram 15 conflitos em 151 hospedagens do Booking.
- **Coordenada publicada:** a do Booking, ou a da curadoria. Em `approx`, a ficha mostra a região, sem ponto exato no mapa nem coordenada no JSON-LD. A frase "só está no Airbnb" só aparece quando todos os links válidos são do Airbnb; nos outros casos, a ficha diz apenas que a localização é aproximada.
- **Mudança de precisão:** quem estava só no Airbnb e ganha anúncio no Booking passa a `listing` e é medida. Pino que muda mais de 25 m invalida as medições (ADR-0013).

3. **Por lista**: seleção, faceta, ponto-âncora (contando só as com tempo a pé medido) ou região com menos de `min_results` (3; seleções e facetas podem declarar outro) → `noindex`, sai do sitemap e vai para `publication.counts.belowMinimum` (o alerta chega com o worker).

### 4.8 Preço: faixa por noite a partir de datas coletadas

> **Decisão: [ADR-0027](adr/0027-preco.md).** Preço é uma faixa por noite calculada a partir de estadias reais coletadas na busca com datas, separada por fonte, por tipo de dia (fim de semana, dia de semana) e por ocupação, sempre com a quantidade de datas e o período da coleta. Nunca é "o preço da hospedagem". Hoje só o Airbnb: a busca com datas do Booking está bloqueada (teste de 22/12/2026).

**Uma amostra** (`price_quote`, uma linha por estadia coletada):
- origem: `kind` (`quote` | `observed_range`), fonte e `external_ref` do anúncio;
- estadia: `checkin`, `checkout` (2 noites);
- ocupação: `adults`, `children`;
- unidade: `room_type_id` ou unidade inteira;
- valor: `amount_min` (total da estadia, em centavos), `per = total`, `currency = BRL`;
- taxas: `taxes_included` (`yes` | `no` | `unknown`) e `fees` (jsonb);
- controle: `collected_at`, `valid_until` (14 dias depois da coleta, nunca depois do check-in), `run_id`.

**Histórico**: nenhuma amostra é apagada. Vencida, ela sai da publicação e da leitura, mas fica em `price_quote` como histórico de preços do anúncio (sazonalidade, tendência, comparação entre anos), para funções futuras que leiam a série. Cada coleta grava linhas novas, e a mesma estadia coletada em dias diferentes vira duas linhas. Volume estimado: ~2 mil linhas por dia nas duas fontes em Tiradentes, ~250 MB por ano com os índices. A publicação continua levando só as amostras válidas, uma por estadia (a coleta mais recente).

`availability_snapshot` continua separada e reservada: preço e disponibilidade são capacidades distintas.

**Coleta** (`price.collect`, diário, fila da fonte): 3 buscas com datas por dia, em rodízio pelos próximos 60 dias (1 fim de semana, de sexta a domingo, e 2 de dia de semana, com check-in de domingo a quarta), começando pelas datas com menos amostras válidas. Ocupações de `destino.yaml › precos.ocupacoes` (padrão: 2 adultos). Cada anúncio encontrado e já vinculado vira uma amostra; anúncio não vinculado é ignorado (a descoberta é outro job). Zero amostras vira alerta.

**Cálculo**: faixa = menor e maior preço por noite (total ÷ noites) entre as amostras válidas do anúncio naquele tipo de dia, com 3 amostras ou mais, calculada na leitura por regra pura de `@qe/domain`. Nível de preço ($ a $$$$) = quartil da mediana de fim de semana do anúncio entre os anúncios do destino na mesma fonte, para a primeira ocupação, calculado na publicação e só com 20 anúncios com faixa ou mais.

**Estados de exibição**:

| Situação | Exibição |
|---|---|
| Faixa nos dois tipos de dia | "R$ 480 a R$ 560 /noite · Fim de semana no Airbnb · 2 adultos · Dia de semana: R$ 320 a R$ 380" e, na nota do card, "De 11 estadias de 2 noites (05/01 a 28/02), coletadas de 15 a 22/12" |
| Menos de 3 amostras num tipo de dia | Só a linha do outro tipo |
| Booking e Airbnb com faixa | Um bloco por fonte; nunca um número combinado |
| Taxas `unknown` | A faixa + "taxas a confirmar" |
| Cartão | Nível de preço + "fim de semana a partir de R$ 480/noite (Airbnb)" |
| Sem amostras válidas | Nenhum número; CTA "Ver preço e disponibilidade" |
| Coleta falhou | As amostras anteriores valem até `valid_until`, nunca além |

Preço não muda a ordem das listas. Nenhum preço vai para `schema.org/Offer` enquanto vier da coleta. Nada é dito sobre disponibilidade.

**Evolução**:
- Faixa informada pela pousada (`observed_range`, via YAML, validade de 60 dias, aviso a partir do dia 45): prevista, não entra agora.
- Booking: Demand API ou afiliado aprovados substituem a busca com janela.
- Família de 4 por destino (`precos.ocupacoes`), sem mudar código.
- Preço para as datas do visitante exige rota no `backend-api` com cache curto em Redis. É o primeiro gatilho real de API própria.

---

### 4.9 Tabela de jobs

| Job | Gatilho | Frequência inicial | Concorrência / chave | Em falha |
|---|---|---|---|---|
| `import.discover` (cadastur) | Arquivo trimestral novo: a competência publicada no CKAN é conferida todo dia às 01:00 e na subida do worker (só os metadados) | Trimestral | Fila `datasets`, um job por vez | Lote não promovido; alerta; dado anterior intacto |
| `import.discover` (overture) | Release nova do Overture (lista do bucket conferida todo dia às 01:00 e na subida) | Mensal | Fila `datasets` | Idem |
| `import.normalize_match` | Fim do discover | Por lote | Por lote | Lote retido |
| `enrich.official_site` | Candidato novo; reverificação | A cada 90 dias por hospedagem | 2 simultâneos; 1 por domínio | Sem sugestão; nada muda |
| `proposals.open_pr` | Action agendada `curation-pr.yml` (ADR-0011), não o worker: lê as propostas abertas do staging (`qe_readonly`) e roda `pnpm qe proposals:render` | Diário às 09:00 UTC (1 PR por destino, atualizado por cima das decisões já tomadas nele) | `concurrency` da Action | A Action falha; propostas ficam no banco e voltam na rodada seguinte |
| `curation.sync` | CI verde num commit da `main` (Action `curation-sync.yml`, `workflow_run`, com `--existing`) | Por commit | Um por vez, em ordem; lock por destino; idempotente por SHA | A Action falha; estado anterior mantido; o próximo commit leva tudo |
| `measure.straight_line` | Coordenada nova ou alterada | Por evento | — | Retry |
| `measure.route` | Importação promovida ou `ota.verify` com mudança (o job calcula os pares: novo, coordenada > 25 m, âncora nova); diário às 05:30; varredura no dia 1 às 03:00 | Por evento + diário + mensal | Fila `measure`; limite ORS (40/min) | Mantém a medição anterior se as coordenadas são as mesmas; rota absurda vai para `job_event`; cota esgotada para a rodada, e o resto fica para o próximo disparo |
| `reviews.refresh` | Agendado por destino com `avaliacoes_google`; na subida, se há hospedagem vencida | Diário, 07:00 BRT; cada lugar é relido a cada 15 dias; publica o destino depois | Fila `reviews` | Google Maps pela DataForSEO e resumo por IA, com teto de US$ 1 por cidade e rodada (ADR-0033) |
| `news.daily` (ADR-0038) | Só com a coleta ligada, nos destinos com `noticias.buscas`; na subida, se já passou do horário | Diário, 07:20 BRT, notícia dia sim, dia não (no dia de folga, só avisa o site) | Fila `news`, um job por vez; dia único por destino no banco | Sem fato novo ou reprovada 3 vezes: dia sem notícia; todas as buscas falharam: nova tentativa e alerta |
| `measure.rule` | Lugar entra ou sai de uma regra; coordenada; rotas | Por evento + mensal | Por regra×destino | Idem |
| `links.check_official` | Agendado (só quando o site oficial for habilitado — ADR-0028) | Semanal (só sites oficiais) | 1 por domínio | 3 falhas seguidas → proposta "link quebrado" |
| `ota.discover` | Busca por cidade no Booking e no Airbnb: conferida todo dia às 02:00 e na subida, coleta quando a última descoberta da fonte no destino tem 6 dias ou mais. (Depois: candidata nova; hospedagem sem link) | Semanal (cidade), no mesmo dia da semana | Fila da fonte (com `ota.verify` e fotos), um job por vez | Nada muda; tenta na próxima rodada |
| `ota.verify` | Agendado (04:00 Booking, 04:30 Airbnb) e na subida do worker | Diário; cada link é relido quando a última checagem tem 6 dias ou mais (semanal por link, com novas tentativas antes de vencer) | Uma fila por fonte, um job por vez; pausa entre páginas | Falha da coleta não muda nada; 404/410 deixa o link `broken`; anúncios fora do ar demais na mesma rodada viram alerta, não `broken`; sem verificação bem-sucedida há > 14 dias, o link sai do site |
| `ota.rooms` | Vínculo novo; junto com `ota.verify` | Semanal | Idem | Valores publicados mantidos; nada muda |
| `media.ingest` | Importação promovida (hospedagem ou anúncio novo; junção zera a espera); diário às 05:00; ativo novo no YAML | Por evento + diário; quem teve anúncio lido e continua abaixo do mínimo espera 7 dias (`property.media_checked_at`); depois delas, até 100 por rodada que já têm o mínimo e não têm o teto de 30, com 30 dias de espera (ADR-0039) | Fila do Booking (abre o Chrome); 4 hospedagens simultâneas; páginas de uma fonte uma por vez | Ativo só é gravado aprovado ou oculto (repetido, pequeno); falha de leitura ou download não grava nada e tenta na próxima rodada |
| `media.license_expiry` | Agendado | Diário | — | Ativo vencido sai da página |
| `places.observation_expiry` | Agendado | Diário | — | Observação vencida some |
| `publish.destination` | Mudanças pendentes no destino; conferência diária às 06:30 | No máximo a cada 15 min por destino | Lock por destino | Transação inteira desfeita; versão atual mantida; alerta |
| `publish.revalidate` | `pending_revalidation` sem confirmação | Logo após cada publicação; reenvio com backoff | Singleton | Reenvia até confirmar; teto ISR de 24 h garante convergência |
| `publish.prune` | Agendado | Diário | — | Mantém as últimas 10 publicações por destino |
| `ops.notify` | Alerta novo; a cada 1 min e na subida | Por evento + 1 min | Fila `ops`, um job por vez | O alerta continua pendente no banco e vai no envio seguinte; a falha do próprio envio não vira alerta (laço) |
| `sweeper.reconcile` | Relógio do próprio worker (não um agendamento do Redis, que ele precisa poder recriar) e na subida | 15 min | Fila `ops`, deduplicado (os dois contêineres de um deploy caem no mesmo job) | Manda `/fail` ao vigia externo; a próxima rodada vem em 15 min |
| `raw.purge` | Agendado | Diário | — | — |
| `ops.digest` | Agendado | Diário 08:00 BRT | — | — |
| `price.collect` | Agendado por fonte e destino (Booking e Airbnb); na subida, se ainda não coletou no dia | Diário, 06:00 BRT (3 buscas com datas em rodízio por ocupação); publica o destino depois | Fila da fonte (com `ota.verify` e fotos), um job por vez | Nada muda; amostras anteriores valem até `valid_until`; zero amostras vira alerta |
| `describe.property` (ADR-0036) | Só com a coleta ligada, e só para as hospedagens publicadas. Importação promovida, `ota.verify` com mudança, medição nova ou publicação com hospedagens novas (o job calcula pelo hash: entradas, guia, exemplos, config e modelos); diário às 06:00 | Por evento + diário | Fila `describe`, uma hospedagem de cada vez por job até `concorrencia` do `config.yaml`; limite de taxa do OpenRouter | Reprovou na conferência 3 vezes: sem descrição e com `job_event` de registro (`info`); a rodada com reprovadas manda um aviso só no fim, com a contagem, os motivos mais comuns e as hospedagens; falha do provedor mantém a descrição anterior; chave recusada ou crédito esgotado param a rodada e o job falha |

**Filas e encadeamento no worker** (`apps/backend`):
- **Uma fila por fonte coletada**, com tudo que abre páginas dela: `source-booking` (descoberta, `ota.verify` e fotos, que também abrem o Chrome) e `source-airbnb`. Além delas, `datasets` (Cadastur, Overture), `measure`, `describe` (descrição por IA), `news` (notícia do dia), `publish` e `ops` (envio dos alertas, que não espera atrás de uma coleta). Toda fila tem concorrência global 1 (`setGlobalConcurrency`). A pausa entre páginas vale para todo o tráfego da fonte, mesmo quando, no deploy, o contêiner novo sobe antes de o antigo sair.
- **Por evento** quer dizer "olhar o destino de novo":
  - importação promovida pede `measure.route`, `media.ingest`, `describe.property` e `publish.destination` do destino;
  - `ota.verify` com mudança pede medição, descrição e publicação;
  - medição nova pede descrição e publicação;
  - foto ou descrição nova pede publicação;
  - publicação com hospedagens novas pede descrição (só as publicadas ganham descrição, ADR-0036).

  Cada job calcula a partir do banco o que falta, então pedir de novo é barato. Pedidos seguidos caem no mesmo job (deduplicação com janela: 2 min para medição e fotos, 15 min para a publicação).
- **Alertas (ADR-0024):** job que esgota as tentativas vira alerta. O alerta é gravado em `ops_alert` (uma linha por problema) e o `ops.notify` envia ao grupo do Telegram, com o ambiente (`QE_ENV`) no começo da mensagem. O mesmo problema de novo soma ocorrências; o reaviso sai depois de 24 h, se ele continuou acontecendo. Envio que falha fica pendente e vai no seguinte. A tentativa que ainda vai ser repetida fica só no log e no painel da fila.
- **Sweeper (ADR-0024):** a cada 15 min, o `sweeper.reconcile` recria o agendamento que sumiu do Redis (com a rodada de recuperação da fila; se sumiu um que existe desde a subida, avisa que o Redis perdeu os dados), pede de novo a publicação cujo pedido se perdeu, reprocessa os destinos com hospedagem resolvida por regra anterior (`RESOLVER_REVISION`: refaz o tipo de cada fonte pelo rótulo do bruto, resolve de novo e pede a publicação, também com `QE_COLLECT=off`, ADR-0032) e confere os alertas de estado: lote retido que ainda é o mais recente da fonte, erro registrado em `job_event`, revalidação tentada e não confirmada em 1 h, publicação parada depois de um desfazer, listas abaixo do mínimo na versão no ar, links do Booking e do Airbnb sem verificação há 10 dias (aviso) e 14 (fora do site), e fila com job rodando ou esperando há mais de 3 h. Cada alerta de estado é avisado uma vez e resolvido quando a condição acaba. No fim, manda o sinal de vida ao Healthchecks.io. `pnpm qe ops:check` mostra o que estaria aberto, sem gravar nada.
- **Recuperação pela idade, não pela subida.** Na subida, o worker enfileira uma rodada de cada job, mas cada uma só faz o que está vencido: descoberta com 6 dias ou mais, revisão nova do Cadastur ou do Overture, links com checagem de 6 dias ou mais, pares sem medição, hospedagens sem fotos na vez. O worker sobe de novo a cada merge na `main`, e a descoberta (30 a 45 min por fonte) não se repete a cada deploy.

---

## 5. URLs, renderização, indexação, analytics e colaboração com IA

### 5.1 URLs

| Página | URL | Indexável |
|---|---|---|
| Portal: home e busca de destino | `qualestadia.com.br/` | sim |
| Portal: visão geral do destino | `qualestadia.com.br/destinos/tiradentes` | sim |
| Portal: busca | `qualestadia.com.br/busca?q=` | não (`noindex,follow`) |
| Guia: home | `<guia>/` | sim |
| Catálogo | `<guia>/hospedagens` | sim |
| Faceta landing | `<guia>/hospedagens/com-estacionamento` | sim, se `is_landing` e ≥ `min_results` |
| Filtros combinados | `<guia>/hospedagens?f=hidro,estacionamento&ate=10` | não (`noindex,follow`; canonical → faceta ou catálogo) |
| Região | `<guia>/regioes/centro-historico` | sim |
| Ponto-âncora | `<guia>/perto-de/largo-das-forras` | sim, se ≥ 3 a até 10 min a pé (a página só lista essas) |
| Ficha | `<guia>/hospedagem/pousada-exemplo-das-forras` | sim, se `published` |
| Seleção editorial | `<guia>/selecoes/hidro-a-15-min-do-largo-das-forras` | sim, se ≥ `min_results` |
| Comparação | `<guia>/comparacoes/largo-das-forras-ou-matriz` | sim, se cada lado com critérios tem ≥ `min_results`; de 3 a 6 lados, só texto, com `assunto` |
| Passeio ou trilha | `<guia>/o-que-fazer/maria-fumaca` | sim |
| Índices `/comparacoes` e `/o-que-fazer` | `<guia>/o-que-fazer` | sim, com 3 páginas ou mais na seção (abaixo disso, fora do menu e do sitemap) |
| Eventos, passeios e trilhas | `<guia>/o-que-fazer/eventos`, `/passeios` e `/trilhas` | sim, com 3 itens ou mais; abaixo disso, 404 e sem botão no menu de `/o-que-fazer` |
| Roteiros | `<guia>/o-que-fazer/roteiros` e `<guia>/o-que-fazer/roteiros/3-dias` (os antigos `/roteiros` dão 301) | sim, se a cidade tem `roteiros.mdx`; a página de entrada pede 3 roteiros ou mais |
| Quando ir | `<guia>/quando-ir` | sim, se a cidade tem `quando-ir.mdx` (sem o arquivo: 404, fora do menu e do sitemap) |
| Como chegar | `<guia>/como-chegar` | sim, se a cidade tem `como-chegar.mdx` (sem o arquivo: 404, fora do menu e do sitemap) |
| Artigo do guia | `<guia>/guia/onde-ficar-em-tiradentes` | sim |
| Levantamento de caminhada (artigo com `levantamento`) | `<guia>/guia/pousadas-a-pe-do-largo-das-forras` | sim, com 20 medidas ou mais; senão, 404 |
| Como medimos / Sobre / Outros destinos | `<guia>/como-medimos`, `/sobre`, `/outros-destinos` | sim |
| Saída | `<guia>/ir/{link-id}` | não; `X-Robots-Tag: noindex`, `rel="nofollow sponsored"` no link |

**Portal e guia não se sobrepõem.** O portal tem visão geral curta, para quem é o destino, quando ir, números do Raio-X calculados dos dados, comparação entre destinos e CTA para o guia. Catálogo, fichas e seleções existem só no guia.

### 5.2 Canonical, links internos, sitemaps e redirecionamentos

- **Canonical**: autorreferente nas páginas indexáveis. Filtros combinados apontam para a faceta única correspondente ou para `/hospedagens`. A ordem dos parâmetros é normalizada e sem `utm_*`.
- **Links internos**:
  - Ficha → região, pontos-âncora (com tempo a pé) e seleções em que a hospedagem aparece.
  - Seleção → fichas.
  - Ponto-âncora → seleções relacionadas.
  - Breadcrumb em tudo.
  - Entre domínios: só links contextuais (portal → guia; guia → portal só em `/outros-destinos` e no selo do `/sobre`). Nada de rodapé com a rede inteira nem selo com link em todas as páginas.
- **Sitemaps** por host, gerados sob demanda com cache e revalidados por tag (`apps/web/lib/sitemap.ts`):
  - `sitemap.xml` (índice) → `sitemap-hospedagens.xml`, `sitemap-selecoes.xml`, `sitemap-paginas.xml` (o portal só tem páginas);
  - `lastmod` = última mudança publicada que afeta o conteúdo visível: na ficha, `updatedAt` (a publicação só muda a data quando o conteúdo visível muda; a data de verificação do link não conta); nas listas, a mais recente das fichas listadas; nas seleções e artigos, também a do texto;
  - só entram páginas indexáveis que passaram nos portões: fichas reserváveis agora, facetas, seleções, regiões e pontos-âncora com o mínimo de resultados.
- **IndexNow**: a Action `indexnow.yml` compara todo dia o sitemap no ar com o do último aviso e envia as páginas novas, mudadas ou que saíram (`packages/publish/src/indexnow.ts`). A chave é pública por exigência do protocolo e responde em `/<chave>.txt` de cada host (`proxy.ts`). O estado fica no cache da Action.
- **robots.txt** por host. Não bloqueia `?f=`, para o `noindex` ser lido. Staging: `Disallow: /` + senha.
- **Slug segue o nome** (ADR-0029): na publicação, hospedagem sem curadoria cujo nome mudou ganha o slug do nome novo (com sufixo se o slug já for de outra ou já tiver sido público de outra). Com curadoria, o slug é o nome do arquivo e não muda sozinho.
  - O sufixo dura só enquanto há colisão: quando o slug sem número fica livre, a hospedagem volta para ele, e o com número vira 301. O caso comum é a junção: a mesma pousada entrou por duas fontes, a segunda ganhou `-2` e sobreviveu. A absorvida não é página e libera o slug (passa a `merged-<id>`), a menos que tenha curadoria; slug que já foi público de uma absorvida conta como da sobrevivente. Se a junção for desfeita, a absorvida volta a rascunho e ganha um slug do nome na publicação seguinte.
- **Redirecionamentos**: tabela `pub.redirect(publication_id, from_path, to_path, code)`, versionada como o resto de `pub.*` (caminhos relativos ao host do guia). A cada publicação, o conjunto inteiro é montado a partir de `property_public_slug` (todo slug que já esteve no ar): slug antigo → slug atual da hospedagem, ou da sobrevivente de uma junção. Só aponta para página que existe na versão (publicada ou encerrada), cadeias saem encurtadas (a → b → c vira a → c) e slug que voltou a ser página viva não redireciona. O `proxy.ts` lê os redirects da versão no ar, com cache de 1 min por instância, e responde 301.
- **Hospedagem encerrada** (`status = closed`, com `closed_at`) → **410** com conteúdo útil: "Esta hospedagem encerrou as atividades" e as 5 reserváveis mais perto (a linha reta só ordena; nenhuma distância aparece), com botão de reserva (`page_type = closed`). Sem 301 para a região (o visitante não vê aviso nenhum e o Google trata como página inexistente). Fora do sitemap. Entra em `pub.closed_property` se já esteve no ar. O `proxy.ts` reescreve a ficha para a rota `/encerrada/<slug>`, que responde 410 (página não muda o status da resposta; route handler muda).
- **Encerramento automático com dois sinais independentes**:
  - anúncios **removidos** no Booking e no Airbnb (o anúncio deixou de existir, não falha de coleta);
  - **e** mais um: ausente em 2 revisões seguidas do Cadastur (§4.5) ou marcada como fechada no Overture.

  Um sinal só não encerra nada. Encerramento é registrado com os sinais e pode ser desfeito; se um anúncio voltar, a hospedagem volta a `published`.
- **Sem link válido no momento** (coleta falhou, anúncio pausado, link vencido): a ficha continua no ar (200), sem botão e com "Reserva indisponível no momento", com `noindex`. Ela sai das listas, contagens e sitemap até o link voltar (`isBookable` em `packages/domain`). Uma semana sem link não custa a posição da ficha no Google.

### 5.3 SEO e GEO: responder buscas específicas com dados verificáveis

- **Cada seleção responde a uma busca concreta** ("pousada com hidro perto do Largo das Forras"):
  - título e H1 com a pergunta;
  - primeiro parágrafo com a resposta numérica ("6 pousadas, de 3 a 14 min a pé; 2 sem ladeira");
  - tabela com tempo a pé, inclinação e qual quarto tem o atributo;
  - texto editorial próprio ("para quem é", "o que observar").
- **Dados verificáveis visíveis**:
  - "medido por rota a pé com elevação (OSM/ORS) em 12/2026";
  - "confirmado pela pousada em 04/12";
  - página **Como medimos** explicando os métodos, as fontes (com atribuição ODbL/CC-BY) e a política de atualização.
- **Dados estruturados**:
  - `LodgingBusiness` na ficha, com `amenityFeature` só para atributos `yes` verificados;
  - `ItemList` em seleções, facetas e pontos-âncora;
  - `Place` nos pontos;
  - `BreadcrumbList`;
  - `Article` nos guias, comparações, passeios, roteiros, "Quando ir" e "Como chegar", com `citation` das fontes e `FAQPage` das perguntas visíveis;
  - `Event` nos passeios do tipo `evento` (com datas, em vez de `TouristAttraction`), e fora de "o que fazer sem data";
  - `TouristTrip` nos roteiros, com os passeios na ordem dos dias;
  - `TouristAttraction` nos passeios, com `sameAs` (`mesmo_que`) e `isAccessibleForFree`;
  - `Event` em "Quando ir", só para evento com `de` e `ate` (festival, não feriado);
  - `ImageObject` nas fotos da cidade, com `creator`, `creditText`, `copyrightNotice`, `license` e `acquireLicensePage` tirados do crédito (`imageEntity`);
  - `TouristDestination`, `Organization` e `WebSite` com o mesmo `@id` em todas as páginas (`apps/web/lib/entities.ts`).
  - **Sem** `AggregateRating`, porque as notas exibidas vêm do Booking e do Airbnb e o Google não aceita avaliação de outro site; **sem** `Offer`, porque o preço vem da coleta (ADR-0027).
- **Consistência de entidades**: o mesmo nome e endereço da hospedagem em todas as páginas e no `schema.org`. Slugs estáveis e datas de atualização visíveis.
- **Trecho que se explica sozinho**: resposta direta no topo, título de seção com o nome do lugar, `id` em cada título do texto e fonte ao lado do dado (`dados` e `perguntas[].fonte`). Texto inteiro no HTML, sem depender de JavaScript.
- **Título, resumo, canonical e cartão de compartilhamento**: sempre por `pageMetadata` (`apps/web/lib/metadata.ts`).
- **Sem `llms.txt`**: o Google informa que não usa, e não há prova de ganho em outros buscadores com IA.
- **Conteúdo próprio** (ADR-0036). O resumo da equipe tem prioridade. Na falta dele, a ficha pode abrir com uma descrição por IA a partir dos anúncios e dos dados do guia. A conferência automática barra trechos copiados de 8 palavras seguidas, com exceções para nomes e enumerações. A ficha cita os anúncios como fonte e “Como medimos” identifica as plataformas Booking e Airbnb. A meta description usa a abertura do texto e o JSON-LD leva os parágrafos completos.

**Listas que convertem** (catálogo, região, landing, seleção, "perto de"):

- **Ordem padrão** (a "do guia", `defaultSort` e `guideOrder` em `packages/domain`): primeiro as hospedagens com tempo a pé medido até a âncora principal do destino (a do primeiro filtro de tempo; senão a primeira âncora), da mais perto para a mais longe. Depois as sem medição, sem "X min": por região, da que tem a menor mediana de caminhada entre as suas medidas para a maior (região sem nenhuma medida vem depois, na ordem publicada das regiões); dentro da região, a ficha mais completa primeiro (fotos até 6, comodidades do anúncio e atributos confirmados como sim ou não, até 6). A ordem das regiões sai da lista inteira, não muda com o filtro. O nome só desempata. "Por nome" só quando a seleção declara `sort: name`. Nota, preço e patrocínio nunca mudam a ordem padrão (ADR-0017, ADR-0027).
- **Filtro por tipo**: `tipo: property_kind` em `destino.yaml › filtros`, com as opções entre os tipos de estadia (`lodgingType` no `@qe/domain`): os tipos de hospedagem (pousada, hotel, casa → "Casa inteira", chalé, hostel) e `quarto_privativo`. Casa ou chalé com todos os anúncios presos a um quarto (no Airbnb, "Quarto privativo em casa") é quarto privativo: sai de "Casa inteira" e de "Chalé", entra em "Quarto privativo" e aparece assim no cartão e na ficha, com a capacidade do quarto, nunca a da casa. Vale o tipo do anúncio, não a descrição escrita pelo anfitrião. As seleções editoriais (`property_kind` nos critérios) continuam pelo tipo da hospedagem. Não é atributo: não tem `chave` nem `escopo`. Os tipos marcados combinam com OU; com os outros filtros, com E.
- **Páginas de lista** (perto de, faceta, região, seleção, catálogo): um template só (`apps/web/components/listing.tsx`, contas em `lib/listing.ts`), com resposta curta, números, cartões, "para quem é", comparação, mapa, gráficos e perguntas, tudo calculado dos dados. São estáticas (`ensureStatic`), com o conteúdo inteiro no HTML. Ordem das seções: no catálogo (`/hospedagens`, `/filtrar`), filtros, a lista e os números, que abrem com a frase de resumo (quantas são e quantas ficam a até 10 min a pé da âncora); nas outras, a resposta curta no topo (a mesma frase, sem citar hospedagem pelo nome: a mais perto está no primeiro cartão e nas perguntas), a lista, os números e depois o resto. Na ordem do guia, um divisor marca onde acabam as hospedagens com tempo a pé medido; a fonte, a ocupação e a data das notas e dos preços aparecem uma vez, no topo da lista (ADR-0027), e a data dos dados e "Como medimos", embaixo. A lista mostra 24 cartões e "Mostrar mais" acrescenta outros 24 (`?mostrar=48`, que a volta restaura), sem mudar o canonical; o HTML leva os primeiros 24 com até 3 fotos e os outros só com a capa, e as outras fotos vêm de `/fotos-dos-cartoes.json` quando aparecem (`apps/web/lib/cards.ts`). O visitante pode trocar a ordem padrão pela nota de **um** canal (`?ordem=nota-booking` ou `nota-airbnb`): maior primeiro, desempate pelo número de avaliações, sem nota nesse canal no fim; as escalas nunca se somam. A regra do ADR-0017 (nota não muda a ordem) vale para a ordem padrão. Combinação de filtros é lida a cada pedido em `/filtrar`, para onde o proxy leva `/hospedagens?f=…`. Acima da lista, filtros rápidos (tempo a pé, tipo e os das landings) com quantas hospedagens ficam, contadas no servidor, e os filtros ligados com "×"; marcar aplica na hora. No celular, o painel inteiro abre numa gaveta. Perfil sem dado (luxo, economia) fica "sem nota".
- **Hospedagens em toda página de conteúdo**: depois da resposta (nos passeios, depois da ficha; nas comparações, depois de "qual escolher"; em "O que fazer", depois dos passeios principais), até 4 cartões com saída direta. O assunto vem de `hospedagens` no frontmatter, com os filtros do destino; sem ele, ou com menos de 3 resultados, entram as mais perto da âncora principal (`apps/web/lib/stays.ts`). Destino sem hospedagens publicadas não mostra o bloco.
- **Ficha**: nota e preço abaixo do nome, com a fonte e sem data (a data fica nas seções de notas e de preço, ADR-0041), todas as fotos publicadas; depois, tipo, região, capacidade e tamanho dos anúncios ("até 6 hóspedes · 3 quartos · 4 banheiros · 134 m²", só em casa ou chalé inteiros; sem os números, "até 4 adultos" pela capacidade dos quartos, ADR-0039) e até 3 destaques tirados dos dados (os da curadoria, o tempo a pé medido até a âncora principal, o estacionamento e os filtros confirmados). "Onde fica": com localização exata, a hospedagem e as âncoras no mapa; aproximada, só o contorno da região (`regioes.geojson`), sem ponto (§4.7), e a caminhada vira um parágrafo. "Quanto custa uma noite?" traz, por anúncio, as faixas, o preço de cada data coletada e a comparação com o destino, o tipo e a região (ADR-0027). "Onde reservar" começa pela faixa de preço por noite, com link para essa seção, e depois os botões. Notas por tema em barras; nas comodidades, a linha "Principais" (só o que algum anúncio lista e os destaques ainda não mostram), e comodidades que se contradizem no mesmo anúncio ("Banheiro privativo" e "Banheiro compartilhado") numa linha só. Depois das comodidades, "Regras da casa", com o anúncio e a data da leitura na nota de baixo, escritas pelo guia a partir dos campos (ADR-0039). Botão de reserva que acompanha a rolagem no celular (`pos=bar`) e "Parecidas com esta", pelos pontos confirmados em comum, em etiquetas. Preço, nota e patrocínio não entram na escolha.
- **Cartão**: o cartão inteiro leva à ficha; fotos passam de lado; nome e notas (uma etiqueta por canal) na mesma linha; tipo e região; tempo a pé medido e ladeira numa linha, ou "Localização aproximada"; até 3 fatos confirmados; menor preço por noite no rodapé (fonte e data na nota da lista).
- **Saída direto do cartão**: "Ver no Booking" / "Ver no Airbnb" no rodapé do cartão, pelo mesmo `/ir/`, com `page_type` da lista e `position` do cartão na ordem exibida. Só anúncio por quarto → o link leva o nome do quarto.

### 5.4 Renderização, cache e revalidação por tipo de página

| Página | Estratégia | Tag de revalidação |
|---|---|---|
| Portal: home, destino | ISR, pré-gerada no build | `destination:{slug}` |
| Guia: home, artigos, como medimos | ISR, pré-gerada | `destination:{slug}`; MDX muda por deploy |
| Catálogo (sem filtro), facetas landing, regiões, pontos-âncora | ISR, pré-gerada | `destination:{slug}` |
| Seleções | ISR, pré-gerada | `destination:{slug}` |
| Ficha | ISR sob demanda (gerada no 1º acesso) | `destination:{slug}` |
| Filtros combinados | Dinâmica + `Cache-Control: s-maxage=300, stale-while-revalidate=3600`, query normalizada | — |
| `/ir/` | Dinâmica, sem cache, 302; confere o link na hora do clique e repassa as datas escolhidas na ficha (`ci`, `co`, `a`) ao Booking e ao Airbnb | — |
| Sitemap, robots | Rota com cache + tag | `destination:{slug}` |

Teto de revalidação por tempo: 24 h em todas as ISR, como rede de segurança. Na Vercel, cada deploy começa com cache novo.

**Publicação versionada por destino (ADR-0005, ADR-0021):**

1. Coleta, links, fotos e curadoria gravam nas tabelas internas. Nada disso aparece no site ainda.
2. As mudanças pendentes de um destino viram **uma publicação a cada 15 min, no máximo**. Um lock por destino impede duas publicações ao mesmo tempo.
3. Numa única transação:
   - monta o conjunto novo;
   - aplica os portões por hospedagem, por lista e por lote;
   - grava as tabelas `pub.*` com o novo `publication_id`;
   - troca `destination.current_publication_id`;
   - registra `pending_revalidation`.
4. Depois do commit, o worker envia a revalidação de `destination:{slug}` e reenvia até o site confirmar, mesmo depois de reiniciar.
5. Toda leitura do site usa a versão atual do destino: nunca vê uma publicação pela metade.
6. **Desfazer**: voltar o ponteiro para uma das 10 versões anteriores e revalidar. Serve de proteção se uma coleta com defeito passar pelo portão de lote. Enquanto a versão no ar não for a mais nova, a publicação automática fica segura (senão publicaria de novo o que foi desfeito): a próxima exige `--force`, depois de corrigir os dados.

**Implementação** (`@qe/publish`, chamado pela CLI e, depois, pelo worker):
- `publishDestination` faz os passos 3–5 numa transação com o destino bloqueado (a mesma trava do importador e do `curation.sync`): troca de slug, montagem (`assembleDestination`: atributos e quartos com a evidência em texto público, medições efetivas, links verificados de canal habilitado, fotos pela precedência, sem a mesma foto de outra fonte e no máximo 30, ADR-0039), portões, `status` e `published_at` de volta na hospedagem, histórico de slugs, encerradas, redirects e portão por lista. Conteúdo igual ao da versão no ar não cria versão (`unchanged`); nenhuma hospedagem aprovada não publica (`empty`). `--dry-run` faz tudo e desfaz.
- `sendPendingRevalidations` envia `POST /api/revalidate {tags}` com `Authorization: Bearer`, uma chamada por conjunto de tags, e reenvia com espera crescente (1, 2, 4… até 60 min) até o site confirmar. `/api/revalidate` dispensa a senha do staging.
- CLI: `pnpm qe publish <destino> [--dry-run] [--force]`, `publish:undo <destino> [versão]`, `publish:list <destino>`, `publish:revalidate`. Variáveis: `DATABASE_URL` (`qe_worker`), `R2_MEDIA_PUBLIC_URL`, `REVALIDATE_URL` e `REVALIDATE_SECRET`.

Invalidar o destino inteiro é simples e cobre qualquer mudança no cartão (foto, link, tempo a pé). Com 100–600 hospedagens por destino, as páginas se regeneram sob demanda. Granularidade por página fica para quando a medição mostrar necessidade.

**Como uma correção chega às páginas**:

```mermaid
sequenceDiagram
  participant S as Coleta / curadoria
  participant W as worker
  participant DB as Postgres
  participant N as Next (Vercel)
  S->>W: mudanças (anúncio, link, foto, YAML)
  W->>DB: grava nas tabelas internas (resolver)
  Note over W: agrupa por destino, no máximo 1 publicação a cada 15 min
  W->>DB: transação: portões → pub.* nova versão → troca ponteiro → pending_revalidation
  W->>N: POST /api/revalidate {tags: [destination:tiradentes]}
  N-->>W: 200 → confirmed_at
  Note over N: próxima visita regenera as páginas do destino
```

**A chegada de amostras de preço novas** segue o mesmo caminho.

**Adicionar um destino** é um runbook (`docs/runbooks/abrir-destino.md`):
1. PR com `data/destinos/<slug>/` (`destino.yaml`: municípios, atributos, regras; `geografia.yaml` + `regioes.geojson` gerado: regiões e lugares) e `sites/<slug>.ts` (domínio, tema).
2. `content/<slug>/` com home, visão geral do portal e primeiras seleções.
3. `pnpm qe import <slug>` em staging, seguido de rodadas de curadoria.
4. Domínio na Vercel e DNS na Cloudflare.
5. Abrir o acesso público quando os critérios de aceite forem atingidos (§6.4).

Código só muda nos casos da §3.5.

**Adicionar uma página própria**: se for editorial, basta um MDX em `content/<slug>/guia/`. Se precisar de layout ou componente novo (ex.: tábua de marés em Milagres), cria-se uma rota em `apps/web/app/[site]/(paginas)/…` habilitada em `sites/<slug>.ts`.

### 5.5 Analytics

PostHog, com um projeto para todos os sites, só na produção (ADR-0042). Todo evento carrega `site`, `destination`, `page_type`, `page_slug`. Os dois últimos saem do endereço (`apps/web/lib/page-context.ts`), `$pageview` inclusive; página nova precisa de um tipo ali. Como ligar, conferir e montar o painel: `docs/runbooks/analytics.md`.

| Evento | Propriedades principais | Responde |
|---|---|---|
| `$pageview` (automático) | + `referrer_host`, `utm_*` | Aquisição por destino, página e canal |
| `destination_searched` | `query`, `result_destination` | Demanda por destino no portal |
| `portal_to_guide` | `destination`, `cta_position` | Passagem portal → guia |
| `filter_applied` | `filters[]`, `result_count`, `zero_results` | Uso de filtros por cidade; filtros que zeram resultados |
| `collection_viewed` | `collection_slug`, `result_count` | Desempenho das seleções |
| `property_viewed` | `property_id`, `from_list_type`, `from_list_slug` (página anterior no mesmo site) | Visualizações por hospedagem e origem |
| `outbound_click` (no servidor, em `/ir/`) | `property_id`, `booking_link_id`, `channel` (booking/airbnb; site oficial quando habilitado), `page_type` (`property`, `catalog`, `facet`, `poi`, `collection`, `region`; `unknown` quando o `/ir/` chega sem `?p=` válido), `page_slug` (último segmento do caminho de origem, só do próprio site), `position`, `click_id`, `has_dates`, `nights` e `adults` (só no PostHog) | Cliques de saída por destino, página, hospedagem e parceiro; cartão × ficha |
| `stay_dates_set` | `nights`, `adults` | Quantas pessoas escolhem datas na ficha antes de sair |
| `property_shared` | `method` (`native`: painel do sistema; `copy`: copiar o link; `whatsapp`), `property_id` | Quantas pessoas mandam a ficha para alguém, e por onde |
| `property_shared` | `property_id`, `method` | Fichas compartilhadas e por onde |
| `tour_viewed`, `itineraries_viewed`, `itinerary_viewed`, `season_viewed`, `arrival_viewed` | — | Uso do conteúdo da cidade |
| `broken_link_reported` (não implementado) | `booking_link_id` | Qualidade dos links |

- **IDs**: `property_id`, `booking_link_id` e afins são os IDs internos imutáveis, nunca o slug (ADR-0029).
- **Do portal para o guia**: o `distinct_id` vai como parâmetro no CTA, para a jornada continuar entre domínios.
- **LGPD** (ADR-0042): sem o aceite, nada é gravado no navegador para medir e o id dura até a página recarregar; com ele, o id fica no `localStorage`.
- **GA4** (ADR-0035): uma tag por domínio (`sites/index.ts › googleTagId`), só em produção e só depois do aceite no aviso de cookies.
- **Search Console**: uma propriedade por domínio.
- `outbound_click` também é gravado em `outbound_click` no banco (modo `db`; no modo JSON fica só no log), com `click_id` UUID, hash do user agent e flag de bot. A gravação roda depois do 302 e uma falha vai só para o log. No banco, `position` guarda só a posição numérica do cartão; o link por quarto (`pos=room`) fica `null`, e o PostHog recebe o valor original. É a fonte dos relatórios para pousadas. A tabela não tem chave estrangeira para `booking_link`: o clique continua valendo se o link for apagado ou movido numa junção.
- **Mesmo id nos dois lados**: o evento no PostHog usa o `click_id` como `uuid`, com a sessão da visita quando o `/ir/` recebe `?s=`. Reenvio não duplica, e banco × PostHog casam clique a clique. Robô e clique sem o id do visitante ficam só no banco (ADR-0043).

**Métrica central: saídas humanas válidas por 100 visitas**, por destino, página e canal. Uma saída conta se:

- não é robô (`is_bot = false`);
- tem o id do visitante (`distinct_id`): sem ele, o link foi aberto fora da página, quase sempre por robô (ADR-0043);
- não é item fictício (`is_demo = false`);
- o link era válido no momento do clique (o `/ir/` só grava nesse caso);
- é a primeira do mesmo visitante no mesmo link em 30 minutos.

Denominador: visitas humanas do PostHog no mesmo recorte. A deduplicação mora na view `ops_outbound_valid`:

```sql
CREATE VIEW ops_outbound_valid AS
SELECT * FROM (
  SELECT c.*,
         lag(c.created_at) OVER (
           PARTITION BY c.booking_link_id, c.distinct_id
           ORDER BY c.created_at) AS prev_at
  FROM outbound_click c
  WHERE NOT c.is_bot AND NOT c.is_demo AND c.distinct_id IS NOT NULL
) x
WHERE prev_at IS NULL OR created_at - prev_at > interval '30 minutes';
```

### 5.6 Atribuição de reservas e comissões

| Canal | Hoje | Com integração |
|---|---|---|
| Booking | Clique registrado; sem comissão; sem retorno | Afiliado (CJ/Awin): `aid` + sub-id/label = `click_id`; relatórios da rede por label. Demand API: `/orders/details` filtrado por label → reconciliação por `click_id` |
| Airbnb | Clique registrado; sem programa aberto | Só se houver parceria |
| Site oficial / motor de reservas (desligado — ADR-0028) | Quando habilitado: clique + `utm_source=<guia>&utm_medium=referral` (com `utm: true` no link) | Relatório da pousada ou integração com o motor |
| Expedia / Decolar | — | Programas de afiliados (Expedia Group; Decolar via Awin) |

### 5.7 Métricas operacionais (views `ops_*` + resumo diário no Telegram)

- **Cobertura**: % das hospedagens com anúncio ativo no Booking ou no Airbnb que estão publicadas, por destino (denominador: união das últimas 4 rodadas do `ota.discover`, uma por hospedagem, só com página do anúncio lida nos últimos 14 dias; anúncio por quarto não conta à parte) — é a meta da §6.4; % do Cadastur publicada (só acompanhamento); % de atributos obrigatórios conhecidos; % com ≥ 1 canal; % com fotos suficientes.
- **Frescor**: idade de evidências e links (por `reverify_months`); links OTA sem verificação bem-sucedida há mais de 7 dias; taxa de falha e de bloqueio da coleta; observações de lugar vencidas; (futuro) idade das cotações.
- **Matching**: junções automáticas, junções propostas, aceitas, rejeitadas e revertidas.
- **Importação**: lotes por status, falhas por fonte, lotes retidos por portão, duração.
- **Publicação**: hospedagens bloqueadas por portão (por motivo); listas abaixo do mínimo; revalidações falhas; PRs de curadoria abertos e idade.
- **Conversão**: saídas humanas válidas por 100 visitas (`ops_outbound_valid`, §5.5), por destino, tipo de página e canal; parcela das saídas que sai do cartão × da ficha.

### 5.8 Atualização editorial

O MDX muda por PR. O preview da Vercel aponta para o staging. Depois do merge, a mudança chega no deploy. As seleções declaram critérios, então a composição muda sozinha com os dados (§5.4). O `curation.sync` lê os critérios do MDX e os grava em `collection_def`, para o portão por lista avaliar o mínimo de resultados. A regra de conteúdo é que o MDX cita hospedagens **somente** via `<Hospedagem slug="…"/>`, e a CI de produção falha se o slug for demo ou não publicado.

### 5.9 Migração de topologia (se a escolha mudar)

A aplicação já resolve o site por host. Migrar um guia para `qualestadia.com.br/<slug>/…`:
1. Habilitar o prefixo de caminho no middleware.
2. Gerar o mapa de 301 de cada URL do domínio antigo para a nova (a partir dos sitemaps).
3. Manter o domínio antigo apenas redirecionando por ≥ 12 meses.
4. Usar a ferramenta de mudança de endereço do Search Console.
5. Atualizar canonical e sitemaps.

O caminho inverso (subdiretório → domínio) segue os mesmos passos.

### 5.10 Ambientes, CI e responsabilidades

- **Ambientes**: Railway `staging` (worker na `main`) e `production` (worker na branch `production`, em us-east4), cada um com Postgres e Redis próprios. Na Vercel, um projeto só: o ambiente Production recebe o build que a Action de promoção faz do commit da `production` (`vercel deploy --prebuilt`, ADR-0037), e a Vercel não constrói essa branch; o Preview (a `main`, nos domínios `*.staging.qualestadia.com.br`, e cada PR) é o staging. A `production` só avança por fast-forward até um commit da `main` já testado no staging, pela Action de promoção, e só depois de o build de produção passar. Prévia de PR que não mexe no site (documentação, backend, curadoria) é pulada (`apps/web/scripts/ignore-build.sh`). Só o worker de produção roda a coleta (Booking, Airbnb, Cadastur, Overture, fotos e medições) e escreve as descrições por IA. Com `QE_COLLECT=off`, o staging recebe as descrições pela cópia semanal do banco da produção (ADR-0036). Até a produção existir, o deploy de produção da Vercel (a `main`, em `qualestadia.vercel.app`) é o staging (ADR-0025; passo a passo em `docs/runbooks/producao.md`). Dados fictícios ficam num banco de teste próprio da CI, nunca no staging nem na produção. As migrações rodam no deploy do backend, antes do worker subir, com o usuário `qe_migrate` (comando de pré-deploy `apps/backend/src/main.migrate.ts`, com `MIGRATE_DATABASE_URL`); migração que falha cancela o deploy.
- **Usuários do banco** (ADR-0005): `qe_web` lê só `pub.*` e insere cliques; `qe_worker` escreve e publica; `qe_migrate` altera o schema; `qe_readonly` serve ao diagnóstico e ao validador. O `qe_migrate` é o dono do banco e não é superusuário. A migração cria `qe_web`, `qe_worker` e `qe_readonly` como papéis sem login, com as permissões.
- **Provisionamento do banco**, uma vez por ambiente, antes da primeira migração:
  1. Um superusuário (no Railway, o `postgres`) roda `packages/db/scripts/provision.sql`. O script instala o PostGIS, que só superusuário instala, e cria o `qe_migrate` como dono do banco, com permissão de criar papéis.
  2. Define a senha do `qe_migrate` (`ALTER ROLE qe_migrate PASSWORD '…'`).
  3. Roda as migrações como `qe_migrate`.
  4. Como `qe_migrate`, libera o login dos demais: `ALTER ROLE <papel> LOGIN PASSWORD '…'`.

  Os testes repetem esse caminho: rodam o mesmo script como superusuário e aplicam as migrações como `qe_migrate`. Uma migração que só funcione como superusuário quebra na CI.
- **Build do web**: leva só MDX, `atributos.yaml` e `destino.yaml` (mais os JSON demo com `CATALOG_SOURCE=json`). Curadoria, evidências e `docs/` nunca entram. Rascunhos só pelo `@qe/catalog/diagnostics`, que o lint do web proíbe.
- **Rede Vercel → Railway**: TLS, pool em modo transação, timeouts curtos, funções Node na região mais próxima do banco. Testar conexão fria e queda do banco no `/ir/`.
- **Worker e CLI → banco**: conexão direta, sem PgBouncer, com prepared statements (`createDb(url, { prepare: true })`). Sem eles o postgres.js descreve cada consulta numa ida e volta separada e não usa pipelining. O importador e a resolução rodam registros e hospedagens em paralelo dentro da transação (`inWaves`). Da máquina de quem opera ou da Action do GitHub até o Railway (cerca de 200 ms), o Overture de Tiradentes caiu de mais de 25 minutos para 3.
- **Backup**: restauração testada em staging antes do lançamento; depois, toda semana, pela cópia da produção para o staging.
- **Redis** (ADR-0007): `maxmemory-policy noeviction` e persistência AOF. O worker confere as duas na subida e não sobe se estiverem erradas (Redis que descarta chaves perde jobs em silêncio). Se o Redis for perdido, o `sweeper.reconcile` recria os agendamentos em até 15 min (sem esperar um deploy), roda a recuperação de cada fila e pede de novo a publicação pendente a partir do banco.
- **Mídia em dois buckets** (ADR-0009): `qe-media` público, só com fotos aprovadas e servido por domínio próprio (o `next/image` só aceita esse domínio e, desde o ADR-0031, entrega essas fotos sem o otimizador da Vercel); `qe-evidence` privado, com evidências e coleta bruta, sem acesso público, aberto pelo painel com link assinado de curta duração. Um erro de permissão num não expõe o outro.
- **Acessos da CI ao staging** (secrets do GitHub): `STAGING_READONLY_URL` (`qe_readonly`, robô de PR de curadoria), `STAGING_WORKER_URL` (`qe_worker`, `curation:sync` depois do merge) e `CURATION_BOT_TOKEN` (token fine-grained do repositório, com contents, pull requests e workflows: write, para o push e o PR do robô; com o `GITHUB_TOKEN`, a CI não rodaria no PR). O Postgres do staging é alcançado pelo proxy TCP público do Railway. Com a produção, pelo mesmo caminho: `PROD_READONLY_URL` (`qe_readonly`: robô de PR de junções e job `validate-production` da CI) e `PROD_WORKER_URL` (`qe_worker`: `curation:sync` a cada promoção). Sem eles, os jobs da produção só avisam. Build e deploy de produção e cache remoto do Turborepo na CI: `VERCEL_TOKEN` e `PROD_WEB_DATABASE_URL` (`qe_web`; secrets), `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` e `TURBO_TEAM` (variáveis do repositório; ADR-0037).
- **CODEOWNERS**: `content/**`, `data/**`, `sites/**` → Gabriel; `apps/**`, `packages/**`, `.github/**` → Guilherme. Branch `main` protegida.
- **Checks por tipo de PR**:

| PR | Checks |
|---|---|
| Código | typecheck, lint, testes unitários, testes de equivalência `CatalogReader` json × db, migração aplicada em banco efêmero (PGlite: Postgres + PostGIS em memória), schema TypeScript sem diferença para as migrações |
| Página (MDX) | schema zod do frontmatter; atributos, pontos e slugs citados existem; critérios avaliados contra a versão publicada do staging (`qe_readonly`) com `min_results`; links; axe + Lighthouse no preview; comentário com as URLs afetadas |
| Curadoria (YAML) | schema zod; **evidência obrigatória** por fato; `verificado_em` presente; prévia do diff do sync (`curation:sync --dry-run`: o que muda no banco); páginas que seriam revalidadas; listas que cairiam abaixo do mínimo |
| Destino (`data/destinos`, `sites`) | schema; referências a atributos globais existentes; regras de tipos conhecidos; domínio declarado |

### 5.11 Revisão de páginas em PR × validação de dados do pipeline

| | Revisão de páginas (PR) | Validação de dados (pipeline) |
|---|---|---|
| O que é | Texto, critérios e layout que **nós** escrevemos | Fatos que **chegam** de fontes |
| Quem decide | Gabriel (autor) + IA; Guilherme quando toca código | Resolvedor automático; Gabriel nas propostas |
| Como no MVP | PR de MDX com preview e checks | Portões automáticos + PR de curadoria aberto pelo robô |
| Garantia | CI + revisão humana | Precedência, portões de lote e de hospedagem, evidência obrigatória |
| Evolução | CMS se houver editor sem git | Painel (§5.12) |

### 5.12 Colaboração com IA e evolução para painel

- **`AGENTS.md` raiz**: mapa do repo, comandos `pnpm qe …`, regras invioláveis:
  - fato sem evidência não entra;
  - trechos literais de anúncios só nos exemplos e no guia de escrita, nunca no site (ADR-0036);
  - não citar hospedagem demo.

  Cada pasta tem seu `AGENTS.md`:
  - `content/`: tom editorial, estrutura de seleção, componentes permitidos;
  - `data/curadoria/`: como registrar evidência e estados;
  - `packages/sources/`: como criar um adaptador e declarar a política.
- **Templates** (`templates/`): `hospedagem.yaml`, `selecao.mdx`, `comparacao.mdx`, `passeio.mdx`, `roteiros.mdx`, `roteiro.mdx`, `quando-ir.mdx`, `como-chegar.mdx`, `artigo.mdx`, `home.mdx`, `destino.yaml`. O `pnpm validate` confere cada um contra o schema, então um modelo desatualizado quebra a CI.
- **Exemplos de referência** (Tiradentes): uma hospedagem completa, a seleção "hidro a 15 min do Largo" e o ponto-âncora "Largo das Forras". Os agentes copiam o padrão.
- **Fluxos típicos com IA**:
  - "transforme esta conversa de WhatsApp com a pousada em YAML com evidência";
  - "revise o PR de curadoria e liste conflitos suspeitos";
  - "escreva a seleção X a partir destes critérios e verifique `min_results`".
- **Painel (fase 2)**: começa pela fila de `proposal`, que já está no banco, numa rota protegida do `backend-api` ou num Directus apontando para as mesmas tabelas. Ele grava claims com fonte `curadoria`. O YAML migra uma vez, por script, para claims no banco, e o repo passa a guardar só conteúdo editorial. Gatilhos:
  - edição semanal por alguém sem git;
  - mais de ~300 fatos curados por mês;
  - proprietários enviando dados diretamente.

---

## 6. Plano incremental

### 6.1 Fases

| Fase | Entrega | Pronto quando |
|---|---|---|
| **F0 · Fundação com dados fictícios** | Monorepo, `sites/tiradentes.ts`, templates de páginas (home, catálogo, faceta, ponto-âncora, ficha, seleção, artigo, portal/destino), `CatalogReader` em modo **JSON** com `data/demo/tiradentes.json` (pontos reais via OSM, as 7 pousadas do protótipo, casos-limite, gerador opcional de ~80), MDX, `/ir/` + PostHog, staging fechado | Páginas navegáveis no staging; build de produção recusa `CATALOG_SOURCE=json` |
| **F1 · Banco e pipeline** | **Teste das fontes em Tiradentes antes do banco** (§6.3); schema Drizzle + publicação versionada (`pub.*`); `DbCatalogReader` + testes de equivalência carregando o mesmo JSON no banco; `curation.sync`; fontes do ADR-0016 (coleta Booking/Airbnb, Cadastur, Overture, site oficial); casamento de registros; ORS; robô de PR; portões; observabilidade | Tiradentes real importado no staging; PR de curadoria gerado; testes de equivalência verdes |
| **F2 · Lançamento de Tiradentes** | Pelo menos 40 hospedagens publicadas, ≥ 60% das com anúncio ativo no Booking/Airbnb e ≥ 80% das com anúncio no Booking com tempo a pé medido; 3–5 seleções; links verificados; domínio registrado; parecer ODbL; `purge:demo` | Critérios §6.4 (subconjunto Tiradentes) |
| **F3 · São Miguel dos Milagres** | Regras de "mais próximo" (embarque, supermercado), lugares com características, sazonalidade e observações; serviços de praia de terceiros | Critérios §6.4 |
| **F4 · Gramado (+ Canela como região)** | Escala (~200 hospedagens, maioria hotéis), atributos de inverno (lareira, aquecimento), desempenho do catálogo | Critérios §6.4 |

**Dados fictícios (ADR-0026)**:
- `JsonCatalogReader` lê o JSON no **formato publicado**, validado por zod.
- Os critérios de seleção e filtro são uma árvore declarativa única, avaliada em memória (JSON) ou traduzida para SQL (banco).
- A suíte de equivalência garante o mesmo resultado nos dois modos.
- Itens fictícios têm `is_demo: true`, faixa "Dados fictícios" e só existem em local/staging.

### 6.2 Fatia completa em Tiradentes, passo a passo

A pousada abaixo é **fictícia**; nomes e identificadores são ilustrativos.

**1. Descobrir e reconciliar a mesma pousada em três fontes**

| | Booking (coleta, busca por cidade) | Cadastur (lote 2026-T3) | Overture (release 2026-12) |
|---|---|---|---|
| `external_id` | `hotel/br/exemplo` | CNPJ `00000000000100` | `08f-exemplo` |
| Nome | "Pousada Exemplo das Forras" | "POUSADA EXEMPLO DAS FORRAS LTDA" / fantasia "Pousada Exemplo das Forras" | "Pousada Exemplo" |
| Endereço / coordenada | Rua Exemplo, 100 · −21.11040, −44.17690 | Rua Exemplo, 100 — Centro (sem coordenada) | −21.11052, −44.17698 |
| Contato | — | site `exemplo.com.br`, tel. (32) 9 0000-0000 | site `exemplo.com.br` |

- **Normalização**: nomes viram `exemplo forras` e `exemplo`; domínios viram `exemplo.com.br`.
- **Casamento**:
  - Booking × Overture: nome com similaridade 0,86 (≥ 0,85) e coordenadas a 14 m → junção automática.
  - Cadastur: nome fantasia igual ao do Booking e domínio igual ao do Overture → junção automática; o CNPJ fica vinculado.
  - `external_ref` × 3 → `property` em `draft`.
- **Claims**:
  - `core:name` ← Cadastur (nome fantasia);
  - `core:location` ← pino do Booking → `precision=listing` (§4.7); o Overture, de mesmo nome, está a 14 m, então não há conflito;
  - `link:booking` ← coleta, verificado hoje;
  - quartos e comodidades ← Booking: 3 categorias (Standard, Superior, Luxo); "Luxo: banheira de hidromassagem" e "estacionamento" → `yes`, publicados direto (ADR-0017). Standard e Superior ficam com hidro `unknown`, porque o anúncio não lista;
  - fotos ← anúncio e site oficial, via `media.ingest`, com origem registrada.
- **Enriquecimento**: a IA lê `exemplo.com.br` e confirma as 3 categorias (sugestão).
- **Rotas**: o ORS calcula a pé até o Largo das Forras 9 min (650 m, subida de 18 m, inclinação máxima de 7% → "ladeira leve").
- **Portão**: localização sem conflito, 1 canal, ≥ 3 fotos e estacionamento conhecido → `published`, **sem intervenção humana**. A ficha mostra "Hidro no quarto Luxo", sem "só", porque as outras categorias são `unknown`.

**2. Provar que só uma categoria de quarto tem banheira**

- O Gabriel confirma com a proprietária por WhatsApp e transforma a conversa em YAML com a IA (ver o exemplo da §4.2). O Luxo fica `yes`, com evidências do site e da proprietária. Standard e Superior ficam **`no`**, com evidência da proprietária. Também confirma a coordenada na visita (`precision=entrance`).
- A CI do PR de curadoria mostra:
  - todos os fatos com evidência;
  - prévia do sync: "+3 room_type, +3 attribute_value (banheira: 1 yes, 2 no), coordenada atualizada";
  - páginas afetadas: a ficha e `/perto-de/largo-das-forras`.
- A regra de exibição "**só no quarto Luxo**" exige que **todas** as categorias tenham estado conhecido. Se Superior estivesse `unknown`, a ficha mostraria apenas "Hidro no quarto Luxo", sem "só".
- No merge, o `curation.sync {sha}` grava as observações da curadoria (`accepted`, revisão = SHA). A hospedagem já estava publicada desde o passo 1; agora a ficha passa a mostrar "só no quarto Luxo". Entra na próxima publicação do destino, com revalidação de `destination:tiradentes`.

**3. Publicar a seleção "pousadas com hidro a até 15 minutos a pé do Largo das Forras"**

```mdx
---
# content/tiradentes/selecoes/hidro-a-15-min-do-largo-das-forras.mdx
title: Pousadas com hidro a até 15 minutos a pé do Largo das Forras
description: Quartos com banheira de hidromassagem perto do Largo, com tempo a pé e ladeira medidos.
criteria:
  all:
    - property_kind: pousada
    - room_attribute: banheira_hidromassagem      # state: yes é o padrão
    - walk_time: { anchor: largo-das-forras, max_min: 15 }
sort: { walk_time: largo-das-forras }
min_results: 3
---

<Resposta />  {/* "N pousadas, de X a Y min a pé" — calculado */}

Texto editorial próprio: para quem é, o que observar (ladeiras de pedra, casarões sem elevador)…

<ListaSelecao />  {/* tempo a pé, ladeira e "só no quarto X" saem dos critérios */}
```

- **CI do PR**:
  - frontmatter válido;
  - `banheira_hidromassagem` e `largo-das-forras` existem;
  - critérios avaliados no staging: 4 resultados (≥ 3);
  - preview com as URLs;
  - axe e Lighthouse sem regressão.
- **No merge**: deploy publica a página e o `curation.sync` grava `collection_def`. Novas hidros confirmadas depois entram sozinhas na próxima publicação do destino. A página entra no sitemap e tem `ItemList` no `schema.org`.

**4. Registrar o clique de reserva**

1. Na ficha, o botão "Ver no Booking" aponta para `/ir/3f8e2c1a-…?p=ficha&pos=1` (o ID do link, uuid).
2. O route handler busca o `booking_link` (status `ok`). Grava `outbound_click` com `click_id`, site, destino, hospedagem, canal `booking`, `page_type=property`, posição, `distinct_id`, hash do user agent e flag de bot. Se a gravação falhar, o erro vai para o log e o visitante segue para a reserva do mesmo jeito.
3. Dispara `outbound_click` no PostHog pelo servidor, se o clique tem o id do visitante e não é de robô.
4. Responde `302` para a URL do Booking. Hoje sem `aid`; com o afiliado aprovado, o link recebe `aid` e o `click_id` como label.
5. Canais desligados (site oficial, motor de reservas) respondem 404 em `/ir/` (ADR-0028).
6. Checagem semanal: os cliques no banco e no PostHog divergem menos de 5%.

**5. Atualizar ou retirar o preço quando perder validade** (§4.8, ADR-0027)

- **Quando chegam amostras**: o `price.collect` das 6h busca Tiradentes no Airbnb com datas (um fim de semana e dois dias de semana dos próximos 60 dias, 2 adultos) e grava, para a Casa X, "R$ 1.034 para 08–10/01", com `valid_until` 14 dias depois (ou no check-in, se vier antes). A publicação seguinte leva as amostras, e a ficha recalcula a faixa: "Fim de semana: R$ 480 a R$ 560 por noite, em 6 datas".
- **Quando uma amostra vence**:
  - o leitor do catálogo descarta a amostra vencida na leitura e recalcula a faixa; com menos de 3, a linha some;
  - a amostra vencida continua em `price_quote` como histórico, mas não entra mais na publicação nem no rodízio;
  - o teto ISR de 24 h regenera a página mesmo se a revalidação falhar.
- **Se a coleta falhar**: as amostras anteriores valem até `valid_until`, nunca além; zero amostras numa rodada vira alerta.

### 6.3 Ordem de implementação da fatia (F0 → F2)

1. Monorepo, `packages/domain` (critérios, estados, validade), `packages/content` (schemas), `CatalogReader` em JSON e as páginas de Tiradentes com o JSON demo.
2. `/ir/` e PostHog; staging fechado na Vercel.
3. **Teste das fontes em Tiradentes, sem banco** (`tools/source-pilot`: `pnpm --filter @qe/source-pilot pilot all tiradentes`; resultado em `docs/research/piloto-de-fontes-tiradentes.md`). Os coletores ficam em `packages/sources` (passo 6) e o piloto só os chama, sem duas cópias; grava em `tools/source-pilot/.data/` (fora do git). Mede:
   - quantas hospedagens o Booking e o Airbnb trazem e quantas casam com Cadastur e Overture;
   - custo da coleta por hospedagem e taxa de falha ou bloqueio (escolhe o fornecedor da coleta);
   - quantas passariam no portão e por que as outras não passam;
   - quantas ficam com localização aproximada (gatilho do Google Places).

   O formato real dos dados (quartos, comodidades, fotos) orienta o schema do passo seguinte.
4. `packages/db` (schema e publicação versionada), `DbCatalogReader`, suíte de equivalência.
5. `curation.sync` + CI de curadoria. Feito no pacote `@qe/curation` (`pnpm qe curation:sync <sha> [destino] [--dry-run]`, que lê os arquivos do próprio commit e recusa commit que não descende do último sincronizado): catálogo de atributos, `collection_def`, observações da curadoria por SHA e resolução das hospedagens afetadas. A CI confere formato e evidência no `pnpm validate`. A Action que roda o sync depois do merge veio com o robô de PR (passo 8); falta comentar a prévia (`--dry-run` contra o staging) no PR; a montagem da versão publicada a partir das tabelas internas foi feita no passo 9.
6. Adaptadores Booking/Airbnb (coleta), Cadastur, Overture e site oficial; casamento de registros com desfazer (ADR-0029), `import_run`, portões de lote. Feito em `@qe/sources` (contrato, política por fonte, adaptadores) e `@qe/ingest` (`pnpm qe import <fonte> <destino>`, `import:promote`, `import:undo-merge`):
   - cada lote grava o bruto com TTL, um `external_ref` por registro (com os sinais do casamento) e uma observação por campo e revisão. Registro parcial (página não lida) não apaga nada;
   - hospedagem nova entra em rascunho; o site oficial só se liga à hospedagem que cita o domínio;
   - comodidades viram atributos pelo mapa `data/fontes/comodidades.yaml`;
   - portões do lote (incompleto, falhas > 20%, contagem caiu > 10%, campo esvaziado) retêm o lote, com `job_event`.

   Fotos: `media.ingest` em `@qe/media` (`pnpm qe media:ingest <destino> [--limit n] [--dry-run]`). Lê a página de cada anúncio vinculado, confere, deduplica, envia ao R2 e aprova sozinho, com as regras do ADR-0009. Primeiras rodadas no staging (2026-12-21): 37 hospedagens com fotos, 356 aprovadas, cerca de 45 MB no R2; 27 já passam no mínimo de 3. O agendamento (por evento e semanal) chega com o worker.

   Primeira importação no staging em 2026-12-21: as cinco fontes, 424 hospedagens publicadas na versão 1.

   Falta: quartos do Booking (só aparecem com datas) e proposta de conflito de valores (Booking × Airbnb; coleta contra curadoria).

   `ota.verify` (ADR-0017) em `@qe/ingest` (`verifyListings`; `pnpm qe verify <destino> [fonte] [--limit n] [--all] [--dry-run]`), agendado no worker:
   - relê a página de cada anúncio vinculado (link com `external_ref`) de hospedagem em rascunho ou publicada cuja última checagem tem 6 dias ou mais, os mais antigos primeiro, pelo leitor da fonte (`listings` no contrato: Chrome no Booking, página do anúncio no Airbnb);
   - página lida e do mesmo anúncio entra num lote `verify` (revisão `verify:<instante>`) pelo mesmo importador: renova o `verified_at`, atualiza comodidades e quartos (comodidade que sumiu volta a "a confirmar") e grava o cache de detalhes da coleta. Página do Booking sem id do hotel, coordenada ou bloco de comodidades (desafio anti-robô, layout novo) não conta como leitura. O lote só passa pelo portão de campo esvaziado (com pelo menos 10 páginas), comparado com o último lote da fonte que também tinha pelo menos 10; a descoberta não se compara com ele;
   - 404/410 deixa o link `broken` (sai na próxima publicação), com `job_event`, desde que o link continue o mesmo do início da rodada (mesmo anúncio, sem checagem nova no meio). Mais de 3 anúncios e mais de 20% da rodada fora do ar de uma vez não quebram nada: vira `job_event` de erro (suspeita de bloqueio);
   - erro, bloqueio ou página de outro anúncio não mudam nada; 10 leituras seguidas sem sucesso param a rodada, e o resto fica para o dia seguinte. O lote só é gravado no fim da rodada: rodada interrompida (deploy, queda) é relida inteira na nova tentativa.

   Falta no `ota.verify`: proposta quando o anúncio muda de nome ou de lugar (hoje o lote só atualiza o valor) e verificação dos links que só vieram da curadoria (sem `external_ref`).
7. ORS (âncoras + elevação), `measurement_effective`. Feito em `@qe/measure` (`pnpm qe measure <destino> [--limit n] [--all] [--dry-run]`, ADR-0013, §3.8):
   - rota a pé com elevação de cada hospedagem com localização exata (rascunho ou publicada) até cada âncora; mede o par sem medição e o par em que a hospedagem ou a âncora se moveu mais de 25 m; `--all` é a varredura mensal;
   - duração a 4,5 km/h, subida, descida, inclinação máxima em trechos de 100 m e classe de ladeira pelas faixas do destino; trajeto e versão do grafo do ORS guardados;
   - rota absurda e par sem rota ficam em `job_event`, sem medição; falha do ORS mantém a medição anterior; resultado igual não grava;
   - o comando mostra a cobertura até a âncora principal (meta da F2: 80% das publicadas com Booking).

   Primeira rodada no staging em 2026-12-21: 471 medições (157 hospedagens × 3 âncoras), sem rota absurda nem falha; as 126 publicadas com Booking têm tempo a pé até o Largo das Forras (versão 2).

   Ladeira recalibrada no mesmo dia: trechos de 100 m em vez de 50 m (`--all`, versão 3). Até o Largo, das 126 publicadas com Booking: plano 16, leve 65, forte 45 (antes 4, 64 e 58); o percentil 90 da inclinação máxima caiu de cerca de 30% para 18%. Até a Matriz, que fica no alto, 87 saem "ladeira forte". Os mesmos valores ainda se repetem em muitas rotas (14,2% em 51), porque o trecho final até a âncora é comum a todas.

   Falta: conferir algumas rotas no local para validar a classe de ladeira. Também falta o agendamento por evento e mensal (chega com o worker, passo 10); medição manual pela curadoria; regras de "mais próximo" com matriz (F3); linha reta gravada (`measure.straight_line`), que nada lê ainda.
8. Robô de PR de curadoria, `enrich.official_site` (sugere). Feito para as junções (ADR-0011):
   - `data/curadoria/<destino>/_juncoes.yaml` (`pendente`, `juntar`, `separar`, assinados com `por` e `em`), conferido pelo `pnpm validate` (par repetido, `separar` contraditório); modelo em `templates/juncoes.yaml`;
   - `merge_decision` (migração 0014), gravada pelo `curation:sync`; o casamento aplica as decisões (§4.5) e fecha a proposta do par como `accepted` ou `rejected`, os primeiros estados de decisão gravados;
   - `pnpm qe proposals:render <destino> [--md <arquivo>]`: reescreve o arquivo a partir das propostas abertas (decisões ficam, pendentes entram e saem) e o corpo do PR, com os dois lados, sinais e links;
   - Action `curation-pr.yml` (diária, `qe_readonly`): um PR por destino, atualizado por cima das decisões já tomadas nele;
   - Action `curation-sync.yml`: `curation:sync <sha> --existing` depois da CI verde na `main`; pede a publicação quando algo muda. `--force` pula a conferência do histórico, para fixar a base uma vez (a última revisão sincronizada no staging antes da Action, `64b0ffe`, é de uma branch anterior ao squash e não está na `main`).

   Primeira leitura do staging em 2026-12-23: 122 propostas abertas, todas de junção (Booking × Airbnb 43, Cadastur × outras fontes 60, Overture × Airbnb ou Booking 19).

   Falta: prévia do sync (`--dry-run`) comentada nos PRs de curadoria feitos à mão (exige o `qe_worker` na CI de PR, porque a prévia grava e desfaz); propostas de conflito de valor (Booking × Airbnb; coleta × curadoria) e sugestões do `enrich.official_site`, quando forem gravadas; alerta de estado para PR de curadoria aberto há mais de 7 dias e sync atrasado; curadoria no worker (`/internal/curation/sync`).
9. Publicação versionada com desfazer, revalidação garantida; sitemaps; redirects; `schema.org`. Feito:
   - regiões e lugares do destino no banco (9.1, `curation:sync` + `geo:regions`);
   - `@qe/publish` (§5.4): montagem a partir das tabelas internas, portões por hospedagem e por lista, slug que segue o nome com 301, encerradas com 410, versões com desfazer e revalidação reenviada até confirmar; comandos `pnpm qe publish*`;
   - site: 301 e 410 no `proxy.ts`, sitemaps em índice, `noindex` de regiões e pontos-âncora abaixo do mínimo, `BreadcrumbList` em toda trilha, `LodgingBusiness` com endereço, `ItemList` nas regiões, `Article` completo, fotos do R2 no `next/image`.

   Falta: marcar o encerramento pelos dois sinais (hoje `closed` só entra por comando no banco). O worker (passo 10) já junta as mudanças numa publicação a cada 15 min, publica todo dia às 06:30 para conferência e reenvia as revalidações; por enquanto, só o `ota.verify` pede publicação.
10. Worker e observabilidade. Feito: `apps/backend` (`main.worker.ts`, NestJS + BullMQ), com imagem em `apps/backend/Dockerfile`:
    - confere o Redis na subida (AOF e `noeviction`, ADR-0007) e não sobe sem eles;
    - recria os agendamentos a cada subida: `ota.verify` diário por fonte e destino (destinos com configuração no repositório e já no banco), `publish.destination` diário de conferência por destino (06:30) e `publish.revalidate` a cada 10 min; na subida, roda uma rodada de recuperação do `ota.verify`;
    - `ota.verify` que mudou algo pede `publish.destination`: a primeira mudança abre uma janela de 15 min e as seguintes caem no mesmo job (deduplicação do BullMQ); mudança durante a publicação gera mais uma no fim. Publicação recente demais volta para a fila; depois de publicar, revalida o site;
    - o pedido de publicação não se perde: o banco é gravado antes de o pedido entrar na fila, então a nova tentativa de um `ota.verify` (falhou ou o worker caiu) pede a publicação mesmo sem mudança nova, e a publicação diária de conferência leva ao site o que ainda faltar. Sem mudança, nenhuma das duas cria versão;
    - no staging (Railway, us-west2): serviços `Redis` e `worker`, ligado à `main`, com deploy só depois da CI.

    Feito depois (frente A1): descoberta semanal do Booking e do Airbnb, Cadastur e Overture a cada revisão nova, medições e fotos no worker, com os agendamentos e o encadeamento da §4.9:
    - `external_ref.last_discovered_at`, gravado só pela descoberta: o denominador da cobertura da F2 (§6.4). A migração preenche com o `first_seen_at` dos anúncios já descobertos;
    - fotos: quem teve anúncio lido e continua abaixo do mínimo espera 7 dias (`property.media_checked_at`; junção zera); quem já tem o mínimo e não tem o teto de 30 espera 30 dias, até 100 por rodada (ADR-0039); `pnpm qe media:ingest --all` ignora as esperas;
    - migrações no deploy: comando de pré-deploy do Railway (`apps/backend/src/main.migrate.ts`, com `MIGRATE_DATABASE_URL` do `qe_migrate`).

    Feito depois (frente A2, em andamento):
    - alertas no Telegram (`ops_alert`, `@qe/ops`, `ops.notify`); job que esgota as tentativas vira alerta;
    - `sweeper.reconcile` a cada 15 min: agendamentos recriados, pedido de publicação durável (`destination.publish_requested_at` e `publish_checked_at`), alertas de estado que abrem e se resolvem (`ops_alert.resolved_at`), `pnpm qe ops:check` e o sinal de vida ao Healthchecks.io (`HEALTHCHECK_PING_URL`).

    Falta: curadoria no worker (o sync roda numa Action desde o passo 8); claims aceitos sem resolução no sweeper (com a curadoria); encerramento pelos dois sinais; `main.api.ts` com health e Bull Board; Sentry; `ops_*` e resumo no Telegram.
11. Domínio, parecer ODbL, `purge:demo`, lançamento.

**Dados da ficha: comodidades, notas, descrição e preço** (antes do lançamento; ADR-0015, ADR-0017, ADR-0027, ADR-0036). Antes destas frentes, a ficha só tinha as comodidades de 4 atributos e nenhuma nota, descrição ou preço.

- **Frente 0 · decisões e contrato** (primeiro, num PR só): os ADRs acima e o contrato. Vem antes porque as outras frentes mexem no tipo `Property` e na numeração das migrações. Feito:
  - formato publicado (`Property` em `@qe/domain` e o schema zod): `description` (gerada; nunca junto com `summary`), `ratings[]` e `priceQuotes[]`, cada nota e cotação presa a um link publicado do mesmo canal (`priceQuotes[]` e a validade de 48 h mudam na frente E para amostras com validade de 14 dias, ADR-0027);
  - validades em `@qe/domain`: nota com 5 avaliações ou mais e leitura há até 14 dias (`isRatingShown`), cotação até 48 h depois da coleta e nunca depois do check-in (`quoteValidUntil`, `isQuoteCurrent`); o leitor do catálogo aplica tudo na leitura (`withCurrentListingData`, que substitui o antigo `withCurrentLinks`);
  - tabelas `listing_rating` (nota atual por anúncio), `price_quote` (cotações por coleta) e `property_description` (última descrição gerada, aprovada ou reprovada, com modelo e hashes), na migração `0012_listing_data`;
  - a publicação monta nota, cotações (a coleta mais nova de cada estadia) e descrição a partir delas; a data de leitura da nota não conta como mudança da ficha;
  - política: `publicar_preco` ligado para a coleta do Booking e do Airbnb; campo `price:<…>` exige esse uso.

  Ninguém grava nessas tabelas ainda: cada frente traz o seu escritor.
- **Frente B · comodidades** (quase só dados): levantar do cache da coleta todas as comodidades distintas do Booking e do Airbnb, com a frequência; escolher quais viram atributo e quais viram filtro; `data/atributos.yaml`, `data/fontes/comodidades.yaml` e `destino.yaml › filtros`; "não oferecido" do Airbnb → `no` no importador; lista do anúncio na ficha. Feito:
  - `pnpm qe amenities:survey <destino> [--md]`: cada comodidade com a quantidade de anúncios, o grupo da página e o atributo do mapa, e a cobertura de cada atributo pelas regras do importador; lê o cache da coleta e refaz os registros com o adaptador atual. Relatório de Tiradentes em `docs/research/comodidades-tiradentes.md`;
  - leitura: o bloco de comodidades do Booking vem em linhas, com os títulos dos grupos ("Banheiro", "Cozinha", "Estacionamento") e qualificadores ("Grátis!") misturados; agora vira grupos, e título não é comodidade. O Airbnb guarda o título de cada grupo e passa o "não oferecido" para os campos (`amenitiesNotOffered`). Estacionamento do Airbnb "na entrada da propriedade" é da hospedagem; "fora da propriedade", não;
  - atributos novos, da hospedagem: `aceita_pets`, `lareira` (no quarto ou em área comum), `ar_condicionado` (em pelo menos parte dos quartos), `cozinha`, `churrasqueira`, `sauna` e `acessivel_cadeirantes`. Filtros novos em Tiradentes: aceita pets e lareira. Ar-condicionado fica sem filtro porque o anúncio não diz em quais quartos; cozinha, porque quase toda casa inteira tem. Piscina de imersão não conta como piscina;
  - "não oferecido" do Airbnb → `no`, só em atributo sim/não e só em anúncio da hospedagem inteira; o `yes` do Booking vence. A lista sumindo de todas as páginas retém o lote (`field_emptied: not_offered`);
  - lista do anúncio: `listing_amenities` (migração 0013, uma linha por anúncio, com as mesmas regras de leitura da nota), publicada em `listingAmenities[]` presa ao link, com validade de 14 dias; a data da leitura não conta como mudança da ficha. Na ficha, uma seção só, "Estrutura e comodidades": em cima, os atributos da hospedagem (sim primeiro, depois não e "a confirmar"); embaixo, "Nos anúncios", os anúncios somados numa lista só, sem repetir item, nos grupos do guia (`apps/web/lib/amenities.ts`: pelo texto e, sem casar, pelo título do grupo da página), em duas colunas e fechada quando é longa; item que não está em todos os quartos diz em quais está ("em 2 dos 4 quartos"), sem a data.

  - dados do anúncio ([ADR-0039](adr/0039-dados-do-anuncio.md)): vaga privativa em localização próxima (`privativo_proximo`, fora do filtro "Vaga no local"); tamanho da unidade inteira em atributos numéricos (`hospedes_max`, `quartos`, `banheiros`, `area_m2`), do Booking pelos destaques e pela tabela de quartos e do Airbnb pelo resumo do anúncio; camas por quarto na categoria da unidade do Booking (`booking-<slug>`, sem prender o link, o preço e as fotos a ela); regras da casa em campos na coluna `listing_amenities.house_rules` (migração 0018), publicadas em `listingRules[]` com a validade da lista de comodidades, e "Pets não permitidos" → `aceita_pets: no`. O portão de campo esvaziado acompanha as regras (`field_emptied: house_rules`).

  Em Tiradentes, importando o cache de 21/12 num banco vazio (909 hospedagens, sem a curadoria): pets 411, lareira 112, ar-condicionado 264 sim e 440 não, cozinha 679 sim e 40 não. Falta: filtro por tipo (pousada, casa ou chalé) a partir de `Property.kind`; ar-condicionado como filtro quando houver comodidade por quarto; proposta quando Booking e Airbnb discordam (hoje o Booking vence).
- **Frente C · notas + leitura da descrição** (um PR só nos adaptadores, porque é a mesma leitura da página no `ota.verify`): nota, número de avaliações e notas por tema; texto da descrição no bruto; publicação com mínimo de 5 avaliações e leitura há até 14 dias; notas lado a lado na ficha e no cartão. Feito:
  - leitura na mesma página da descoberta e do `ota.verify`: Booking pelo JSON-LD (`aggregateRating`, de 0 a 10), notas por tema pelas avaliações embutidas (`ratingScores`) e texto de "Sobre esta acomodação"; Airbnb pelo JSON embutido (`listingRatingStats`, de 0 a 5, e `categoryRatings`) e texto da descrição do anúncio. Média 0 no Airbnb (menos de 3 avaliações) é "sem nota";
  - a nota vai em `fields.rating` e fica fora do `contentHash` (muda a cada avaliação); o texto da descrição vai só no bruto (`raw.description`) e no cache da coleta;
  - o importador grava `listing_rating` só com página lida: leitura mais recente vale, leitura antiga (cache da descoberta) ou parcial não muda nada, página lida sem nota apaga a anterior. O portão de campo esvaziado acompanha a nota (`filled_rating`): nota sumindo de todas as páginas é layout novo e retém o lote;
  - no site: bloco "Notas dos hóspedes" na ficha (uma caixa por anúncio, com as notas por tema e "Lida no Booking em …") e linha de notas no cartão (só anúncios da hospedagem inteira, com a data da leitura mais antiga). O demo de Tiradentes tem notas fictícias em quatro hospedagens, uma com 3 avaliações (não aparece).
- **Frente D · descrição por IA** ([ADR-0036](adr/0036-descricao-por-ia.md))
  1. Guia de escrita e três exemplos concluídos em `data/ia/descricao/`. O formato dos exemplos está em `exemplos/README.md`.
  2. `describe.property` (`packages/describe`): uma passada de escrita fiel aos anúncios (texto e lista de comodidades), saída estruturada com a origem de cada afirmação, conferência fixa por código e avaliador por IA pelo "Antes de entregar" do guia, versão por hash. Feito:
     - só hospedagens com o texto de pelo menos um anúncio (só a lista de comodidades não basta); entradas da mesma montagem da publicação (`assembleDestination`): fatos com o rótulo do catálogo, quartos, serviços, tempo a pé medido até os lugares de referência (o principal marcado) e, de cada anúncio com link `ok`, o texto da última leitura no bruto dentro da validade e a lista de comodidades;
     - modelos por `data/ia/descricao/config.yaml`, pelo OpenRouter (`OPENROUTER_API_KEY`): uma chave para vários modelos, só fornecedores que não guardam os dados, saída `json_schema` ou `json_object` para modelos sem saída estruturada; a Maritaca, que não está no OpenRouter, pela API dela (`provedor: maritaca`, `MARITACA_API_KEY`), com o custo pelo `preco_por_milhao` da configuração. Escolhidos no teste comparativo: Claude Haiku 5.5 escreve, GPT-6 Luna confere (ADR-0036);
     - conferência fixa: algarismo, preço, nota, plataforma, contato, distância, tempo que não bate com a medição, "perto" sem medição de até dez minutos, região diferente da dos fatos, animais sem o fato `aceita_pets`, fato `no` contradito, cópia de oito palavras do texto de um anúncio (enumeração de itens e nomes de itens da lista não contam), origem que não está nas entradas. O nome da hospedagem e os nomes de lugar ficam fora das checagens de algarismo, palavras proibidas e cópia;
     - sinais em `review`: atributo do catálogo citado sem valor nas entradas ("a confirmar" na ficha), para decidir se o texto do anúncio vira fato;
     - `pnpm qe describe <destino> [--limit n] [--slug s] [--all] [--dry-run] [--plan] [--out amostra.md]` e `pnpm qe describe:compare` (teste comparativo às cegas, sem gravar);
     - trava por destino: `destino.yaml › descricao.publicar` (padrão `false`) até a calibração;
     - ponto de contato com o robô de PR da curadoria: o sync da curadoria também deve pedir o `describe.property` (fato novo muda as entradas);
  3. Calibração concluída na rodada 26 (`PROMPT_VERSION` 17), com duas amostras de 20 hospedagens de Tiradentes e leitura às cegas. Depois da abertura, a equipe lê uma amostra das fichas no ar por mês.
  4. Publicação e exibição implementadas. A ficha mostra os parágrafos aprovados abaixo dos destaques, com a origem nos anúncios e link para `/como-medimos#descricao`. Em Tiradentes, `descricao.publicar` foi ligado em 2026-12-28, durante a primeira rodada na produção. Cada publicação leva as descrições aprovadas até ali.
- **Frente E · preço** (a maior; formato do ADR-0027 revisto em 22/12/2026 depois do teste da busca com datas):
  1. E1 · Airbnb: busca do mapa com datas em rodízio (1 fim de semana e 2 dias de semana por dia, próximos 60 dias), ocupações de `destino.yaml › precos.ocupacoes` (padrão: 2 adultos), amostras em `price_quote` com validade de 14 dias, `price.collect` e `price.expire` no worker, `pnpm qe prices <destino> [--dry-run]`, contrato da frente 0 trocado para amostras, faixa calculada na leitura e nível de preço na publicação, bloco de preço na ficha e no cartão, sem `Offer`; conferência das taxas comparando a busca com o anúncio aberto;
  2. E2 · Booking: busca da cidade com datas num Chrome com janela (Xvfb no worker), rolada até o fim; mesmas regras do Airbnb, taxas lidas do cartão, amostra por anúncio (o cartão não traz as categorias de quarto). Se a busca voltar a ser bloqueada, o Booking fica sem preço até a Demand API ou o afiliado.

Ordem: frente 0; depois B, C, D1 e E em paralelo; D2 depois de C e de um primeiro guia; D3 e D4 no fim. Cada frente traz o próprio bloco da ficha; em paralelo, combinar antes onde cada um fica.

### 6.4 Critérios de aceite para expandir para São Miguel dos Milagres e Gramado

**Produto e dados (Tiradentes no ar há pelo menos 4 semanas)**
- [ ] ≥ 40 hospedagens publicadas **e** ≥ 60% das hospedagens com anúncio ativo no Booking ou no Airbnb na cidade, todas com evidência por fato e ≥ 1 canal válido.
  - Denominador: união das últimas 4 rodadas semanais do `ota.discover`, contando cada hospedagem uma vez (anúncio por quarto não conta à parte) e só quando a página do anúncio foi lida com sucesso dentro da validade dos links (14 dias, ADR-0017). Anúncio só descoberto, ou que sumiu e não abre mais, não conta. Na prática: `external_ref.last_discovered_at` (gravado só pela descoberta) a partir do início da 4ª rodada mais recente, e link do anúncio com leitura bem-sucedida há no máximo 14 dias. É o mercado que pode gerar saída; o Cadastur tem cadastros vencidos e não tem quem só anuncia no Airbnb.
  - O mínimo de 40 impede que um mercado pequeno pareça coberto; a porcentagem impede que 40 pareça bom numa cidade com muitas opções.
- [ ] ≥ 80% das hospedagens com anúncio ativo no Booking publicadas com tempo a pé medido até a âncora principal.
  - Quem só está no Airbnb publica sem tempo a pé (ADR-0019) e, em Tiradentes, é ~80% das fichas. Esta meta garante o diferencial do produto onde a coordenada existe. No piloto: 63% com a regra de junção antiga e 90% com a atual, antes do desempate pelo Google Places.
- [ ] ≥ 90% dos atributos obrigatórios conhecidos; 0 itens `is_demo` em produção.
- [ ] ≥ 3 seleções editoriais publicadas, todas com ≥ `min_results`; páginas `/perto-de/` para as 3 âncoras.
- [ ] Links: ≥ 95% `ok`; nenhum link OTA com verificação vencida.

**Pipeline**
- [ ] Reimportar Tiradentes não gera diferenças (idempotência comprovada).
- [ ] Um lote com falha simulada (fonte vazia, queda de 30%) é retido sem alterar o que está publicado.
- [ ] Ciclo do PR de curadoria (abertura → merge) com mediana < 7 dias; métricas de matching registradas.
- [ ] Testes de equivalência JSON × banco verdes; `purge-source` testado em staging.

**Web e SEO**
- [ ] Core Web Vitals "bom" no p75 (LCP < 2,5 s, INP < 200 ms, CLS < 0,1) em ficha, seleção e catálogo.
- [ ] Search Console: ≥ 80% das URLs indexáveis do sitemap indexadas; nenhuma URL `?f=` indexada.
- [ ] Revalidação: uma correção aparece na ficha e nas listas afetadas em < 5 min.

**Medição e operação**
- [ ] Funil completo no PostHog (aquisição → filtro → ficha ou cartão → saída) por página, hospedagem e canal; cliques no banco e no PostHog divergem < 5%, conferido por `click_id`.
- [ ] Saídas humanas válidas por 100 visitas medidas por semana, por tipo de página.
- [ ] Resumo diário no Telegram funcionando; alertas de lote, portão e revalidação testados.
- [ ] Parecer ODbL concluído e atribuições publicadas.

**Prontidão para o próximo destino**
- [ ] `docs/runbooks/abrir-destino.md` executado em staging para o novo destino **só com configuração**, exceto o código previsto:
  - **Milagres**: tipos de regra "mais próximo" já existentes (embarque, supermercado). Componentes novos para sazonalidade e observações de praia (algas, mar, movimento, adequação para crianças) e `service_offering` de terceiros.
  - **Gramado**: Canela como região. Atributos de inverno. Catálogo com ~200 itens e paginação, com p95 de consulta com filtros < 300 ms.
- [ ] Domínio do novo guia registrado; `destino.yaml` e o primeiro import revisados em PR.
