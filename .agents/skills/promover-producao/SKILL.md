---
name: promover-producao
description: Promove um commit da main para a produção pela Action promote.yml e confere o resultado. Só quando o usuário chamar.
disable-model-invocation: true
---

# Promover para a produção (ADR-0025, ADR-0037)

A Action confere que o commit está na `main`, que a CI passou (ou a do PR, se o merge tem os mesmos arquivos) e que é fast-forward; faz o build, avança a `production` e publica na Vercel. Cada ficha é gerada na primeira visita depois do deploy (ADR-0053). O worker de produção sobe com o novo commit, e o `curation:sync` roda lá. Correção urgente segue o mesmo caminho: entra pela `main`.

1. **O que entra:** `git fetch origin main production` e `git log --oneline origin/production..origin/main`. Destaque migração nova (`git diff --name-only origin/production origin/main -- packages/db/migrations`), mudança em `data/ia/` (reescreve as descrições dos destinos que as publicam, com custo), `descricao.publicar` ligado num `destino.yaml` (escreve as que faltam, com custo) e em `apps/backend`.
2. **CI e staging:** `gh run list --workflow ci.yml --branch main --limit 3`. Pergunte se o staging já foi conferido; prefira não promover das 02:00 às 05:00, durante a coleta.
3. **Confirme** com o usuário o commit exato.
4. **Dispare:** anote o ID da última promoção (`gh run list --workflow promote.yml --limit 1`) e rode, numa linha só, `gh workflow run promote.yml -f sha=<commit>`.
5. **Acompanhe:** repita `gh run list --workflow promote.yml --limit 1` até aparecer um ID novo (o anterior pode estar verde e ser de outra promoção) e rode `gh run watch <id> --exit-status`. Build que falha não avança nada; promover o mesmo commit refaz o build.
6. **Confira:** `gh run list --workflow curation-sync.yml --branch production --limit 1`; abra o portal, um guia, uma ficha e o que mudou (endereços em `docs/runbooks/ambientes.md`). A Action não abre nenhuma ficha: é aqui que se vê se uma quebrou. A primeira visita demora alguns segundos.
7. Relate o commit no ar, o resultado de cada passo e o que não conferiu.

**Voltar atrás:** a `production` só anda para a frente. Reverta por PR na `main` e promova. Dados errados voltam com `publish:undo` (skill `operar-dados`).
