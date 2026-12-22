# backend-worker (ADR-0006), para o Railway. Contexto de build: a raiz do repositório
# (docker build -f apps/backend/Dockerfile .). O worker lê data/ e content/ do próprio repositório.
FROM node:26-bookworm-slim

# O Node 26 não traz mais o corepack: pnpm na versão do packageManager do package.json da raiz.
RUN npm install -g pnpm@10.17.0
ENV CI=true

WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter "@qe/backend..."

# Chrome do coletor do Booking (ADR-0017): o Playwright instala o navegador e as bibliotecas do sistema.
RUN pnpm --filter @qe/sources exec playwright install --with-deps chrome
# Xvfb: a busca com datas do Booking (preços, ADR-0027) só responde a um Chrome com janela. O
# worker sobe o Xvfb sozinho quando precisa (`displayEnv` de @qe/sources).
RUN apt-get update && apt-get install -y --no-install-recommends xvfb && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app/apps/backend
# tsx direto (sem pnpm no meio): o SIGTERM do deploy chega ao processo, que espera o job em andamento.
CMD ["./node_modules/.bin/tsx", "src/main.worker.ts"]
