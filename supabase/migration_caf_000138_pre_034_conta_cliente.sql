-- ==============================================================================
-- Migration CAF-000138 (Pre-034): Alinha tabela cliente_conta_movimentos
-- (fechamento_id UUID REFERENCES public.fechamentos) e assinatura de
-- buscar_clientes_pdv imediatamente antes da migration_caf_000034_conta_cliente.sql,
-- evitando edição em migrations históricas e removendo patches de scripts/e2e-db.mjs.
-- ==============================================================================

-- 1. Cria public.cliente_conta_movimentos com FK real de produção (public.fechamentos.id UUID)
--    Em banco já migrado, é no-op.
CREATE TABLE IF NOT EXISTS public.cliente_conta_movimentos (
  id BIGSERIAL PRIMARY KEY,
  cliente_id UUID NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('consumo', 'pagamento', 'deposito', 'estorno', 'ajuste')),
  valor NUMERIC(10,2) NOT NULL,
  pedido_id BIGINT REFERENCES public.pedidos(id) ON DELETE SET NULL,
  fechamento_id UUID REFERENCES public.fechamentos(id) ON DELETE SET NULL,
  forma_pagamento TEXT,
  motivo TEXT,
  criado_por UUID REFERENCES auth.users(id),
  criado_por_nome TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Permite que a migration 34 recrie public.buscar_clientes_pdv(TEXT, INT) com 8 colunas
--    apenas se a versão instalada for a anterior (sem conta_habilitada).
DO $$
DECLARE
  v_result TEXT;
BEGIN
  SELECT pg_get_function_result(p.oid) INTO v_result
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'buscar_clientes_pdv'
    AND pg_get_function_identity_arguments(p.oid) = 'p_termo text, p_limite integer';

  IF v_result IS NOT NULL AND position('conta_habilitada' IN v_result) = 0 THEN
    DROP FUNCTION public.buscar_clientes_pdv(TEXT, INT);
  END IF;
END $$;
