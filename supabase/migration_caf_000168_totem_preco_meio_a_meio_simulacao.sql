-- ==============================================================================
-- Migration CAF-000168: Totem - preço do meio a meio, reserva do intervalo e
-- simulação do total antes de confirmar
--
--  1. Item meio a meio passa a exigir exatamente 2 sabores em TODOS os canais
--     (antes era gravado com preço zero ou pela metade).
--  2. pedido_item_sabores.lado passa a aceitar '1' e '2', enviados pelo Totem e
--     pelo cardápio do cliente (o CHECK só aceitava 'doce' e 'salgado').
--  3. criar_pedido_totem grava retirada_em.
--  4. simular_pedido_totem(token, payload): total com promoções, igual ao gravado.
-- ==============================================================================

BEGIN;

-- 1. Invariante do meio a meio. Trigger adiada até o COMMIT porque as RPCs gravam
--    os sabores depois do item. Vale para criar_pedido, adicionar_itens_pedido,
--    criar_pedido_cliente, criar_pedido_online e criar_pedido_totem, inclusive se
--    forem redefinidas depois. Só alcança itens inseridos daqui em diante.
CREATE OR REPLACE FUNCTION public.fn_exigir_sabores_meio_a_meio()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.pedido_itens WHERE id = NEW.id)
     AND EXISTS (SELECT 1 FROM public.produtos WHERE id = NEW.produto_id AND tipo_montagem = 'meio_a_meio')
     AND (SELECT count(*) FROM public.pedido_item_sabores WHERE pedido_item_id = NEW.id) <> 2 THEN
    RAISE EXCEPTION 'Item meio a meio "%" precisa de 2 sabores.', NEW.nome_produto;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_exigir_sabores_meio_a_meio() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_exigir_sabores_meio_a_meio ON public.pedido_itens;
CREATE CONSTRAINT TRIGGER trg_exigir_sabores_meio_a_meio
  AFTER INSERT ON public.pedido_itens
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.fn_exigir_sabores_meio_a_meio();

-- 2. Lado do sabor
ALTER TABLE public.pedido_item_sabores DROP CONSTRAINT IF EXISTS pedido_item_sabores_lado_check;
ALTER TABLE public.pedido_item_sabores
  ADD CONSTRAINT pedido_item_sabores_lado_check CHECK (lado IN ('doce', 'salgado', '1', '2'));

-- 3. criar_pedido_totem (base: CAF-000151)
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
  v_adicional JSONB;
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

REVOKE EXECUTE ON FUNCTION public.criar_pedido_totem(TEXT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.criar_pedido_totem(TEXT, JSONB, TEXT) TO anon, authenticated, service_role;

-- 4. Mesma regra de promoções, aceitando o preço vigente calculado no servidor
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
        elem->'sabores' AS sabores,
        (elem->>'preco_base_vigente')::NUMERIC(10,2) AS preco_vigente
      FROM jsonb_array_elements(p_itens) WITH ORDINALITY AS t(elem, ord)
    ),
    priced_items AS (
      SELECT
        ri.item_index,
        ri.produto_id,
        ri.quantidade,
        p.categoria_id,
        CASE
          -- CAF-000168: preço por faixa de horário informado por simular_pedido_totem
          WHEN ri.preco_vigente IS NOT NULL THEN ri.preco_vigente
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

-- 5. Simulação do pedido do Totem (somente leitura), autenticada pelo token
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

REVOKE EXECUTE ON FUNCTION public.simular_pedido_totem(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.simular_pedido_totem(TEXT, JSONB) TO anon, authenticated, service_role;

INSERT INTO public.app_migrations (versao, arquivo)
VALUES ('168', 'migration_caf_000168_totem_preco_meio_a_meio_simulacao.sql')
ON CONFLICT (versao) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
