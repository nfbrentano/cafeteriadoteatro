-- Rollback CAF-000149
CREATE OR REPLACE FUNCTION public.processar_cashback_pedido(p_pedido_id bigint, p_cliente_id uuid DEFAULT NULL::uuid, p_valor_elegivel numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status_pedido TEXT;
  v_status_pagamento TEXT;
  v_cliente_real UUID;
  v_valor_base NUMERIC(10,2) := 0;
  v_percentual NUMERIC(5,2);
  v_minimo NUMERIC(10,2);
  v_cashback NUMERIC(10,2);
  v_novo_saldo NUMERIC(10,2);
  v_ativo BOOLEAN;
  v_mov_id BIGINT;
BEGIN
  PERFORM public.exigir_cargo_ou_permissao('pdv.vender', 'barista', 'admin');

  IF p_pedido_id IS NULL THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'p_pedido_id é obrigatório.');
  END IF;

  -- 1. Verifica se cashback está ativo
  SELECT COALESCE((valor)::text::boolean, false)
  INTO v_ativo
  FROM public.configuracoes_sistema
  WHERE chave = 'cashback_ativo';

  IF NOT COALESCE(v_ativo, false) THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Cashback desativado no sistema.');
  END IF;

  -- 2. Verifica pedido existente e seus status
  SELECT status, status_pagamento, cliente_id
  INTO v_status_pedido, v_status_pagamento, v_cliente_real
  FROM public.pedidos
  WHERE id = p_pedido_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Pedido não encontrado.');
  END IF;

  IF v_status_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Pedido cancelado não pode receber cashback.');
  END IF;

  -- CA10 / RF06: Exige status_pagamento = 'pago'
  IF v_status_pagamento IS NULL OR v_status_pagamento != 'pago' THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Pedido ainda não pago.');
  END IF;

  IF v_cliente_real IS NULL THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Pedido sem cliente vinculado.');
  END IF;

  -- CA09 / RF06: O cliente é estritamente o do pedido. Se p_cliente_id foi fornecido e diverge, rejeita.
  IF p_cliente_id IS NOT NULL AND p_cliente_id <> v_cliente_real THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Cliente informado diverge do cliente do pedido.');
  END IF;

  p_cliente_id := v_cliente_real;

  -- 3. Cálculo da base a partir dos pagamentos registrados no banco
  -- 1º: Pagamentos em fechamento_pagamentos
  SELECT COALESCE(SUM(
    GREATEST(0, fp.valor - CASE WHEN fp.forma = 'dinheiro' THEN COALESCE(f.troco, 0) ELSE 0 END)
  ), 0.00)
  INTO v_valor_base
  FROM public.fechamento_pagamentos fp
  JOIN public.fechamentos f ON f.id = fp.fechamento_id
  JOIN public.fechamento_pedidos fped ON fped.fechamento_id = f.id
  WHERE fped.pedido_id = p_pedido_id
    AND LOWER(fp.forma) IN ('pix', 'dinheiro', 'cartao', 'cartao_credito', 'cartao_debito');

  -- 2º: Se não encontrou em fechamento_pagamentos (ex: pedido direto pago em balcão)
  IF v_valor_base <= 0 THEN
    SELECT COALESCE(
      CASE 
        WHEN LOWER(COALESCE(p.forma_pagamento, '')) IN ('pix', 'dinheiro', 'cartao', 'cartao_credito', 'cartao_debito')
        THEN p.total
        ELSE 0
      END,
      0.00
    )
    INTO v_valor_base
    FROM public.pedidos p
    WHERE p.id = p_pedido_id;
  END IF;

  -- RF06: Sem fallback por valor livre (p_valor_elegivel é ignorado)

  -- Obtém percentual e valor mínimo
  SELECT COALESCE((valor)::text::numeric, 5.0)
  INTO v_percentual
  FROM public.configuracoes_sistema
  WHERE chave = 'cashback_percentual';

  SELECT COALESCE((valor)::text::numeric, 10.0)
  INTO v_minimo
  FROM public.configuracoes_sistema
  WHERE chave = 'cashback_valor_minimo';

  IF v_valor_base < v_minimo THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Valor abaixo do mínimo para cashback.');
  END IF;

  v_cashback := ROUND((v_valor_base * v_percentual) / 100.0, 2);

  IF v_cashback <= 0 THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Valor de cashback nulo.');
  END IF;

  -- 4. Inserção atômica com ON CONFLICT DO NOTHING (RF06 / CA11)
  INSERT INTO public.cliente_conta_movimentos (
    cliente_id,
    pedido_id,
    tipo,
    valor,
    motivo,
    forma_pagamento,
    created_at
  ) VALUES (
    p_cliente_id,
    p_pedido_id,
    'deposito',
    v_cashback,
    format('Cashback automático (%s%%) — Pedido #%s', v_percentual, p_pedido_id),
    'cashback',
    now()
  )
  ON CONFLICT (pedido_id) WHERE tipo = 'deposito' AND forma_pagamento = 'cashback'
  DO NOTHING
  RETURNING id INTO v_mov_id;

  IF v_mov_id IS NULL THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Cashback já creditado para este pedido.');
  END IF;

  -- Atualiza saldo_conta em clientes
  UPDATE public.clientes
  SET saldo_conta = COALESCE(saldo_conta, 0) + v_cashback
  WHERE id = p_cliente_id;

  SELECT COALESCE(SUM(valor), 0.00)
  INTO v_novo_saldo
  FROM public.cliente_conta_movimentos
  WHERE cliente_id = p_cliente_id;

  RETURN jsonb_build_object(
    'creditado', true,
    'valor_cashback', v_cashback,
    'percentual', v_percentual,
    'novo_saldo', v_novo_saldo
  );
END;
$function$
;

DROP TRIGGER IF EXISTS trg_liberar_beneficio_cancelado ON public.pedidos;
DROP FUNCTION IF EXISTS public.fn_liberar_beneficio_cancelado();
DROP FUNCTION IF EXISTS public.painel_fidelidade(DATE);
DROP FUNCTION IF EXISTS public.aplicar_beneficio_aniversario(BIGINT);
DROP FUNCTION IF EXISTS public.consultar_fidelidade_cliente(UUID);
DROP FUNCTION IF EXISTS public.salvar_fidelidade_config(JSONB);
DROP FUNCTION IF EXISTS public.salvar_fidelidade_niveis(JSONB);
DROP FUNCTION IF EXISTS public.fn_nivel_cliente(UUID, BIGINT);
DROP FUNCTION IF EXISTS public.fn_gasto_fidelidade(UUID, BIGINT);
DROP TABLE IF EXISTS public.fidelidade_auditoria, public.fidelidade_beneficios, public.fidelidade_clientes, public.fidelidade_niveis;
ALTER TABLE public.cliente_conta_movimentos DROP COLUMN IF EXISTS nivel_fidelidade;
DELETE FROM public.cargo_permissoes WHERE permissao = 'admin.fidelidade';
DELETE FROM public.configuracoes_sistema WHERE chave LIKE 'fidelidade_%';
