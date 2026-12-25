-- =========================================================
-- MIGRATION: CAF-000146 - Capacidade por janela do intervalo e tempo estimado dinâmico
-- Implementa: CAF-000146
-- A capacidade nasce DESLIGADA: sem ligar, vale o limite fixo de pedido_online_limite_janela.
-- =========================================================

CREATE TABLE IF NOT EXISTS public.capacidade_producao (
  estacao TEXT NOT NULL CHECK (estacao IN ('bar', 'cozinha')),
  modo TEXT NOT NULL CHECK (modo IN ('normal', 'espetaculo')),
  minutos_por_janela INT NOT NULL CHECK (minutos_por_janela BETWEEN 1 AND 600),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (estacao, modo)
);

ALTER TABLE public.capacidade_producao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.capacidade_producao FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.capacidade_producao TO authenticated;

DROP POLICY IF EXISTS capacidade_producao_select ON public.capacidade_producao;
CREATE POLICY capacidade_producao_select ON public.capacidade_producao FOR SELECT TO authenticated
  USING (public.tem_permissao('admin.configuracoes') OR public.tem_permissao('kds'));

DROP POLICY IF EXISTS capacidade_producao_gestao ON public.capacidade_producao;
CREATE POLICY capacidade_producao_gestao ON public.capacidade_producao FOR ALL TO authenticated
  USING (public.tem_permissao('admin.configuracoes'))
  WITH CHECK (public.tem_permissao('admin.configuracoes'));

INSERT INTO public.configuracoes_sistema (chave, valor)
VALUES
  ('capacidade_dinamica_ativa', 'false'::jsonb),
  ('capacidade_reservas_pausadas', 'false'::jsonb),
  ('capacidade_janela_normal_min', '15'::jsonb),
  ('capacidade_janela_intervalo_min', '5'::jsonb),
  ('capacidade_intervalo_duracao_min', '20'::jsonb),
  ('capacidade_tempo_minimo_min', '10'::jsonb)
ON CONFLICT (chave) DO NOTHING;

-- Leitura tolerante: valor pode estar gravado como número, booleano ou texto JSON
CREATE OR REPLACE FUNCTION public.fn_config_texto(p_chave TEXT, p_padrao TEXT)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT NULLIF(valor #>> '{}', '') FROM public.configuracoes_sistema WHERE chave = p_chave), p_padrao);
$$;

CREATE OR REPLACE FUNCTION public.fn_capacidade_ativa()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.fn_config_texto('capacidade_dinamica_ativa', 'false') = 'true';
$$;

CREATE OR REPLACE FUNCTION public.fn_modo_capacidade(p_data DATE)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN public.fn_config_texto('espetaculo_ativo', 'false') = 'true'
     AND public.fn_config_texto('espetaculo_data', p_data::text) = p_data::text
    THEN 'espetaculo' ELSE 'normal' END;
$$;

-- Janela que contém o instante: 5 min durante o intervalo do dia de espetáculo, 15 min no resto
CREATE OR REPLACE FUNCTION public.fn_janela_retirada(p_quando TIMESTAMPTZ)
RETURNS TABLE (inicio TIMESTAMPTZ, fim TIMESTAMPTZ, modo TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_local TIMESTAMP := p_quando AT TIME ZONE 'America/Sao_Paulo';
  v_dia TIMESTAMP := date_trunc('day', p_quando AT TIME ZONE 'America/Sao_Paulo');
  v_min INT;
  v_normal INT := GREATEST(5, public.fn_config_texto('capacidade_janela_normal_min', '15')::int);
  v_curta INT := GREATEST(1, public.fn_config_texto('capacidade_janela_intervalo_min', '5')::int);
  v_duracao INT := GREATEST(0, public.fn_config_texto('capacidade_intervalo_duracao_min', '20')::int);
  v_int INT;
  v_ini INT;
  v_fim INT;
BEGIN
  modo := public.fn_modo_capacidade(v_local::date);
  v_min := EXTRACT(HOUR FROM v_local)::int * 60 + EXTRACT(MINUTE FROM v_local)::int;
  v_ini := (v_min / v_normal) * v_normal;
  v_fim := v_ini + v_normal;

  IF modo = 'espetaculo' THEN
    v_int := split_part(public.fn_config_texto('espetaculo_horario_intervalo', '21:00'), ':', 1)::int * 60
           + split_part(public.fn_config_texto('espetaculo_horario_intervalo', '21:00'), ':', 2)::int;
    IF v_min >= v_int AND v_min < v_int + v_duracao THEN
      v_ini := v_int + ((v_min - v_int) / v_curta) * v_curta;
      v_fim := LEAST(v_ini + v_curta, v_int + v_duracao);
    ELSIF v_min < v_int THEN
      v_fim := LEAST(v_fim, v_int);
    ELSE
      v_ini := GREATEST(v_ini, v_int + v_duracao);
    END IF;
  END IF;

  inicio := (v_dia + make_interval(mins => v_ini)) AT TIME ZONE 'America/Sao_Paulo';
  fim := (v_dia + make_interval(mins => v_fim)) AT TIME ZONE 'America/Sao_Paulo';
  RETURN NEXT;
END;
$$;

-- RF02: minutos de preparo por estação. Itens no formato do payload dos pedidos.
CREATE OR REPLACE FUNCTION public.fn_carga_pedido(p_itens JSONB)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_item JSONB;
  v_comp JSONB;
  v_prod RECORD;
  v_qtd INT;
  v_carga JSONB := '{}'::jsonb;
  v_partes JSONB;
BEGIN
  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' THEN
    RETURN v_carga;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens)
  LOOP
    v_qtd := GREATEST(1, LEAST(20, COALESCE((v_item->>'quantidade')::int, 1)));
    SELECT p.id, p.tipo_montagem INTO v_prod FROM public.produtos p WHERE p.id = v_item->>'produto_id';
    IF NOT FOUND THEN CONTINUE; END IF;

    IF v_prod.tipo_montagem = 'combo' THEN
      BEGIN
        v_partes := public.validar_e_calcular_combo(v_prod.id, COALESCE(v_item->'combo_escolhas', '[]'::jsonb))->'componentes';
      EXCEPTION WHEN OTHERS THEN
        v_partes := NULL;  -- escolha inválida: quem recusa é a criação do pedido
      END;
    ELSE
      v_partes := NULL;
    END IF;
    v_partes := COALESCE(v_partes, jsonb_build_array(jsonb_build_object('produto_id', v_prod.id, 'quantidade', 1)));

    FOR v_comp IN SELECT * FROM jsonb_array_elements(v_partes)
    LOOP
      SELECT COALESCE(c.estacao, 'cozinha') AS estacao, COALESCE(p.tempo_alvo_min, c.tempo_alvo_min, 5) AS tempo
      INTO v_prod
      FROM public.produtos p LEFT JOIN public.categorias c ON c.id = p.categoria_id
      WHERE p.id = v_comp->>'produto_id';
      IF NOT FOUND THEN CONTINUE; END IF;
      v_carga := jsonb_set(v_carga, ARRAY[v_prod.estacao], to_jsonb(
        COALESCE((v_carga->>v_prod.estacao)::int, 0)
        + v_prod.tempo * v_qtd * GREATEST(1, COALESCE((v_comp->>'quantidade')::int, 1))));
    END LOOP;
  END LOOP;
  RETURN v_carga;
END;
$$;

-- Carga já gravada: reservas cuja retirada cai na janela e consumo imediato (RF07) criado nela
CREATE OR REPLACE FUNCTION public.fn_carga_janela(p_inicio TIMESTAMPTZ, p_fim TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH itens AS (
    SELECT pi.id, pi.quantidade, pi.produto_id, COALESCE(pi.estacao, 'cozinha') AS estacao
    FROM public.pedidos p
    JOIN public.pedido_itens pi ON pi.pedido_id = p.id
    WHERE p.status <> 'cancelado'
      AND pi.cancelado_em IS NULL
      AND COALESCE(p.retirada_em, p.created_at) >= p_inicio
      AND COALESCE(p.retirada_em, p.created_at) < p_fim
  ), partes AS (
    SELECT COALESCE(e.estacao, i.estacao) AS estacao,
           COALESCE(e.produto_id, i.produto_id) AS produto_id,
           i.quantidade * COALESCE(e.quantidade, 1) AS quantidade
    FROM itens i
    LEFT JOIN public.pedido_item_combo_escolhas e ON e.pedido_item_id = i.id
  ), soma AS (
    SELECT pa.estacao, SUM(pa.quantidade * COALESCE(pr.tempo_alvo_min, c.tempo_alvo_min, 5))::int AS minutos
    FROM partes pa
    LEFT JOIN public.produtos pr ON pr.id = pa.produto_id
    LEFT JOIN public.categorias c ON c.id = pr.categoria_id
    GROUP BY pa.estacao
  )
  SELECT COALESCE(jsonb_object_agg(estacao, minutos), '{}'::jsonb) FROM soma;
$$;

-- Capacidade da janela em minutos; NULL = estação sem limite configurado.
-- O valor do admin se refere à janela padrão do modo; janelas maiores ou menores são proporcionais.
CREATE OR REPLACE FUNCTION public.fn_capacidade_janela(p_estacao TEXT, p_modo TEXT, p_inicio TIMESTAMPTZ, p_fim TIMESTAMPTZ)
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT cp.minutos_por_janela
         * (EXTRACT(EPOCH FROM (p_fim - p_inicio)) / 60.0)
         / CASE p_modo
             WHEN 'espetaculo' THEN GREATEST(1, public.fn_config_texto('capacidade_janela_intervalo_min', '5')::int)
             ELSE GREATEST(5, public.fn_config_texto('capacidade_janela_normal_min', '15')::int)
           END
  FROM public.capacidade_producao cp
  WHERE cp.estacao = p_estacao AND cp.modo = p_modo;
$$;

-- Cabe? A estação mais exigida decide. Um pedido sozinho maior que a janela só entra em janela vazia.
CREATE OR REPLACE FUNCTION public.fn_cabe_na_janela(p_quando TIMESTAMPTZ, p_carga JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_j RECORD;
  v_ocupada JSONB;
  v_est TEXT;
  v_cap NUMERIC;
BEGIN
  SELECT * INTO v_j FROM public.fn_janela_retirada(p_quando);
  v_ocupada := public.fn_carga_janela(v_j.inicio, v_j.fim);
  FOR v_est IN SELECT jsonb_object_keys(COALESCE(p_carga, '{}'::jsonb))
  LOOP
    v_cap := public.fn_capacidade_janela(v_est, v_j.modo, v_j.inicio, v_j.fim);
    IF v_cap IS NOT NULL
       AND COALESCE((v_ocupada->>v_est)::numeric, 0) + (p_carga->>v_est)::numeric > v_cap THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END;
$$;

-- Próximas janelas livres do mesmo dia (RF09)
CREATE OR REPLACE FUNCTION public.fn_proximas_janelas_livres(p_depois TIMESTAMPTZ, p_carga JSONB, p_limite INT DEFAULT 2)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_j RECORD;
  v_t TIMESTAMPTZ;
  v_res JSONB := '[]'::jsonb;
BEGIN
  SELECT * INTO v_j FROM public.fn_janela_retirada(p_depois);
  v_t := v_j.fim;
  WHILE jsonb_array_length(v_res) < p_limite
    AND (v_t AT TIME ZONE 'America/Sao_Paulo')::date = (p_depois AT TIME ZONE 'America/Sao_Paulo')::date
  LOOP
    SELECT * INTO v_j FROM public.fn_janela_retirada(v_t);
    IF public.loja_esta_aberta(v_j.inicio) AND public.fn_cabe_na_janela(v_j.inicio, p_carga) THEN
      v_res := v_res || to_jsonb(to_char(v_j.inicio AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI'));
    END IF;
    v_t := v_j.fim;
  END LOOP;
  RETURN v_res;
END;
$$;

-- RF03: chamada dentro da transação do pedido, antes de gravar; o lock vale até o commit
CREATE OR REPLACE FUNCTION public.fn_reservar_capacidade(p_retirada TIMESTAMPTZ, p_carga JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_j RECORD;
BEGIN
  IF public.fn_config_texto('capacidade_reservas_pausadas', 'false') = 'true' THEN
    RAISE EXCEPTION 'As reservas de horário estão pausadas no momento. Peça no balcão.';
  END IF;
  SELECT * INTO v_j FROM public.fn_janela_retirada(p_retirada);
  PERFORM pg_advisory_xact_lock(hashtext('capacidade_janela_' || v_j.inicio::text));
  IF NOT public.fn_cabe_na_janela(p_retirada, p_carga) THEN
    RAISE EXCEPTION 'Este horário está lotado. Escolha outro, por favor.'
      USING HINT = 'CAPACIDADE_JANELA',
            DETAIL = public.fn_proximas_janelas_livres(p_retirada, p_carga)::text;
  END IF;
END;
$$;

-- RF06: fila pendente do KDS / capacidade por minuto + preparo do próprio pedido, em múltiplos de 5
CREATE OR REPLACE FUNCTION public.fn_tempo_estimado_retirada(p_carga JSONB, p_agora TIMESTAMPTZ DEFAULT now())
RETURNS INT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_j RECORD;
  v_est TEXT;
  v_fila NUMERIC;
  v_cap NUMERIC;
  v_max NUMERIC := 0;
  v_minimo INT := GREATEST(5, public.fn_config_texto('capacidade_tempo_minimo_min', '10')::int);
  v_antecedencia INT := GREATEST(5, public.fn_config_texto('pedido_online_antecedencia_kds_min', '20')::int);
BEGIN
  SELECT * INTO v_j FROM public.fn_janela_retirada(p_agora);
  FOR v_est IN SELECT jsonb_object_keys(COALESCE(p_carga, '{}'::jsonb))
  LOOP
    SELECT COALESCE(SUM(pi.quantidade * COALESCE(pr.tempo_alvo_min, c.tempo_alvo_min, 5)), 0)
    INTO v_fila
    FROM public.pedidos p
    JOIN public.pedido_itens pi ON pi.pedido_id = p.id
    LEFT JOIN public.produtos pr ON pr.id = pi.produto_id
    LEFT JOIN public.categorias c ON c.id = pr.categoria_id
    WHERE p.status NOT IN ('cancelado', 'concluido', 'entregue')
      AND p.created_at >= public.fn_inicio_dia_sp()
      AND (p.retirada_em IS NULL OR p.retirada_em <= p_agora + make_interval(mins => v_antecedencia))
      AND pi.pronto_em IS NULL
      AND pi.cancelado_em IS NULL
      AND COALESCE(pi.estacao, 'cozinha') = v_est;

    v_cap := public.fn_capacidade_janela(v_est, v_j.modo, v_j.inicio, v_j.fim)
             / (EXTRACT(EPOCH FROM (v_j.fim - v_j.inicio)) / 60.0);
    v_max := GREATEST(v_max, (p_carga->>v_est)::numeric + COALESCE(v_fila / NULLIF(v_cap, 0), 0));
  END LOOP;
  RETURN GREATEST(v_minimo, (CEIL(v_max / 5.0) * 5)::int);
END;
$$;

-- RF05 / RNF03: o anônimo recebe só "cabe / não cabe" por janela
CREATE OR REPLACE FUNCTION public.consultar_disponibilidade_janelas(p_data DATE, p_itens JSONB DEFAULT '[]'::jsonb)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_carga JSONB;
  v_j RECORD;
  v_t TIMESTAMPTZ;
  v_fim_dia TIMESTAMPTZ;
  v_pausado BOOLEAN;
  v_janelas JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.fn_capacidade_ativa() THEN
    RETURN jsonb_build_object('ativo', false);
  END IF;
  IF jsonb_typeof(p_itens) = 'array' AND jsonb_array_length(p_itens) > 20 THEN
    RAISE EXCEPTION 'Máximo de 20 itens por consulta.';
  END IF;
  IF p_data IS NULL OR p_data < (now() AT TIME ZONE 'America/Sao_Paulo')::date
     OR p_data > (now() AT TIME ZONE 'America/Sao_Paulo')::date + 60 THEN
    RETURN jsonb_build_object('ativo', true, 'pausado', false, 'janelas', '[]'::jsonb);
  END IF;

  v_pausado := public.fn_config_texto('capacidade_reservas_pausadas', 'false') = 'true';
  v_carga := public.fn_carga_pedido(p_itens);
  v_t := p_data::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_fim_dia := (p_data + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo';

  WHILE v_t < v_fim_dia
  LOOP
    SELECT * INTO v_j FROM public.fn_janela_retirada(v_t);
    IF v_j.inicio > now() AND public.loja_esta_aberta(v_j.inicio) THEN
      v_janelas := v_janelas || jsonb_build_object(
        'inicio', to_char(v_j.inicio AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI'),
        'disponivel', (NOT v_pausado) AND public.fn_cabe_na_janela(v_j.inicio, v_carga));
    END IF;
    v_t := v_j.fim;
  END LOOP;

  RETURN jsonb_build_object(
    'ativo', true,
    'pausado', v_pausado,
    'tempo_estimado_min', public.fn_tempo_estimado_retirada(v_carga),
    'janelas', v_janelas);
END;
$$;

-- RF08: ocupação das janelas do intervalo para a equipe
CREATE OR REPLACE FUNCTION public.consultar_ocupacao_intervalo(p_data DATE DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_data DATE := COALESCE(p_data, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_horario TEXT := public.fn_config_texto('espetaculo_horario_intervalo', '21:00');
  v_t TIMESTAMPTZ;
  v_ate TIMESTAMPTZ;
  v_j RECORD;
  v_janelas JSONB := '[]'::jsonb;
BEGIN
  IF NOT (public.tem_permissao('admin.configuracoes') OR public.tem_permissao('kds')) THEN
    RAISE EXCEPTION 'Sem permissão para ver a ocupação das janelas.';
  END IF;
  v_t := (v_data::text || ' ' || v_horario)::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_ate := v_t + make_interval(mins => GREATEST(0, public.fn_config_texto('capacidade_intervalo_duracao_min', '20')::int));
  WHILE v_t < v_ate
  LOOP
    SELECT * INTO v_j FROM public.fn_janela_retirada(v_t);
    v_janelas := v_janelas || jsonb_build_object(
      'inicio', to_char(v_j.inicio AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI'),
      'carga', public.fn_carga_janela(v_j.inicio, v_j.fim),
      'capacidade', jsonb_strip_nulls(jsonb_build_object(
        'bar', public.fn_capacidade_janela('bar', v_j.modo, v_j.inicio, v_j.fim),
        'cozinha', public.fn_capacidade_janela('cozinha', v_j.modo, v_j.inicio, v_j.fim))));
    v_t := v_j.fim;
  END LOOP;
  RETURN jsonb_build_object(
    'ativo', public.fn_capacidade_ativa(),
    'pausado', public.fn_config_texto('capacidade_reservas_pausadas', 'false') = 'true',
    'modo', public.fn_modo_capacidade(v_data),
    'janelas', v_janelas);
END;
$$;

CREATE OR REPLACE FUNCTION public.pausar_reservas_capacidade(p_pausar BOOLEAN)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.tem_permissao('admin.configuracoes') OR public.tem_permissao('kds')) THEN
    RAISE EXCEPTION 'Sem permissão para pausar reservas.';
  END IF;
  INSERT INTO public.configuracoes_sistema (chave, valor, updated_at)
  VALUES ('capacidade_reservas_pausadas', to_jsonb(COALESCE(p_pausar, false)), now())
  ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, updated_at = now();
END;
$$;

REVOKE EXECUTE ON FUNCTION
  public.fn_config_texto(TEXT, TEXT), public.fn_capacidade_ativa(), public.fn_modo_capacidade(DATE),
  public.fn_janela_retirada(TIMESTAMPTZ), public.fn_carga_pedido(JSONB), public.fn_carga_janela(TIMESTAMPTZ, TIMESTAMPTZ),
  public.fn_capacidade_janela(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ), public.fn_cabe_na_janela(TIMESTAMPTZ, JSONB),
  public.fn_proximas_janelas_livres(TIMESTAMPTZ, JSONB, INT), public.fn_reservar_capacidade(TIMESTAMPTZ, JSONB),
  public.fn_tempo_estimado_retirada(JSONB, TIMESTAMPTZ)
FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.consultar_ocupacao_intervalo(DATE), public.pausar_reservas_capacidade(BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consultar_ocupacao_intervalo(DATE), public.pausar_reservas_capacidade(BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.consultar_disponibilidade_janelas(DATE, JSONB) TO anon, authenticated;

-- criar_pedido_online: base migration_caf_000143_opcoes_produto.sql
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
  v_opcoes_res JSONB;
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
    IF public.fn_capacidade_ativa() THEN
      v_tempo_estimado := public.fn_tempo_estimado_retirada(public.fn_carga_pedido(p_payload->'itens'), v_agora);
    END IF;
    v_retirada_em := v_agora + (v_tempo_estimado || ' minutes')::interval;
  END IF;

  IF public.fn_capacidade_ativa() THEN
    -- CAF-000146: retirada imediata não reserva janela futura; o tempo prometido já considera a fila
    IF v_modo_retirada = 'agendado' THEN
      PERFORM public.fn_reservar_capacidade(v_retirada_em, public.fn_carga_pedido(p_payload->'itens'));
    END IF;
  ELSE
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

    -- CAF-000143: valida os grupos e soma o acréscimo das opções (preço do front é ignorado)
    v_opcoes_res := public.calcular_item_com_opcoes(v_produto_record.id, v_item->'opcoes');
    v_preco_unitario := v_preco_unitario + (v_opcoes_res->>'preco_delta_total')::NUMERIC(10,2);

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
      pedido_id, produto_id, nome_produto, quantidade, preco_base, preco_unitario, observacoes, estacao, opcao_ids
    ) VALUES (
      v_pedido_id, v_produto_record.id, v_produto_record.nome, v_itens_count,
      v_preco_base, v_preco_unitario, LEFT(TRIM(COALESCE(v_item->>'observacoes', '')), 500), v_produto_record.estacao,
      NULLIF(ARRAY(SELECT jsonb_array_elements_text(v_opcoes_res->'opcao_ids')::UUID), '{}'::UUID[])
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

-- criar_pedido_totem: base migration_caf_000143_opcoes_produto.sql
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
  v_opcoes_res JSONB;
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

  -- CAF-000146: o pré-pedido do intervalo no totem também reserva capacidade
  IF v_retirada_em IS NOT NULL AND public.fn_capacidade_ativa() THEN
    PERFORM public.fn_reservar_capacidade(v_retirada_em, public.fn_carga_pedido(p_payload->'itens'));
  END IF;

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

    -- CAF-000143: valida os grupos e soma o acréscimo das opções (preço do front é ignorado)
    v_opcoes_res := public.calcular_item_com_opcoes(v_produto_record.id, v_item->'opcoes');
    v_preco_unitario := v_preco_unitario + (v_opcoes_res->>'preco_delta_total')::NUMERIC(10,2);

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
      pedido_id, produto_id, nome_produto, quantidade, preco_base, preco_unitario, observacoes, estacao, opcao_ids
    ) VALUES (
      v_pedido_id, v_produto_record.id, v_produto_record.nome, v_itens_count,
      v_preco_base, v_preco_unitario, LEFT(TRIM(COALESCE(v_item->>'observacoes', '')), 500), v_produto_record.estacao,
      NULLIF(ARRAY(SELECT jsonb_array_elements_text(v_opcoes_res->'opcao_ids')::UUID), '{}'::UUID[])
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
