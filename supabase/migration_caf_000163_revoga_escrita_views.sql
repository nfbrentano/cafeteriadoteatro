-- ==============================================================================
-- Migration CAF-000163: views do schema public somente leitura para anon/authenticated
-- Idempotente: age sobre as views existentes no momento da aplicação.
-- Toda migration futura que criar uma view deve revogar a escrita nela.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_view RECORD;
BEGIN
  FOR v_view IN
    SELECT c.oid::regclass AS nome
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'v'
  LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON %s FROM PUBLIC, anon, authenticated', v_view.nome);
  END LOOP;
END $$;

COMMIT;
