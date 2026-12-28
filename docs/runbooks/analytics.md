# PostHog: ligar, conferir e montar o painel

Decisões no [ADR-0042](../adr/0042-posthog-em-producao.md); eventos e propriedades no `arquitetura.md §5.5`.

## 1. Ligar

- [x] PostHog: um projeto na região US. Autocapture e session replay desligados em Settings (o código já não envia).
- [ ] PostHog, em Settings: conferir o fuso `America/Sao_Paulo` e desligar web vitals.
- [x] PostHog → Organization settings → Proxy: proxy gerenciado em `dados.qualestadia.com.br`, um subdomínio neutro.
- [x] Cloudflare: o CNAME que o PostHog mostra, **só DNS** (sem a nuvem laranja). Conferido em 2026-12-28: certificado válido, e o proxy responde com a configuração do projeto.
- [x] Vercel, só no escopo **Production** e **sem marcar como sensíveis** (o build do `promote.yml` não recebe variável sensível):
  - `NEXT_PUBLIC_POSTHOG_KEY`: a chave pública do projeto (`phc_…`);
  - `NEXT_PUBLIC_POSTHOG_HOST`: `https://dados.qualestadia.com.br`.
- [ ] Promover (`gh workflow run promote.yml`). As variáveis entram no build: mudou uma, promova de novo. Sem elas, a Action avisa.

## 2. Conferir na produção

- [ ] Nos dois domínios, os pedidos do navegador vão ao subdomínio do proxy e respondem 200.
- [ ] Sem aceite, não há nenhuma chave `ph_…` no `localStorage`, no `sessionStorage` nem nos cookies. Com aceite, `ph_qe` aparece e o id se mantém ao recarregar. Ao retirar, some.
- [ ] Do portal para o guia, o `distinct_id` é o mesmo.
- [ ] Um clique de saída aparece no PostHog com o `uuid` igual ao `click_id` de `outbound_click` e com a sessão da visita.
- [ ] Uma semana depois, a diferença entre banco e PostHog é menor que 5%. No banco: `SELECT count(*) FROM outbound_click WHERE NOT is_bot AND created_at >= …`.

## 3. Painel “Guias”

| Gráfico | Tipo | Definição |
|---|---|---|
| Saídas por 100 visitas | Trends, fórmula `A / B * 100` | A = `outbound_click` com `is_demo = false`, contagem de sessões únicas; B = `$pageview`, contagem de sessões únicas. Por semana, quebra por `destination` |
| Da visita à saída | Funil por sessão | `$pageview` → `$pageview` com `page_type` em `catalog`, `facet`, `poi`, `region`, `collection`, `ranking` → `property_viewed` → `outbound_click`. Quem sai pelo cartão não passa pela ficha: vale um segundo funil sem ela |
| De onde sai a reserva | Trends | `outbound_click` por `page_type` e por `channel` |
| Origem da ficha | Trends | `property_viewed` por `from_list_type` |
| Filtros que zeram | Trends | `filter_applied` com `zero_results = true`, por `filters` |
| Portal → guia | Funil | `$pageview` com `site = portal` → `portal_to_guide` → `$pageview` com `site` diferente de `portal` |
| Destinos procurados | Tabela | `destination_searched` por `query`; sem guia quando `result_destination` está vazio |

As saídas deduplicadas (mesmo visitante e link em 30 minutos) estão na view `ops_outbound_valid` do banco, que é a fonte dos relatórios para as pousadas:

```sql
SELECT d.slug, o.page_type, o.channel, count(*)
FROM ops_outbound_valid o JOIN destination d ON d.id = o.destination_id
WHERE o.created_at >= now() - interval '7 days'
GROUP BY 1, 2, 3 ORDER BY 4 DESC;
```
