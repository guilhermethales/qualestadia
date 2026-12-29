# ADR-0005 — O Next lê a versão publicada de cada destino; o Nest escreve

- **Status:** Aceita; primeira publicação de cada destino passa a ser manual pelo [ADR-0046](0046-primeira-publicacao-manual.md)
- **Data:** 2026-12-18
- **Decisores:** Guilherme (tecnologia), com Gabriel (produto)

## Contexto
O site é majoritariamente leitura e servido de cache. Uma API intermediária acrescentaria contrato e salto de rede sem um segundo cliente. Com coleta automática, os dados mudam o tempo todo; o site não pode ler uma publicação pela metade nem dados que ainda não passaram nos portões.

## Decisão
O Next lê, via `packages/catalog` (Drizzle), com usuário read-only e PgBouncer, só as tabelas `pub.*` da **versão publicada atual** de cada destino (`destination.current_publication_id`).

A publicação é feita pelo worker, por destino, numa única transação:
- monta o conjunto novo;
- aplica os portões;
- grava `pub.*` com um novo `publication_id`;
- troca o ponteiro da versão atual;
- registra a revalidação pendente.

Mudanças se acumulam e viram no máximo uma publicação a cada 15 minutos por destino. As **últimas 10 versões** ficam guardadas; desfazer é voltar o ponteiro.

**Destino ainda sem versão publicada:** se a cidade já tem conteúdo editorial suficiente, o guia abre só com ele e com o aviso “Hospedagens em breve”; as páginas de hospedagem respondem 404. Sem conteúdo, o guia fica fora do ar. O site continua sem ler nada não publicado: o conteúdo vem dos MDX, e a configuração, dos YAML do destino. Regra completa em [arquitetura.md](../arquitetura.md) §3.3.

A única escrita do web é `outbound_click`. Todas as demais escritas passam pelo backend. As funções do Next rodam em Node, na região mais próxima do banco.

**Usuários do banco:**

| Usuário | Pode |
|---|---|
| `qe_web` | Ler só `pub.*` e `destination.current_publication_id`; inserir em `outbound_click`, sem ler a tabela |
| `qe_worker` | Ler e escrever as tabelas internas; publicar |
| `qe_migrate` | Alterar o schema; usado uma vez por release, antes do worker subir |
| `qe_readonly` | Leitura geral para diagnóstico, validador e painéis |

Previews da Vercel usam o `qe_web` do banco de staging.

**No código:** o `CatalogReader` do web só lê o publicado. Rascunhos ficam em `@qe/catalog/diagnostics` (usuário `qe_readonly` na F1), que o lint do `apps/web` proíbe importar. O build do web leva só MDX, `atributos.yaml`, `destino.yaml` e `geografia.yaml`; os JSON demo só entram com `CATALOG_SOURCE=json`; curadoria, evidências, `docs/` e `reports/` nunca entram.

## Alternativas consideradas
Next → API NestJS em todas as páginas (BFF); views sobre as tabelas internas (sem fronteira de publicação: leituras podem pegar metade de uma importação).

## Consequências
Vercel → Railway passa pela internet pública: conexão com TLS, pool em modo transação (PgBouncer) e timeouts curtos; testar conexão fria e queda do banco, sobretudo no `/ir/`. Lógica de leitura num pacote compartilhado; site no ar mesmo com o backend fora. Armazenamento de até 10 cópias da projeção por destino (pequeno com 100–600 hospedagens). Uma mudança leva até 15 minutos para aparecer, exceto a validade de links, conferida na hora pelo `/ir/`.

## Revisitar quando
Segundo cliente (app, parceiro) ou cotação ao vivo por data: aí o Nest expõe uma API reutilizando `packages/catalog`. Destino grande o suficiente para a cópia por versão pesar.

Ver também: [arquitetura.md](../arquitetura.md) §3.3 e §5.4, [ADR-0021](0021-renderizacao-isr-tags.md).
