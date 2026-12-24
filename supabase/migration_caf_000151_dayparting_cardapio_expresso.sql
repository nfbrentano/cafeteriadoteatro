-- ==============================================================================
-- Migration CAF-000151: Cardápio e preço por horário (dayparting) e cardápio
-- expresso do intervalo
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Tabela de faixas de horário (RF01)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.faixas_horario (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL,
  dias_semana SMALLINT[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}'::smallint[],
  hora_inicio TIME NOT NULL,
  hora_fim TIME NOT NULL,
  ativo BOOLEAN NOT NULL DEFAULT true,
  ordem INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT faixas_horario_dias_validos CHECK (
    dias_semana <@ ARRAY[0,1,2,3,4,5,6]::smallint[]
  )
);

ALTER TABLE public.faixas_horario ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'faixas_horario' AND policyname = 'faixas_horario_select_public'
  ) THEN
    CREATE POLICY faixas_horario_select_public ON public.faixas_horario
      FOR SELECT USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'faixas_horario' AND policyname = 'faixas_horario_write_admin'
  ) THEN
    CREATE POLICY faixas_horario_write_admin ON public.faixas_horario
      FOR ALL TO authenticated
      USING (public.get_user_role() = 'admin' OR public.tem_permissao('admin.cardapio'))
      WITH CHECK (public.get_user_role() = 'admin' OR public.tem_permissao('admin.cardapio'));
  END IF;
END $$;

GRANT SELECT ON public.faixas_horario TO anon, authenticated, service_role;
GRANT ALL ON public.faixas_horario TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. Vínculos e flags expresso em categorias, produtos, preços e pedidos
-- ------------------------------------------------------------------------------
ALTER TABLE public.categorias
  ADD COLUMN IF NOT EXISTS disponivel_em_faixas UUID[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS expresso BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.produtos
  ADD COLUMN IF NOT EXISTS disponivel_em_faixas UUID[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS expresso BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.produto_precos_faixa (
  id BIGSERIAL PRIMARY KEY,
  produto_id TEXT NOT NULL REFERENCES public.produtos(id) ON DELETE CASCADE,
  faixa_id UUID NOT NULL REFERENCES public.faixas_horario(id) ON DELETE CASCADE,
  preco NUMERIC(10,2) NOT NULL CHECK (preco >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_produto_preco_faixa UNIQUE (produto_id, faixa_id)
);

CREATE INDEX IF NOT EXISTS idx_produto_precos_faixa_produto ON public.produto_precos_faixa(produto_id);
CREATE INDEX IF NOT EXISTS idx_produto_precos_faixa_faixa ON public.produto_precos_faixa(faixa_id);

ALTER TABLE public.produto_precos_faixa ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'produto_precos_faixa' AND policyname = 'produto_precos_faixa_select_public'
  ) THEN
    CREATE POLICY produto_precos_faixa_select_public ON public.produto_precos_faixa
      FOR SELECT USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'produto_precos_faixa' AND policyname = 'produto_precos_faixa_write_admin'
  ) THEN
    CREATE POLICY produto_precos_faixa_write_admin ON public.produto_precos_faixa
      FOR ALL TO authenticated
      USING (public.get_user_role() = 'admin' OR public.tem_permissao('admin.cardapio'))
      WITH CHECK (public.get_user_role() = 'admin' OR public.tem_permissao('admin.cardapio'));
  END IF;
END $$;

GRANT SELECT ON public.produto_precos_faixa TO anon, authenticated, service_role;
GRANT ALL ON public.produto_precos_faixa TO authenticated, service_role;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS faixa_tolerancia_aplicada BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS faixa_tolerancia_detalhe JSONB;

-- ------------------------------------------------------------------------------
-- 3. Helpers de avaliação no fuso America/Sao_Paulo (RNF01)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_formatar_hora_faixa(p_hora TIME)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN EXTRACT(MINUTE FROM p_hora) = 0 THEN EXTRACT(HOUR FROM p_hora)::int::text || 'h'
    ELSE EXTRACT(HOUR FROM p_hora)::int::text || 'h' || lpad(EXTRACT(MINUTE FROM p_hora)::int::text, 2, '0')
  END;
$$;

CREATE OR REPLACE FUNCTION public.fn_faixa_horario_ativa(
  p_faixa_id UUID,
  p_momento TIMESTAMPTZ DEFAULT now()
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_faixa RECORD;
  v_sp TIMESTAMP;
  v_dow SMALLINT;
  v_hora TIME;
BEGIN
  SELECT * INTO v_faixa
  FROM public.faixas_horario
  WHERE id = p_faixa_id AND ativo = true;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_sp := p_momento AT TIME ZONE 'America/Sao_Paulo';
  v_dow := EXTRACT(DOW FROM v_sp)::SMALLINT;
  v_hora := v_sp::TIME;

  IF NOT (v_dow = ANY(v_faixa.dias_semana)) THEN
    RETURN false;
  END IF;

  IF v_faixa.hora_inicio <= v_faixa.hora_fim THEN
    RETURN v_hora >= v_faixa.hora_inicio AND v_hora < v_faixa.hora_fim;
  ELSE
    -- Faixa que cruza meia-noite (ex.: 22:00 às 02:00)
    RETURN v_hora >= v_faixa.hora_inicio OR v_hora < v_faixa.hora_fim;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_intervalo_expresso_ativo(
  p_momento TIMESTAMPTZ DEFAULT now()
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_ativo BOOLEAN := false;
  v_nome TEXT := '';
  v_data TEXT := '';
  v_horario TEXT := '21:00';
  v_sp TIMESTAMP;
  v_hoje TEXT;
  v_hora_sp TIME;
  v_inicio TIME;
  v_mins_atual INT;
  v_mins_inicio INT;
BEGIN
  SELECT COALESCE((valor)::text ~* 'true', false)
  INTO v_ativo
  FROM public.configuracoes_sistema
  WHERE chave = 'espetaculo_ativo'
  LIMIT 1;

  IF NOT COALESCE(v_ativo, false) THEN
    RETURN false;
  END IF;

  SELECT trim(both '"' from COALESCE(valor::text, '')) INTO v_nome
  FROM public.configuracoes_sistema WHERE chave = 'espetaculo_nome' LIMIT 1;

  IF COALESCE(v_nome, '') = '' THEN
    RETURN false;
  END IF;

  SELECT trim(both '"' from COALESCE(valor::text, '')) INTO v_data
  FROM public.configuracoes_sistema WHERE chave = 'espetaculo_data' LIMIT 1;

  SELECT COALESCE(NULLIF(trim(both '"' from COALESCE(valor::text, '')), ''), '21:00') INTO v_horario
  FROM public.configuracoes_sistema WHERE chave = 'espetaculo_horario_intervalo' LIMIT 1;

  v_sp := p_momento AT TIME ZONE 'America/Sao_Paulo';
  v_hoje := to_char(v_sp, 'YYYY-MM-DD');

  IF COALESCE(v_data, '') <> '' AND v_data <> v_hoje THEN
    RETURN false;
  END IF;

  BEGIN
    v_inicio := v_horario::TIME;
  EXCEPTION WHEN OTHERS THEN
    RETURN false;
  END;

  v_hora_sp := v_sp::TIME;
  v_mins_atual := EXTRACT(HOUR FROM v_hora_sp)::int * 60 + EXTRACT(MINUTE FROM v_hora_sp)::int;
  v_mins_inicio := EXTRACT(HOUR FROM v_inicio)::int * 60 + EXTRACT(MINUTE FROM v_inicio)::int;

  RETURN v_mins_atual >= v_mins_inicio AND v_mins_atual <= (v_mins_inicio + 120);
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. RF03: fn_produto_vigente(produto_id, momento, carrinho_iniciado_em, is_intervalo, canal)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_produto_vigente(
  p_produto_id TEXT,
  p_momento TIMESTAMPTZ DEFAULT now(),
  p_carrinho_iniciado_em TIMESTAMPTZ DEFAULT NULL,
  p_is_intervalo BOOLEAN DEFAULT false,
  p_canal TEXT DEFAULT 'cliente'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_prod RECORD;
  v_faixas_vinculadas UUID[];
  v_expresso BOOLEAN := false;
  v_momento TIMESTAMPTZ := COALESCE(p_momento, now());
  v_momento_efetivo TIMESTAMPTZ;
  v_tolerancia_valida BOOLEAN := false;
  v_tolerancia_aplicada BOOLEAN := false;
  v_disp_agora BOOLEAN := true;
  v_disp_inicio BOOLEAN := true;
  v_preco_agora NUMERIC(10,2);
  v_preco_inicio NUMERIC(10,2);
  v_tem_preco_agora BOOLEAN := false;
  v_tem_preco_inicio BOOLEAN := false;
  v_faixa_nome TEXT := NULL;
  v_faixa_msg RECORD;
  v_motivo TEXT := NULL;
  v_intervalo_ativo BOOLEAN := false;
BEGIN
  SELECT
    p.id,
    p.nome,
    p.preco,
    p.ativo,
    p.disponivel,
    p.expresso AS prod_expresso,
    p.disponivel_em_faixas AS prod_faixas,
    COALESCE(c.expresso, false) AS cat_expresso,
    COALESCE(c.disponivel_em_faixas, '{}'::uuid[]) AS cat_faixas
  INTO v_prod
  FROM public.produtos p
  LEFT JOIN public.categorias c ON c.id = p.categoria_id
  WHERE p.id = p_produto_id;

  IF NOT FOUND OR NOT COALESCE(v_prod.ativo, false) OR NOT COALESCE(v_prod.disponivel, false) THEN
    RETURN jsonb_build_object(
      'disponivel', false,
      'preco', NULL,
      'preco_padrao', NULL,
      'tem_preco_faixa', false,
      'expresso', false,
      'tolerancia_aplicada', false,
      'motivo', format('Produto não encontrado, inativo ou esgotado: %s', p_produto_id)
    );
  END IF;

  v_expresso := COALESCE(v_prod.prod_expresso, false) OR COALESCE(v_prod.cat_expresso, false);

  -- Regra de expresso do intervalo para canais do cliente (RF04, RF05 / CA06, CA08)
  IF COALESCE(p_canal, 'cliente') <> 'pdv' THEN
    v_intervalo_ativo := COALESCE(p_is_intervalo, false) OR public.fn_intervalo_expresso_ativo(v_momento);
    IF v_intervalo_ativo AND NOT v_expresso THEN
      RETURN jsonb_build_object(
        'disponivel', false,
        'preco', v_prod.preco,
        'preco_padrao', v_prod.preco,
        'tem_preco_faixa', false,
        'expresso', false,
        'tolerancia_aplicada', false,
        'motivo', format('O item "%s" não está disponível no cardápio expresso do intervalo.', v_prod.nome)
      );
    END IF;
  END IF;

  -- Faixas efetivas: produto sobrescreve categoria quando não vazio; ambos vazios = disponível o dia todo
  IF COALESCE(cardinality(v_prod.prod_faixas), 0) > 0 THEN
    v_faixas_vinculadas := v_prod.prod_faixas;
  ELSIF COALESCE(cardinality(v_prod.cat_faixas), 0) > 0 THEN
    v_faixas_vinculadas := v_prod.cat_faixas;
  ELSE
    v_faixas_vinculadas := '{}'::uuid[];
  END IF;

  -- Verifica se carrinho_iniciado_em é elegível para tolerância de 2 minutos (RNF02 / CA05 / CA11)
  IF p_carrinho_iniciado_em IS NOT NULL
     AND p_carrinho_iniciado_em <= v_momento
     AND (v_momento - p_carrinho_iniciado_em) <= INTERVAL '2 minutes' THEN
    v_tolerancia_valida := true;
  END IF;

  -- Avaliação no momento atual do servidor
  IF COALESCE(cardinality(v_faixas_vinculadas), 0) > 0 THEN
    SELECT EXISTS (
      SELECT 1
      FROM unnest(v_faixas_vinculadas) AS fid
      WHERE public.fn_faixa_horario_ativa(fid, v_momento)
    ) INTO v_disp_agora;
  END IF;

  SELECT ppf.preco, fh.nome
  INTO v_preco_agora, v_faixa_nome
  FROM public.produto_precos_faixa ppf
  JOIN public.faixas_horario fh ON fh.id = ppf.faixa_id
  WHERE ppf.produto_id = p_produto_id
    AND public.fn_faixa_horario_ativa(ppf.faixa_id, v_momento)
  ORDER BY fh.ordem ASC, ppf.preco ASC
  LIMIT 1;

  v_tem_preco_agora := FOUND;
  IF NOT v_tem_preco_agora THEN
    v_preco_agora := v_prod.preco;
  END IF;

  -- Se dentro da janela de tolerância de 2 min, compara com o início do carrinho
  v_momento_efetivo := v_momento;
  IF v_tolerancia_valida THEN
    IF COALESCE(cardinality(v_faixas_vinculadas), 0) > 0 THEN
      SELECT EXISTS (
        SELECT 1
        FROM unnest(v_faixas_vinculadas) AS fid
        WHERE public.fn_faixa_horario_ativa(fid, p_carrinho_iniciado_em)
      ) INTO v_disp_inicio;
    END IF;

    SELECT ppf.preco
    INTO v_preco_inicio
    FROM public.produto_precos_faixa ppf
    JOIN public.faixas_horario fh ON fh.id = ppf.faixa_id
    WHERE ppf.produto_id = p_produto_id
      AND public.fn_faixa_horario_ativa(ppf.faixa_id, p_carrinho_iniciado_em)
    ORDER BY fh.ordem ASC, ppf.preco ASC
    LIMIT 1;

    v_tem_preco_inicio := FOUND;
    IF NOT v_tem_preco_inicio THEN
      v_preco_inicio := v_prod.preco;
    END IF;

    IF (NOT v_disp_agora AND v_disp_inicio) OR (v_disp_inicio AND v_preco_inicio IS DISTINCT FROM v_preco_agora) THEN
      v_momento_efetivo := p_carrinho_iniciado_em;
      v_disp_agora := v_disp_inicio;
      v_preco_agora := v_preco_inicio;
      v_tem_preco_agora := v_tem_preco_inicio;
      v_tolerancia_aplicada := true;
    END IF;
  END IF;

  IF NOT v_disp_agora THEN
    SELECT fh.hora_inicio, fh.hora_fim, fh.nome
    INTO v_faixa_msg
    FROM unnest(v_faixas_vinculadas) AS fid
    JOIN public.faixas_horario fh ON fh.id = fid AND fh.ativo = true
    ORDER BY fh.ordem ASC, fh.hora_inicio ASC
    LIMIT 1;

    IF FOUND THEN
      v_motivo := format(
        'Item disponível das %s às %s (%s).',
        public.fn_formatar_hora_faixa(v_faixa_msg.hora_inicio),
        public.fn_formatar_hora_faixa(v_faixa_msg.hora_fim),
        v_prod.nome
      );
    ELSE
      v_motivo := format('Item "%s" indisponível neste horário.', v_prod.nome);
    END IF;

    RETURN jsonb_build_object(
      'disponivel', false,
      'preco', v_preco_agora,
      'preco_padrao', v_prod.preco,
      'tem_preco_faixa', v_tem_preco_agora,
      'expresso', v_expresso,
      'tolerancia_aplicada', false,
      'motivo', v_motivo
    );
  END IF;

  RETURN jsonb_build_object(
    'disponivel', true,
    'preco', v_preco_agora,
    'preco_padrao', v_prod.preco,
    'tem_preco_faixa', v_tem_preco_agora,
    'faixa_nome', v_faixa_nome,
    'expresso', v_expresso,
    'tolerancia_aplicada', v_tolerancia_aplicada,
    'motivo', NULL
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_formatar_hora_faixa(TIME) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_faixa_horario_ativa(UUID, TIMESTAMPTZ) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_intervalo_expresso_ativo(TIMESTAMPTZ) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_produto_vigente(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, TEXT) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. Integração nas 5 RPCs de pedido (criar_pedido, adicionar_itens_pedido,
--    criar_pedido_cliente, criar_pedido_online, criar_pedido_totem)
-- ------------------------------------------------------------------------------

-- 5.1 public.criar_pedido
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

REVOKE EXECUTE ON FUNCTION public.criar_pedido(JSONB) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.criar_pedido(JSONB) TO authenticated, service_role;

-- 5.2 public.adicionar_itens_pedido
CREATE OR REPLACE FUNCTION public.adicionar_itens_pedido(p_pedido_id bigint, p_itens jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_role TEXT;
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

REVOKE EXECUTE ON FUNCTION public.adicionar_itens_pedido(bigint, jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.adicionar_itens_pedido(bigint, jsonb) TO authenticated, service_role;

-- 5.3 public.criar_pedido_cliente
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

REVOKE EXECUTE ON FUNCTION public.criar_pedido_cliente(text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.criar_pedido_cliente(text, jsonb, text) TO anon, authenticated, service_role;

-- 5.4 public.criar_pedido_online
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

REVOKE EXECUTE ON FUNCTION public.criar_pedido_online(jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.criar_pedido_online(jsonb, text) TO anon, authenticated, service_role;

-- 5.5 public.criar_pedido_totem (mantém extensions.digest da CAF-000138 + dayparting)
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

  v_observacoes := LEFT(TRIM(COALESCE(p_payload->>'observacoes', '')), 500);
  v_pedido_token := gen_random_uuid();

  INSERT INTO public.pedidos (
    mesa_codigo, status, status_pagamento, forma_pagamento, observacoes, total,
    cliente_nome, para_viagem, origem, pedido_token, client_id, criado_por_nome,
    is_intervalo, espetaculo_nome
  ) VALUES (
    'BALCÃO', v_status_inicial, 'pendente', v_forma_pagamento, v_observacoes, 0,
    v_cliente_nome, v_para_viagem, 'totem', v_pedido_token, v_client_id, v_totem.nome,
    v_is_intervalo, NULLIF(TRIM(COALESCE(p_payload->>'espetaculo_nome', '')), '')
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

-- ------------------------------------------------------------------------------
-- 6. Registro da migration 151
-- ------------------------------------------------------------------------------
INSERT INTO public.app_migrations (versao, arquivo)
VALUES ('151', 'migration_caf_000151_dayparting_cardapio_expresso.sql')
ON CONFLICT (versao) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
