#!/usr/bin/env bash
# Ignored Build Step da Vercel (apps/web/vercel.json, ADR-0037): sai com 0 para pular o build da
# prévia, com 1 para construir. Pula só quando nada do que entra no site mudou desde o último deploy
# da branch (ou, na primeira prévia de uma branch, desde a ponta da `main`). Na dúvida, constrói.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1

# A produção é publicada pela Action de promoção (vercel deploy --prebuilt), nunca por aqui.
[ "${VERCEL_ENV:-}" = "production" ] && exit 1

base="${VERCEL_GIT_PREVIOUS_SHA:-}"
if [ -n "$base" ]; then
  git cat-file -e "$base^{commit}" 2>/dev/null || git fetch -q --depth=1 origin "$base" 2>/dev/null || exit 1
else
  git fetch -q --depth=1 origin main 2>/dev/null || exit 1
  base=FETCH_HEAD
fi

# O que o build do site lê: o app, os pacotes de que ele depende, o conteúdo, os dados (menos a
# curadoria, que só chega ao site pelo banco) e a configuração do workspace.
if git diff --quiet "$base" HEAD -- \
  apps/web packages/catalog packages/content packages/db packages/domain sites content data \
  ':!data/curadoria' package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json .nvmrc; then
  echo "Nada do site mudou desde ${base:0:12}: build pulado."
  exit 0
fi
exit 1
