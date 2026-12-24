-- Rollback CAF-000138: Remove registro das migrations 138 / 138_baseline.
-- As qualificações extensions.* e search_path = public são seguras e retrocompatíveis;
-- não há necessidade de reverter para chamadas sem schema (quebram em produção).
BEGIN;

DELETE FROM public.app_migrations WHERE versao IN ('138', '138_baseline');

NOTIFY pgrst, 'reload schema';

COMMIT;
