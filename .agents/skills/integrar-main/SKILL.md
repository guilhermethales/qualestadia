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
5. **Migração com número repetido:** as da `main` ficam; **todas** as desta branch são refeitas, mesmo que só uma repita o número. O journal e os snapshots formam uma sequência: refazer só a repetida deixa as outras fora do journal, e elas nunca são aplicadas.
   - Se alguma já rodou num banco (staging ou local), pare e avise: lá ela já está registrada.
   - Liste as desta branch: `git diff --diff-filter=A --name-only origin/main...HEAD -- packages/db/migrations`.
   - Copie todos os `.sql` dela para uma pasta fora do repositório e marque o que foi escrito à mão (permissões, preenchimento de dados).
   - Apague os `.sql` e os snapshots dela e volte `meta/` para a versão da `main`: `git checkout origin/main -- packages/db/migrations/meta`.
   - Com o schema já resolvido, `pnpm --filter @qe/db db:generate`: sai uma migração só, com todas as mudanças de schema da branch.
   - Recoloque o SQL escrito à mão, na ordem original. Se ele ficava entre duas mudanças (criar a coluna, preencher, torná-la obrigatória), refaça essa ordem dentro da migração nova.
   - Sem mudança de schema, só SQL à mão: `pnpm --filter @qe/db exec drizzle-kit generate --custom --name <nome>` e cole o SQL.
   - Confira que cada `.sql` está no journal (sem saída = certo): `diff <(ls packages/db/migrations/*.sql | xargs -n1 basename -s .sql) <(grep -o '"tag": "[^"]*"' packages/db/migrations/meta/_journal.json | cut -d'"' -f4)`.
6. **`pnpm-lock.yaml` em conflito:** fique com o da `main` e rode `pnpm install`.
7. **Conferir:** `ls docs/adr | grep -oE '^[0-9]{4}' | sort | uniq -d` sem saída e `pnpm check` verde.
8. Mostre o que foi renumerado. Commit e push só se o pedido incluir isso.
