---
name: integrar-main
description: Traz a main para a branch atual e resolve colisões de número de ADR e de migração. Use ao atualizar uma branch, resolver conflito com a main ou preparar um PR atrasado.
---

# Integrar a main na branch

Duas branches criam o mesmo número de ADR ou de migração sem conflito no git. O erro só aparece depois do merge.

1. **Estado limpo:** `git status --short`. Com mudança não commitada, pare e pergunte; não use `git stash`.
2. **O que é desta branch:** `git fetch origin main` e
   `git diff --name-status origin/main...HEAD -- docs/adr packages/db/migrations`.
3. **Merge:** `git merge --no-commit --no-ff origin/main`. Merge, não rebase, se a branch já foi enviada.
4. **ADR com número repetido:** o desta branch muda para o próximo livre; o da `main` fica.
   - `git mv` do arquivo, título e linha no índice `docs/adr/README.md`.
   - Referências: `git grep -n "ADR-<antigo>\|<antigo>-"`. Troque só as que falam da decisão desta branch: o mesmo número já aponta para outra decisão na `main`.
5. **Migração com número repetido:** a desta branch é gerada de novo; a da `main` fica.
   - Guarde o SQL escrito à mão (permissões, preenchimento de dados) antes de apagar.
   - Apague o `.sql` e o snapshot desta branch e volte `migrations/meta/_journal.json` para a versão da `main`: `git checkout origin/main -- packages/db/migrations/meta/_journal.json`.
   - `pnpm --filter @qe/db db:generate` e recoloque o SQL guardado na migração nova.
   - Se ela já rodou num banco (staging ou local), pare e avise: lá o número antigo já está registrado.
6. **`pnpm-lock.yaml` em conflito:** fique com o da `main` e rode `pnpm install`.
7. **Conferir:** `ls docs/adr | grep -oE '^[0-9]{4}' | sort | uniq -d` sem saída e `pnpm check` verde.
8. Mostre o que foi renumerado. Commit e push só se o pedido incluir isso.
