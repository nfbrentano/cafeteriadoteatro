BEGIN;

-- ==============================================================================
-- Rollback CAF-000136: Remove rastreio movimento x lote, RPC de reconciliação,
--   helper de combo e restaura funções anteriores de estoque.
-- ==============================================================================

REVOKE EXECUTE ON FUNCTION public.reconciliar_estoque_e_lotes(BOOLEAN) FROM authenticated, service_role;
DROP FUNCTION IF EXISTS public.reconciliar_estoque_e_lotes(BOOLEAN);

DROP TABLE IF EXISTS public.estoque_movimento_lotes;
DROP INDEX IF EXISTS public.idx_estoque_movimentos_origem;
ALTER TABLE public.estoque_movimentos DROP COLUMN IF EXISTS movimento_origem_id;

DROP FUNCTION IF EXISTS public.fn_inserir_combo_escolhas(BIGINT, JSONB);

-- Restaura fn_estoque_recalcular_saldo (CAF-000130)
CREATE OR REPLACE FUNCTION public.fn_estoque_recalcular_saldo()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_item_id BIGINT;
  v_novo_saldo NUMERIC(12,3);
  v_custo_medio_atual NUMERIC(10,4);
  v_saldo_anterior NUMERIC(12,3);
BEGIN
  v_item_id := COALESCE(NEW.item_id, OLD.item_id);

  SELECT quantidade, custo_medio INTO v_saldo_anterior, v_custo_medio_atual
  FROM public.estoque_itens
  WHERE id = v_item_id;

  SELECT COALESCE(SUM(
    CASE
      WHEN tipo IN ('entrada', 'estorno') THEN quantidade
      WHEN tipo IN ('saida_venda', 'perda') THEN -quantidade
      WHEN tipo = 'ajuste' THEN quantidade
      ELSE 0
    END
  ), 0)
  INTO v_novo_saldo
  FROM public.estoque_movimentos
  WHERE item_id = v_item_id;

  IF TG_OP = 'INSERT' AND NEW.tipo = 'entrada' AND NEW.custo_unitario IS NOT NULL AND NEW.custo_unitario > 0 THEN
    IF v_saldo_anterior IS NOT NULL AND v_saldo_anterior > 0 AND v_custo_medio_atual > 0 THEN
      v_custo_medio_atual := ((v_saldo_anterior * v_custo_medio_atual) + (NEW.quantidade * NEW.custo_unitario)) / (v_saldo_anterior + NEW.quantidade);
    ELSE
      v_custo_medio_atual := NEW.custo_unitario;
    END IF;
  END IF;

  UPDATE public.estoque_itens
  SET quantidade = v_novo_saldo,
      custo_medio = COALESCE(v_custo_medio_atual, custo_medio),
      updated_at = now()
  WHERE id = v_item_id;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- Restaura fn_estoque_abater_lotes_peps (CAF-000130)
CREATE OR REPLACE FUNCTION public.fn_estoque_abater_lotes_peps()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_qtd_a_abater NUMERIC(12,3);
  v_lote RECORD;
  v_delta NUMERIC(12,3);
BEGIN
  IF NEW.tipo IN ('saida_venda', 'perda') OR (NEW.tipo = 'ajuste' AND NEW.quantidade < 0) THEN
    IF NEW.lote_id IS NOT NULL THEN
      RETURN NEW;
    END IF;

    v_qtd_a_abater := ABS(NEW.quantidade);

    FOR v_lote IN
      SELECT id, quantidade_restante
      FROM public.estoque_lotes
      WHERE item_id = NEW.item_id
        AND quantidade_restante > 0
        AND ativo = true
      ORDER BY data_validade ASC NULLS LAST, created_at ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_qtd_a_abater <= 0;
      v_delta := LEAST(v_lote.quantidade_restante, v_qtd_a_abater);
      UPDATE public.estoque_lotes
      SET quantidade_restante = quantidade_restante - v_delta,
          ativo = (quantidade_restante - v_delta > 0),
          updated_at = now()
      WHERE id = v_lote.id;
      v_qtd_a_abater := v_qtd_a_abater - v_delta;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

-- Restaura fn_estoque_criar_lote_entrada (CAF-000130)
CREATE OR REPLACE FUNCTION public.fn_estoque_criar_lote_entrada()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_novo_lote_id BIGINT;
BEGIN
  IF NEW.tipo = 'entrada' AND NEW.quantidade > 0 THEN
    IF NEW.validade IS NOT NULL OR NEW.lote_codigo IS NOT NULL THEN
      INSERT INTO public.estoque_lotes (
        item_id, lote_codigo, data_validade, quantidade_inicial, quantidade_restante,
        custo_unitario, movimento_entrada_id, ativo, created_at, updated_at
      ) VALUES (
        NEW.item_id, NEW.lote_codigo, NEW.validade, NEW.quantidade, NEW.quantidade,
        NEW.custo_unitario, NEW.id, true, COALESCE(NEW.created_at, now()), now()
      ) RETURNING id INTO v_novo_lote_id;

      IF NEW.lote_id IS NULL THEN
        UPDATE public.estoque_movimentos
        SET lote_id = v_novo_lote_id
        WHERE id = NEW.id;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- Restaura fn_estorno_estoque_pedido_item (CAF-000130)
CREATE OR REPLACE FUNCTION public.fn_estorno_estoque_pedido_item()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_mov_rec RECORD;
BEGIN
  IF NEW.cancelado = true AND (OLD.cancelado = false OR OLD.cancelado IS NULL) THEN
    FOR v_mov_rec IN
      SELECT item_id, quantidade
      FROM public.estoque_movimentos
      WHERE pedido_item_id = NEW.id AND tipo = 'saida_venda'
    LOOP
      INSERT INTO public.estoque_movimentos (
        item_id, tipo, quantidade, pedido_item_id, motivo, criado_por, created_at
      ) VALUES (
        v_mov_rec.item_id,
        'estorno',
        v_mov_rec.quantidade,
        NEW.id,
        COALESCE(NEW.motivo_cancelamento, 'Item cancelado'),
        auth.uid(),
        now()
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.fn_estoque_recalcular_saldo() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.fn_estoque_abater_lotes_peps() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.fn_estoque_criar_lote_entrada() FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.fn_estorno_estoque_pedido_item() FROM anon, authenticated, PUBLIC;

DELETE FROM public.app_migrations WHERE versao = '136';

COMMIT;
