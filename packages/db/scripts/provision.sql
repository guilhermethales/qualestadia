-- Provisionamento do banco: uma vez por ambiente, ANTES da primeira migração, rodado por um
-- superusuário (no Railway, o usuário `postgres`) conectado ao banco da aplicação:
--
--   psql "$SUPERUSER_DATABASE_URL" -f packages/db/scripts/provision.sql
--   psql "$SUPERUSER_DATABASE_URL" -c "ALTER ROLE qe_migrate PASSWORD '…'"
--
-- Depois disso, tudo roda como `qe_migrate` (docs/arquitetura.md §5.10). Pode rodar de novo sem efeito.
-- Os testes (src/testing.ts) executam este mesmo arquivo antes de migrar como `qe_migrate`.

-- O PostGIS não é extensão "confiável": só superusuário instala. A migração 0000 repete o
-- CREATE EXTENSION IF NOT EXISTS, que não faz nada quando a extensão já existe.
CREATE EXTENSION IF NOT EXISTS postgis;

-- Dono do banco (cria schemas) e com CREATEROLE (a migração 0002 cria qe_web, qe_worker e qe_readonly).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qe_migrate') THEN
    CREATE ROLE qe_migrate LOGIN CREATEROLE;
  END IF;
  EXECUTE format('ALTER DATABASE %I OWNER TO qe_migrate', current_database());
END
$$;

-- Backup diário (ADR-0050): lê o banco inteiro, inclusive `raw`, `drizzle` e as sequências, e não
-- grava. Fica aqui, e não numa migração, porque só superusuário concede `pg_read_all_data`. Sem login
-- até alguém definir a senha: ALTER ROLE qe_backup LOGIN PASSWORD '…'.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qe_backup') THEN
    CREATE ROLE qe_backup NOLOGIN;
  END IF;
  GRANT pg_read_all_data TO qe_backup;
  ALTER ROLE qe_backup SET default_transaction_read_only = on;
END
$$;
