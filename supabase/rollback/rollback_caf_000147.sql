BEGIN;

-- ==============================================================================
-- Rollback CAF-000147: Remove estrutura de Web Push de pedido pronto
-- ==============================================================================

DROP TRIGGER IF EXISTS trg_notificar_push_pedido_status ON public.pedidos;
DROP FUNCTION IF EXISTS public.fn_notificar_push_pedido_status();

REVOKE EXECUTE ON FUNCTION public.limpar_push_assinaturas_expiradas() FROM service_role;
DROP FUNCTION IF EXISTS public.limpar_push_assinaturas_expiradas();

REVOKE EXECUTE ON FUNCTION public.revogar_push_pedido(TEXT, TEXT) FROM anon, authenticated, service_role;
DROP FUNCTION IF EXISTS public.revogar_push_pedido(TEXT, TEXT);

REVOKE EXECUTE ON FUNCTION public.registrar_push_pedido(TEXT, JSONB) FROM anon, authenticated, service_role;
DROP FUNCTION IF EXISTS public.registrar_push_pedido(TEXT, JSONB);

DROP TABLE IF EXISTS public.push_envios;
DROP TABLE IF EXISTS public.push_assinaturas;

DELETE FROM public.app_migrations WHERE versao = '147';

COMMIT;
