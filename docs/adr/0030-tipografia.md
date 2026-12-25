# ADR-0030 — Tipografia: DM Sans no texto, Newsreader nos títulos

- **Status:** Aceita
- **Data:** 2026-12-23

## Contexto
O site usava DM Sans no texto e Fraunces nos títulos desde o primeiro layout, sem decisão registrada. As duas valem para o portal e para todos os guias: o registro de cada site (`sites/`) muda cores, não fontes.

Pontos levantados em 23/12/2026:
- **Booking e Airbnb.** O Booking não baixa fonte: usa a do sistema (`system-ui, -apple-system, "Segoe UI", Roboto…`), com `"Avenir Next"` na frente nos títulos, lida no Chrome na home em português. O Airbnb usa a Airbnb Cereal, exclusiva da empresa. Nenhum dos dois usa serifada.
- **Pesquisa de leitura.** Não há fonte melhor para todo mundo: no estudo de Wallace et al. (TOCHI, 2022; 352 pessoas), a fonte mais rápida muda de leitor para leitor, e serifada e sem serifa não diferem em média. Tamanho (16 px ou mais) e entrelinha (1,4 a 1,6) pesam mais que a escolha da fonte.
- **Fraunces.** Tem eixos de "maciez" e "torto" e, no peso 600, fica grossa e brincalhona. Destoa do tom direto e sem superlativos do texto do guia.
- **Fontes avaliadas para os títulos:** Fraunces, Newsreader, Source Serif 4, Playfair Display e Instrument Serif. Para o texto: DM Sans, Inter e Atkinson Hyperlegible Next.

## Decisão
- **Texto (`font-sans`): DM Sans**, sem mudança. Tem números de largura fixa (`tabular-nums`) para preços, minutos e tabelas, e o desenho levemente arredondado dá identidade sem parecer aplicativo genérico.
- **Títulos (`font-serif`): Newsreader**, no lugar da Fraunces. É uma serifada encomendada pelo Google Fonts para leitura em tela; tem cara editorial, que separa o guia de um site de reserva, com tom mais sóbrio. É mais estreita, o que ajuda nos títulos longos das seleções e no celular.
- **Sem o eixo de tamanho óptico (`opsz`).** Carregamos só o eixo de peso. Com `opsz`, o arquivo latino vai de 58 KB para 132 KB (a Fraunces tinha 37 KB). Sem ele, os títulos grandes ficam um pouco mais robustos e com menos contraste, sem mudar o caráter da fonte.
- As fontes saem do `next/font/google` em `apps/web/app/[site]/layout.tsx`, servidas pelo nosso domínio, só com o subconjunto `latin` (cobre o português). As variáveis ficam em `apps/web/app/globals.css` (`--font-sans`, `--font-serif`), com `system-ui` e Georgia como reserva.
- A página de hospedagem encerrada (`/encerrada/`, HTML montado na rota) continua com a fonte do sistema e Georgia, sem baixar fonte.

## Alternativas consideradas
- **Manter a Fraunces:** marcante, mas brincalhona demais para o tom do guia.
- **Fonte do sistema, como o Booking:** nenhum arquivo para baixar, mas cada aparelho mostra uma fonte e o guia perde identidade, parecendo o site para onde mandamos o visitante.
- **Source Serif 4 nos títulos:** a mais neutra; tende a ficar séria demais para um guia de viagem.
- **Playfair Display e Instrument Serif:** chamativas, com cara de luxo ou moda.
- **Inter no texto:** um pouco melhor em rótulo muito pequeno, mas é a fonte de quase todo aplicativo; a DM Sans já atende tabela e número.
- **Atkinson Hyperlegible Next no texto:** a mais apoiada por estudos de acessibilidade, mas com desenho peculiar e pouca identidade.
- **Newsreader com `opsz`:** títulos grandes mais finos e elegantes, por 74 KB a mais em toda primeira visita.

## Consequências
- Toda página do portal e dos guias muda os títulos e o nome do site no topo e no rodapé. Nada muda em conteúdo, dados ou rotas.
- O navegador passa a pré-carregar cerca de 95 KB de fonte (DM Sans 37 KB + Newsreader 58 KB), contra 74 KB antes.
- Fonte nova ou eixo novo exige novo ADR depois da abertura em produção.

## Revisitar quando
Houver identidade visual própria por guia (fonte por site em `sites/`), queixa de leitura nos títulos, ou se a medição de desempenho mostrar que a fonte atrasa o LCP. Para ligar o tamanho óptico: `axes: ["opsz"]` na chamada `Newsreader(...)`.

Ver também: [arquitetura.md](../arquitetura.md).
