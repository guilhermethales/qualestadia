#!/bin/bash
# SessionStart do Claude Code: o shell do agente não carrega o nvm e pega o Node do sistema, que pode ser
# antigo demais para o pnpm. Põe no PATH da sessão o Node da .nvmrc. Sem nvm na máquina, não faz nada.
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ] || exit 0
. "${NVM_DIR:-$HOME/.nvm}/nvm.sh" --no-use
if ! nvm use --silent >/dev/null 2>&1; then
  echo "O Node $(cat .nvmrc) da .nvmrc não está instalado: rode 'nvm install' antes de usar o pnpm."
  exit 0
fi
[ -n "$CLAUDE_ENV_FILE" ] && echo "export PATH=\"$NVM_BIN:\$PATH\"" >> "$CLAUDE_ENV_FILE"
exit 0
