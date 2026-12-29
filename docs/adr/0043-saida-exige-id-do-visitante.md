# ADR-0043 — Saída só conta com o id do visitante

- **Status:** Aceita
- **Data:** 2026-12-29
- **Substitui em parte:** [ADR-0023](0023-analytics-posthog.md), só na definição da métrica central (o que é uma saída humana válida)

## Contexto
Nas primeiras horas de PostHog em produção, quase todos os cliques do `/ir/` fora da lista de robôs chegaram sem o id do visitante, em número muito maior que o de visitas.

Eles vinham com user agent de navegador comum, em dezenas de variações, por mais de 150 links e no mesmo ritmo de madrugada. São, quase com certeza, robôs que leem o HTML e abrem o link direto. O `robots.txt` já proíbe o `/ir/`, e o filtro por user agent só pega quem se identifica.

Eles entravam como saída válida no banco, que é a fonte dos relatórios para as pousadas, e inflavam a taxa de saídas.

## Decisão
- **Saída válida exige `distinct_id`.** O script da página põe o id no link; quem abre o endereço direto do HTML chega sem ele. A regra vale na view `ops_outbound_valid`.
- **Clique sem o id não vai ao PostHog.** Continua redirecionando e continua gravado em `outbound_click`, para auditoria.
- **O link recebe o id ao ser apertado** (`pointerdown`), e não só no clique. Assim, “abrir em nova aba” pelo menu e pelo toque longo também conta.

## Alternativas consideradas
- **Aumentar a lista de user agents:** esses robôs usam os de navegadores comuns.
- **Limitar por IP ou volume:** os cliques são poucos por navegador, e o IP teria de ser guardado.
- **Responder erro a quem chega sem o id:** quem clica antes de a página carregar o script ficaria sem a reserva.
- **Desafio da Vercel ou da Cloudflare no `/ir/`:** atrasa a saída de todos para corrigir só a contagem.

## Consequências
- Ficam fora algumas pessoas: quem clica antes de o script carregar, quem navega sem JavaScript e quem sai pela página de hospedagem encerrada, que não tem script.
- Os cliques anteriores ao PostHog (2026-12-28) não têm id. Não dá para separar pessoas de robôs neles, e a view deixa de contá-los.
- No staging, sem PostHog, nenhum clique tem id e a view fica vazia.
- Robô que execute a página e clique no link ainda conta.

## Revisitar quando
A diferença entre cliques sem id e visitas deixar de parecer robô, ou aparecerem saídas com id em ritmo de robô.

Ver também: [ADR-0022](0022-clique-de-saida.md), [ADR-0042](0042-posthog-em-producao.md) e [arquitetura.md](../arquitetura.md).
