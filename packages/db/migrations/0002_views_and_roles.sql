-- Medição efetiva (ADR-0013, docs/arquitetura.md §3.3): manual > route_osm; linha reta nunca vira "X min".
-- 1) A precedência vem ANTES do estado: se a vencedora for 'not_applicable', não há fallback para a rota.
-- 2) A vencedora só vale se foi calculada a partir das coordenadas atuais (tolerância de 25 m).
--    Coordenada mudou → a medição some ("a confirmar") até ser recalculada; também sem fallback.
-- 3) Sem localização exata (entrance, rooftop, listing), nenhuma medição vale, nem a manual
--    (ADR-0013; espelha `hasExactLocation` de @qe/domain).
CREATE VIEW measurement_effective AS
SELECT w.*
FROM (
  SELECT DISTINCT ON (m.property_id, m.rule_key, CASE WHEN m.rule_key IS NULL THEN m.target_place_id END, m.mode) m.*
  FROM measurement m
  WHERE m.is_current AND m.method IN ('manual', 'route_osm')
  ORDER BY m.property_id, m.rule_key, CASE WHEN m.rule_key IS NULL THEN m.target_place_id END, m.mode,
           CASE m.method WHEN 'manual' THEN 0 ELSE 1 END, m.computed_at DESC
) w
JOIN property p ON p.id = w.property_id
LEFT JOIN place pl ON pl.id = w.target_place_id
WHERE p.location_precision IN ('entrance', 'rooftop', 'listing')
  AND ST_DWithin(w.from_location, p.location, 25)
  AND (w.target_place_id IS NULL OR ST_DWithin(w.to_location, pl.location, 25));
--> statement-breakpoint

-- Papéis do banco (ADR-0005). Criados sem login: em cada ambiente, uma vez,
-- `ALTER ROLE qe_web LOGIN PASSWORD '…'` (idem qe_worker e qe_readonly). O `qe_migrate` é o dono
-- do banco e roda estas migrações; é criado antes, no provisionamento (scripts/provision.sql).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qe_web') THEN CREATE ROLE qe_web NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qe_worker') THEN CREATE ROLE qe_worker NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qe_readonly') THEN CREATE ROLE qe_readonly NOLOGIN; END IF;
END
$$;
--> statement-breakpoint

-- qe_web: lê só pub.* e o ponteiro da versão atual; insere cliques sem poder lê-los.
GRANT USAGE ON SCHEMA public, pub TO qe_web;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA pub TO qe_web;
--> statement-breakpoint
GRANT SELECT (id, slug, current_publication_id) ON destination TO qe_web;
--> statement-breakpoint
GRANT INSERT ON outbound_click TO qe_web;
--> statement-breakpoint

-- qe_worker: lê e escreve as tabelas internas, o bruto e a publicação.
GRANT USAGE ON SCHEMA public, pub, raw TO qe_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, pub, raw TO qe_worker;
--> statement-breakpoint
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public, pub, raw TO qe_worker;
--> statement-breakpoint

-- qe_readonly: diagnóstico, validador e painéis. Sem acesso ao bruto das fontes (raw).
GRANT USAGE ON SCHEMA public, pub TO qe_readonly;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA public, pub TO qe_readonly;
--> statement-breakpoint

-- Tabelas criadas por migrações futuras herdam as mesmas permissões.
ALTER DEFAULT PRIVILEGES IN SCHEMA pub GRANT SELECT ON TABLES TO qe_web;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public, pub, raw GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qe_worker;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public, pub, raw GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO qe_worker;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public, pub GRANT SELECT ON TABLES TO qe_readonly;
