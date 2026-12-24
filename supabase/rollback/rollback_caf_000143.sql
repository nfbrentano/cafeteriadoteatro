-- Rollback CAF-000143. Apaga o cadastro de opções e o histórico pedido_item_opcoes.
BEGIN;

-- criar_pedido: CAF-000171
CREATE OR REPLACE FUNCTION public.criar_pedido(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_role TEXT;
  v_pedido_id BIGINT;
  v_total NUMERIC(10,2) := 0;
  v_item JSONB;
  v_adicional TEXT;
  v_sabor JSONB;
  v_combo_res JSONB := NULL;
  v_produto_record RECORD;
  v_adicional_record RECORD;
  v_sabor_record RECORD;
  v_origem_record RECORD;
  v_preco_base NUMERIC(10,2);
  v_preco_unitario NUMERIC(10,2);
  v_pedido_item_id BIGINT;
  v_mesa_codigo TEXT;
  v_obs_geral TEXT;
  v_forma_pagamento TEXT;
  v_status_pagamento TEXT;
  v_cliente_nome TEXT;
  v_cliente_id UUID := NULL;
  v_para_viagem BOOLEAN;
  v_client_id UUID;
  v_prioridade SMALLINT;
  v_prioridade_motivo TEXT;
  v_is_intervalo BOOLEAN := false;
  v_retirada_em TIMESTAMPTZ := NULL;
  v_retirada_em_raw TEXT;
  v_pedido_origem_id BIGINT := NULL;
  v_pedido_origem_raw TEXT;
  v_inseridos BIGINT[];
  v_item_index INT := 0;
  v_cortesia_de_index INT;
  v_qtd INT;
  v_carrinho_iniciado_em TIMESTAMPTZ := NULL;
  v_vigente JSONB;
  v_tolerancia_usada BOOLEAN := false;
BEGIN
  PERFORM public.exigir_cargo('barista', 'admin');

  v_client_id := (p_payload->>'client_id')::UUID;

  IF v_client_id IS NOT NULL THEN
    SELECT id, total INTO v_pedido_id, v_total FROM public.pedidos WHERE client_id = v_client_id;
    IF FOUND THEN
      RETURN jsonb_build_object('id', v_pedido_id, 'total', v_total, 'idempotent', true);
    END IF;
  END IF;

  IF NULLIF(TRIM(COALESCE(p_payload->>'carrinho_iniciado_em', '')), '') IS NOT NULL THEN
    BEGIN
      v_carrinho_iniciado_em := (p_payload->>'carrinho_iniciado_em')::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
      v_carrinho_iniciado_em := NULL;
    END;
  END IF;

  v_mesa_codigo := p_payload->>'mesa_codigo';
  IF v_mesa_codigo IS NULL OR v_mesa_codigo = '' THEN
    v_mesa_codigo := 'BALCAO';
  END IF;

  v_obs_geral := p_payload->>'observacoes';
  v_forma_pagamento := p_payload->>'forma_pagamento';
  v_status_pagamento := COALESCE(p_payload->>'status_pagamento', 'pendente');
  v_cliente_nome := p_payload->>'cliente_nome';
  IF p_payload->>'cliente_id' IS NOT NULL AND p_payload->>'cliente_id' <> '' THEN
    v_cliente_id := (p_payload->>'cliente_id')::UUID;
  END IF;
  v_para_viagem := COALESCE((p_payload->>'para_viagem')::BOOLEAN, false);
  v_prioridade := COALESCE((p_payload->>'prioridade')::SMALLINT, 0);
  v_prioridade_motivo := p_payload->>'prioridade_motivo';

  v_is_intervalo := COALESCE((p_payload->>'is_intervalo')::BOOLEAN, false);
  v_retirada_em_raw := NULLIF(TRIM(COALESCE(p_payload->>'retirada_em', '')), '');
  IF v_retirada_em_raw IS NOT NULL THEN
    BEGIN
      v_retirada_em := v_retirada_em_raw::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Horário de retirada inválido: %', v_retirada_em_raw;
    END;

    IF v_retirada_em <= NOW() THEN
      RAISE EXCEPTION 'Horário de retirada deve ser futuro.';
    END IF;

    IF v_retirada_em < public.fn_inicio_dia_sp() OR v_retirada_em > public.fn_fim_dia_sp() THEN
      RAISE EXCEPTION 'Horário de retirada deve estar no dia operacional atual.';
    END IF;
  END IF;

  v_pedido_origem_raw := NULLIF(TRIM(COALESCE(p_payload->>'pedido_origem_id', '')), '');
  IF v_pedido_origem_raw IS NOT NULL THEN
    BEGIN
      v_pedido_origem_id := v_pedido_origem_raw::BIGINT;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Pedido de origem inválido: %', v_pedido_origem_raw;
    END;

    SELECT id, mesa_codigo, status
    INTO v_origem_record
    FROM public.pedidos
    WHERE id = v_pedido_origem_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pedido de origem não encontrado (id: %)', v_pedido_origem_id;
    END IF;

    IF v_origem_record.status = 'cancelado' THEN
      RAISE EXCEPTION 'Não é possível vincular adicional a um pedido cancelado (id: %)', v_pedido_origem_id;
    END IF;

    IF COALESCE(v_origem_record.mesa_codigo, '') <> COALESCE(v_mesa_codigo, '') THEN
      RAISE EXCEPTION 'Pedido de origem pertence a outra mesa (esperado %, encontrado %)', v_mesa_codigo, v_origem_record.mesa_codigo;
    END IF;
  END IF;

  IF v_forma_pagamento = 'conta_cliente' AND v_cliente_id IS NULL THEN
    RAISE EXCEPTION 'Pagamento na conta do cliente requer a seleção de um cliente cadastrado';
  END IF;

  INSERT INTO public.pedidos (
    mesa_codigo, observacoes, forma_pagamento, status_pagamento, criado_por, criado_por_nome,
    total, cliente_nome, cliente_id, para_viagem, client_id, prioridade, prioridade_motivo,
    is_intervalo, retirada_em, pedido_origem_id
  ) VALUES (
    v_mesa_codigo, v_obs_geral, v_forma_pagamento, v_status_pagamento, auth.uid(),
    COALESCE(auth.jwt()->>'name', auth.jwt()->>'email', 'Barista'),
    0, v_cliente_nome, v_cliente_id, v_para_viagem, v_client_id, v_prioridade, v_prioridade_motivo,
    v_is_intervalo, v_retirada_em, v_pedido_origem_id
  ) RETURNING id INTO v_pedido_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'itens')
  LOOP
    v_combo_res := NULL;
    v_qtd := (v_item->>'quantidade')::INT;
    IF v_qtd IS NULL OR v_qtd < 1 OR v_qtd > 99 THEN
      RAISE EXCEPTION 'Quantidade do item deve estar entre 1 e 99.';
    END IF;

    SELECT p.id, p.nome, p.preco, COALESCE(c.estacao, 'cozinha') AS estacao, p.tipo_montagem, c.nome as categoria_nome
    INTO v_produto_record
    FROM public.produtos p
    LEFT JOIN public.categorias c ON c.id = p.categoria_id
    WHERE p.id = v_item->>'produto_id' AND p.ativo = true AND p.disponivel = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto não encontrado, inativo ou esgotado: %', v_item->>'produto_id';
    END IF;

    v_vigente := public.fn_produto_vigente(v_produto_record.id, now(), v_carrinho_iniciado_em, v_is_intervalo, 'pdv');
    IF NOT COALESCE((v_vigente->>'disponivel')::boolean, false) THEN
      RAISE EXCEPTION '%', COALESCE(v_vigente->>'motivo', 'Item indisponível neste horário.');
    END IF;
    IF COALESCE((v_vigente->>'tolerancia_aplicada')::boolean, false) THEN
      v_tolerancia_usada := true;
    END IF;

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      v_preco_base := 0;
      IF jsonb_typeof(v_item->'sabores') != 'array' THEN
        RAISE EXCEPTION 'Produto meio a meio requer array de sabores';
      END IF;
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record FROM public.produtos WHERE id = v_sabor->>'produto_id' AND ativo = true AND disponivel = true;
        IF NOT FOUND THEN RAISE EXCEPTION 'Sabor não encontrado ou esgotado: %', v_sabor->>'produto_id'; END IF;
        v_preco_base := v_preco_base + ROUND(v_sabor_record.preco * 0.5, 2);
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' THEN
      v_combo_res := public.validar_e_calcular_combo(v_produto_record.id, COALESCE(v_item->'combo_escolhas', '[]'::jsonb));
      IF COALESCE((v_vigente->>'tem_preco_faixa')::boolean, false) THEN
        v_preco_base := (v_vigente->>'preco')::NUMERIC(10,2);
      ELSE
        v_preco_base := (v_combo_res->>'preco_unitario')::NUMERIC(10,2);
      END IF;
    ELSE
      v_preco_base := COALESCE((v_vigente->>'preco')::NUMERIC(10,2), v_produto_record.preco);
    END IF;

    v_preco_unitario := v_preco_base;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT preco INTO v_adicional_record FROM public.adicionais WHERE id = v_adicional::text AND ativo = true;
        IF FOUND THEN v_preco_unitario := v_preco_unitario + v_adicional_record.preco; END IF;
      END LOOP;
    END IF;

    v_cortesia_de_index := (v_item->>'cortesia_de_item_index')::INT;

    INSERT INTO public.pedido_itens (
      pedido_id, produto_id, nome_produto, quantidade, preco_base, preco_unitario, observacoes, cortesia_de_item_id, estacao
    ) VALUES (
      v_pedido_id, v_produto_record.id, v_produto_record.nome, v_qtd,
      v_preco_base, v_preco_unitario, v_item->>'observacoes',
      CASE WHEN v_cortesia_de_index IS NOT NULL THEN v_inseridos[v_cortesia_de_index + 1] ELSE NULL END,
      v_produto_record.estacao
    ) RETURNING id INTO v_pedido_item_id;

    v_inseridos := array_append(v_inseridos, v_pedido_item_id);

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record FROM public.produtos WHERE id = v_sabor->>'produto_id';
        INSERT INTO public.pedido_item_sabores (pedido_item_id, lado, produto_id, nome, preco)
        VALUES (v_pedido_item_id, v_sabor->>'lado', v_sabor_record.id, v_sabor_record.nome, ROUND(v_sabor_record.preco * 0.5, 2));
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' AND v_combo_res IS NOT NULL THEN
      PERFORM public.fn_inserir_combo_escolhas(v_pedido_item_id, v_combo_res->'componentes');
    END IF;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT id, nome, preco INTO v_adicional_record FROM public.adicionais WHERE id = v_adicional::text;
        IF FOUND THEN
          INSERT INTO public.pedido_item_adicionais (pedido_item_id, adicional_id, nome, preco)
          VALUES (v_pedido_item_id, v_adicional_record.id, v_adicional_record.nome, v_adicional_record.preco);
        END IF;
      END LOOP;
    END IF;

    v_item_index := v_item_index + 1;
  END LOOP;

  PERFORM public.aplicar_promocoes_pedido(v_pedido_id);

  SELECT COALESCE(SUM(quantidade * preco_unitario - desconto), 0) INTO v_total
  FROM public.pedido_itens WHERE pedido_id = v_pedido_id AND cancelado = false;

  UPDATE public.pedidos
  SET total = v_total,
      faixa_tolerancia_aplicada = v_tolerancia_usada,
      faixa_tolerancia_detalhe = CASE
        WHEN v_tolerancia_usada THEN jsonb_build_object('carrinho_iniciado_em', v_carrinho_iniciado_em, 'aplicado_em', now())
        ELSE NULL
      END
  WHERE id = v_pedido_id;

  RETURN jsonb_build_object(
    'id', v_pedido_id,
    'total', v_total,
    'idempotent', false
  );
END;
$$;

-- adicionar_itens_pedido: CAF-000171
CREATE OR REPLACE FUNCTION public.adicionar_itens_pedido(p_pedido_id bigint, p_itens jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_role TEXT;
  v_item JSONB;
  v_adicional TEXT;
  v_sabor JSONB;
  v_combo_res JSONB := NULL;
  v_produto_record RECORD;
  v_adicional_record RECORD;
  v_sabor_record RECORD;
  v_preco_base NUMERIC(10,2);
  v_preco_unitario NUMERIC(10,2);
  v_pedido_item_id BIGINT;
  v_total NUMERIC(10,2);
  v_cortesia_de_id BIGINT;
  v_adicional_permitido BOOLEAN;
  v_status_pedido TEXT;
  v_is_intervalo BOOLEAN := false;
  v_novo_item_ids BIGINT[] := ARRAY[]::BIGINT[];
  v_reaberto BOOLEAN := false;
  v_now TIMESTAMPTZ := now();
  v_qtd INT;
  v_vigente JSONB;
BEGIN
  PERFORM public.exigir_cargo('barista', 'admin');

  SELECT status, COALESCE(is_intervalo, false) INTO v_status_pedido, v_is_intervalo
  FROM public.pedidos
  WHERE id = p_pedido_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido % não encontrado', p_pedido_id;
  END IF;

  IF v_status_pedido = 'cancelado' THEN
    RAISE EXCEPTION 'Não é permitido adicionar itens a um pedido cancelado';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens)
  LOOP
    v_combo_res := NULL;
    v_qtd := (v_item->>'quantidade')::INT;
    IF v_qtd IS NULL OR v_qtd < 1 OR v_qtd > 99 THEN
      RAISE EXCEPTION 'Quantidade do item deve estar entre 1 e 99.';
    END IF;

    SELECT p.id, p.nome, p.preco, p.tipo_montagem, COALESCE(c.estacao, 'cozinha') AS estacao
    INTO v_produto_record
    FROM public.produtos p
    LEFT JOIN public.categorias c ON c.id = p.categoria_id
    WHERE p.id = v_item->>'produto_id' AND p.ativo = true AND p.disponivel = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto não encontrado, inativo ou esgotado: %', v_item->>'produto_id';
    END IF;

    v_vigente := public.fn_produto_vigente(v_produto_record.id, v_now, NULL, v_is_intervalo, 'pdv');
    IF NOT COALESCE((v_vigente->>'disponivel')::boolean, false) THEN
      RAISE EXCEPTION '%', COALESCE(v_vigente->>'motivo', 'Item indisponível neste horário.');
    END IF;

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      v_preco_base := 0;
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record
        FROM public.produtos
        WHERE id = v_sabor->>'produto_id' AND ativo = true AND disponivel = true;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Sabor não encontrado ou esgotado: %', v_sabor->>'produto_id';
        END IF;
        v_preco_base := v_preco_base + ROUND(v_sabor_record.preco * 0.5, 2);
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' THEN
      v_combo_res := public.validar_e_calcular_combo(v_produto_record.id, COALESCE(v_item->'combo_escolhas', '[]'::jsonb));
      IF COALESCE((v_vigente->>'tem_preco_faixa')::boolean, false) THEN
        v_preco_base := (v_vigente->>'preco')::NUMERIC(10,2);
      ELSE
        v_preco_base := (v_combo_res->>'preco_unitario')::NUMERIC(10,2);
      END IF;
    ELSE
      v_preco_base := COALESCE((v_vigente->>'preco')::NUMERIC(10,2), v_produto_record.preco);
    END IF;

    v_preco_unitario := v_preco_base;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT EXISTS (
          SELECT 1 FROM public.produto_adicionais_permitidos
          WHERE produto_id = v_produto_record.id AND adicional_id = v_adicional::text
        ) INTO v_adicional_permitido;

        IF NOT v_adicional_permitido THEN
          RAISE EXCEPTION 'Adicional % não permitido para o produto %', v_adicional::text, v_produto_record.id;
        END IF;

        SELECT preco INTO v_adicional_record FROM public.adicionais WHERE id = v_adicional::text AND ativo = true;
        IF FOUND THEN
          v_preco_unitario := v_preco_unitario + v_adicional_record.preco;
        END IF;
      END LOOP;
    END IF;

    v_cortesia_de_id := (v_item->>'cortesia_de_item_id')::BIGINT;

    INSERT INTO public.pedido_itens (
      pedido_id, produto_id, nome_produto, quantidade, preco_base, preco_unitario, observacoes, cortesia_de_item_id, estacao, lancado_depois
    ) VALUES (
      p_pedido_id, v_produto_record.id, v_produto_record.nome, v_qtd,
      v_preco_base, v_preco_unitario, v_item->>'observacoes', v_cortesia_de_id, v_produto_record.estacao, true
    ) RETURNING id INTO v_pedido_item_id;

    v_novo_item_ids := array_append(v_novo_item_ids, v_pedido_item_id);

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record FROM public.produtos WHERE id = v_sabor->>'produto_id';
        INSERT INTO public.pedido_item_sabores (pedido_item_id, lado, produto_id, nome, preco)
        VALUES (v_pedido_item_id, v_sabor->>'lado', v_sabor_record.id, v_sabor_record.nome, ROUND(v_sabor_record.preco * 0.5, 2));
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' AND v_combo_res IS NOT NULL THEN
      PERFORM public.fn_inserir_combo_escolhas(v_pedido_item_id, v_combo_res->'componentes');
    END IF;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT id, nome, preco INTO v_adicional_record FROM public.adicionais WHERE id = v_adicional::text;
        IF FOUND THEN
          INSERT INTO public.pedido_item_adicionais (pedido_item_id, adicional_id, nome, preco)
          VALUES (v_pedido_item_id, v_adicional_record.id, v_adicional_record.nome, v_adicional_record.preco);
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  PERFORM public.aplicar_promocoes_pedido(p_pedido_id);

  SELECT COALESCE(SUM(quantidade * preco_unitario - desconto), 0) INTO v_total
  FROM public.pedido_itens WHERE pedido_id = p_pedido_id AND cancelado = false;

  IF v_status_pedido IN ('concluido', 'entregue') THEN
    UPDATE public.pedidos
    SET total = v_total,
        status = 'em_preparo',
        concluido_em = NULL,
        concluido_por = NULL,
        pronto_em = NULL,
        entregue_em = NULL,
        entregue_por = NULL,
        updated_at = v_now
    WHERE id = p_pedido_id;
    v_reaberto := true;
  ELSE
    UPDATE public.pedidos SET total = v_total, updated_at = v_now WHERE id = p_pedido_id;
  END IF;

  RETURN jsonb_build_object(
    'id', p_pedido_id,
    'total', v_total,
    'reaberto', v_reaberto,
    'novos_itens_ids', v_novo_item_ids
  );
END;
$function$;

-- criar_pedido_cliente: CAF-000171
CREATE OR REPLACE FUNCTION public.criar_pedido_cliente(
  p_qr_token text,
  p_payload jsonb,
  p_idempotency_key text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_mesa RECORD;
  v_pedido_id BIGINT;
  v_pedido_token UUID;
  v_total NUMERIC(10,2) := 0;
  v_subtotal NUMERIC(10,2) := 0;
  v_desconto_cupom NUMERIC(10,2) := 0;
  v_campanha_id BIGINT;
  v_cupom_codigo TEXT;
  v_cupom_res JSONB;
  v_cliente_nome TEXT;
  v_observacoes TEXT;
  v_item JSONB;
  v_adicional TEXT;
  v_sabor JSONB;
  v_combo_res JSONB := NULL;
  v_produto_record RECORD;
  v_adicional_record RECORD;
  v_sabor_record RECORD;
  v_preco_base NUMERIC(10,2);
  v_preco_unitario NUMERIC(10,2);
  v_pedido_item_id BIGINT;
  v_adicional_permitido BOOLEAN;
  v_itens_count INT := 0;
  v_ultimo_pedido_em TIMESTAMPTZ;
  v_config_ativo BOOLEAN;
  v_exigir_horario BOOLEAN;
  v_client_id UUID;
  v_status_retorno TEXT;
  v_pedidos_pendentes_mesa INT := 0;
  v_is_intervalo BOOLEAN := false;
  v_carrinho_iniciado_em TIMESTAMPTZ := NULL;
  v_vigente JSONB;
  v_tolerancia_usada BOOLEAN := false;
BEGIN
  SELECT COALESCE((valor->>'ativo')::boolean, (valor)::boolean, true)
  INTO v_config_ativo
  FROM public.configuracoes_sistema
  WHERE chave = 'pedido_cliente_ativo';

  IF v_config_ativo IS FALSE THEN
    RAISE EXCEPTION 'O autoatendimento por QR Code está temporariamente desativado.';
  END IF;

  SELECT COALESCE((valor->>'ativo')::boolean, (valor)::boolean, false)
  INTO v_exigir_horario
  FROM public.configuracoes_sistema
  WHERE chave IN ('pedido_cliente_exigir_horario', 'loja_exigir_horario_qr')
  LIMIT 1;

  IF v_exigir_horario IS TRUE THEN
    IF NOT public.loja_esta_aberta(now()) THEN
      RAISE EXCEPTION 'A cafeteria está fechada no momento para autoatendimento.';
    END IF;
  END IF;

  IF p_qr_token IS NULL OR TRIM(p_qr_token) = '' THEN
    RAISE EXCEPTION 'QR Code inválido ou não informado.';
  END IF;

  SELECT * INTO v_mesa
  FROM public.mesas
  WHERE qr_token = p_qr_token AND ativo = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mesa não encontrada, QR Code expirado ou mesa inativa.';
  END IF;

  IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) <> '' THEN
    BEGIN
      v_client_id := p_idempotency_key::UUID;
      SELECT id, pedido_token, status, total
      INTO v_pedido_id, v_pedido_token, v_status_retorno, v_total
      FROM public.pedidos
      WHERE client_id = v_client_id;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'sucesso', true,
          'pedido_id', v_pedido_id,
          'pedido_token', v_pedido_token,
          'mesa_codigo', v_mesa.codigo,
          'status', v_status_retorno,
          'total', v_total,
          'idempotente', true
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_client_id := NULL;
    END;
  END IF;

  SELECT COUNT(*)::int INTO v_pedidos_pendentes_mesa
  FROM public.pedidos
  WHERE mesa_codigo = v_mesa.codigo
    AND status IN ('aguardando_aprovacao', 'pendente');

  IF v_pedidos_pendentes_mesa >= 3 THEN
    RAISE EXCEPTION 'Esta mesa já possui 3 pedidos aguardando aprovação. Aguarde a confirmação pela equipe antes de enviar novos itens.';
  END IF;

  SELECT MAX(created_at) INTO v_ultimo_pedido_em
  FROM public.pedidos
  WHERE mesa_codigo = v_mesa.codigo AND origem = 'cliente_qr';

  IF v_ultimo_pedido_em IS NOT NULL AND (now() - v_ultimo_pedido_em) < INTERVAL '30 seconds' THEN
    RAISE EXCEPTION 'Por favor, aguarde alguns instantes antes de enviar outro pedido para esta mesa.';
  END IF;

  IF p_payload->'itens' IS NULL OR jsonb_array_length(p_payload->'itens') = 0 THEN
    RAISE EXCEPTION 'O pedido não contém nenhum item.';
  END IF;

  IF jsonb_array_length(p_payload->'itens') > 15 THEN
    RAISE EXCEPTION 'Máximo de 15 itens por pedido no autoatendimento.';
  END IF;

  v_is_intervalo := COALESCE((p_payload->>'is_intervalo')::boolean, false);
  IF NULLIF(TRIM(COALESCE(p_payload->>'carrinho_iniciado_em', '')), '') IS NOT NULL THEN
    BEGIN
      v_carrinho_iniciado_em := (p_payload->>'carrinho_iniciado_em')::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
      v_carrinho_iniciado_em := NULL;
    END;
  END IF;

  v_cliente_nome := TRIM(COALESCE(p_payload->>'cliente_nome', 'Cliente'));
  IF v_cliente_nome = '' THEN v_cliente_nome := 'Cliente'; END IF;

  v_observacoes := LEFT(TRIM(COALESCE(p_payload->>'observacoes', '')), 500);
  v_pedido_token := gen_random_uuid();

  INSERT INTO public.pedidos (
    mesa_codigo,
    status,
    observacoes,
    total,
    cliente_nome,
    origem,
    pedido_token,
    client_id,
    is_intervalo,
    espetaculo_nome
  ) VALUES (
    v_mesa.codigo,
    'aguardando_aprovacao',
    v_observacoes,
    0,
    v_cliente_nome,
    'cliente_qr',
    v_pedido_token,
    v_client_id,
    v_is_intervalo,
    NULLIF(TRIM(COALESCE(p_payload->>'espetaculo_nome', '')), '')
  ) RETURNING id INTO v_pedido_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'itens')
  LOOP
    v_combo_res := NULL;
    SELECT p.id, p.nome, p.preco, p.tipo_montagem, COALESCE(c.estacao, 'cozinha') AS estacao
    INTO v_produto_record
    FROM public.produtos p
    LEFT JOIN public.categorias c ON c.id = p.categoria_id
    WHERE p.id = v_item->>'produto_id' AND p.ativo = true AND p.disponivel = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto não encontrado, inativo ou esgotado: %', v_item->>'produto_id';
    END IF;

    v_vigente := public.fn_produto_vigente(v_produto_record.id, now(), v_carrinho_iniciado_em, v_is_intervalo, 'cliente_qr');
    IF NOT COALESCE((v_vigente->>'disponivel')::boolean, false) THEN
      RAISE EXCEPTION '%', COALESCE(v_vigente->>'motivo', 'Item indisponível neste horário.');
    END IF;
    IF COALESCE((v_vigente->>'tolerancia_aplicada')::boolean, false) THEN
      v_tolerancia_usada := true;
    END IF;

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      v_preco_base := 0;
      IF jsonb_typeof(v_item->'sabores') != 'array' THEN
        RAISE EXCEPTION 'Produto meio a meio requer seleção de sabores';
      END IF;
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record
        FROM public.produtos
        WHERE id = v_sabor->>'produto_id' AND ativo = true AND disponivel = true;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Sabor não encontrado ou esgotado: %', v_sabor->>'produto_id';
        END IF;
        v_preco_base := v_preco_base + ROUND(v_sabor_record.preco * 0.5, 2);
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' THEN
      v_combo_res := public.validar_e_calcular_combo(v_produto_record.id, COALESCE(v_item->'combo_escolhas', '[]'::jsonb));
      IF COALESCE((v_vigente->>'tem_preco_faixa')::boolean, false) THEN
        v_preco_base := (v_vigente->>'preco')::NUMERIC(10,2);
      ELSE
        v_preco_base := (v_combo_res->>'preco_unitario')::NUMERIC(10,2);
      END IF;
    ELSE
      v_preco_base := COALESCE((v_vigente->>'preco')::NUMERIC(10,2), v_produto_record.preco);
    END IF;

    v_preco_unitario := v_preco_base;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT EXISTS (
          SELECT 1 FROM public.produto_adicionais_permitidos
          WHERE produto_id = v_produto_record.id AND adicional_id = v_adicional::text
        ) INTO v_adicional_permitido;

        IF (SELECT COUNT(*) FROM public.produto_adicionais_permitidos WHERE produto_id = v_produto_record.id) > 0 AND NOT v_adicional_permitido THEN
          RAISE EXCEPTION 'Adicional % não permitido para o produto %', v_adicional::text, v_produto_record.nome;
        END IF;

        SELECT preco INTO v_adicional_record
        FROM public.adicionais
        WHERE id = v_adicional::text AND ativo = true;

        IF FOUND THEN
          v_preco_unitario := v_preco_unitario + v_adicional_record.preco;
        END IF;
      END LOOP;
    END IF;

    v_itens_count := GREATEST(1, LEAST(10, COALESCE((v_item->>'quantidade')::int, 1)));

    INSERT INTO public.pedido_itens (
      pedido_id, produto_id, nome_produto, quantidade, preco_base, preco_unitario, observacoes, estacao
    ) VALUES (
      v_pedido_id, v_produto_record.id, v_produto_record.nome, v_itens_count,
      v_preco_base, v_preco_unitario, LEFT(TRIM(COALESCE(v_item->>'observacoes', '')), 500), v_produto_record.estacao
    ) RETURNING id INTO v_pedido_item_id;

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record FROM public.produtos WHERE id = v_sabor->>'produto_id';
        INSERT INTO public.pedido_item_sabores (pedido_item_id, lado, produto_id, nome, preco)
        VALUES (v_pedido_item_id, v_sabor->>'lado', v_sabor_record.id, v_sabor_record.nome, ROUND(v_sabor_record.preco * 0.5, 2));
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' AND v_combo_res IS NOT NULL THEN
      PERFORM public.fn_inserir_combo_escolhas(v_pedido_item_id, v_combo_res->'componentes');
    END IF;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT id, nome, preco INTO v_adicional_record FROM public.adicionais WHERE id = v_adicional::text;
        IF FOUND THEN
          INSERT INTO public.pedido_item_adicionais (pedido_item_id, adicional_id, nome, preco)
          VALUES (v_pedido_item_id, v_adicional_record.id, v_adicional_record.nome, v_adicional_record.preco);
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  PERFORM public.aplicar_promocoes_pedido(v_pedido_id);

  SELECT COALESCE(SUM(quantidade * preco_unitario - COALESCE(desconto, 0)), 0)
  INTO v_subtotal
  FROM public.pedido_itens
  WHERE pedido_id = v_pedido_id;

  v_total := v_subtotal;
  v_cupom_codigo := UPPER(TRIM(COALESCE(p_payload->>'cupom_codigo', '')));

  IF v_cupom_codigo <> '' THEN
    v_cupom_res := public.validar_cupom(v_cupom_codigo, v_subtotal, NULL);
    IF NOT COALESCE((v_cupom_res->>'valido')::boolean, false) THEN
      RAISE EXCEPTION 'Cupom inválido ou expirado: %', COALESCE(v_cupom_res->>'mensagem', 'Não autorizado.');
    END IF;

    v_desconto_cupom := COALESCE((v_cupom_res->>'desconto_calculado')::numeric, 0);
    v_campanha_id := (v_cupom_res->>'campanha_id')::bigint;
    v_total := GREATEST(0, v_subtotal - v_desconto_cupom);

    UPDATE public.pedidos
    SET total = v_total,
        desconto_cupom = v_desconto_cupom,
        campanha_id = v_campanha_id,
        cupom_codigo = v_cupom_res->>'cupom_codigo',
        faixa_tolerancia_aplicada = v_tolerancia_usada,
        faixa_tolerancia_detalhe = CASE
          WHEN v_tolerancia_usada THEN jsonb_build_object('carrinho_iniciado_em', v_carrinho_iniciado_em, 'aplicado_em', now())
          ELSE NULL
        END
    WHERE id = v_pedido_id;

    INSERT INTO public.campanha_usos (campanha_id, pedido_id, cliente_id, valor_receita, created_at)
    VALUES (v_campanha_id, v_pedido_id, NULL, v_total, now());

    UPDATE public.campanhas
    SET usos_registrados = (SELECT COUNT(*) FROM public.campanha_usos WHERE campanha_id = v_campanha_id),
        receita_atribuida = (SELECT COALESCE(SUM(valor_receita), 0) FROM public.campanha_usos WHERE campanha_id = v_campanha_id)
    WHERE id = v_campanha_id;
  ELSE
    UPDATE public.pedidos
    SET total = v_total,
        faixa_tolerancia_aplicada = v_tolerancia_usada,
        faixa_tolerancia_detalhe = CASE
          WHEN v_tolerancia_usada THEN jsonb_build_object('carrinho_iniciado_em', v_carrinho_iniciado_em, 'aplicado_em', now())
          ELSE NULL
        END
    WHERE id = v_pedido_id;
  END IF;

  RETURN jsonb_build_object(
    'sucesso', true,
    'pedido_id', v_pedido_id,
    'pedido_token', v_pedido_token,
    'mesa_codigo', v_mesa.codigo,
    'status', 'aguardando_aprovacao',
    'total', v_total
  );
END;
$function$;

-- criar_pedido_online: CAF-000171
CREATE OR REPLACE FUNCTION public.criar_pedido_online(
  p_payload jsonb,
  p_idempotency_key text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_config_ativo BOOLEAN := true;
  v_tempo_estimado INT := 15;
  v_limite_janela INT := 5;
  v_pedido_id BIGINT;
  v_numero_pedido INT;
  v_pedido_token UUID;
  v_subtotal NUMERIC(10,2) := 0;
  v_total NUMERIC(10,2) := 0;
  v_desconto_cupom NUMERIC(10,2) := 0;
  v_campanha_id BIGINT;
  v_cupom_codigo TEXT;
  v_cupom_res JSONB;
  v_cliente_nome TEXT;
  v_cliente_telefone_raw TEXT;
  v_cliente_telefone_digits TEXT;
  v_cliente_id UUID;
  v_aceita_marketing BOOLEAN := false;
  v_observacoes TEXT;
  v_modo_retirada TEXT;
  v_forma_pagamento TEXT;
  v_status_inicial TEXT := 'aguardando_aprovacao';
  v_exigir_pix BOOLEAN := false;
  v_retirada_em TIMESTAMPTZ;
  v_agora TIMESTAMPTZ := now();
  v_max_antecedencia_horas INT := 0;
  v_ocupacao_janela INT := 0;
  v_item JSONB;
  v_adicional TEXT;
  v_sabor JSONB;
  v_combo_res JSONB := NULL;
  v_produto_record RECORD;
  v_adicional_record RECORD;
  v_sabor_record RECORD;
  v_preco_base NUMERIC(10,2);
  v_preco_unitario NUMERIC(10,2);
  v_pedido_item_id BIGINT;
  v_adicional_permitido BOOLEAN;
  v_itens_count INT := 0;
  v_ultimo_pedido_em TIMESTAMPTZ;
  v_client_id UUID;
  v_status_retorno TEXT;
  v_pedidos_pendentes_online INT := 0;
  v_lock_key BIGINT;
  v_is_intervalo BOOLEAN := false;
  v_carrinho_iniciado_em TIMESTAMPTZ := NULL;
  v_vigente JSONB;
  v_tolerancia_usada BOOLEAN := false;
BEGIN
  SELECT COALESCE((valor)::text::boolean, true)
  INTO v_config_ativo
  FROM public.configuracoes_sistema
  WHERE chave = 'pedido_online_ativo';

  IF v_config_ativo IS FALSE THEN
    RAISE EXCEPTION 'Os pedidos online para retirada estão temporariamente pausados.';
  END IF;

  SELECT COALESCE((valor)::text::int, 15)
  INTO v_tempo_estimado
  FROM public.configuracoes_sistema
  WHERE chave = 'pedido_online_tempo_estimado_min';

  SELECT COALESCE((valor)::text::int, 5)
  INTO v_limite_janela
  FROM public.configuracoes_sistema
  WHERE chave = 'pedido_online_limite_janela';

  IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) <> '' THEN
    BEGIN
      v_client_id := p_idempotency_key::UUID;
      SELECT id, numero_pedido, pedido_token, status, total, retirada_em
      INTO v_pedido_id, v_numero_pedido, v_pedido_token, v_status_retorno, v_total, v_retirada_em
      FROM public.pedidos
      WHERE client_id = v_client_id;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'sucesso', true,
          'pedido_id', v_pedido_id,
          'numero_pedido', v_numero_pedido,
          'pedido_token', v_pedido_token,
          'status', v_status_retorno,
          'total', v_total,
          'retirada_em', v_retirada_em,
          'idempotente', true
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_client_id := NULL;
    END;
  END IF;

  SELECT COUNT(*)::int INTO v_pedidos_pendentes_online
  FROM public.pedidos
  WHERE origem IN ('online', 'online_retirada')
    AND status IN ('aguardando_aprovacao', 'pendente');

  IF v_pedidos_pendentes_online >= 30 THEN
    RAISE EXCEPTION 'A cafeteria atingiu a capacidade máxima temporária de pedidos online pendentes. Por favor, tente novamente em alguns instantes.';
  END IF;

  v_cliente_nome := TRIM(COALESCE(p_payload->>'cliente_nome', ''));
  IF length(v_cliente_nome) < 2 THEN
    RAISE EXCEPTION 'Por favor, informe seu nome completo para retirada.';
  END IF;

  v_cliente_telefone_raw := TRIM(COALESCE(p_payload->>'cliente_telefone', ''));
  v_cliente_telefone_digits := regexp_replace(v_cliente_telefone_raw, '\D', '', 'g');
  IF length(v_cliente_telefone_digits) IN (10, 11) THEN
    v_cliente_telefone_digits := '55' || v_cliente_telefone_digits;
  END IF;

  IF length(v_cliente_telefone_digits) NOT IN (12, 13) THEN
    RAISE EXCEPTION 'Informe um número de WhatsApp válido com DDD (ex: 51 99999-9999).';
  END IF;

  v_aceita_marketing := COALESCE((p_payload->>'aceita_marketing')::boolean, false);

  SELECT MAX(created_at) INTO v_ultimo_pedido_em
  FROM public.pedidos
  WHERE cliente_telefone = v_cliente_telefone_digits AND origem IN ('online', 'online_retirada');

  IF v_ultimo_pedido_em IS NOT NULL AND (v_agora - v_ultimo_pedido_em) < INTERVAL '30 seconds' THEN
    RAISE EXCEPTION 'Aguarde alguns segundos antes de enviar outro pedido.';
  END IF;

  SELECT id INTO v_cliente_id
  FROM public.clientes
  WHERE telefone = v_cliente_telefone_digits
  LIMIT 1;

  IF v_cliente_id IS NULL THEN
    INSERT INTO public.clientes (nome, telefone, aceita_contato, ativo)
    VALUES (v_cliente_nome, v_cliente_telefone_digits, v_aceita_marketing, true)
    ON CONFLICT (telefone) DO NOTHING
    RETURNING id INTO v_cliente_id;

    IF v_cliente_id IS NULL THEN
      SELECT id INTO v_cliente_id FROM public.clientes WHERE telefone = v_cliente_telefone_digits;
    END IF;
  ELSE
    IF v_aceita_marketing IS TRUE THEN
      UPDATE public.clientes
      SET aceita_contato = true
      WHERE id = v_cliente_id;
    END IF;
  END IF;

  IF p_payload->'itens' IS NULL OR jsonb_array_length(p_payload->'itens') = 0 THEN
    RAISE EXCEPTION 'O pedido não contém nenhum item.';
  END IF;

  IF jsonb_array_length(p_payload->'itens') > 20 THEN
    RAISE EXCEPTION 'Máximo de 20 itens por pedido online.';
  END IF;

  v_is_intervalo := COALESCE((p_payload->>'is_intervalo')::boolean, false);
  IF NULLIF(TRIM(COALESCE(p_payload->>'carrinho_iniciado_em', '')), '') IS NOT NULL THEN
    BEGIN
      v_carrinho_iniciado_em := (p_payload->>'carrinho_iniciado_em')::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
      v_carrinho_iniciado_em := NULL;
    END;
  END IF;

  v_modo_retirada := COALESCE(p_payload->>'modo_retirada', 'imediato');
  v_forma_pagamento := NULLIF(LOWER(TRIM(COALESCE(p_payload->>'forma_pagamento', ''))), '');

  v_exigir_pix := (v_forma_pagamento = 'pix' OR COALESCE((p_payload->>'exigir_pagamento_pix')::boolean, false))
                  AND public.fn_deve_exigir_pix_kds();
  IF v_exigir_pix THEN
    v_status_inicial := 'aguardando_pagamento';
  ELSE
    v_status_inicial := 'aguardando_aprovacao';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'itens')
  LOOP
    SELECT id, nome, COALESCE(antecedencia_min_horas, 0) AS antecedencia_min_horas, COALESCE(apenas_encomenda, false) AS apenas_encomenda
    INTO v_produto_record
    FROM public.produtos
    WHERE id = v_item->>'produto_id' AND ativo = true AND disponivel = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto não encontrado ou indisponível: %', v_item->>'produto_id';
    END IF;

    IF v_produto_record.apenas_encomenda AND v_modo_retirada = 'imediato' THEN
      RAISE EXCEPTION 'O item "%" está disponível apenas sob encomenda agendada.', v_produto_record.nome;
    END IF;

    IF v_produto_record.antecedencia_min_horas > v_max_antecedencia_horas THEN
      v_max_antecedencia_horas := v_produto_record.antecedencia_min_horas;
    END IF;
  END LOOP;

  IF v_modo_retirada = 'agendado' THEN
    BEGIN
      v_retirada_em := (p_payload->>'retirada_em')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Data/hora de agendamento inválida.';
    END;

    IF v_retirada_em IS NULL THEN
      RAISE EXCEPTION 'Informe a data e o horário para retirada do pedido agendado.';
    END IF;

    IF NOT public.loja_esta_aberta(v_retirada_em) THEN
      RAISE EXCEPTION 'O horário selecionado para retirada está fora do horário de funcionamento da cafeteria.';
    END IF;

    IF v_max_antecedencia_horas > 0 AND v_retirada_em < (v_agora + (v_max_antecedencia_horas || ' hours')::interval - INTERVAL '5 minutes') THEN
      RAISE EXCEPTION 'Este pedido contém itens que exigem antecedência mínima de % hora(s).', v_max_antecedencia_horas;
    END IF;

    IF v_retirada_em < (v_agora + INTERVAL '10 minutes') THEN
      RAISE EXCEPTION 'O horário agendado deve ser no futuro.';
    END IF;
  ELSE
    IF NOT public.loja_esta_aberta(v_agora) THEN
      RAISE EXCEPTION 'A cafeteria está fechada no momento. Pedidos online para retirada imediata não estão disponíveis.';
    END IF;

    IF v_max_antecedencia_horas > 0 THEN
      RAISE EXCEPTION 'Seu pedido possui itens sob encomenda que exigem no mínimo % hora(s) de antecedência. Escolha um horário agendado.', v_max_antecedencia_horas;
    END IF;
    v_retirada_em := v_agora + (v_tempo_estimado || ' minutes')::interval;
  END IF;

  v_lock_key := hashtext('retirada_janela_' || to_char(
    date_trunc('hour', v_retirada_em AT TIME ZONE 'America/Sao_Paulo') +
    INTERVAL '15 min' * FLOOR(EXTRACT(MINUTE FROM (v_retirada_em AT TIME ZONE 'America/Sao_Paulo')) / 15.0),
    'YYYY-MM-DD_HH24:MI'
  ));
  PERFORM pg_advisory_xact_lock(v_lock_key);

  SELECT COUNT(*)::int INTO v_ocupacao_janela
  FROM public.pedidos
  WHERE retirada_em IS NOT NULL
    AND status <> 'cancelado'
    AND date_trunc('hour', retirada_em AT TIME ZONE 'America/Sao_Paulo') +
        INTERVAL '15 min' * FLOOR(EXTRACT(MINUTE FROM (retirada_em AT TIME ZONE 'America/Sao_Paulo')) / 15.0)
      = date_trunc('hour', v_retirada_em AT TIME ZONE 'America/Sao_Paulo') +
        INTERVAL '15 min' * FLOOR(EXTRACT(MINUTE FROM (v_retirada_em AT TIME ZONE 'America/Sao_Paulo')) / 15.0);

  IF v_ocupacao_janela >= v_limite_janela THEN
    RAISE EXCEPTION 'A janela de horário escolhida atingiu o limite máximo de pedidos (%). Por favor, selecione outro horário.', v_limite_janela;
  END IF;

  v_observacoes := LEFT(TRIM(COALESCE(p_payload->>'observacoes', '')), 500);
  v_pedido_token := gen_random_uuid();

  INSERT INTO public.pedidos (
    mesa_codigo, status, status_pagamento, forma_pagamento, observacoes, total,
    cliente_id, cliente_nome, cliente_telefone, para_viagem, retirada_em, origem,
    pedido_token, client_id, is_intervalo, espetaculo_nome
  ) VALUES (
    'RETIRADA', v_status_inicial, 'pendente', v_forma_pagamento, v_observacoes, 0,
    v_cliente_id, v_cliente_nome, v_cliente_telefone_digits, true, v_retirada_em, 'online',
    v_pedido_token, v_client_id, v_is_intervalo, NULLIF(TRIM(COALESCE(p_payload->>'espetaculo_nome', '')), '')
  ) RETURNING id, numero_pedido INTO v_pedido_id, v_numero_pedido;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'itens')
  LOOP
    v_combo_res := NULL;
    SELECT p.id, p.nome, p.preco, p.tipo_montagem, COALESCE(c.estacao, 'cozinha') AS estacao
    INTO v_produto_record
    FROM public.produtos p
    LEFT JOIN public.categorias c ON c.id = p.categoria_id
    WHERE p.id = v_item->>'produto_id' AND p.ativo = true AND disponivel = true;

    v_vigente := public.fn_produto_vigente(v_produto_record.id, v_agora, v_carrinho_iniciado_em, v_is_intervalo, 'online');
    IF NOT COALESCE((v_vigente->>'disponivel')::boolean, false) THEN
      RAISE EXCEPTION '%', COALESCE(v_vigente->>'motivo', 'Item indisponível neste horário.');
    END IF;
    IF COALESCE((v_vigente->>'tolerancia_aplicada')::boolean, false) THEN
      v_tolerancia_usada := true;
    END IF;

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      v_preco_base := 0;
      IF jsonb_typeof(v_item->'sabores') != 'array' THEN
        RAISE EXCEPTION 'Produto meio a meio requer seleção de sabores';
      END IF;
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record
        FROM public.produtos
        WHERE id = v_sabor->>'produto_id' AND ativo = true AND disponivel = true;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Sabor não encontrado ou esgotado: %', v_sabor->>'produto_id';
        END IF;
        v_preco_base := v_preco_base + ROUND(v_sabor_record.preco * 0.5, 2);
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' THEN
      v_combo_res := public.validar_e_calcular_combo(v_produto_record.id, COALESCE(v_item->'combo_escolhas', '[]'::jsonb));
      IF COALESCE((v_vigente->>'tem_preco_faixa')::boolean, false) THEN
        v_preco_base := (v_vigente->>'preco')::NUMERIC(10,2);
      ELSE
        v_preco_base := (v_combo_res->>'preco_unitario')::NUMERIC(10,2);
      END IF;
    ELSE
      v_preco_base := COALESCE((v_vigente->>'preco')::NUMERIC(10,2), v_produto_record.preco);
    END IF;

    v_preco_unitario := v_preco_base;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT EXISTS (
          SELECT 1 FROM public.produto_adicionais_permitidos
          WHERE produto_id = v_produto_record.id AND adicional_id = v_adicional::text
        ) INTO v_adicional_permitido;

        IF (SELECT COUNT(*) FROM public.produto_adicionais_permitidos WHERE produto_id = v_produto_record.id) > 0 AND NOT v_adicional_permitido THEN
          RAISE EXCEPTION 'Adicional % não permitido para o produto %', v_adicional::text, v_produto_record.nome;
        END IF;

        SELECT preco INTO v_adicional_record
        FROM public.adicionais
        WHERE id = v_adicional::text AND ativo = true;

        IF FOUND THEN
          v_preco_unitario := v_preco_unitario + v_adicional_record.preco;
        END IF;
      END LOOP;
    END IF;

    v_itens_count := GREATEST(1, LEAST(20, COALESCE((v_item->>'quantidade')::int, 1)));

    INSERT INTO public.pedido_itens (
      pedido_id, produto_id, nome_produto, quantidade, preco_base, preco_unitario, observacoes, estacao
    ) VALUES (
      v_pedido_id, v_produto_record.id, v_produto_record.nome, v_itens_count,
      v_preco_base, v_preco_unitario, LEFT(TRIM(COALESCE(v_item->>'observacoes', '')), 500), v_produto_record.estacao
    ) RETURNING id INTO v_pedido_item_id;

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record FROM public.produtos WHERE id = v_sabor->>'produto_id';
        INSERT INTO public.pedido_item_sabores (pedido_item_id, lado, produto_id, nome, preco)
        VALUES (v_pedido_item_id, v_sabor->>'lado', v_sabor_record.id, v_sabor_record.nome, ROUND(v_sabor_record.preco * 0.5, 2));
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' AND v_combo_res IS NOT NULL THEN
      PERFORM public.fn_inserir_combo_escolhas(v_pedido_item_id, v_combo_res->'componentes');
    END IF;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT id, nome, preco INTO v_adicional_record FROM public.adicionais WHERE id = v_adicional::text;
        IF FOUND THEN
          INSERT INTO public.pedido_item_adicionais (pedido_item_id, adicional_id, nome, preco)
          VALUES (v_pedido_item_id, v_adicional_record.id, v_adicional_record.nome, v_adicional_record.preco);
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  PERFORM public.aplicar_promocoes_pedido(v_pedido_id);

  SELECT COALESCE(SUM(quantidade * preco_unitario - COALESCE(desconto, 0)), 0)
  INTO v_subtotal
  FROM public.pedido_itens
  WHERE pedido_id = v_pedido_id;

  v_total := v_subtotal;
  v_cupom_codigo := UPPER(TRIM(COALESCE(p_payload->>'cupom_codigo', '')));

  IF v_cupom_codigo <> '' THEN
    v_cupom_res := public.validar_cupom(v_cupom_codigo, v_subtotal, v_cliente_id);
    IF NOT COALESCE((v_cupom_res->>'valido')::boolean, false) THEN
      RAISE EXCEPTION 'Cupom inválido ou expirado: %', COALESCE(v_cupom_res->>'mensagem', 'Não autorizado.');
    END IF;

    v_desconto_cupom := COALESCE((v_cupom_res->>'desconto_calculado')::numeric, 0);
    v_campanha_id := (v_cupom_res->>'campanha_id')::bigint;
    v_total := GREATEST(0, v_subtotal - v_desconto_cupom);

    UPDATE public.pedidos
    SET total = v_total,
        desconto_cupom = v_desconto_cupom,
        campanha_id = v_campanha_id,
        cupom_codigo = v_cupom_res->>'cupom_codigo',
        faixa_tolerancia_aplicada = v_tolerancia_usada,
        faixa_tolerancia_detalhe = CASE
          WHEN v_tolerancia_usada THEN jsonb_build_object('carrinho_iniciado_em', v_carrinho_iniciado_em, 'aplicado_em', v_agora)
          ELSE NULL
        END
    WHERE id = v_pedido_id;

    INSERT INTO public.campanha_usos (campanha_id, pedido_id, cliente_id, valor_receita, created_at)
    VALUES (v_campanha_id, v_pedido_id, v_cliente_id, v_total, now());

    UPDATE public.campanhas
    SET usos_registrados = (SELECT COUNT(*) FROM public.campanha_usos WHERE campanha_id = v_campanha_id),
        receita_atribuida = (SELECT COALESCE(SUM(valor_receita), 0) FROM public.campanha_usos WHERE campanha_id = v_campanha_id)
    WHERE id = v_campanha_id;
  ELSE
    UPDATE public.pedidos
    SET total = v_total,
        faixa_tolerancia_aplicada = v_tolerancia_usada,
        faixa_tolerancia_detalhe = CASE
          WHEN v_tolerancia_usada THEN jsonb_build_object('carrinho_iniciado_em', v_carrinho_iniciado_em, 'aplicado_em', v_agora)
          ELSE NULL
        END
    WHERE id = v_pedido_id;
  END IF;

  RETURN jsonb_build_object(
    'sucesso', true,
    'pedido_id', v_pedido_id,
    'numero_pedido', v_numero_pedido,
    'pedido_token', v_pedido_token,
    'mesa_codigo', 'RETIRADA',
    'status', v_status_inicial,
    'status_pagamento', 'pendente',
    'forma_pagamento', v_forma_pagamento,
    'retirada_em', v_retirada_em,
    'total', v_total,
    'exigir_pagamento', v_exigir_pix
  );
END;
$function$;

-- criar_pedido_totem: CAF-000171
CREATE OR REPLACE FUNCTION public.criar_pedido_totem(
  p_token TEXT,
  p_payload JSONB,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_token_hash TEXT;
  v_totem RECORD;
  v_pedido_id BIGINT;
  v_numero_pedido INT;
  v_pedido_token UUID;
  v_subtotal NUMERIC(10,2) := 0;
  v_total NUMERIC(10,2) := 0;
  v_desconto_cupom NUMERIC(10,2) := 0;
  v_campanha_id BIGINT;
  v_cupom_codigo TEXT;
  v_cupom_res JSONB;
  v_cliente_nome TEXT;
  v_para_viagem BOOLEAN := false;
  v_forma_pagamento TEXT := 'pix';
  v_observacoes TEXT;
  v_status_inicial TEXT := 'aguardando_pagamento';
  v_exigir_pagamento BOOLEAN := true;
  v_item JSONB;
  v_adicional TEXT;
  v_sabor JSONB;
  v_combo_res JSONB := NULL;
  v_produto_record RECORD;
  v_adicional_record RECORD;
  v_sabor_record RECORD;
  v_preco_base NUMERIC(10,2);
  v_preco_unitario NUMERIC(10,2);
  v_pedido_item_id BIGINT;
  v_adicional_permitido BOOLEAN;
  v_itens_count INT := 0;
  v_client_id UUID;
  v_status_retorno TEXT;
  v_exigir_horario BOOLEAN;
  v_is_intervalo BOOLEAN := false;
  v_retirada_em TIMESTAMPTZ := NULL;
  v_carrinho_iniciado_em TIMESTAMPTZ := NULL;
  v_vigente JSONB;
  v_tolerancia_usada BOOLEAN := false;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RAISE EXCEPTION 'TOTEM_REVOGADO: Totem não autenticado.';
  END IF;

  v_token_hash := encode(extensions.digest(trim(p_token), 'sha256'), 'hex');

  SELECT * INTO v_totem
  FROM public.totens
  WHERE token_hash = v_token_hash
  LIMIT 1;

  IF NOT FOUND OR v_totem.ativo IS FALSE THEN
    RAISE EXCEPTION 'TOTEM_REVOGADO: Este totem foi desativado pelo administrador.';
  END IF;

  SELECT COALESCE((valor->>'ativo')::boolean, (valor)::boolean, false)
  INTO v_exigir_horario
  FROM public.configuracoes_sistema
  WHERE chave IN ('pedido_totem_exigir_horario', 'loja_exigir_horario_totem')
  LIMIT 1;

  IF v_exigir_horario IS TRUE THEN
    IF NOT public.loja_esta_aberta(now()) THEN
      RAISE EXCEPTION 'O totem está fora do horário de funcionamento da cafeteria.';
    END IF;
  END IF;

  UPDATE public.totens
  SET ultimo_acesso = now()
  WHERE id = v_totem.id;

  PERFORM public.expirar_pedidos_totem_vencidos();

  IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) <> '' THEN
    BEGIN
      v_client_id := p_idempotency_key::UUID;
      SELECT id, numero_pedido, pedido_token, status, total
      INTO v_pedido_id, v_numero_pedido, v_pedido_token, v_status_retorno, v_total
      FROM public.pedidos
      WHERE client_id = v_client_id;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'sucesso', true,
          'pedido_id', v_pedido_id,
          'numero_pedido', v_numero_pedido,
          'pedido_token', v_pedido_token,
          'status', v_status_retorno,
          'total', v_total,
          'idempotente', true
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_client_id := NULL;
    END;
  END IF;

  v_cliente_nome := TRIM(COALESCE(p_payload->>'cliente_nome', ''));
  IF length(v_cliente_nome) < 2 THEN
    RAISE EXCEPTION 'Por favor, informe seu primeiro nome para chamada no painel.';
  END IF;

  v_para_viagem := COALESCE((p_payload->>'para_viagem')::boolean, false);
  v_forma_pagamento := LOWER(TRIM(COALESCE(p_payload->>'forma_pagamento', 'pix')));
  IF v_forma_pagamento NOT IN ('pix', 'dinheiro', 'cartao_debito', 'cartao_credito', 'outros') THEN
    v_forma_pagamento := 'pix';
  END IF;

  v_exigir_pagamento := public.fn_deve_exigir_pix_kds();
  IF v_exigir_pagamento THEN
    v_status_inicial := 'aguardando_pagamento';
  ELSE
    v_status_inicial := 'pendente';
  END IF;

  IF p_payload->'itens' IS NULL OR jsonb_array_length(p_payload->'itens') = 0 THEN
    RAISE EXCEPTION 'Adicione pelo menos 1 item ao pedido.';
  END IF;

  IF jsonb_array_length(p_payload->'itens') > 25 THEN
    RAISE EXCEPTION 'Máximo de 25 itens por pedido no totem.';
  END IF;

  v_is_intervalo := COALESCE((p_payload->>'is_intervalo')::boolean, false);
  IF NULLIF(TRIM(COALESCE(p_payload->>'carrinho_iniciado_em', '')), '') IS NOT NULL THEN
    BEGIN
      v_carrinho_iniciado_em := (p_payload->>'carrinho_iniciado_em')::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
      v_carrinho_iniciado_em := NULL;
    END;
  END IF;

  -- CAF-000168: grava o horário da reserva. Valor inválido, passado ou de outro dia
  -- não derruba o pedido: ele segue como pedido para agora.
  IF v_is_intervalo AND NULLIF(TRIM(COALESCE(p_payload->>'retirada_em', '')), '') IS NOT NULL THEN
    BEGIN
      v_retirada_em := (p_payload->>'retirada_em')::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
      v_retirada_em := NULL;
    END;
    IF v_retirada_em <= now() OR v_retirada_em > public.fn_fim_dia_sp() THEN
      v_retirada_em := NULL;
    END IF;
  END IF;

  v_observacoes := LEFT(TRIM(COALESCE(p_payload->>'observacoes', '')), 500);
  v_pedido_token := gen_random_uuid();

  INSERT INTO public.pedidos (
    mesa_codigo, status, status_pagamento, forma_pagamento, observacoes, total,
    cliente_nome, para_viagem, origem, pedido_token, client_id, criado_por_nome,
    is_intervalo, espetaculo_nome, retirada_em
  ) VALUES (
    'BALCÃO', v_status_inicial, 'pendente', v_forma_pagamento, v_observacoes, 0,
    v_cliente_nome, v_para_viagem, 'totem', v_pedido_token, v_client_id, v_totem.nome,
    v_is_intervalo, NULLIF(TRIM(COALESCE(p_payload->>'espetaculo_nome', '')), ''),
    v_retirada_em
  ) RETURNING id, numero_pedido INTO v_pedido_id, v_numero_pedido;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'itens')
  LOOP
    v_combo_res := NULL;
    SELECT p.id, p.nome, p.preco, p.tipo_montagem, COALESCE(c.estacao, 'cozinha') AS estacao
    INTO v_produto_record
    FROM public.produtos p
    LEFT JOIN public.categorias c ON c.id = p.categoria_id
    WHERE p.id = v_item->>'produto_id'
      AND p.ativo = true
      AND p.disponivel = true
      AND COALESCE(p.apenas_encomenda, false) = false;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto indisponível no momento: %', v_item->>'produto_id';
    END IF;

    v_vigente := public.fn_produto_vigente(v_produto_record.id, now(), v_carrinho_iniciado_em, v_is_intervalo, 'totem');
    IF NOT COALESCE((v_vigente->>'disponivel')::boolean, false) THEN
      RAISE EXCEPTION '%', COALESCE(v_vigente->>'motivo', 'Item indisponível neste horário.');
    END IF;
    IF COALESCE((v_vigente->>'tolerancia_aplicada')::boolean, false) THEN
      v_tolerancia_usada := true;
    END IF;

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      v_preco_base := 0;
      -- CAF-000168: sem os 2 sabores o preço saía zerado ou pela metade.
      IF (CASE WHEN jsonb_typeof(v_item->'sabores') = 'array'
               THEN jsonb_array_length(v_item->'sabores') ELSE 0 END) <> 2 THEN
        RAISE EXCEPTION 'Item meio a meio "%" precisa de 2 sabores.', v_produto_record.nome;
      END IF;
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record
        FROM public.produtos
        WHERE id = v_sabor->>'produto_id' AND ativo = true AND disponivel = true;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Sabor esgotado: %', v_sabor->>'produto_id';
        END IF;
        v_preco_base := v_preco_base + ROUND(v_sabor_record.preco * 0.5, 2);
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' THEN
      v_combo_res := public.validar_e_calcular_combo(v_produto_record.id, COALESCE(v_item->'combo_escolhas', '[]'::jsonb));
      IF COALESCE((v_vigente->>'tem_preco_faixa')::boolean, false) THEN
        v_preco_base := (v_vigente->>'preco')::NUMERIC(10,2);
      ELSE
        v_preco_base := (v_combo_res->>'preco_unitario')::NUMERIC(10,2);
      END IF;
    ELSE
      v_preco_base := COALESCE((v_vigente->>'preco')::NUMERIC(10,2), v_produto_record.preco);
    END IF;

    v_preco_unitario := v_preco_base;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT EXISTS (
          SELECT 1 FROM public.produto_adicionais_permitidos
          WHERE produto_id = v_produto_record.id AND adicional_id = v_adicional::text
        ) INTO v_adicional_permitido;

        IF (SELECT COUNT(*) FROM public.produto_adicionais_permitidos WHERE produto_id = v_produto_record.id) > 0 AND NOT v_adicional_permitido THEN
          RAISE EXCEPTION 'Adicional % não permitido para %', v_adicional::text, v_produto_record.nome;
        END IF;

        SELECT preco INTO v_adicional_record
        FROM public.adicionais
        WHERE id = v_adicional::text AND ativo = true;

        IF FOUND THEN
          v_preco_unitario := v_preco_unitario + v_adicional_record.preco;
        END IF;
      END LOOP;
    END IF;

    v_itens_count := GREATEST(1, LEAST(20, COALESCE((v_item->>'quantidade')::int, 1)));

    INSERT INTO public.pedido_itens (
      pedido_id, produto_id, nome_produto, quantidade, preco_base, preco_unitario, observacoes, estacao
    ) VALUES (
      v_pedido_id, v_produto_record.id, v_produto_record.nome, v_itens_count,
      v_preco_base, v_preco_unitario, LEFT(TRIM(COALESCE(v_item->>'observacoes', '')), 500), v_produto_record.estacao
    ) RETURNING id INTO v_pedido_item_id;

    IF v_produto_record.tipo_montagem = 'meio_a_meio' THEN
      FOR v_sabor IN SELECT * FROM jsonb_array_elements(v_item->'sabores')
      LOOP
        SELECT id, nome, preco INTO v_sabor_record FROM public.produtos WHERE id = v_sabor->>'produto_id';
        INSERT INTO public.pedido_item_sabores (pedido_item_id, lado, produto_id, nome, preco)
        VALUES (v_pedido_item_id, v_sabor->>'lado', v_sabor_record.id, v_sabor_record.nome, ROUND(v_sabor_record.preco * 0.5, 2));
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' AND v_combo_res IS NOT NULL THEN
      PERFORM public.fn_inserir_combo_escolhas(v_pedido_item_id, v_combo_res->'componentes');
    END IF;

    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      FOR v_adicional IN SELECT * FROM jsonb_array_elements_text(v_item->'adicionais')
      LOOP
        SELECT id, nome, preco INTO v_adicional_record FROM public.adicionais WHERE id = v_adicional::text;
        IF FOUND THEN
          INSERT INTO public.pedido_item_adicionais (pedido_item_id, adicional_id, nome, preco)
          VALUES (v_pedido_item_id, v_adicional_record.id, v_adicional_record.nome, v_adicional_record.preco);
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  PERFORM public.aplicar_promocoes_pedido(v_pedido_id);

  SELECT COALESCE(SUM(quantidade * preco_unitario - COALESCE(desconto, 0)), 0)
  INTO v_subtotal
  FROM public.pedido_itens
  WHERE pedido_id = v_pedido_id;

  v_total := v_subtotal;
  v_cupom_codigo := UPPER(TRIM(COALESCE(p_payload->>'cupom_codigo', '')));

  IF v_cupom_codigo <> '' THEN
    v_cupom_res := public.validar_cupom(v_cupom_codigo, v_subtotal, NULL);
    IF NOT COALESCE((v_cupom_res->>'valido')::boolean, false) THEN
      RAISE EXCEPTION 'Cupom inválido ou expirado: %', COALESCE(v_cupom_res->>'mensagem', 'Não autorizado.');
    END IF;

    v_desconto_cupom := COALESCE((v_cupom_res->>'desconto_calculado')::numeric, 0);
    v_campanha_id := (v_cupom_res->>'campanha_id')::bigint;
    v_total := GREATEST(0, v_subtotal - v_desconto_cupom);

    UPDATE public.pedidos
    SET total = v_total,
        desconto_cupom = v_desconto_cupom,
        campanha_id = v_campanha_id,
        cupom_codigo = v_cupom_res->>'cupom_codigo',
        faixa_tolerancia_aplicada = v_tolerancia_usada,
        faixa_tolerancia_detalhe = CASE
          WHEN v_tolerancia_usada THEN jsonb_build_object('carrinho_iniciado_em', v_carrinho_iniciado_em, 'aplicado_em', now())
          ELSE NULL
        END
    WHERE id = v_pedido_id;

    INSERT INTO public.campanha_usos (campanha_id, pedido_id, cliente_id, valor_receita, created_at)
    VALUES (v_campanha_id, v_pedido_id, NULL, v_total, now());

    UPDATE public.campanhas
    SET usos_registrados = (SELECT COUNT(*) FROM public.campanha_usos WHERE campanha_id = v_campanha_id),
        receita_atribuida = (SELECT COALESCE(SUM(valor_receita), 0) FROM public.campanha_usos WHERE campanha_id = v_campanha_id)
    WHERE id = v_campanha_id;
  ELSE
    UPDATE public.pedidos
    SET total = v_total,
        faixa_tolerancia_aplicada = v_tolerancia_usada,
        faixa_tolerancia_detalhe = CASE
          WHEN v_tolerancia_usada THEN jsonb_build_object('carrinho_iniciado_em', v_carrinho_iniciado_em, 'aplicado_em', now())
          ELSE NULL
        END
    WHERE id = v_pedido_id;
  END IF;

  RETURN jsonb_build_object(
    'sucesso', true,
    'pedido_id', v_pedido_id,
    'numero_pedido', v_numero_pedido,
    'pedido_token', v_pedido_token,
    'mesa_codigo', 'BALCÃO',
    'status', v_status_inicial,
    'forma_pagamento', v_forma_pagamento,
    'total', v_total,
    'exigir_pagamento', v_exigir_pagamento
  );
END;
$function$;

-- simular_pedido_totem: CAF-000168
CREATE OR REPLACE FUNCTION public.simular_pedido_totem(p_token TEXT, p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_item JSONB;
  v_ord BIGINT;
  v_prod RECORD;
  v_vigente JSONB;
  v_intervalo BOOLEAN := false;
  v_carrinho_iniciado_em TIMESTAMPTZ := NULL;
  v_base NUMERIC(10,2);
  v_unit NUMERIC(10,2);
  v_qtd INT;
  v_linhas JSONB := '[]'::jsonb;
  v_para_promo JSONB := '[]'::jsonb;
  v_promos JSONB;
  v_bruto NUMERIC(10,2) := 0;
  v_desc_promo NUMERIC(10,2) := 0;
  v_subtotal NUMERIC(10,2) := 0;
  v_cupom TEXT;
  v_cupom_res JSONB := NULL;
  v_desc_cupom NUMERIC(10,2) := 0;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 OR NOT EXISTS (
    SELECT 1 FROM public.totens
    WHERE token_hash = encode(extensions.digest(trim(p_token), 'sha256'), 'hex')
      AND ativo IS NOT FALSE
  ) THEN
    RAISE EXCEPTION 'TOTEM_REVOGADO: Totem não autenticado.';
  END IF;

  IF jsonb_typeof(p_payload->'itens') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Informe os itens a simular.';
  END IF;
  IF jsonb_array_length(p_payload->'itens') > 500 THEN
    RAISE EXCEPTION 'Máximo de 500 itens por simulação.';
  END IF;

  v_intervalo := COALESCE((p_payload->>'is_intervalo')::boolean, false);
  BEGIN
    v_carrinho_iniciado_em := NULLIF(TRIM(COALESCE(p_payload->>'carrinho_iniciado_em', '')), '')::TIMESTAMPTZ;
  EXCEPTION WHEN OTHERS THEN
    v_carrinho_iniciado_em := NULL;
  END;

  FOR v_item, v_ord IN
    SELECT e.value, e.ordinality FROM jsonb_array_elements(p_payload->'itens') WITH ORDINALITY AS e
  LOOP
    SELECT id, preco, tipo_montagem INTO v_prod
    FROM public.produtos WHERE id = v_item->>'produto_id' AND ativo = true;
    CONTINUE WHEN NOT FOUND;

    v_vigente := public.fn_produto_vigente(v_prod.id, now(), v_carrinho_iniciado_em, v_intervalo, 'totem');

    IF v_prod.tipo_montagem = 'meio_a_meio' THEN
      IF (CASE WHEN jsonb_typeof(v_item->'sabores') = 'array'
               THEN jsonb_array_length(v_item->'sabores') ELSE 0 END) = 2 THEN
        SELECT COALESCE(SUM(ROUND(p.preco * 0.5, 2)), 0) INTO v_base
        FROM jsonb_array_elements(v_item->'sabores') AS s(sabor)
        JOIN public.produtos p ON p.id = s.sabor->>'produto_id';
      ELSE
        v_base := v_prod.preco;
      END IF;
    ELSIF COALESCE((v_vigente->>'disponivel')::boolean, false)
          AND (v_prod.tipo_montagem <> 'combo' OR COALESCE((v_vigente->>'tem_preco_faixa')::boolean, false)) THEN
      v_base := COALESCE((v_vigente->>'preco')::NUMERIC(10,2), v_prod.preco);
    ELSE
      v_base := v_prod.preco;
    END IF;

    v_unit := v_base;
    IF jsonb_typeof(v_item->'adicionais') = 'array' THEN
      v_unit := v_unit + COALESCE((
        SELECT SUM(a.preco)
        FROM jsonb_array_elements_text(v_item->'adicionais') AS x(id)
        JOIN public.adicionais a ON a.id = x.id AND a.ativo = true
      ), 0);
    END IF;

    v_qtd := GREATEST(1, LEAST(20, COALESCE((v_item->>'quantidade')::int, 1)));
    v_bruto := v_bruto + v_qtd * v_unit;

    v_linhas := v_linhas || jsonb_build_array(jsonb_build_object(
      'index', v_ord - 1,
      'produto_id', v_prod.id,
      'quantidade', v_qtd,
      'preco_base', v_base,
      'preco_unitario', v_unit,
      'total', v_qtd * v_unit
    ));
    v_para_promo := v_para_promo || jsonb_build_array(jsonb_build_object(
      'index', v_ord - 1,
      'produto_id', v_prod.id,
      'quantidade', v_qtd,
      'preco_base_vigente', v_base
    ));
  END LOOP;

  v_promos := public.simular_promocoes(v_para_promo);
  v_desc_promo := COALESCE((v_promos->>'total_desconto')::numeric, 0);
  v_subtotal := v_bruto - v_desc_promo;

  v_cupom := UPPER(TRIM(COALESCE(p_payload->>'cupom_codigo', '')));
  IF v_cupom <> '' THEN
    v_cupom_res := public.validar_cupom(v_cupom, v_subtotal, NULL);
    IF COALESCE((v_cupom_res->>'valido')::boolean, false) THEN
      v_desc_cupom := COALESCE((v_cupom_res->>'desconto_calculado')::numeric, 0);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'itens', v_linhas,
    'descontos', COALESCE(v_promos->'descontos', '[]'::jsonb),
    'subtotal_bruto', v_bruto,
    'desconto_promocoes', v_desc_promo,
    'subtotal', v_subtotal,
    'cupom', v_cupom_res,
    'desconto_cupom', v_desc_cupom,
    'total', GREATEST(0, v_subtotal - v_desc_cupom),
    -- Selos do cardápio: a tabela promocoes não tem produto/categoria (ficam em promocao_itens)
    'promocoes_do_dia', (SELECT COALESCE(jsonb_agg(to_jsonb(p)), '[]'::jsonb) FROM public.promocoes_do_dia() p)
  );
END;
$function$;

-- baixa de estoque: CAF-000136
CREATE OR REPLACE FUNCTION public.fn_baixa_estoque_pedido_item()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_estoque_item_id BIGINT;
  v_tipo_montagem TEXT;
  v_ft RECORD;
  v_has_ficha BOOLEAN := false;
BEGIN
  IF NEW.cancelado = true THEN
    RETURN NEW;
  END IF;

  SELECT tipo_montagem, estoque_item_id INTO v_tipo_montagem, v_estoque_item_id
  FROM public.produtos
  WHERE id = NEW.produto_id;

  -- Meio a meio baixa por pedido_item_sabores; combo baixa por pedido_item_combo_escolhas
  IF v_tipo_montagem IN ('meio_a_meio', 'combo') THEN
    RETURN NEW;
  END IF;

  FOR v_ft IN
    SELECT estoque_item_id, quantidade
    FROM public.fichas_tecnicas
    WHERE produto_id = NEW.produto_id
  LOOP
    v_has_ficha := true;
    INSERT INTO public.estoque_movimentos (
      item_id, tipo, quantidade, pedido_item_id, motivo, criado_por, created_at
    ) VALUES (
      v_ft.estoque_item_id,
      'saida_venda',
      (NEW.quantidade * v_ft.quantidade),
      NEW.id,
      'Venda ' || NEW.nome_produto || ' (Item #' || NEW.id || ')',
      auth.uid(),
      now()
    );
  END LOOP;

  IF NOT v_has_ficha AND v_estoque_item_id IS NOT NULL THEN
    INSERT INTO public.estoque_movimentos (
      item_id, tipo, quantidade, pedido_item_id, motivo, criado_por, created_at
    ) VALUES (
      v_estoque_item_id,
      'saida_venda',
      NEW.quantidade,
      NEW.id,
      'Venda Revenda ' || NEW.nome_produto || ' (Item #' || NEW.id || ')',
      auth.uid(),
      now()
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_baixa_estoque_pedido_item() FROM anon, authenticated, PUBLIC;

-- custo do item: CAF-000032
CREATE OR REPLACE FUNCTION public.fn_gravar_custo_pedido_item()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.custo_unitario IS NULL OR NEW.custo_unitario = 0 THEN
    NEW.custo_unitario := public.fn_calcular_custo_produto(NEW.produto_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gravar_opcoes_pedido_item ON public.pedido_itens;
DROP FUNCTION IF EXISTS public.fn_gravar_opcoes_pedido_item();
DROP FUNCTION IF EXISTS public.salvar_opcoes_produto(TEXT, JSONB);
DROP FUNCTION IF EXISTS public.calcular_item_com_opcoes(TEXT, JSONB);
DROP FUNCTION IF EXISTS public.fn_calcular_custo_item_opcoes(TEXT, UUID[]);
DROP FUNCTION IF EXISTS public.fn_receita_item_opcoes(TEXT, UUID[]);
ALTER TABLE public.pedido_itens DROP COLUMN IF EXISTS opcao_ids;
DROP TABLE IF EXISTS public.pedido_item_opcoes;
DROP TABLE IF EXISTS public.produto_opcao_insumos;
DROP TABLE IF EXISTS public.produto_opcoes;
DROP TABLE IF EXISTS public.produto_opcao_grupos;

DELETE FROM public.app_migrations WHERE versao = '143';
NOTIFY pgrst, 'reload schema';

COMMIT;
