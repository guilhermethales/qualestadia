---
name: novo-destino
description: Abre um destino novo no Qual Estadia (configuração, geografia, regiões, conteúdo inicial e registro do site). Use ao adicionar uma cidade ou ao completar um guia que só tem conteúdo.
---

# Novo destino

Um guia entra no ar em duas etapas: primeiro só com conteúdo, depois com hospedagens. A maior parte é configuração; código só muda nos casos de `docs/arquitetura.md §3.5`.

Leia antes `data/AGENTS.md`, `content/AGENTS.md` e `sites/AGENTS.md`. Use Tiradentes (`data/destinos/tiradentes/`, `content/tiradentes/`) como referência de um guia completo e Gramado como referência de um só com conteúdo. Destino de praia segue São Miguel dos Milagres (ADR-0047).

## 1. Guia só com conteúdo

1. **Destino:** copie `templates/destino.yaml` para `data/destinos/<slug>/destino.yaml`. Municípios como no IBGE (UF + nome); confira a página de cada um no Booking, como diz o modelo. Filtro só com atributo que existe em `data/atributos.yaml`.
2. **Geografia:** copie `templates/geografia.yaml` para `data/destinos/<slug>/geografia.yaml`. Coordenada só do OSM ou de outra fonte conferível, nunca de cabeça. Cada região lista bairros do OSM; em destino de praia, aponta para um `lugar`.
3. **Contornos:** `pnpm qe geo:regions <slug>` gera o `regioes.geojson` (consulta o OSM). Não edite o arquivo gerado.
4. **Site:** registre em `sites/index.ts`, com `hosts.production: []` enquanto não houver domínio, `staging` e `dev`. Acrescente o registro também à lista `sites`.
5. **Conteúdo mínimo:** `home.mdx`, `destino.mdx` e 3 passeios ou o `como-chegar.mdx` em `content/<slug>/`, a partir dos modelos. O guia abre sozinho com o aviso "Hospedagens em breve". Não prometa hospedagens que ele ainda não lista.
6. **Confira:** `pnpm validate`, `pnpm --filter web build` e `pnpm dev` em `http://<host-dev>:3000`.
7. Acrescente o endereço local à lista do `README.md`.

## 2. Hospedagens

Grava em banco: só com pedido explícito, primeiro no staging, pela skill `operar-dados`.

Na produção, siga `docs/runbooks/producao.md` §13, que traz a ordem e os comandos: o destino só entra no banco depois de promover o commit com a configuração dele.

1. O primeiro `pnpm qe curation:sync <sha> <slug>` cria o destino no banco (sem `--existing`).
2. Importar Booking e Airbnb, as únicas fontes (ADR-0045); medir; coletar fotos e preços.
3. `pnpm qe publish <slug> --dry-run` e revisar rascunhos por motivo e listas abaixo do mínimo.
4. Decidir as junções e curar os fatos que faltam (`data/curadoria/AGENTS.md`).
5. Repetir a prévia e rodar `pnpm qe publish <slug>`: a primeira publicação é sempre manual. Até ela, o worker da produção coleta e não publica; depois, publica sozinho (ADR-0046). No staging (`QE_COLLECT=off`), ele não coleta.
6. Descrição por IA, Google Maps, nota do guia e notícias ligam no `destino.yaml`, um de cada vez, depois de ler a amostra. Sem `descricao.publicar: true`, o worker não escreve descrição nenhuma (ADR-0054).

## 3. Abertura ao público

Confira os critérios de aceite de `docs/arquitetura.md §6.4`. Domínio, DNS e variáveis seguem `docs/runbooks/producao.md`; o domínio entra em `hosts.production`, e o site abre na promoção.
