BEGIN;

-- ==============================================================================
-- Rollback CAF-000134 - Confirmação de impressão e updated_at automático em pedidos
-- ==============================================================================

DROP TRIGGER IF EXISTS trg_pedidos_touch_updated_at ON public.pedidos;
DROP FUNCTION IF EXISTS public.fn_pedidos_touch_updated_at();
DROP INDEX IF EXISTS public.idx_pedidos_updated_at;

REVOKE EXECUTE ON FUNCTION public.confirmar_impressao_pedido(BIGINT, TEXT, TEXT, TEXT) FROM authenticated;
DROP FUNCTION IF EXISTS public.confirmar_impressao_pedido(BIGINT, TEXT, TEXT, TEXT);

-- Restaura versão anterior de travar_impressao_pedido (CAF-000082)
CREATE OR REPLACE FUNCTION public.travar_impressao_pedido(
  p_pedido_id BIGINT,
  p_estacao TEXT,
  p_tipo TEXT DEFAULT 'comanda',
  p_dispositivo TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted_id BIGINT;
  v_role TEXT;
BEGIN
  IF auth.role() IS NULL OR auth.role() <> 'authenticated' THEN
    RAISE EXCEPTION 'Acesso não autorizado para controle de impressão.';
  END IF;

  v_role := public.get_user_role();
  IF v_role NOT IN ('cozinha', 'barista', 'garcom', 'gerente', 'admin')
     AND NOT public.tem_permissao('pdv.vender')
     AND NOT public.tem_permissao('kds') THEN
    RAISE EXCEPTION 'Usuário sem permissão operacional para travar impressão.';
  END IF;

  IF p_tipo IN ('reimpressao', 'reimpressao_etiqueta') THEN
    INSERT INTO public.pedido_impressoes (pedido_id, estacao, tipo, dispositivo)
    VALUES (p_pedido_id, p_estacao, p_tipo, p_dispositivo);
    RETURN TRUE;
  END IF;

  INSERT INTO public.pedido_impressoes (pedido_id, estacao, tipo, dispositivo)
  VALUES (p_pedido_id, p_estacao, p_tipo, p_dispositivo)
  ON CONFLICT (pedido_id, estacao, tipo) WHERE tipo IN ('comanda', 'adicional', 'etiqueta')
  DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NOT NULL THEN
    RETURN TRUE;
  ELSE
    RETURN FALSE;
  END IF;
END;
$$;

DROP INDEX IF EXISTS public.idx_pedido_impressoes_confirmado_em;
ALTER TABLE public.pedido_impressoes DROP COLUMN IF EXISTS confirmado_em;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'app_migrations') THEN
    DELETE FROM public.app_migrations WHERE versao = '134';
  END IF;
END $$;

COMMIT;
