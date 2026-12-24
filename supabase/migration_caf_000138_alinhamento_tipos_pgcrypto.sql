-- ==============================================================================
-- Migration CAF-000138: Alinhamento de tipos ao snapshot de produção,
-- qualificação explícita extensions.* para pgcrypto e hardening de search_path.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Garantir schema extensions e pgcrypto instalados exclusivamente nele
-- ------------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ------------------------------------------------------------------------------
-- 2. RF02: Alinhar cliente_conta_movimentos.fechamento_id (UUID -> fechamentos.id)
--    e unificar public.lancar_movimento_conta com p_fechamento_id UUID
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_data_type TEXT;
BEGIN
  SELECT data_type INTO v_data_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'cliente_conta_movimentos'
    AND column_name = 'fechamento_id';

  IF v_data_type IS NOT NULL AND v_data_type <> 'uuid' THEN
    ALTER TABLE public.cliente_conta_movimentos
      DROP CONSTRAINT IF EXISTS cliente_conta_movimentos_fechamento_id_fkey;
    ALTER TABLE public.cliente_conta_movimentos
      ALTER COLUMN fechamento_id TYPE UUID USING NULL::uuid;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'cliente_conta_movimentos_fechamento_id_fkey'
      AND conrelid = 'public.cliente_conta_movimentos'::regclass
  ) THEN
    ALTER TABLE public.cliente_conta_movimentos
      ADD CONSTRAINT cliente_conta_movimentos_fechamento_id_fkey
      FOREIGN KEY (fechamento_id) REFERENCES public.fechamentos(id) ON DELETE SET NULL;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.lancar_movimento_conta(UUID, TEXT, NUMERIC, BIGINT, BIGINT, TEXT, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.lancar_movimento_conta(UUID, TEXT, NUMERIC, BIGINT, BIGINT, TEXT, TEXT, BOOLEAN, UUID);
DROP FUNCTION IF EXISTS public.lancar_movimento_conta(UUID, TEXT, NUMERIC, BIGINT, UUID, TEXT, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.lancar_movimento_conta(UUID, TEXT, NUMERIC, BIGINT, UUID, TEXT, TEXT, BOOLEAN, UUID);

CREATE OR REPLACE FUNCTION public.lancar_movimento_conta(
  p_cliente_id UUID,
  p_tipo TEXT,
  p_valor NUMERIC,
  p_pedido_id BIGINT DEFAULT NULL,
  p_fechamento_id UUID DEFAULT NULL,
  p_forma_pagamento TEXT DEFAULT NULL,
  p_motivo TEXT DEFAULT NULL,
  p_bypass_limite BOOLEAN DEFAULT false,
  p_fechamento_mesa_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_cliente RECORD;
  v_saldo_atual NUMERIC(10,2) := 0;
  v_novo_saldo NUMERIC(10,2) := 0;
  v_mov_id BIGINT;
  v_user_nome TEXT;
  v_valor_mov NUMERIC(10,2);
BEGIN
  v_role := public.exigir_cargo('barista', 'admin');

  IF p_valor <= 0 AND p_tipo != 'ajuste' THEN
    RAISE EXCEPTION 'O valor do movimento deve ser maior que zero';
  END IF;

  SELECT * INTO v_cliente
  FROM public.clientes
  WHERE id = p_cliente_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cliente não encontrado';
  END IF;

  IF NOT v_cliente.conta_habilitada THEN
    RAISE EXCEPTION 'A conta corrente deste cliente não está habilitada';
  END IF;

  IF p_tipo = 'consumo' THEN
    v_valor_mov := -ABS(p_valor);
  ELSIF p_tipo IN ('pagamento', 'deposito', 'estorno') THEN
    v_valor_mov := ABS(p_valor);
  ELSE
    v_valor_mov := p_valor;
  END IF;

  SELECT COALESCE(SUM(valor), 0.00) INTO v_saldo_atual
  FROM public.cliente_conta_movimentos
  WHERE cliente_id = p_cliente_id;

  v_novo_saldo := v_saldo_atual + v_valor_mov;

  IF v_novo_saldo < -v_cliente.limite_credito THEN
    IF p_bypass_limite THEN
      IF v_role <> 'admin' THEN
        RAISE EXCEPTION 'Acesso negado: apenas administradores podem ignorar o limite de crédito'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      RAISE EXCEPTION 'Limite de crédito excedido. Saldo atual: R$ %, Limite: R$ %, Tentativa: R$ %',
        v_saldo_atual, v_cliente.limite_credito, ABS(p_valor);
    END IF;
  END IF;

  SELECT COALESCE(raw_user_meta_data->>'nome', email) INTO v_user_nome
  FROM auth.users
  WHERE id = auth.uid();

  INSERT INTO public.cliente_conta_movimentos (
    cliente_id, tipo, valor, pedido_id, fechamento_id, fechamento_mesa_id, forma_pagamento, motivo, criado_por, criado_por_nome
  ) VALUES (
    p_cliente_id, p_tipo, v_valor_mov, p_pedido_id, p_fechamento_id, p_fechamento_mesa_id, p_forma_pagamento, p_motivo, auth.uid(), v_user_nome
  ) RETURNING id INTO v_mov_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'movimento_id', v_mov_id,
    'saldo_anterior', v_saldo_atual,
    'novo_saldo', v_novo_saldo,
    'limite_disponivel', (v_cliente.limite_credito + v_novo_saldo)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.lancar_movimento_conta(UUID, TEXT, NUMERIC, BIGINT, UUID, TEXT, TEXT, BOOLEAN, UUID) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.lancar_movimento_conta(UUID, TEXT, NUMERIC, BIGINT, UUID, TEXT, TEXT, BOOLEAN, UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. RF04: Qualificar explicitamente extensions.* nas 8 funções que usam pgcrypto
--    (todas com SET search_path = public, zero chamadas sem schema e zero fallbacks)
-- ------------------------------------------------------------------------------

-- 3.1. fn_gerar_qr_token_mesa
CREATE OR REPLACE FUNCTION public.fn_gerar_qr_token_mesa()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.qr_token IS NULL OR TRIM(NEW.qr_token) = '' THEN
    NEW.qr_token := encode(extensions.gen_random_bytes(8), 'hex');
  END IF;
  RETURN NEW;
END;
$$;

-- 3.2. regenerar_qr_token_mesa
CREATE OR REPLACE FUNCTION public.regenerar_qr_token_mesa(p_mesa_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_novo_token TEXT;
  v_mesa_codigo TEXT;
BEGIN
  IF NOT public.tem_permissao('admin.configuracoes') AND COALESCE(public.get_user_role(), '') <> 'admin' THEN
    RAISE EXCEPTION 'Acesso negado para regenerar QR Code.'
      USING ERRCODE = '42501';
  END IF;

  v_novo_token := encode(extensions.gen_random_bytes(8), 'hex');

  UPDATE public.mesas
  SET qr_token = v_novo_token
  WHERE id = p_mesa_id
  RETURNING codigo INTO v_mesa_codigo;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mesa não encontrada.';
  END IF;

  RETURN jsonb_build_object('sucesso', true, 'mesa_id', p_mesa_id, 'codigo', v_mesa_codigo, 'qr_token', v_novo_token);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.regenerar_qr_token_mesa(BIGINT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.regenerar_qr_token_mesa(BIGINT) TO authenticated, service_role;

-- 3.3. parear_totem
CREATE OR REPLACE FUNCTION public.parear_totem(p_codigo TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_totem RECORD;
  v_raw_token TEXT;
  v_token_hash TEXT;
BEGIN
  IF p_codigo IS NULL OR length(trim(p_codigo)) < 4 THEN
    RAISE EXCEPTION 'Código de pareamento inválido.';
  END IF;

  SELECT * INTO v_totem
  FROM public.totens
  WHERE codigo_pareamento = trim(p_codigo)
    AND ativo = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Código de pareamento inválido, já utilizado ou revogado.';
  END IF;

  v_raw_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := encode(extensions.digest(v_raw_token, 'sha256'), 'hex');

  UPDATE public.totens
  SET token_hash = v_token_hash,
      codigo_pareamento = NULL,
      pareado_em = now(),
      ultimo_acesso = now(),
      updated_at = now()
  WHERE id = v_totem.id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'totem_id', v_totem.id,
    'nome', v_totem.nome,
    'modo_operacao', v_totem.modo_operacao,
    'token', v_raw_token
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.parear_totem(TEXT) TO anon, authenticated, service_role;

-- 3.4. validar_sessao_totem
CREATE OR REPLACE FUNCTION public.validar_sessao_totem(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token_hash TEXT;
  v_totem RECORD;
  v_expiracao_min INT := 15;
  v_aviso_titulo TEXT := '🎭 Hoje no Teatro Univates';
  v_aviso_subtitulo TEXT := 'Peça aqui no totem e retire rápido no balcão!';
  v_animacao_fundo JSONB := '{"tipo":"catalogo","id":"nenhuma"}'::jsonb;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN jsonb_build_object('valido', false, 'motivo', 'TOKEN_AUSENTE');
  END IF;

  v_token_hash := encode(extensions.digest(trim(p_token), 'sha256'), 'hex');

  SELECT * INTO v_totem
  FROM public.totens
  WHERE token_hash = v_token_hash
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valido', false, 'motivo', 'TOKEN_INVALIDO');
  END IF;

  IF v_totem.ativo IS FALSE THEN
    RETURN jsonb_build_object('valido', false, 'motivo', 'TOTEM_REVOGADO');
  END IF;

  UPDATE public.totens
  SET ultimo_acesso = now()
  WHERE id = v_totem.id;

  PERFORM public.expirar_pedidos_totem_vencidos();

  SELECT COALESCE((valor)::text::int, 15) INTO v_expiracao_min
  FROM public.configuracoes_sistema WHERE chave = 'totem_expiracao_pagamento_min';

  SELECT COALESCE(trim(both '"' from (valor)::text), v_aviso_titulo) INTO v_aviso_titulo
  FROM public.configuracoes_sistema WHERE chave = 'totem_aviso_teatro_titulo';

  SELECT COALESCE(trim(both '"' from (valor)::text), v_aviso_subtitulo) INTO v_aviso_subtitulo
  FROM public.configuracoes_sistema WHERE chave = 'totem_aviso_teatro_subtitulo';

  SELECT COALESCE(valor, '{"tipo":"catalogo","id":"nenhuma"}'::jsonb) INTO v_animacao_fundo
  FROM public.configuracoes_sistema WHERE chave = 'totem_animacao_fundo';

  RETURN jsonb_build_object(
    'valido', true,
    'totem_id', v_totem.id,
    'nome', v_totem.nome,
    'modo_operacao', v_totem.modo_operacao,
    'expiracao_pagamento_min', v_expiracao_min,
    'aviso_titulo', v_aviso_titulo,
    'aviso_subtitulo', v_aviso_subtitulo,
    'animacao_fundo', v_animacao_fundo
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.validar_sessao_totem(TEXT) TO anon, authenticated, service_role;

-- 3.5. criar_pedido_totem (corpo integral mais recente da CAF-000136 + extensions.digest)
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

  v_observacoes := LEFT(TRIM(COALESCE(p_payload->>'observacoes', '')), 500);
  v_pedido_token := gen_random_uuid();

  INSERT INTO public.pedidos (
    mesa_codigo,
    status,
    status_pagamento,
    forma_pagamento,
    observacoes,
    total,
    cliente_nome,
    para_viagem,
    origem,
    pedido_token,
    client_id,
    criado_por_nome
  ) VALUES (
    'BALCÃO',
    v_status_inicial,
    'pendente',
    v_forma_pagamento,
    v_observacoes,
    0,
    v_cliente_nome,
    v_para_viagem,
    'totem',
    v_pedido_token,
    v_client_id,
    v_totem.nome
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
          RAISE EXCEPTION 'Sabor esgotado: %', v_sabor->>'produto_id';
        END IF;
        v_preco_base := v_preco_base + ROUND(v_sabor_record.preco * 0.5, 2);
      END LOOP;
    ELSIF v_produto_record.tipo_montagem = 'combo' THEN
      v_combo_res := public.validar_e_calcular_combo(v_produto_record.id, COALESCE(v_item->'combo_escolhas', '[]'::jsonb));
      v_preco_base := (v_combo_res->>'preco_unitario')::NUMERIC(10,2);
    ELSE
      v_preco_base := v_produto_record.preco;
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
      pedido_id,
      produto_id,
      nome_produto,
      quantidade,
      preco_base,
      preco_unitario,
      observacoes,
      estacao
    ) VALUES (
      v_pedido_id,
      v_produto_record.id,
      v_produto_record.nome,
      v_itens_count,
      v_preco_base,
      v_preco_unitario,
      LEFT(TRIM(COALESCE(v_item->>'observacoes', '')), 500),
      v_produto_record.estacao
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
        cupom_codigo = v_cupom_res->>'cupom_codigo'
    WHERE id = v_pedido_id;

    INSERT INTO public.campanha_usos (campanha_id, pedido_id, cliente_id, valor_receita, created_at)
    VALUES (v_campanha_id, v_pedido_id, NULL, v_total, now());

    UPDATE public.campanhas
    SET usos_registrados = (SELECT COUNT(*) FROM public.campanha_usos WHERE campanha_id = v_campanha_id),
        receita_atribuida = (SELECT COALESCE(SUM(valor_receita), 0) FROM public.campanha_usos WHERE campanha_id = v_campanha_id)
    WHERE id = v_campanha_id;
  ELSE
    UPDATE public.pedidos
    SET total = v_total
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

-- 3.6. admin_create_user
CREATE OR REPLACE FUNCTION public.admin_create_user(
  email TEXT,
  password TEXT,
  nome TEXT,
  role_param TEXT,
  pode_dar_desconto_param BOOLEAN DEFAULT false
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_user_id UUID;
  encrypted_pw TEXT;
BEGIN
  PERFORM public.exigir_cargo('admin');

  IF role_param NOT IN ('barista', 'cozinha', 'admin') THEN
    RAISE EXCEPTION 'Role inválida: %', role_param;
  END IF;

  new_user_id := gen_random_uuid();
  encrypted_pw := extensions.crypt(password, extensions.gen_salt('bf'));

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    recovery_sent_at, last_sign_in_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token
  )
  VALUES (
    '00000000-0000-0000-0000-000000000000', new_user_id, 'authenticated', 'authenticated', email, encrypted_pw, now(),
    now(), now(), '{"provider":"email","providers":["email"]}',
    json_build_object('nome', nome, 'role', role_param, 'pode_dar_desconto', pode_dar_desconto_param)::jsonb,
    now(), now(), '', '', '', ''
  );

  INSERT INTO auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  )
  VALUES (
    new_user_id, new_user_id, new_user_id::text,
    json_build_object('sub', new_user_id::text, 'email', email),
    'email', now(), now(), now()
  );

  -- Atualiza explicitamente o perfil com o cargo e permissão definidos pelo admin (CAF-000126)
  UPDATE public.perfis
  SET role = role_param,
      pode_dar_desconto = pode_dar_desconto_param,
      nome = COALESCE(admin_create_user.nome, perfis.nome)
  WHERE id = new_user_id;

  RETURN json_build_object('id', new_user_id, 'email', email, 'nome', nome, 'role', role_param);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_create_user(TEXT, TEXT, TEXT, TEXT, BOOLEAN) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_create_user(TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;

-- 3.7. fn_hash_pin
CREATE OR REPLACE FUNCTION public.fn_hash_pin(p_pin TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_pin IS NULL OR TRIM(p_pin) = '' THEN
    RETURN NULL;
  END IF;
  RETURN extensions.crypt(TRIM(p_pin), extensions.gen_salt('bf', 10));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_hash_pin(TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_hash_pin(TEXT) TO authenticated, service_role;

-- 3.8. validar_pin_autorizacao
CREATE OR REPLACE FUNCTION public.validar_pin_autorizacao(
  p_pin TEXT,
  p_permissao_necessaria TEXT,
  p_motivo TEXT DEFAULT NULL,
  p_contexto JSONB DEFAULT NULL,
  p_autorizador_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_autorizador RECORD;
  v_solicitante_id UUID := auth.uid();
  v_solicitante_nome TEXT;
  v_match BOOLEAN := false;
  r_perfil RECORD;
  v_cur_match BOOLEAN;
  v_token_id UUID;
  v_limite NUMERIC(10,2) := NULL;
BEGIN
  IF p_pin IS NULL OR LENGTH(TRIM(p_pin)) < 4 OR LENGTH(TRIM(p_pin)) > 8 THEN
    RETURN jsonb_build_object('autorizado', false, 'mensagem', 'PIN deve conter entre 4 e 8 dígitos numéricos.');
  END IF;

  IF p_autorizador_id IS NOT NULL THEN
    SELECT p.id, p.nome, p.cargo_id, p.pin_tentativas_erradas, p.pin_bloqueado_ate, p.pin_hash
    INTO v_autorizador
    FROM public.perfis p
    WHERE p.id = p_autorizador_id AND p.ativo = true;

    IF v_autorizador IS NULL THEN
      RETURN jsonb_build_object('autorizado', false, 'mensagem', 'PIN inválido ou colaborador não localizado.');
    END IF;

    IF v_autorizador.pin_bloqueado_ate IS NOT NULL AND v_autorizador.pin_bloqueado_ate > now() THEN
      RETURN jsonb_build_object(
        'autorizado', false,
        'mensagem', 'PIN temporariamente bloqueado por excesso de tentativas. Tente novamente mais tarde.'
      );
    END IF;

    IF v_autorizador.pin_hash IS NOT NULL THEN
      v_match := (extensions.crypt(TRIM(p_pin), v_autorizador.pin_hash) = v_autorizador.pin_hash);
    END IF;

    IF NOT v_match THEN
      UPDATE public.perfis
      SET pin_tentativas_erradas = COALESCE(pin_tentativas_erradas, 0) + 1,
          pin_bloqueado_ate = CASE
            WHEN COALESCE(pin_tentativas_erradas, 0) + 1 >= 5 THEN now() + interval '15 minutes'
            ELSE NULL
          END
      WHERE id = v_autorizador.id;

      RETURN jsonb_build_object('autorizado', false, 'mensagem', 'PIN inválido ou bloqueado.');
    END IF;
  ELSE
    FOR r_perfil IN
      SELECT p.id, p.nome, p.cargo_id, p.pin_tentativas_erradas, p.pin_bloqueado_ate, p.pin_hash
      FROM public.perfis p
      WHERE p.ativo = true
        AND p.pin_hash IS NOT NULL
        AND (p.pin_bloqueado_ate IS NULL OR p.pin_bloqueado_ate <= now())
      ORDER BY p.created_at ASC
    LOOP
      v_cur_match := (extensions.crypt(TRIM(p_pin), r_perfil.pin_hash) = r_perfil.pin_hash);
      IF v_cur_match THEN
        v_autorizador := r_perfil;
        v_match := true;
        EXIT;
      END IF;
    END LOOP;

    IF NOT v_match THEN
      RETURN jsonb_build_object('autorizado', false, 'mensagem', 'PIN inválido ou bloqueado.');
    END IF;
  END IF;

  IF NOT public.tem_permissao(p_permissao_necessaria, v_autorizador.id) THEN
    RETURN jsonb_build_object(
      'autorizado', false,
      'mensagem', 'Colaborador não possui permissão para autorizar esta ação.'
    );
  END IF;

  UPDATE public.perfis
  SET pin_tentativas_erradas = 0,
      pin_bloqueado_ate = NULL
  WHERE id = v_autorizador.id;

  IF v_solicitante_id IS NOT NULL THEN
    SELECT nome INTO v_solicitante_nome FROM public.perfis WHERE id = v_solicitante_id;
  END IF;

  INSERT INTO public.autorizacoes_pin_log (
    solicitante_id,
    solicitante_nome,
    autorizador_id,
    autorizador_nome,
    permissao,
    motivo,
    contexto
  ) VALUES (
    v_solicitante_id,
    COALESCE(v_solicitante_nome, 'Operador'),
    v_autorizador.id,
    v_autorizador.nome,
    p_permissao_necessaria,
    p_motivo,
    p_contexto
  );

  IF p_contexto IS NOT NULL THEN
    IF (p_contexto->>'valor') IS NOT NULL AND (p_contexto->>'valor') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN
      v_limite := (p_contexto->>'valor')::NUMERIC(10,2);
    ELSIF (p_contexto->>'desconto') IS NOT NULL AND (p_contexto->>'desconto') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN
      v_limite := (p_contexto->>'desconto')::NUMERIC(10,2);
    END IF;
  END IF;

  v_token_id := gen_random_uuid();
  INSERT INTO public.autorizacoes_pin_tokens (
    id,
    solicitante_id,
    autorizador_id,
    permissao,
    mesa_codigo,
    valor_limite,
    expira_em
  ) VALUES (
    v_token_id,
    v_solicitante_id,
    v_autorizador.id,
    p_permissao_necessaria,
    p_contexto->>'mesa_codigo',
    v_limite,
    now() + interval '5 minutes'
  );

  RETURN jsonb_build_object(
    'autorizado', true,
    'autorizacao_id', v_token_id,
    'autorizador_id', v_autorizador.id,
    'supervisor_nome', v_autorizador.nome,
    'cargo_id', v_autorizador.cargo_id,
    'cargo_nome', (SELECT nome FROM public.cargos WHERE id = v_autorizador.cargo_id),
    'expira_em', (now() + interval '5 minutes')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.validar_pin_autorizacao(TEXT, TEXT, TEXT, JSONB, UUID) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.validar_pin_autorizacao(TEXT, TEXT, TEXT, JSONB, UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. Garantir defaults de acessos/contador iguais ao snapshot real de produção
-- ------------------------------------------------------------------------------
ALTER TABLE public.acessos ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.contador ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.contador ALTER COLUMN data_referencia SET DEFAULT CURRENT_DATE;

-- ------------------------------------------------------------------------------
-- 5. Garantir search_path fixo em 100% das funções em public (inclui 5 remanescentes)
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND (
        p.proconfig IS NULL
        OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%')
      )
  ) LOOP
    EXECUTE format('ALTER FUNCTION public.%I(%s) SET search_path = public;', r.proname, r.args);
  END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 5b. Alinhar privilégios de public.erros_cliente ao contrato da CAF-000115
-- ------------------------------------------------------------------------------
REVOKE ALL ON TABLE public.erros_cliente FROM anon, PUBLIC;
GRANT SELECT ON TABLE public.erros_cliente TO authenticated;
GRANT ALL ON TABLE public.erros_cliente TO service_role;

-- ------------------------------------------------------------------------------
-- 6. Registro da migration 138 em app_migrations
-- ------------------------------------------------------------------------------
INSERT INTO public.app_migrations (versao, arquivo)
VALUES ('138', 'migration_caf_000138_alinhamento_tipos_pgcrypto.sql')
ON CONFLICT (versao) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
