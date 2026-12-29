-- Saída válida passa a exigir o id do visitante (ADR-0043). O navegador sempre o põe no link; sem ele, o
-- `/ir/` foi aberto fora da página, quase sempre por robô com user agent de navegador comum.
-- Os cliques continuam gravados em `outbound_click`. Os de antes do PostHog (2026-12-28) não têm id e saem.
CREATE OR REPLACE VIEW ops_outbound_valid AS
SELECT * FROM (
  SELECT c.*,
         lag(c.created_at) OVER (
           PARTITION BY c.booking_link_id, c.distinct_id
           ORDER BY c.created_at) AS prev_at
  FROM outbound_click c
  WHERE NOT c.is_bot AND NOT c.is_demo AND c.distinct_id IS NOT NULL
) x
WHERE prev_at IS NULL OR created_at - prev_at > interval '30 minutes';
