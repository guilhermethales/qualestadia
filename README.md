# Qual Estadia

Portal (qualestadia.com.br) + guias locais de hospedagem em domínios próprios, servidos por um único app Next.js.

- Arquitetura: [`docs/arquitetura.md`](docs/arquitetura.md) · decisões: [`docs/adr/`](docs/adr/)
- Instruções de trabalho (humanos e agentes): [`AGENTS.md`](AGENTS.md)

## Rodando (F0 — dados fictícios)

```bash
nvm use            # Node 26 (.nvmrc); CI usa a mesma versão
pnpm install
cp .env.example apps/web/.env.local
pnpm dev
```

- Portal: http://localhost:3000
- Guia de Tiradentes: http://tiradentes.localhost:3000
- Guia de São Miguel dos Milagres: http://milagres.localhost:3000
- Guia de Paraty: http://paraty.localhost:3000
- Guia de Gramado e Canela: http://gramado.localhost:3000
- Guia de Ouro Preto: http://ouropreto.localhost:3000
- Guia de Morro de São Paulo: http://morro.localhost:3000
- Guia de Angra dos Reis: http://angra.localhost:3000
- Guia da Ilha Grande: http://ilhagrande.localhost:3000
- Guia de Ilhabela: http://ilhabela.localhost:3000
- Sem DNS para `*.localhost`? Use `http://localhost:3000/?__site=tiradentes`.

Uma faixa no topo avisa que os dados são fictícios. A produção recusa `CATALOG_SOURCE=json`.

## Estado

| Fase | O que entrega | Situação |
|---|---|---|
| F0 | monorepo, sites, templates de página, catálogo JSON, MDX, `/ir/` + PostHog, staging fechado | pronta |
| F1 | backend NestJS, Postgres/PostGIS, importação Booking/Airbnb, `DbCatalogReader` | — |
