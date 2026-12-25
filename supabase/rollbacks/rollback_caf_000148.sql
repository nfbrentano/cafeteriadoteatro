-- Rollback CAF-000148 (só antes de existirem vales vendidos ou resgatados)
CREATE OR REPLACE FUNCTION public.fechar_conta_mesa(p_mesa_codigo text, p_pagamentos jsonb, p_taxa_servico numeric DEFAULT 0, p_desconto_manual numeric DEFAULT 0, p_desconto_motivo text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text, p_cupom_codigo text DEFAULT NULL::text, p_campanha_id bigint DEFAULT NULL::bigint, p_autorizacao_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_fechamento_id UUID;
  v_existing_fechamento RECORD;
  v_pedido RECORD;
  v_count_pedidos INT := 0;
  v_subtotal NUMERIC(10,2) := 0;
  v_ja_pago_parcial NUMERIC(10,2) := 0;
  v_subtotal_restante NUMERIC(10,2) := 0;
  v_total_a_pagar NUMERIC(10,2) := 0;
  v_total_pago NUMERIC(10,2) := 0;
  v_troco NUMERIC(10,2) := 0;
  v_desconto_final NUMERIC(10,2) := 0;
  v_desconto_por UUID := NULL;
  v_pagamento RECORD;
  v_pedido_ids BIGINT[] := ARRAY[]::BIGINT[];
  v_primeiro_pedido_id BIGINT := NULL;
  v_cliente_id UUID := NULL;
  v_uid UUID := auth.uid();
  v_user_role TEXT;
  v_campanha RECORD;
  v_tem_permissao_desconto BOOLEAN := false;
  v_token RECORD;
  v_ja_debitado BOOLEAN := false;
  v_cashback_result JSONB := NULL;
  v_gorjeta_esp NUMERIC(10,2) := GREATEST(0, COALESCE(NULLIF(current_setting('caf.gorjeta_espontanea_tmp', true), '')::NUMERIC(10,2), 0));
BEGIN
  PERFORM set_config('caf.gorjeta_espontanea_tmp', '', true);

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    SELECT id, troco, total_conta INTO v_existing_fechamento
    FROM public.fechamentos
    WHERE idempotency_key = p_idempotency_key;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'fechamento_id', v_existing_fechamento.id,
        'troco', v_existing_fechamento.troco,
        'total', v_existing_fechamento.total_conta,
        'idempotent', true,
        'cashback', NULL
      );
    END IF;
  END IF;

  v_user_role := public.exigir_cargo_ou_permissao('pdv.fechar_conta', 'barista', 'admin');

  IF p_taxa_servico IS NOT NULL AND p_taxa_servico < 0 THEN
    RAISE EXCEPTION 'Taxa de serviço não pode ser negativa.';
  END IF;

  IF v_gorjeta_esp < 0 THEN
    RAISE EXCEPTION 'Gorjeta espontânea não pode ser negativa.';
  END IF;

  IF p_desconto_manual IS NOT NULL AND p_desconto_manual < 0 THEN
    RAISE EXCEPTION 'Desconto manual não pode ser negativo.';
  END IF;

  FOR v_pedido IN
    SELECT id, total, cliente_id
    FROM public.pedidos
    WHERE mesa_codigo = p_mesa_codigo
      AND status <> 'cancelado'
      AND (status_pagamento IS NULL OR status_pagamento != 'pago')
    FOR UPDATE
  LOOP
    v_count_pedidos := v_count_pedidos + 1;
    v_pedido_ids := array_append(v_pedido_ids, v_pedido.id);
    v_subtotal := v_subtotal + COALESCE(v_pedido.total, 0);
    IF v_primeiro_pedido_id IS NULL THEN
      v_primeiro_pedido_id := v_pedido.id;
    END IF;
    IF v_cliente_id IS NULL AND v_pedido.cliente_id IS NOT NULL THEN
      v_cliente_id := v_pedido.cliente_id;
    END IF;
  END LOOP;

  IF v_count_pedidos = 0 THEN
    RAISE EXCEPTION 'Mesa sem pedidos em aberto.';
  END IF;

  SELECT COALESCE(SUM(f.valor_abatido), 0) INTO v_ja_pago_parcial
  FROM public.fechamentos f
  WHERE f.parcial = true
    AND EXISTS (
      SELECT 1 FROM public.fechamento_pedidos fped
      WHERE fped.fechamento_id = f.id
        AND fped.pedido_id = ANY(v_pedido_ids)
    );

  v_subtotal_restante := GREATEST(0, v_subtotal - v_ja_pago_parcial);

  IF COALESCE(p_taxa_servico, 0) > (ROUND(v_subtotal_restante * 0.20, 2) + 0.001) THEN
    RAISE EXCEPTION 'Taxa de serviço não pode ultrapassar 20%% do subtotal restante.';
  END IF;

  IF v_gorjeta_esp > GREATEST(ROUND(v_subtotal_restante * 2, 2), 1000.00) THEN
    RAISE EXCEPTION 'Valor da gorjeta espontânea excede o limite de segurança.';
  END IF;

  IF p_campanha_id IS NOT NULL OR (p_cupom_codigo IS NOT NULL AND length(trim(p_cupom_codigo)) > 0) THEN
    SELECT id, nome, cupom_codigo, tipo_desconto, valor_desconto, valor_minimo_pedido, ativa
    INTO v_campanha
    FROM public.campanhas
    WHERE (p_campanha_id IS NOT NULL AND id = p_campanha_id)
       OR (p_campanha_id IS NULL AND UPPER(TRIM(cupom_codigo)) = UPPER(TRIM(p_cupom_codigo)))
    ORDER BY id DESC
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cupom inválido ou não encontrado.';
    END IF;

    IF NOT COALESCE(v_campanha.ativa, true) THEN
      RAISE EXCEPTION 'Cupom inativo ou fora da validade.';
    END IF;

    IF v_subtotal_restante < COALESCE(v_campanha.valor_minimo_pedido, 0) THEN
      RAISE EXCEPTION 'Subtotal da mesa (R$ %) é inferior ao pedido mínimo do cupom (R$ %).',
        v_subtotal_restante, v_campanha.valor_minimo_pedido;
    END IF;

    IF LOWER(COALESCE(v_campanha.tipo_desconto, 'percentual')) IN ('percentual', 'percent') THEN
      v_desconto_final := ROUND((v_subtotal_restante * COALESCE(v_campanha.valor_desconto, 0)) / 100.0, 2);
    ELSE
      v_desconto_final := COALESCE(v_campanha.valor_desconto, 0);
    END IF;

    IF v_desconto_final > v_subtotal_restante THEN
      v_desconto_final := v_subtotal_restante;
    END IF;

    p_campanha_id := v_campanha.id;
    p_cupom_codigo := v_campanha.cupom_codigo;
    v_desconto_por := NULL;

  ELSIF COALESCE(p_desconto_manual, 0) > 0 THEN
    IF p_desconto_motivo IS NULL OR length(trim(p_desconto_motivo)) = 0 THEN
      RAISE EXCEPTION 'Motivo do desconto é obrigatório.';
    END IF;

    IF p_desconto_manual > v_subtotal_restante THEN
      RAISE EXCEPTION 'O desconto (R$ %) não pode ser maior que o subtotal da mesa (R$ %).', p_desconto_manual, v_subtotal_restante;
    END IF;

    v_tem_permissao_desconto := public.tem_permissao('pdv.desconto', v_uid);

    IF NOT v_tem_permissao_desconto THEN
      IF p_autorizacao_id IS NULL THEN
        RAISE EXCEPTION 'Usuário sem permissão para aplicar desconto manual.';
      END IF;

      SELECT * INTO v_token
      FROM public.autorizacoes_pin_tokens
      WHERE id = p_autorizacao_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Autorização por PIN não encontrada ou inválida.';
      END IF;

      IF v_token.usado THEN
        RAISE EXCEPTION 'Autorização por PIN já utilizada.';
      END IF;

      IF v_token.expira_em < now() THEN
        RAISE EXCEPTION 'Autorização por PIN expirada.';
      END IF;

      IF v_token.permissao <> 'pdv.desconto' THEN
        RAISE EXCEPTION 'Autorização por PIN não confere permissão de desconto.';
      END IF;

      IF v_token.mesa_codigo IS NOT NULL AND v_token.mesa_codigo <> p_mesa_codigo THEN
        RAISE EXCEPTION 'Autorização por PIN é para outra mesa (% <> %).', v_token.mesa_codigo, p_mesa_codigo;
      END IF;

      IF v_token.valor_limite IS NOT NULL AND p_desconto_manual > (v_token.valor_limite + 0.001) THEN
        RAISE EXCEPTION 'Desconto solicitado (R$ %) excede o valor autorizado pelo supervisor (R$ %).', p_desconto_manual, v_token.valor_limite;
      END IF;

      UPDATE public.autorizacoes_pin_tokens
      SET usado = true, usado_em = now()
      WHERE id = p_autorizacao_id;

      v_desconto_por := v_token.autorizador_id;
    ELSE
      v_desconto_por := v_uid;
    END IF;

    v_desconto_final := p_desconto_manual;
  END IF;

  v_total_a_pagar := ROUND(v_subtotal_restante + COALESCE(p_taxa_servico, 0) + v_gorjeta_esp - v_desconto_final, 2);
  IF v_total_a_pagar < 0 THEN
    v_total_a_pagar := 0;
  END IF;

  IF p_pagamentos IS NULL OR jsonb_typeof(p_pagamentos) <> 'array' OR jsonb_array_length(p_pagamentos) = 0 THEN
    IF v_total_a_pagar > 0 THEN
      RAISE EXCEPTION 'Nenhuma forma de pagamento informada.';
    END IF;
  ELSE
    FOR v_pagamento IN
      SELECT (elem->>'valor')::NUMERIC AS valor, (elem->>'forma') AS forma
      FROM jsonb_array_elements(p_pagamentos) AS elem
    LOOP
      IF v_pagamento.valor IS NULL OR v_pagamento.valor <= 0 THEN
        RAISE EXCEPTION 'Valor de pagamento deve ser maior que zero.';
      END IF;

      IF v_pagamento.forma NOT IN ('pix', 'dinheiro', 'cartao_credito', 'cartao_debito', 'outros', 'conta_cliente') THEN
        RAISE EXCEPTION 'Forma de pagamento inválida: %. Formas aceitas: pix, dinheiro, cartao_credito, cartao_debito, outros, conta_cliente.', v_pagamento.forma;
      END IF;

      v_total_pago := v_total_pago + v_pagamento.valor;
    END LOOP;
  END IF;

  IF v_total_a_pagar > 0 AND ROUND(v_total_pago, 2) < (ROUND(v_total_a_pagar, 2) - 0.01) THEN
    RAISE EXCEPTION 'Total pago (R$ %) é inferior ao total a pagar (R$ %)', v_total_pago, v_total_a_pagar;
  END IF;

  v_troco := ROUND(GREATEST(v_total_pago - v_total_a_pagar, 0), 2);

  INSERT INTO public.fechamentos (
    mesa_codigo, total_conta, troco, criado_por,
    taxa_servico, gorjeta_espontanea, desconto_manual, desconto_motivo, desconto_por,
    idempotency_key, cupom_codigo, campanha_id, parcial, valor_abatido
  ) VALUES (
    p_mesa_codigo, v_total_a_pagar, v_troco, v_uid,
    COALESCE(p_taxa_servico, 0), v_gorjeta_esp, v_desconto_final, p_desconto_motivo, v_desconto_por,
    p_idempotency_key, p_cupom_codigo, p_campanha_id, false, v_subtotal_restante
  ) RETURNING id INTO v_fechamento_id;

  IF p_pagamentos IS NOT NULL AND jsonb_typeof(p_pagamentos) = 'array' THEN
    FOR v_pagamento IN
      SELECT (elem->>'valor')::NUMERIC(10,2) AS valor, (elem->>'forma') AS forma, (elem->>'cliente_id')::UUID AS pag_cliente_id
      FROM jsonb_array_elements(p_pagamentos) AS elem
    LOOP
      INSERT INTO public.fechamento_pagamentos (fechamento_id, forma, valor)
      VALUES (v_fechamento_id, v_pagamento.forma, v_pagamento.valor);

      IF v_pagamento.forma = 'conta_cliente' AND COALESCE(v_pagamento.valor, 0) > 0 THEN
        v_cliente_id := COALESCE(v_pagamento.pag_cliente_id, v_cliente_id);
        IF v_cliente_id IS NULL THEN
          RAISE EXCEPTION 'Mesa sem cliente vinculado para pagamento via Conta do Cliente.';
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.cliente_conta_movimentos m
          WHERE m.cliente_id = v_cliente_id
            AND m.fechamento_mesa_id = v_fechamento_id
            AND m.tipo = 'consumo'
        ) INTO v_ja_debitado;

        IF NOT v_ja_debitado THEN
          PERFORM public.lancar_movimento_conta(
            p_cliente_id := v_cliente_id,
            p_tipo := 'consumo',
            p_valor := ABS(v_pagamento.valor),
            p_pedido_id := v_primeiro_pedido_id,
            p_fechamento_id := NULL,
            p_forma_pagamento := 'conta_cliente',
            p_motivo := 'Fechamento Mesa ' || p_mesa_codigo,
            p_bypass_limite := false,
            p_fechamento_mesa_id := v_fechamento_id
          );
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- CAF-000144 (RF01 / CA01, CA10): registra taxa de serviço e gorjeta espontânea separadas
  IF COALESCE(p_taxa_servico, 0) > 0 THEN
    PERFORM public.fn_registrar_gorjeta_fechamento(
      v_fechamento_id,
      'fechamento_mesa',
      'taxa_servico',
      ROUND(p_taxa_servico * 100)::INT,
      v_primeiro_pedido_id,
      v_uid
    );
  END IF;

  IF v_gorjeta_esp > 0 THEN
    PERFORM public.fn_registrar_gorjeta_fechamento(
      v_fechamento_id,
      'fechamento_mesa',
      'espontanea',
      ROUND(v_gorjeta_esp * 100)::INT,
      v_primeiro_pedido_id,
      v_uid
    );
  END IF;

  FOR v_pedido IN
    SELECT id FROM public.pedidos
    WHERE mesa_codigo = p_mesa_codigo
      AND status <> 'cancelado'
      AND (status_pagamento IS NULL OR status_pagamento != 'pago')
  LOOP
    UPDATE public.pedidos
    SET
      status_pagamento = 'pago',
      pago_em = COALESCE(pago_em, now()),
      cupom_codigo = COALESCE(p_cupom_codigo, cupom_codigo),
      campanha_id = COALESCE(p_campanha_id, campanha_id),
      updated_at = now()
    WHERE id = v_pedido.id;

    INSERT INTO public.fechamento_pedidos (fechamento_id, pedido_id)
    VALUES (v_fechamento_id, v_pedido.id);
  END LOOP;

  UPDATE public.pedido_itens
  SET quantidade_paga = quantidade
  WHERE pedido_id = ANY(v_pedido_ids)
    AND quantidade_paga < quantidade;

  IF p_campanha_id IS NOT NULL AND v_primeiro_pedido_id IS NOT NULL THEN
    PERFORM public.registrar_uso_cupom(p_campanha_id, v_primeiro_pedido_id);
  END IF;

  IF v_cliente_id IS NOT NULL AND v_primeiro_pedido_id IS NOT NULL THEN
    BEGIN
      SELECT public.processar_cashback_pedido(
        p_pedido_id := v_primeiro_pedido_id,
        p_cliente_id := v_cliente_id
      ) INTO v_cashback_result;
    EXCEPTION WHEN OTHERS THEN
      v_cashback_result := jsonb_build_object('creditado', false, 'motivo', SQLERRM);
    END;
  END IF;

  RETURN jsonb_build_object(
    'fechamento_id', v_fechamento_id,
    'troco', v_troco,
    'total', v_total_a_pagar,
    'gorjeta_espontanea', v_gorjeta_esp,
    'idempotent', false,
    'cashback', v_cashback_result
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.registrar_pagamento_parcial_mesa(p_mesa_codigo text, p_pagamentos jsonb, p_itens jsonb DEFAULT '[]'::jsonb, p_valor_abatimento numeric DEFAULT 0, p_taxa_servico numeric DEFAULT 0, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_fechamento_id UUID;
  v_existing_fechamento RECORD;
  v_uid UUID := auth.uid();
  v_user_role TEXT;
  v_pedido RECORD;
  v_pedido_ids BIGINT[] := ARRAY[]::BIGINT[];
  v_subtotal_geral NUMERIC(10,2) := 0;
  v_ja_pago_parcial NUMERIC(10,2) := 0;
  v_saldo_restante NUMERIC(10,2) := 0;
  v_valor_esperado NUMERIC(10,2) := 0;
  v_total_a_pagar NUMERIC(10,2) := 0;
  v_total_pago NUMERIC(10,2) := 0;
  v_troco NUMERIC(10,2) := 0;
  v_pagamento RECORD;
  v_item_elem JSONB;
  v_item_id BIGINT;
  v_qtd_pagar NUMERIC(10,3);
  v_item RECORD;
  v_subtotal_item NUMERIC(10,2);
  v_primeiro_pedido_id BIGINT := NULL;
  v_cliente_id UUID := NULL;
  v_ja_debitado BOOLEAN := false;
  v_novo_saldo NUMERIC(10,2) := 0;
BEGIN
  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    SELECT id, troco, total_conta INTO v_existing_fechamento
    FROM public.fechamentos
    WHERE idempotency_key = p_idempotency_key;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'fechamento_id', v_existing_fechamento.id,
        'troco', v_existing_fechamento.troco,
        'total', v_existing_fechamento.total_conta,
        'idempotent', true
      );
    END IF;
  END IF;

  v_user_role := public.exigir_cargo_ou_permissao('pdv.fechar_conta', 'barista', 'admin');

  IF p_taxa_servico IS NOT NULL AND p_taxa_servico < 0 THEN
    RAISE EXCEPTION 'Taxa de serviço não pode ser negativa.';
  END IF;

  FOR v_pedido IN
    SELECT id, total, cliente_id
    FROM public.pedidos
    WHERE mesa_codigo = p_mesa_codigo
      AND status <> 'cancelado'
      AND (status_pagamento IS NULL OR status_pagamento != 'pago')
    FOR UPDATE
  LOOP
    v_pedido_ids := array_append(v_pedido_ids, v_pedido.id);
    v_subtotal_geral := v_subtotal_geral + COALESCE(v_pedido.total, 0);
    IF v_primeiro_pedido_id IS NULL THEN
      v_primeiro_pedido_id := v_pedido.id;
    END IF;
    IF v_cliente_id IS NULL AND v_pedido.cliente_id IS NOT NULL THEN
      v_cliente_id := v_pedido.cliente_id;
    END IF;
  END LOOP;

  IF array_length(v_pedido_ids, 1) IS NULL OR array_length(v_pedido_ids, 1) = 0 THEN
    RAISE EXCEPTION 'Mesa sem pedidos em aberto.';
  END IF;

  SELECT COALESCE(SUM(f.valor_abatido), 0) INTO v_ja_pago_parcial
  FROM public.fechamentos f
  WHERE f.parcial = true
    AND EXISTS (
      SELECT 1 FROM public.fechamento_pedidos fped
      WHERE fped.fechamento_id = f.id
        AND fped.pedido_id = ANY(v_pedido_ids)
    );

  v_saldo_restante := GREATEST(0, v_subtotal_geral - v_ja_pago_parcial);

  IF p_itens IS NOT NULL AND jsonb_typeof(p_itens) = 'array' AND jsonb_array_length(p_itens) > 0 THEN
    FOR v_item_elem IN SELECT * FROM jsonb_array_elements(p_itens)
    LOOP
      v_item_id := (v_item_elem->>'pedido_item_id')::BIGINT;
      v_qtd_pagar := COALESCE((v_item_elem->>'quantidade')::NUMERIC, 1);

      IF v_qtd_pagar <= 0 THEN
        RAISE EXCEPTION 'Quantidade de item a pagar deve ser maior que zero.';
      END IF;

      SELECT pi.id, pi.pedido_id, pi.quantidade, pi.quantidade_paga, pi.preco_unitario, pi.cancelado
      INTO v_item
      FROM public.pedido_itens pi
      WHERE pi.id = v_item_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Item de pedido #% não encontrado.', v_item_id;
      END IF;

      IF v_item.cancelado = true THEN
        RAISE EXCEPTION 'Item #% está cancelado e não pode ser pago.', v_item_id;
      END IF;

      IF NOT (v_item.pedido_id = ANY(v_pedido_ids)) THEN
        RAISE EXCEPTION 'Item #% não pertence aos pedidos ativos da mesa %.', v_item_id, p_mesa_codigo;
      END IF;

      IF (v_item.quantidade - v_item.quantidade_paga) < (v_qtd_pagar - 0.001) THEN
        RAISE EXCEPTION 'Quantidade solicitada (%) excede a quantidade restante (%) do item #%.',
          v_qtd_pagar, (v_item.quantidade - v_item.quantidade_paga), v_item_id;
      END IF;

      v_subtotal_item := ROUND(v_qtd_pagar * v_item.preco_unitario, 2);
      v_valor_esperado := v_valor_esperado + v_subtotal_item;
    END LOOP;
  ELSE
    IF p_valor_abatimento IS NULL OR p_valor_abatimento <= 0 THEN
      RAISE EXCEPTION 'Valor a pagar deve ser maior que zero.';
    END IF;
    v_valor_esperado := ROUND(p_valor_abatimento, 2);
  END IF;

  v_total_a_pagar := ROUND(v_valor_esperado + COALESCE(p_taxa_servico, 0), 2);

  IF v_total_a_pagar <= 0 THEN
    RAISE EXCEPTION 'Valor a pagar deve ser maior que zero.';
  END IF;

  IF v_valor_esperado > (v_saldo_restante + 0.01) THEN
    RAISE EXCEPTION 'Valor informado (R$ %) excede o saldo restante da mesa (R$ %).', v_valor_esperado, v_saldo_restante;
  END IF;

  IF p_pagamentos IS NULL OR jsonb_typeof(p_pagamentos) <> 'array' OR jsonb_array_length(p_pagamentos) = 0 THEN
    RAISE EXCEPTION 'Nenhuma forma de pagamento informada.';
  END IF;

  FOR v_pagamento IN
    SELECT (elem->>'valor')::NUMERIC AS valor, (elem->>'forma') AS forma
    FROM jsonb_array_elements(p_pagamentos) AS elem
  LOOP
    IF v_pagamento.valor IS NULL OR v_pagamento.valor <= 0 THEN
      RAISE EXCEPTION 'Valor de pagamento deve ser maior que zero.';
    END IF;

    IF v_pagamento.forma NOT IN ('pix', 'dinheiro', 'cartao_credito', 'cartao_debito', 'outros', 'conta_cliente') THEN
      RAISE EXCEPTION 'Forma de pagamento inválida: %. Formas aceitas: pix, dinheiro, cartao_credito, cartao_debito, outros, conta_cliente.', v_pagamento.forma;
    END IF;

    v_total_pago := v_total_pago + v_pagamento.valor;
  END LOOP;

  IF ROUND(v_total_pago, 2) < (ROUND(v_total_a_pagar, 2) - 0.01) THEN
    RAISE EXCEPTION 'Total pago (R$ %) é inferior ao total a pagar (R$ %)', v_total_pago, v_total_a_pagar;
  END IF;

  v_troco := ROUND(GREATEST(v_total_pago - v_total_a_pagar, 0), 2);

  INSERT INTO public.fechamentos (
    mesa_codigo, total_conta, troco, criado_por,
    taxa_servico, parcial, idempotency_key, valor_abatido
  ) VALUES (
    p_mesa_codigo, v_total_a_pagar, v_troco, v_uid,
    COALESCE(p_taxa_servico, 0), true, p_idempotency_key, v_valor_esperado
  ) RETURNING id INTO v_fechamento_id;

  FOR v_pagamento IN
    SELECT (elem->>'valor')::NUMERIC(10,2) AS valor, (elem->>'forma') AS forma, (elem->>'cliente_id')::UUID AS pag_cliente_id
    FROM jsonb_array_elements(p_pagamentos) AS elem
  LOOP
    INSERT INTO public.fechamento_pagamentos (fechamento_id, forma, valor)
    VALUES (v_fechamento_id, v_pagamento.forma, v_pagamento.valor);

    IF v_pagamento.forma = 'conta_cliente' AND COALESCE(v_pagamento.valor, 0) > 0 THEN
      v_cliente_id := COALESCE(v_pagamento.pag_cliente_id, v_cliente_id);
      IF v_cliente_id IS NULL THEN
        RAISE EXCEPTION 'Mesa sem cliente vinculado para pagamento via Conta do Cliente.';
      END IF;

      SELECT EXISTS (
        SELECT 1
        FROM public.cliente_conta_movimentos m
        WHERE m.cliente_id = v_cliente_id
          AND m.fechamento_mesa_id = v_fechamento_id
          AND m.tipo = 'consumo'
      ) INTO v_ja_debitado;

      IF NOT v_ja_debitado THEN
        PERFORM public.lancar_movimento_conta(
          p_cliente_id := v_cliente_id,
          p_tipo := 'consumo',
          p_valor := ABS(v_pagamento.valor),
          p_pedido_id := v_primeiro_pedido_id,
          p_fechamento_id := NULL,
          p_forma_pagamento := 'conta_cliente',
          p_motivo := 'Pagamento Parcial Mesa ' || p_mesa_codigo,
          p_bypass_limite := false,
          p_fechamento_mesa_id := v_fechamento_id
        );
      END IF;
    END IF;
  END LOOP;

  -- CAF-000144 (RF01 / CA02): registra a taxa de serviço no livro de gorjetas
  IF COALESCE(p_taxa_servico, 0) > 0 THEN
    PERFORM public.fn_registrar_gorjeta_fechamento(
      v_fechamento_id,
      'fechamento_parcial',
      'taxa_servico',
      ROUND(p_taxa_servico * 100)::INT,
      v_primeiro_pedido_id,
      v_uid
    );
  END IF;

  FOREACH v_item_id IN ARRAY v_pedido_ids
  LOOP
    INSERT INTO public.fechamento_pedidos (fechamento_id, pedido_id)
    VALUES (v_fechamento_id, v_item_id)
    ON CONFLICT DO NOTHING;
  END LOOP;

  IF p_itens IS NOT NULL AND jsonb_typeof(p_itens) = 'array' AND jsonb_array_length(p_itens) > 0 THEN
    FOR v_item_elem IN SELECT * FROM jsonb_array_elements(p_itens)
    LOOP
      v_item_id := (v_item_elem->>'pedido_item_id')::BIGINT;
      v_qtd_pagar := COALESCE((v_item_elem->>'quantidade')::NUMERIC, 1);

      SELECT preco_unitario INTO v_subtotal_item
      FROM public.pedido_itens WHERE id = v_item_id;

      UPDATE public.pedido_itens
      SET quantidade_paga = quantidade_paga + v_qtd_pagar
      WHERE id = v_item_id;

      INSERT INTO public.fechamento_itens (
        fechamento_id, pedido_item_id, quantidade, valor_unitario, subtotal
      ) VALUES (
        v_fechamento_id, v_item_id, v_qtd_pagar, v_subtotal_item, ROUND(v_qtd_pagar * v_subtotal_item, 2)
      );
    END LOOP;
  END IF;

  v_novo_saldo := GREATEST(0, v_saldo_restante - v_valor_esperado);

  RETURN jsonb_build_object(
    'fechamento_id', v_fechamento_id,
    'total_pago', v_total_a_pagar,
    'saldo_restante', v_novo_saldo,
    'troco', v_troco,
    'idempotent', false
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fn_registrar_gorjeta_fechamento(p_fechamento_id uuid, p_origem text, p_tipo text, p_valor_centavos integer, p_pedido_id bigint DEFAULT NULL::bigint, p_criado_por uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_formas TEXT[] := ARRAY[]::TEXT[];
  v_pesos NUMERIC[] := ARRAY[]::NUMERIC[];
  v_taxas NUMERIC[] := ARRAY[]::NUMERIC[];
  v_cotas INT[];
  v_rec RECORD;
  v_i INT;
  v_inseridos INT := 0;
  v_taxa_cents INT;
  v_data_op DATE;
BEGIN
  IF COALESCE(p_valor_centavos, 0) <= 0 OR p_fechamento_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT (COALESCE(f.created_at, now()) AT TIME ZONE 'America/Sao_Paulo')::date
  INTO v_data_op
  FROM public.fechamentos f
  WHERE f.id = p_fechamento_id;

  IF v_data_op IS NULL THEN
    v_data_op := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  END IF;

  FOR v_rec IN
    SELECT
      public.fn_normalizar_forma_gorjeta(fp.forma) AS forma_norm,
      SUM(fp.valor) AS valor_total,
      CASE
        WHEN SUM(fp.valor) > 0 THEN
          ROUND(SUM(fp.valor * COALESCE(fp.taxa_percentual, 0)) / SUM(fp.valor), 2)
        ELSE 0
      END AS taxa_pct
    FROM public.fechamento_pagamentos fp
    WHERE fp.fechamento_id = p_fechamento_id
      AND COALESCE(fp.valor, 0) > 0
    GROUP BY 1
    ORDER BY SUM(fp.valor) DESC, 1 ASC
  LOOP
    v_formas := array_append(v_formas, v_rec.forma_norm);
    v_pesos := array_append(v_pesos, v_rec.valor_total);
    v_taxas := array_append(v_taxas, COALESCE(v_rec.taxa_pct, 0));
  END LOOP;

  IF COALESCE(array_length(v_formas, 1), 0) = 0 THEN
    RETURN 0;
  END IF;

  v_cotas := public.fn_alocar_centavos(p_valor_centavos, v_pesos);

  FOR v_i IN 1..array_length(v_formas, 1) LOOP
    IF v_cotas[v_i] > 0 THEN
      v_taxa_cents := ROUND(v_cotas[v_i]::NUMERIC * v_taxas[v_i] / 100.0)::INT;
      INSERT INTO public.gorjeta_lancamentos (
        origem, tipo, fechamento_id, pedido_id, forma_pagamento,
        valor_centavos, taxa_cartao_percentual, taxa_cartao_centavos,
        data_operacional, idempotency_key, criado_por
      ) VALUES (
        p_origem, p_tipo, p_fechamento_id, p_pedido_id, v_formas[v_i],
        v_cotas[v_i], v_taxas[v_i], v_taxa_cents,
        v_data_op,
        'fech:' || p_fechamento_id::text || ':' || p_tipo || ':' || v_formas[v_i],
        p_criado_por
      )
      ON CONFLICT DO NOTHING;
      v_inseridos := v_inseridos + 1;
    END IF;
  END LOOP;

  RETURN v_inseridos;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fn_calcular_totais_caixa_interno(p_caixa_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_aberto_em TIMESTAMPTZ;
  v_fechado_em TIMESTAMPTZ;
  v_limite_fim TIMESTAMPTZ;
  v_fundo_troco NUMERIC(10,2) := 0;
  v_sangrias NUMERIC(10,2) := 0;
  v_suprimentos NUMERIC(10,2) := 0;
  v_vendas_dinheiro NUMERIC(10,2) := 0;
  v_gorjetas_dinheiro NUMERIC(10,2) := 0;
  v_total_gorjetas NUMERIC(10,2) := 0;
  v_dinheiro_esperado NUMERIC(10,2) := 0;
  v_total_bruto NUMERIC(10,2) := 0;
  v_total_taxas NUMERIC(10,2) := 0;
  v_total_liquido NUMERIC(10,2) := 0;
  v_total_depositos_clientes NUMERIC(10,2) := 0;
  v_itens JSONB := '[]'::jsonb;
  v_pagamentos_map JSONB := '{}'::jsonb;
  v_gorjetas_map JSONB := '{}'::jsonb;
BEGIN
  SELECT c.aberto_em, c.fechado_em, c.fundo_troco
  INTO v_aberto_em, v_fechado_em, v_fundo_troco
  FROM public.caixas c
  WHERE c.id = p_caixa_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caixa não encontrado';
  END IF;

  v_limite_fim := COALESCE(v_fechado_em, NOW());

  SELECT COALESCE(SUM(m.valor), 0) INTO v_sangrias
  FROM public.caixa_movimentos m
  WHERE m.caixa_id = p_caixa_id AND m.tipo = 'sangria';

  SELECT COALESCE(SUM(m.valor), 0) INTO v_suprimentos
  FROM public.caixa_movimentos m
  WHERE m.caixa_id = p_caixa_id AND m.tipo = 'suprimento';

  SELECT COALESCE(SUM(m.valor), 0) INTO v_total_depositos_clientes
  FROM public.cliente_conta_movimentos m
  WHERE m.created_at >= v_aberto_em AND m.created_at <= v_limite_fim
    AND m.tipo IN ('deposito', 'pagamento_fatura')
    AND m.valor > 0;

  WITH formas_base AS (
    SELECT unnest(ARRAY['dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'outros', 'conta_cliente']) AS forma
  ),
  gorjetas_fechamento AS (
    SELECT
      g.fechamento_id,
      g.forma_pagamento AS forma,
      SUM(g.valor_centavos) / 100.0 AS valor_gorjeta,
      SUM(g.taxa_cartao_centavos) / 100.0 AS taxa_gorjeta
    FROM public.gorjeta_lancamentos g
    JOIN public.fechamentos f ON f.id = g.fechamento_id
    WHERE NOT g.estornado
      AND f.created_at >= v_aberto_em AND f.created_at <= v_limite_fim
    GROUP BY g.fechamento_id, g.forma_pagamento
  ),
  gorjetas_fechamento_forma AS (
    SELECT
      forma,
      SUM(valor_gorjeta) AS valor_gorjeta,
      SUM(taxa_gorjeta) AS taxa_gorjeta
    FROM gorjetas_fechamento
    GROUP BY forma
  ),
  gorjetas_todas_forma AS (
    SELECT
      g.forma_pagamento AS forma,
      ROUND(SUM(g.valor_centavos) / 100.0, 2)::NUMERIC(10,2) AS total_gorjeta,
      ROUND(SUM(g.taxa_cartao_centavos) / 100.0, 2)::NUMERIC(10,2) AS total_gorjeta_taxa
    FROM public.gorjeta_lancamentos g
    LEFT JOIN public.fechamentos f ON f.id = g.fechamento_id
    WHERE NOT g.estornado
      AND (
        (g.fechamento_id IS NOT NULL AND f.created_at >= v_aberto_em AND f.created_at <= v_limite_fim)
        OR (g.fechamento_id IS NULL AND g.created_at >= v_aberto_em AND g.created_at <= v_limite_fim)
      )
    GROUP BY g.forma_pagamento
  ),
  vendas_fechamento AS (
    SELECT
      CASE
        WHEN fp.forma = 'credito' THEN 'cartao_credito'
        WHEN fp.forma = 'debito' THEN 'cartao_debito'
        ELSE COALESCE(fp.forma, 'outros')
      END AS forma,
      SUM(fp.valor) AS valor_bruto,
      SUM(COALESCE(fp.taxa_valor, 0)) AS valor_taxa
    FROM public.fechamento_pagamentos fp
    JOIN public.fechamentos f ON f.id = fp.fechamento_id
    WHERE f.created_at >= v_aberto_em AND f.created_at <= v_limite_fim
    GROUP BY 1
  ),
  trocos_fechamento AS (
    SELECT COALESCE(SUM(f.troco), 0) AS total_troco
    FROM public.fechamentos f
    WHERE f.created_at >= v_aberto_em AND f.created_at <= v_limite_fim
      AND f.troco > 0
      AND EXISTS (
        SELECT 1 FROM public.fechamento_pagamentos fp2
        WHERE fp2.fechamento_id = f.id AND fp2.forma = 'dinheiro'
      )
  ),
  vendas_balcao AS (
    SELECT
      CASE
        WHEN p.forma_pagamento = 'credito' THEN 'cartao_credito'
        WHEN p.forma_pagamento = 'debito' THEN 'cartao_debito'
        ELSE COALESCE(p.forma_pagamento, 'outros')
      END AS forma,
      SUM(p.total) AS valor_bruto,
      SUM(COALESCE(p.taxa_pagamento_valor, 0)) AS valor_taxa
    FROM public.pedidos p
    WHERE p.status != 'cancelado'
      AND p.status_pagamento = 'pago'
      AND COALESCE(p.pago_em, p.updated_at, p.created_at) >= v_aberto_em
      AND COALESCE(p.pago_em, p.updated_at, p.created_at) <= v_limite_fim
      AND NOT EXISTS (
        SELECT 1 FROM public.fechamento_pedidos fped
        WHERE fped.pedido_id = p.id
      )
    GROUP BY 1
  ),
  depositos_cliente AS (
    SELECT
      CASE
        WHEN m.forma_pagamento = 'credito' THEN 'cartao_credito'
        WHEN m.forma_pagamento = 'debito' THEN 'cartao_debito'
        ELSE COALESCE(m.forma_pagamento, 'dinheiro')
      END AS forma,
      SUM(m.valor) AS total_deposito
    FROM public.cliente_conta_movimentos m
    WHERE m.created_at >= v_aberto_em AND m.created_at <= v_limite_fim
      AND m.tipo IN ('deposito', 'pagamento_fatura')
      AND m.valor > 0
    GROUP BY 1
  ),
  consolidado AS (
    SELECT
      fb.forma,
      GREATEST(
        0,
        ROUND(
          COALESCE(vf.valor_bruto, 0)
          - COALESCE(gff.valor_gorjeta, 0)
          + COALESCE(vb.valor_bruto, 0)
          + COALESCE(dc.total_deposito, 0)
          - CASE WHEN fb.forma = 'dinheiro' THEN COALESCE((SELECT total_troco FROM trocos_fechamento), 0) ELSE 0 END,
          2
        )
      )::NUMERIC(10,2) AS total_vendas,
      GREATEST(
        0,
        ROUND(
          COALESCE(vf.valor_taxa, 0)
          - COALESCE(gff.taxa_gorjeta, 0)
          + COALESCE(vb.valor_taxa, 0),
          2
        )
      )::NUMERIC(10,2) AS total_taxa,
      ROUND(COALESCE(dc.total_deposito, 0), 2)::NUMERIC(10,2) AS total_deposito,
      ROUND(COALESCE(gtf.total_gorjeta, 0), 2)::NUMERIC(10,2) AS total_gorjeta,
      ROUND(COALESCE(gtf.total_gorjeta_taxa, 0), 2)::NUMERIC(10,2) AS total_gorjeta_taxa
    FROM formas_base fb
    LEFT JOIN vendas_fechamento vf ON vf.forma = fb.forma
    LEFT JOIN gorjetas_fechamento_forma gff ON gff.forma = fb.forma
    LEFT JOIN gorjetas_todas_forma gtf ON gtf.forma = fb.forma
    LEFT JOIN vendas_balcao vb ON vb.forma = fb.forma
    LEFT JOIN depositos_cliente dc ON dc.forma = fb.forma
  )
  SELECT
    COALESCE((SELECT c.total_vendas FROM consolidado c WHERE c.forma = 'dinheiro'), 0),
    COALESCE((SELECT c.total_gorjeta FROM consolidado c WHERE c.forma = 'dinheiro'), 0),
    COALESCE(SUM(CASE WHEN c.forma != 'conta_cliente' THEN c.total_gorjeta ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN c.forma != 'conta_cliente' THEN c.total_vendas ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN c.forma != 'conta_cliente' THEN c.total_taxa ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN c.forma != 'conta_cliente' THEN GREATEST(0, c.total_vendas - c.total_taxa) ELSE 0 END), 0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'forma', c.forma,
          'metodo', c.forma,
          'total_vendas', c.total_vendas,
          'total', c.total_vendas,
          'total_taxa', c.total_taxa,
          'total_taxas', c.total_taxa,
          'total_depositos', c.total_deposito,
          'total_gorjetas', c.total_gorjeta,
          'total_gorjetas_taxa_cartao', c.total_gorjeta_taxa,
          'total_liquido', GREATEST(0, ROUND(c.total_vendas - c.total_taxa, 2)),
          'valor_esperado', CASE
            WHEN c.forma = 'dinheiro' THEN ROUND(v_fundo_troco + v_suprimentos - v_sangrias + c.total_vendas + c.total_gorjeta, 2)
            ELSE ROUND(c.total_vendas + c.total_gorjeta, 2)
          END
        )
        ORDER BY array_position(ARRAY['dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'outros', 'conta_cliente'], c.forma)
      ),
      '[]'::jsonb
    ),
    COALESCE(jsonb_object_agg(c.forma, c.total_vendas), '{}'::jsonb),
    COALESCE(jsonb_object_agg(c.forma, c.total_gorjeta), '{}'::jsonb)
  INTO v_vendas_dinheiro, v_gorjetas_dinheiro, v_total_gorjetas, v_total_bruto, v_total_taxas, v_total_liquido, v_itens, v_pagamentos_map, v_gorjetas_map
  FROM consolidado c;

  v_dinheiro_esperado := ROUND(v_fundo_troco + v_suprimentos - v_sangrias + v_vendas_dinheiro + v_gorjetas_dinheiro, 2);

  RETURN jsonb_build_object(
    'caixa_id', p_caixa_id,
    'aberto_em', v_aberto_em,
    'fechado_em', v_fechado_em,
    'fundo_troco', v_fundo_troco,
    'sangrias', v_sangrias,
    'suprimentos', v_suprimentos,
    'total_depositos_clientes', v_total_depositos_clientes,
    'vendas_dinheiro', v_vendas_dinheiro,
    'gorjetas_dinheiro', v_gorjetas_dinheiro,
    'total_gorjetas', v_total_gorjetas,
    'dinheiro_esperado', v_dinheiro_esperado,
    'total_bruto', v_total_bruto,
    'total_taxas', v_total_taxas,
    'total_liquido', v_total_liquido,
    'itens', v_itens,
    'pagamentos', v_pagamentos_map,
    'gorjetas', v_gorjetas_map
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.obter_dados_fiscais_fechamento(p_fechamento_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_fechamento RECORD;
  v_item RECORD;
  v_pag RECORD;
  v_itens_json JSONB := '[]'::jsonb;
  v_pags_json JSONB := '[]'::jsonb;
  v_incompleto BOOLEAN := false;
  v_prods_incompletos TEXT[] := ARRAY[]::TEXT[];
  v_ncm TEXT;
  v_cfop TEXT;
  v_csosn TEXT;
  v_origem TEXT;
  v_unidade TEXT;
  v_tem_itens_parciais BOOLEAN := false;
  v_codigo_sefaz TEXT;
BEGIN
  SELECT * INTO v_fechamento
  FROM public.fechamentos
  WHERE id = p_fechamento_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fechamento % não encontrado.', p_fechamento_id;
  END IF;

  -- 1. Verifica se é fechamento parcial com itens específicos gravados
  SELECT EXISTS (
    SELECT 1 FROM public.fechamento_itens WHERE fechamento_id = p_fechamento_id
  ) INTO v_tem_itens_parciais;

  IF v_tem_itens_parciais THEN
    FOR v_item IN
      SELECT 
        fi.id AS fechamento_item_id,
        pi.id AS pedido_item_id,
        pi.produto_id,
        COALESCE(pi.nome_produto, p.nome) AS nome,
        fi.quantidade,
        fi.valor_unitario,
        fi.subtotal,
        p.ncm AS prod_ncm,
        p.cfop AS prod_cfop,
        p.csosn AS prod_csosn,
        p.origem AS prod_origem,
        p.unidade_tributavel AS prod_unidade,
        c.ncm_padrao AS cat_ncm,
        c.cfop_padrao AS cat_cfop,
        c.csosn_padrao AS cat_csosn
      FROM public.fechamento_itens fi
      JOIN public.pedido_itens pi ON pi.id = fi.pedido_item_id
      LEFT JOIN public.produtos p ON p.id = pi.produto_id
      LEFT JOIN public.categorias c ON c.id = p.categoria_id
      WHERE fi.fechamento_id = p_fechamento_id
    LOOP
      v_ncm := COALESCE(NULLIF(TRIM(v_item.prod_ncm), ''), NULLIF(TRIM(v_item.cat_ncm), ''), '');
      v_cfop := COALESCE(NULLIF(TRIM(v_item.prod_cfop), ''), NULLIF(TRIM(v_item.cat_cfop), ''), '');
      v_csosn := COALESCE(NULLIF(TRIM(v_item.prod_csosn), ''), NULLIF(TRIM(v_item.cat_csosn), ''), '102');
      v_origem := COALESCE(NULLIF(TRIM(v_item.prod_origem), ''), '0');
      v_unidade := COALESCE(NULLIF(TRIM(v_item.prod_unidade), ''), 'UN');

      IF v_ncm = '' OR LENGTH(regexp_replace(v_ncm, '[^0-9]', '', 'g')) != 8 OR v_cfop = '' THEN
        v_incompleto := true;
        v_prods_incompletos := array_append(v_prods_incompletos, v_item.nome);
      END IF;

      v_itens_json := v_itens_json || jsonb_build_object(
        'produto_id', v_item.produto_id,
        'pedido_item_id', v_item.pedido_item_id,
        'nome', v_item.nome,
        'quantidade', v_item.quantidade,
        'valor_unitario', v_item.valor_unitario,
        'valor_total', v_item.subtotal,
        'ncm', v_ncm,
        'cfop', v_cfop,
        'csosn', v_csosn,
        'origem', v_origem,
        'unidade', v_unidade,
        'incompleto', (v_ncm = '' OR v_cfop = '')
      );
    END LOOP;
  ELSE
    -- Fechamento total da mesa: recupera itens de todos os pedidos vinculados
    FOR v_item IN
      SELECT 
        pi.id AS pedido_item_id,
        pi.produto_id,
        COALESCE(pi.nome_produto, p.nome) AS nome,
        pi.quantidade,
        pi.preco_unitario AS valor_unitario,
        (pi.quantidade * pi.preco_unitario - COALESCE(pi.desconto, 0)) AS subtotal,
        p.ncm AS prod_ncm,
        p.cfop AS prod_cfop,
        p.csosn AS prod_csosn,
        p.origem AS prod_origem,
        p.unidade_tributavel AS prod_unidade,
        c.ncm_padrao AS cat_ncm,
        c.cfop_padrao AS cat_cfop,
        c.csosn_padrao AS cat_csosn
      FROM public.fechamento_pedidos fp
      JOIN public.pedido_itens pi ON pi.pedido_id = fp.pedido_id
      LEFT JOIN public.produtos p ON p.id = pi.produto_id
      LEFT JOIN public.categorias c ON c.id = p.categoria_id
      WHERE fp.fechamento_id = p_fechamento_id
        AND COALESCE(pi.cancelado, false) = false
    LOOP
      v_ncm := COALESCE(NULLIF(TRIM(v_item.prod_ncm), ''), NULLIF(TRIM(v_item.cat_ncm), ''), '');
      v_cfop := COALESCE(NULLIF(TRIM(v_item.prod_cfop), ''), NULLIF(TRIM(v_item.cat_cfop), ''), '');
      v_csosn := COALESCE(NULLIF(TRIM(v_item.prod_csosn), ''), NULLIF(TRIM(v_item.cat_csosn), ''), '102');
      v_origem := COALESCE(NULLIF(TRIM(v_item.prod_origem), ''), '0');
      v_unidade := COALESCE(NULLIF(TRIM(v_item.prod_unidade), ''), 'UN');

      IF v_ncm = '' OR LENGTH(regexp_replace(v_ncm, '[^0-9]', '', 'g')) != 8 OR v_cfop = '' THEN
        v_incompleto := true;
        v_prods_incompletos := array_append(v_prods_incompletos, v_item.nome);
      END IF;

      v_itens_json := v_itens_json || jsonb_build_object(
        'produto_id', v_item.produto_id,
        'pedido_item_id', v_item.pedido_item_id,
        'nome', v_item.nome,
        'quantidade', v_item.quantidade,
        'valor_unitario', v_item.valor_unitario,
        'valor_total', v_item.subtotal,
        'ncm', v_ncm,
        'cfop', v_cfop,
        'csosn', v_csosn,
        'origem', v_origem,
        'unidade', v_unidade,
        'incompleto', (v_ncm = '' OR v_cfop = '')
      );
    END LOOP;
  END IF;

  -- 2. Formas de pagamento realizadas no fechamento
  FOR v_pag IN
    SELECT forma, valor
    FROM public.fechamento_pagamentos
    WHERE fechamento_id = p_fechamento_id
  LOOP
    v_codigo_sefaz := CASE LOWER(v_pag.forma)
      WHEN 'dinheiro' THEN '01'
      WHEN 'cartao_credito' THEN '03'
      WHEN 'credito' THEN '03'
      WHEN 'cartao_debito' THEN '04'
      WHEN 'debito' THEN '04'
      WHEN 'conta_cliente' THEN '05'
      WHEN 'fiado' THEN '05'
      WHEN 'pix' THEN '17'
      ELSE '99'
    END;

    v_pags_json := v_pags_json || jsonb_build_object(
      'forma', v_pag.forma,
      'valor', v_pag.valor,
      'codigo_sefaz', v_codigo_sefaz
    );
  END LOOP;

  RETURN jsonb_build_object(
    'fechamento_id', v_fechamento.id,
    'mesa_codigo', v_fechamento.mesa_codigo,
    'total_conta', v_fechamento.total_conta,
    'desconto_manual', COALESCE(v_fechamento.desconto_manual, 0),
    'taxa_servico', COALESCE(v_fechamento.taxa_servico, 0),
    'troco', COALESCE(v_fechamento.troco, 0),
    'parcial', COALESCE(v_fechamento.parcial, false),
    'itens', v_itens_json,
    'formas_pagamento', v_pags_json,
    'incompleto', v_incompleto,
    'produtos_incompletos', to_jsonb(v_prods_incompletos)
  );
END;
$function$
;

DROP TRIGGER IF EXISTS trg_estorno_vale_cancelado ON public.pedidos;
DROP FUNCTION IF EXISTS public.fn_estorno_vale_pedido_cancelado();
DROP FUNCTION IF EXISTS public.painel_vales();
DROP FUNCTION IF EXISTS public.cancelar_vale_presente(BIGINT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.consultar_vale(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.consultar_vale_pdv(TEXT);
DROP FUNCTION IF EXISTS public.fn_debitar_vale(TEXT, NUMERIC, UUID, BIGINT);
DROP FUNCTION IF EXISTS public.vender_vale_presente(NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.fn_normalizar_codigo_vale(TEXT);
DROP TABLE IF EXISTS public.vale_presente_consultas, public.vale_presente_movimentos, public.vales_presente;
ALTER TABLE public.fechamento_pagamentos DROP CONSTRAINT IF EXISTS chk_fechamento_pagamentos_forma_valida;
ALTER TABLE public.fechamento_pagamentos ADD CONSTRAINT chk_fechamento_pagamentos_forma_valida
  CHECK (forma IN ('pix', 'dinheiro', 'cartao_credito', 'cartao_debito', 'outros', 'conta_cliente')) NOT VALID;
DELETE FROM public.cargo_permissoes WHERE permissao = 'admin.vales';
DELETE FROM public.configuracoes_sistema WHERE chave LIKE 'vale_presente_%';
