-- ==============================================================================
-- CAF-000134: KDS e impressão — confirmação de impressão, retomada e updated_at
-- ==============================================================================

-- 1. Coluna de confirmação na tabela pedido_impressoes (RF02)
ALTER TABLE public.pedido_impressoes
  ADD COLUMN IF NOT EXISTS confirmado_em TIMESTAMPTZ DEFAULT NULL;

-- Backfill idempotente: registros legados anteriores à CAF-000134 já foram impressos
UPDATE public.pedido_impressoes
SET confirmado_em = impresso_em
WHERE confirmado_em IS NULL;

CREATE INDEX IF NOT EXISTS idx_pedido_impressoes_confirmado_em
  ON public.pedido_impressoes (pedido_id, estacao, tipo, confirmado_em);

-- 2. Atualiza travar_impressao_pedido para operar como reserva com retomada > 2 min (RF02 / CA03 / CA04)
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
  -- 1. Exige autenticação
  IF auth.role() IS NULL OR auth.role() <> 'authenticated' THEN
    RAISE EXCEPTION 'Acesso não autorizado para controle de impressão.';
  END IF;

  -- 2. Permissão operacional null-safe (cozinha, barista, garcom, gerente, admin)
  v_role := public.get_user_role();
  IF (v_role IS NULL OR v_role NOT IN ('cozinha', 'barista', 'garcom', 'gerente', 'admin'))
     AND NOT COALESCE(public.tem_permissao('pdv.vender'), FALSE)
     AND NOT COALESCE(public.tem_permissao('kds'), FALSE) THEN
    RAISE EXCEPTION 'Usuário sem permissão operacional para travar impressão.';
  END IF;

  -- Reimpressões manuais ('reimpressao' ou 'reimpressao_etiqueta') não sofrem bloqueio de duplicidade,
  -- mas iniciam como reserva (confirmado_em = NULL) até a fila confirmar a emissão.
  IF p_tipo IN ('reimpressao', 'reimpressao_etiqueta') THEN
    INSERT INTO public.pedido_impressoes (pedido_id, estacao, tipo, dispositivo, impresso_em, confirmado_em)
    VALUES (p_pedido_id, p_estacao, p_tipo, p_dispositivo, timezone('utc'::text, now()), NULL);
    RETURN TRUE;
  END IF;

  -- Reserva atômica para impressão automática:
  -- Se já existir reserva sem confirmação há mais de 2 minutos, permite retomada.
  INSERT INTO public.pedido_impressoes (pedido_id, estacao, tipo, dispositivo, impresso_em, confirmado_em)
  VALUES (p_pedido_id, p_estacao, p_tipo, p_dispositivo, timezone('utc'::text, now()), NULL)
  ON CONFLICT (pedido_id, estacao, tipo) WHERE tipo IN ('comanda', 'adicional', 'etiqueta')
  DO UPDATE SET
    dispositivo = EXCLUDED.dispositivo,
    impresso_em = timezone('utc'::text, now()),
    confirmado_em = NULL
  WHERE public.pedido_impressoes.confirmado_em IS NULL
    AND public.pedido_impressoes.impresso_em <= timezone('utc'::text, now()) - INTERVAL '2 minutes'
  RETURNING id INTO v_inserted_id;

  RETURN v_inserted_id IS NOT NULL;
END;
$$;

-- 3. Nova RPC para confirmar efetivamente que o trabalho de impressão concluiu (RF02 / CA03 / CA04)
CREATE OR REPLACE FUNCTION public.confirmar_impressao_pedido(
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
  v_updated_id BIGINT;
  v_target_id BIGINT;
  v_role TEXT;
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
BEGIN
  -- 1. Exige autenticação
  IF auth.role() IS NULL OR auth.role() <> 'authenticated' THEN
    RAISE EXCEPTION 'Acesso não autorizado para confirmar impressão.';
  END IF;

  -- 2. Permissão operacional null-safe
  v_role := public.get_user_role();
  IF (v_role IS NULL OR v_role NOT IN ('cozinha', 'barista', 'garcom', 'gerente', 'admin'))
     AND NOT COALESCE(public.tem_permissao('pdv.vender'), FALSE)
     AND NOT COALESCE(public.tem_permissao('kds'), FALSE) THEN
    RAISE EXCEPTION 'Usuário sem permissão operacional para confirmar impressão.';
  END IF;

  IF p_tipo IN ('reimpressao', 'reimpressao_etiqueta') THEN
    SELECT id INTO v_target_id
    FROM public.pedido_impressoes
    WHERE pedido_id = p_pedido_id
      AND estacao = p_estacao
      AND tipo = p_tipo
      AND confirmado_em IS NULL
    ORDER BY id DESC
    LIMIT 1;

    IF v_target_id IS NOT NULL THEN
      UPDATE public.pedido_impressoes
      SET confirmado_em = v_now,
          dispositivo = COALESCE(p_dispositivo, dispositivo)
      WHERE id = v_target_id;
    ELSE
      INSERT INTO public.pedido_impressoes (pedido_id, estacao, tipo, dispositivo, impresso_em, confirmado_em)
      VALUES (p_pedido_id, p_estacao, p_tipo, p_dispositivo, v_now, v_now);
    END IF;

    -- Reimpressão confirmada de comanda também confirma a reserva pendente da comanda automática
    IF p_tipo = 'reimpressao' THEN
      UPDATE public.pedido_impressoes
      SET confirmado_em = v_now,
          dispositivo = COALESCE(p_dispositivo, dispositivo)
      WHERE pedido_id = p_pedido_id
        AND tipo = 'comanda'
        AND confirmado_em IS NULL
        AND (p_estacao = 'todas' OR estacao = p_estacao);
    END IF;

    RETURN TRUE;
  END IF;

  UPDATE public.pedido_impressoes
  SET confirmado_em = v_now,
      dispositivo = COALESCE(p_dispositivo, dispositivo)
  WHERE pedido_id = p_pedido_id
    AND estacao = p_estacao
    AND tipo = p_tipo
  RETURNING id INTO v_updated_id;

  RETURN v_updated_id IS NOT NULL;
END;
$$;

-- 4. Permissões de pedido_impressoes e RPCs
REVOKE INSERT, UPDATE, DELETE ON public.pedido_impressoes FROM anon, authenticated, public;
GRANT SELECT ON public.pedido_impressoes TO authenticated;

REVOKE EXECUTE ON FUNCTION public.travar_impressao_pedido(BIGINT, TEXT, TEXT, TEXT) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.travar_impressao_pedido(BIGINT, TEXT, TEXT, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.confirmar_impressao_pedido(BIGINT, TEXT, TEXT, TEXT) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.confirmar_impressao_pedido(BIGINT, TEXT, TEXT, TEXT) TO authenticated;

-- 5. Garantir updated_at atualizado em public.pedidos para ressincronização incremental (RF05 / RF06)
CREATE OR REPLACE FUNCTION public.fn_pedidos_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pedidos_touch_updated_at ON public.pedidos;
CREATE TRIGGER trg_pedidos_touch_updated_at
  BEFORE UPDATE ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_pedidos_touch_updated_at();

CREATE INDEX IF NOT EXISTS idx_pedidos_updated_at ON public.pedidos (updated_at DESC);

-- 6. Registra a migração 134 em public.app_migrations
INSERT INTO public.app_migrations (versao, arquivo)
VALUES ('134', 'migration_caf_000134_kds_impressao_confirmacao.sql')
ON CONFLICT (versao) DO UPDATE SET arquivo = EXCLUDED.arquivo;
