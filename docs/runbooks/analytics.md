# PostHog: ligar, conferir e montar o painel

Decisões no [ADR-0042](../adr/0042-posthog-em-producao.md) e no [ADR-0043](../adr/0043-saida-exige-id-do-visitante.md); eventos e propriedades no `arquitetura.md §5.5`.

## 1. Ligar

- [x] PostHog: um projeto na região US. Autocapture e session replay desligados em Settings (o código já não envia).
- [x] PostHog: fuso `America/Sao_Paulo`, conferido em 2026-12-29.
- [ ] PostHog, em Settings: desligar web vitals e mapas de calor (opcional: o código já não envia).
- [x] PostHog → Organization settings → Proxy: proxy gerenciado em `dados.qualestadia.com.br`, um subdomínio neutro.
- [x] Cloudflare: o CNAME que o PostHog mostra, **só DNS** (sem a nuvem laranja). Conferido em 2026-12-28: certificado válido, e o proxy responde com a configuração do projeto.
- [x] Vercel, só no escopo **Production** e **sem marcar como sensíveis** (o build do `promote.yml` não recebe variável sensível):
  - `NEXT_PUBLIC_POSTHOG_KEY`: a chave pública do projeto (`phc_…`);
  - `NEXT_PUBLIC_POSTHOG_HOST`: `https://dados.qualestadia.com.br`.
- [x] Promover (`gh workflow run promote.yml`), feito em 2026-12-28. As variáveis entram no build: mudou uma, promova de novo. Sem elas, a Action avisa.

## 2. Conferir na produção

Os itens marcados foram conferidos em 2026-12-28 e 2026-12-29.

- [x] Nos dois domínios, os pedidos do navegador vão ao subdomínio do proxy e respondem 200.
- [x] Sem aceite, não há nenhuma chave `ph_…` no `localStorage`, no `sessionStorage` nem nos cookies. Com aceite, `ph_qe` aparece e o id se mantém ao recarregar. Ao retirar, some.
- [x] Do portal para o guia, o `distinct_id` é o mesmo.
- [x] Um clique de saída aparece no PostHog com o `uuid` igual ao `click_id` de `outbound_click` e com a sessão da visita.
- [ ] Uma semana depois, a diferença entre banco e PostHog é menor que 5%. No banco: `SELECT count(*) FROM outbound_click WHERE NOT is_bot AND distinct_id IS NOT NULL AND created_at >= …`.

## 3. Painel “Guias”

No ar em <https://us.posthog.com/project/852507/dashboard/2574759>. Todo gráfico com `outbound_click` filtra `$session_id` preenchido: até a promoção do ADR-0043, o PostHog recebeu também cliques de robôs, que não têm sessão.

| Gráfico | Tipo | Definição |
|---|---|---|
| Saídas por 100 visitas | Trends, fórmula `A / B * 100` | A = `outbound_click` com `is_demo = false`, contagem de sessões únicas; B = `$pageview` com `destination` preenchido, contagem de sessões únicas. Por semana, quebra por `destination` |
| Da visita à saída, pela ficha | Funil por sessão | `$pageview` com `destination` → `property_viewed` → `outbound_click` com `page_type = property` |
| Da lista à saída, direto do cartão | Funil por sessão | `$pageview` com `page_type` em `catalog`, `facet`, `poi`, `region`, `collection`, `ranking` → `outbound_click` com `page_type` diferente de `property` |
| De onde sai a reserva | Trends | `outbound_click` por `page_type` e por `channel` |
| Origem da ficha | Trends | `property_viewed` por `from_list_type` |
| Filtros que zeram | Tabela | `filter_applied` com `zero_results = true`, por `destination` e `filters` |
| Portal → guia | Funil por visitante (a sessão muda na troca de domínio) | `$pageview` com `site = portal` → `portal_to_guide` → `$pageview` com `site` diferente de `portal` |
| Destinos procurados | Tabela | `destination_searched` por `query`; sem guia quando `result_destination` está vazio |

As saídas deduplicadas (mesmo visitante e link em 30 minutos) estão na view `ops_outbound_valid` do banco, que é a fonte dos relatórios para as pousadas:

```sql
SELECT d.slug, o.page_type, o.channel, count(*)
FROM ops_outbound_valid o JOIN destination d ON d.id = o.destination_id
WHERE o.created_at >= now() - interval '7 days'
GROUP BY 1, 2, 3 ORDER BY 4 DESC;
```

Para acompanhar os robôs, compare os cliques com e sem o id do visitante:

```sql
SELECT created_at::date AS dia,
       count(*) FILTER (WHERE is_bot) AS robo_declarado,
       count(*) FILTER (WHERE NOT is_bot AND distinct_id IS NULL) AS sem_id,
       count(*) FILTER (WHERE NOT is_bot AND distinct_id IS NOT NULL) AS com_id
FROM outbound_click
WHERE created_at >= now() - interval '7 days'
GROUP BY 1 ORDER BY 1;
```
