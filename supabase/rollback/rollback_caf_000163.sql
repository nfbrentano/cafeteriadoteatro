-- Rollback CAF-000163
-- Restaura apenas o grant explícito que existia (CAF-000150).
-- A escrita anônima e nas demais views NÃO é restaurada de propósito: era uma falha de segurança.

BEGIN;

GRANT INSERT, UPDATE, DELETE ON public.totem_sugestoes TO authenticated;

COMMIT;
