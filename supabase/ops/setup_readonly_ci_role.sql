-- ==============================================================================
-- Script Operacional (CAF-000138 / D02): Role somente leitura para o CI
--
-- Executar UMA VEZ manualmente no Supabase > SQL Editor de produção
-- (NÃO é uma migration de aplicação; fica em supabase/ops/).
--
-- Objetivo:
--   Permitir que o job `verificar-migrations-producao` do GitHub Actions
--   execute exclusivamente SELECT em public.app_migrations antes do deploy.
--
-- Passos após executar:
--   1. Substitua '<SENHA_FORTE_UNICA>' por uma senha aleatória forte (ex.: openssl rand -base64 32).
--   2. Monte a URL de conexão (use o pooler IPv4 em Settings > Database se o runner não tiver IPv6):
--      postgresql://ci_migrations_readonly.<PROJECT_REF>:<SENHA>@<HOST>:5432/postgres?sslmode=require
--   3. Cadastre no GitHub:
--      Settings > Secrets and variables > Actions > New repository secret
--      Nome: PROD_DB_READONLY_URL
--   4. Nunca commite a senha ou a URL no repositório.
-- ==============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ci_migrations_readonly') THEN
    CREATE ROLE ci_migrations_readonly
      LOGIN
      PASSWORD '<SENHA_FORTE_UNICA>'
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION
      NOBYPASSRLS;
  END IF;
END $$;

REVOKE ALL ON SCHEMA public FROM ci_migrations_readonly;
GRANT USAGE ON SCHEMA public TO ci_migrations_readonly;

REVOKE ALL ON public.app_migrations FROM ci_migrations_readonly;
GRANT SELECT ON public.app_migrations TO ci_migrations_readonly;

-- Garantir timeout de segurança e conexão somente leitura por padrão
ALTER ROLE ci_migrations_readonly SET default_transaction_read_only = on;
ALTER ROLE ci_migrations_readonly SET statement_timeout = '10s';

-- Verificação (deve retornar apenas SELECT em app_migrations):
SELECT grantee, table_schema, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'ci_migrations_readonly';
