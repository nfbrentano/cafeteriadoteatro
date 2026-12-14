BEGIN;

-- ==============================================================================
-- Migração CAF-000135:
--   1. Gravação e validação de is_intervalo, retirada_em e pedido_origem_id em criar_pedido
--   2. Versionamento de aplicar_promocoes_pedido no manifesto canônico
--   3. RPC somente leitura simular_promocoes(p_itens) alinhada a aplicar_promocoes_pedido
-- ==============================================================================

-- 1. Garantir colunas em public.pedidos (idempotente)
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS is_intervalo BOOLEAN DEFAULT false;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS retirada_em TIMESTAMPTZ;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS pedido_origem_id BIGINT REFERENCES public.pedidos(id) ON DELETE SET NULL;

-- 2. Versionar aplicar_promocoes_pedido(p_pedido_id BIGINT) com cálculo determinístico por produto
CREATE OR REPLACE FUNCTION public.aplicar_promocoes_pedido(p_pedido_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item RECORD;
  v_promo RECORD;
  v_preco_base NUMERIC(10,2);
  v_target_item_id BIGINT;
  v_desconto_item NUMERIC(10,2);
  v_melhor_desconto NUMERIC(10,2);
  v_melhor_promo_id BIGINT;
  v_gratis INT;
BEGIN
  -- Limpar descontos anteriores em itens ativos do pedido para idempotência
  UPDATE public.pedido_itens
  SET promocao_id = NULL,
      desconto = 0
  WHERE pedido_id = p_pedido_id
    AND cancelado = false;

  -- Agrupar itens por produto para calcular volume (regra vigente do servidor)
  FOR v_item IN
    SELECT pi.produto_id,
           SUM(pi.quantidade)::INT AS total_qtd,
           (SELECT pr.categoria_id FROM public.produtos pr WHERE pr.id = pi.produto_id) AS categoria_id
    FROM public.pedido_itens pi
    WHERE pi.pedido_id = p_pedido_id
      AND pi.cancelado = false
    GROUP BY pi.produto_id
  LOOP
    SELECT id, preco_base
    INTO v_target_item_id, v_preco_base
    FROM public.pedido_itens
    WHERE pedido_id = p_pedido_id
      AND produto_id = v_item.produto_id
      AND cancelado = false
    ORDER BY id ASC
    LIMIT 1;

    v_melhor_desconto := 0;
    v_melhor_promo_id := NULL;

    FOR v_promo IN
      SELECT *
      FROM public.promocoes_do_dia() p
      WHERE p.produto_id = v_item.produto_id
         OR (p.categoria_id IS NOT NULL AND p.categoria_id = v_item.categoria_id)
    LOOP
      v_desconto_item := 0;

      IF v_promo.tipo = 'percentual' AND v_promo.percentual IS NOT NULL AND v_promo.percentual > 0 THEN
        v_desconto_item := ROUND((v_item.total_qtd * v_preco_base) * (v_promo.percentual / 100.0), 2);
      ELSIF v_promo.tipo = 'compre_leve'
        AND v_promo.qtd_leva IS NOT NULL AND v_promo.qtd_leva > 0
        AND v_promo.qtd_compra IS NOT NULL AND v_promo.qtd_leva > v_promo.qtd_compra THEN
        v_gratis := FLOOR(v_item.total_qtd / v_promo.qtd_leva)::INT * (v_promo.qtd_leva - v_promo.qtd_compra);
        v_desconto_item := ROUND(v_gratis * v_preco_base, 2);
      ELSIF v_promo.tipo = 'segunda_unidade' AND v_promo.percentual IS NOT NULL AND v_promo.percentual > 0 THEN
        v_desconto_item := ROUND(FLOOR(v_item.total_qtd / 2)::INT * v_preco_base * (v_promo.percentual / 100.0), 2);
      END IF;

      IF v_desconto_item > v_melhor_desconto THEN
        v_melhor_desconto := v_desconto_item;
        v_melhor_promo_id := v_promo.id;
      END IF;
    END LOOP;

    IF v_melhor_promo_id IS NOT NULL AND v_melhor_desconto > 0 AND v_target_item_id IS NOT NULL THEN
      UPDATE public.pedido_itens
      SET promocao_id = v_melhor_promo_id,
          desconto = v_melhor_desconto
      WHERE id = v_target_item_id;
    END IF;
  END LOOP;
END;
$$;

-- 3. RPC somente leitura simular_promocoes(p_itens JSONB) — mesma regra de aplicar_promocoes_pedido
CREATE OR REPLACE FUNCTION public.simular_promocoes(p_itens JSONB)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_grp RECORD;
  v_promo RECORD;
  v_desconto_item NUMERIC(10,2);
  v_melhor_desconto NUMERIC(10,2);
  v_melhor_promo RECORD;
  v_tem_melhor BOOLEAN;
  v_gratis INT;
  v_total_desconto NUMERIC(10,2) := 0;
  v_descontos JSONB := '[]'::jsonb;
BEGIN
  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' OR jsonb_array_length(p_itens) = 0 THEN
    RETURN jsonb_build_object(
      'total_desconto', 0,
      'descontos', '[]'::jsonb
    );
  END IF;

  FOR v_grp IN
    WITH raw_items AS (
      SELECT
        COALESCE((elem->>'index')::INT, (ord - 1)::INT) AS item_index,
        elem->>'produto_id' AS produto_id,
        GREATEST(0, COALESCE((elem->>'quantidade')::INT, 0)) AS quantidade,
        elem->'sabores' AS sabores
      FROM jsonb_array_elements(p_itens) WITH ORDINALITY AS t(elem, ord)
    ),
    priced_items AS (
      SELECT
        ri.item_index,
        ri.produto_id,
        ri.quantidade,
        p.categoria_id,
        CASE
          WHEN p.tipo_montagem = 'meio_a_meio' AND jsonb_typeof(ri.sabores) = 'array' THEN
            COALESCE((
              SELECT SUM(ROUND(ps.preco * 0.5, 2))
              FROM jsonb_array_elements(ri.sabores) AS s(sabor_elem)
              JOIN public.produtos ps ON ps.id = s.sabor_elem->>'produto_id'
            ), p.preco)
          ELSE p.preco
        END::NUMERIC(10,2) AS preco_base
      FROM raw_items ri
      JOIN public.produtos p ON p.id = ri.produto_id
      WHERE ri.quantidade > 0
    ),
    grouped AS (
      SELECT
        pi.produto_id,
        pi.categoria_id,
        SUM(pi.quantidade)::INT AS total_qtd,
        MIN(pi.item_index) AS target_index,
        (ARRAY_AGG(pi.preco_base ORDER BY pi.item_index ASC))[1] AS preco_base
      FROM priced_items pi
      GROUP BY pi.produto_id, pi.categoria_id
    )
    SELECT * FROM grouped ORDER BY target_index ASC
  LOOP
    v_melhor_desconto := 0;
    v_tem_melhor := false;

    FOR v_promo IN
      SELECT *
      FROM public.promocoes_do_dia() p
      WHERE p.produto_id = v_grp.produto_id
         OR (p.categoria_id IS NOT NULL AND p.categoria_id = v_grp.categoria_id)
    LOOP
      v_desconto_item := 0;

      IF v_promo.tipo = 'percentual' AND v_promo.percentual IS NOT NULL AND v_promo.percentual > 0 THEN
        v_desconto_item := ROUND((v_grp.total_qtd * v_grp.preco_base) * (v_promo.percentual / 100.0), 2);
      ELSIF v_promo.tipo = 'compre_leve'
        AND v_promo.qtd_leva IS NOT NULL AND v_promo.qtd_leva > 0
        AND v_promo.qtd_compra IS NOT NULL AND v_promo.qtd_leva > v_promo.qtd_compra THEN
        v_gratis := FLOOR(v_grp.total_qtd / v_promo.qtd_leva)::INT * (v_promo.qtd_leva - v_promo.qtd_compra);
        v_desconto_item := ROUND(v_gratis * v_grp.preco_base, 2);
      ELSIF v_promo.tipo = 'segunda_unidade' AND v_promo.percentual IS NOT NULL AND v_promo.percentual > 0 THEN
        v_desconto_item := ROUND(FLOOR(v_grp.total_qtd / 2)::INT * v_grp.preco_base * (v_promo.percentual / 100.0), 2);
      END IF;

      IF v_desconto_item > v_melhor_desconto THEN
        v_melhor_desconto := v_desconto_item;
        v_melhor_promo := v_promo;
        v_tem_melhor := true;
      END IF;
    END LOOP;

    IF v_tem_melhor AND v_melhor_desconto > 0 THEN
      v_total_desconto := v_total_desconto + v_melhor_desconto;
      v_descontos := v_descontos || jsonb_build_array(
        jsonb_build_object(
          'item_index', v_grp.target_index,
          'produto_id', v_grp.produto_id,
          'promocao_id', v_melhor_promo.id,
          'nome', v_melhor_promo.nome,
          'tipo', v_melhor_promo.tipo,
          'percentual', v_melhor_promo.percentual,
          'qtd_compra', v_melhor_promo.qtd_compra,
          'qtd_leva', v_melhor_promo.qtd_leva,
          'desconto', v_melhor_desconto
        )
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'total_desconto', ROUND(v_total_desconto, 2),
    'descontos', v_descontos
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.simular_promocoes(JSONB) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.simular_promocoes(JSONB) TO authenticated, service_role;

-- 4. Atualizar RPC criar_pedido(p_payload JSONB) para gravar e validar is_intervalo, retirada_em e pedido_origem_id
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
  v_adicional JSONB;
  v_sabor JSONB;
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
BEGIN
  -- Verificar Role
  PERFORM public.exigir_cargo('barista', 'admin');

  v_client_id := (p_payload->>'client_id')::UUID;

  -- Idempotência
  IF v_client_id IS NOT NULL THEN
    SELECT id, total INTO v_pedido_id, v_total FROM public.pedidos WHERE client_id = v_client_id;
    IF FOUND THEN
      RETURN jsonb_build_object('id', v_pedido_id, 'total', v_total, 'idempotent', true);
    END IF;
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

  -- CAF-000135 (RF01 / RNF01 / RNF03): is_intervalo e retirada_em validados no dia operacional (America/Sao_Paulo)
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

  -- CAF-000135 (RF02): pedido_origem_id validado (existe, mesma mesa, não cancelado)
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

  -- Validação de forma de pagamento na conta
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

  -- Inserir itens
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'itens')
  LOOP
    -- Limite de quantidade 1..99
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
    ELSE
      v_preco_base := v_produto_record.preco;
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

  UPDATE public.pedidos SET total = v_total WHERE id = v_pedido_id;

  RETURN jsonb_build_object(
    'id', v_pedido_id,
    'total', v_total,
    'idempotent', false
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.criar_pedido(JSONB) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.criar_pedido(JSONB) TO authenticated, service_role;

-- Registra a migração 135 em public.app_migrations
INSERT INTO public.app_migrations (versao, arquivo)
VALUES ('135', 'migration_caf_000135_intervalo_adicional_promocoes.sql')
ON CONFLICT (versao) DO UPDATE SET arquivo = EXCLUDED.arquivo;

COMMIT;
