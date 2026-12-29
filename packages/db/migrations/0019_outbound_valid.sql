-- Saídas humanas válidas (docs/arquitetura.md §5.5): numerador da métrica central no banco.
-- Fora: robô, item fictício e clique repetido do mesmo visitante no mesmo link em até 30 minutos.
-- Sem `distinct_id` (script bloqueado), o visitante é o hash do user agent no dia.
-- O link válido no momento do clique já é garantido pelo `/ir/`, que só grava nesse caso.
CREATE VIEW ops_outbound_valid AS
SELECT * FROM (
  SELECT c.*,
         lag(c.created_at) OVER (
           PARTITION BY c.booking_link_id, coalesce(c.distinct_id, c.ua_hash || ':' || c.created_at::date)
           ORDER BY c.created_at) AS prev_at
  FROM outbound_click c
  WHERE NOT c.is_bot AND NOT c.is_demo
) x
WHERE prev_at IS NULL OR created_at - prev_at > interval '30 minutes';
