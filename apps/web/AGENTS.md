# apps/web: portal e guias (Next.js)

- **O web só lê a versão publicada** (ADR-0005), por `@qe/catalog`. `@qe/catalog/diagnostics` é proibido (o lint barra).
- **Página nova de hospedagem** usa `getStaysBundle` e `guidesWithStays`; **de conteúdo**, `getBundle` e `publishedGuides`. Assim, a cidade só com conteúdo não ganha página vazia: as de hospedagem respondem 404 e somem do menu e dos sitemaps até a primeira publicação.
- **Página nova de conteúdo** mostra hospedagens com `<StayPicksSection />` (`components/stays.tsx`).
- **Metadados:** use `pageMetadata` (`lib/metadata.ts`) e as entidades de `lib/entities.ts`. Nunca escreva `robots: undefined`: isso apaga o `noindex` do staging.
- **Preço, nota e tempo a pé** só pelos componentes que já existem, com fonte e data. Única exceção: no resumo do topo da ficha, nota e preço levam só a fonte; a data fica nas seções de nota e de preço da mesma página (ADR-0041).
- **Lista nova de hospedagens** usa `listCityStays`, não `listProperties`: a vila de um município vizinho fica fora das listas e dos números "em <cidade>" (ADR-0003).
- **Fotos editoriais (ADR-0051):** `<Image src={photoSrc(foto.arquivo)}>` e, para compartilhamento e schema.org, `sharedPhoto` (`lib/photos.ts`). O build falha se uma página usar o original ou o otimizador da Vercel. Onde pôr a foto: `content/AGENTS.md`.
- **Destino de praia (ADR-0047):** a distância sai de `nearestBeach` (`@qe/domain`) com `beachLine` (`@qe/content`); `test/milagres.test.tsx` confere os textos.
- **Quiz (ADR-0048):** a lógica fica em `lib/quiz*.ts`; o conteúdo, em `data/destinos/<slug>/quiz.yaml`.
- **PostHog (ADR-0042):** só na produção, com `NEXT_PUBLIC_POSTHOG_KEY` e `NEXT_PUBLIC_POSTHOG_HOST`; sem elas, nada é enviado. Evento novo sai por `<Track />` ou `capture` (`components/analytics.tsx`) e entra na tabela do `docs/arquitetura.md §5.5`; rota nova ganha um tipo em `lib/page-context.ts`. Ligar, conferir e painel: `docs/runbooks/analytics.md`.
- **Build:** a quantidade de workers em `next.config.ts` foi ajustada ao limite de memória e de IPC da Vercel. Leia o comentário de lá antes de mudar.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
