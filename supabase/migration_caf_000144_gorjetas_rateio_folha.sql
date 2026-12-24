-- ==============================================================================
-- MIGRATION: CAF-000144 - Gorjetas, rateio da taxa de serviço (Lei 13.419/2017)
--   e relatório para a folha de pagamento
--
-- Implementa:
--   1. Permissão 'admin.gorjetas' (concedida a Admin e Gerente por padrão).
--   2. Tabelas com RLS em 100%:
--      - gorjeta_config (singleton: regime simples/demais, norma coletiva,
--        retenção travada pelo teto legal 20%/33%, critério, taxa cartão, período)
--      - gorjeta_participantes (colaboradores ativos no rateio e pontos)
--      - gorjeta_lancamentos (livro de gorjetas por origem/tipo/forma em centavos)
--      - gorjeta_rateios (fechamentos imutáveis por período)
--      - gorjeta_rateio_itens (parte individual imutável; colaborador lê só a própria)
--   3. Coluna gorjeta_espontanea em public.fechamentos.
--   4. Triggers de validação de teto legal e imutabilidade de período fechado.
--   5. Registro automático em gorjeta_lancamentos por registrar_pagamento_parcial_mesa
--      e fechar_conta_mesa (+ nova fechar_conta_mesa_com_gorjeta e
--      registrar_gorjeta_espontanea).
--   6. Separação entre vendas e gorjetas em fn_calcular_totais_caixa_interno
--      e get_totais_caixa (mantendo dinheiro esperado da gaveta = vendas + gorjetas).
--   7. RPCs de gestão: salvar_config_gorjetas, apurar_rateio_gorjetas,
--      fechar_rateio_gorjetas, estornar_gorjeta_lancamento,
--      listar_colaboradores_gorjetas, obter_minhas_gorjetas.
-- ==============================================================================

BEGIN;

-- 1. Coluna opcional em fechamentos para distinguir gorjeta espontânea da taxa de serviço
ALTER TABLE public.fechamentos
  ADD COLUMN IF NOT EXISTS gorjeta_espontanea NUMERIC(10,2) NOT NULL DEFAULT 0;

-- 2. Permissão 'admin.gorjetas'
INSERT INTO public.cargo_permissoes (cargo_id, permissao)
SELECT id, 'admin.gorjetas'
FROM public.cargos
WHERE nome IN ('Admin', 'Gerente')
ON CONFLICT DO NOTHING;

-- 3. Tabelas -------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.gorjeta_config (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  regime_tributario TEXT NOT NULL DEFAULT 'simples'
    CHECK (regime_tributario IN ('simples', 'demais')),
  norma_coletiva_preve_retencao BOOLEAN NOT NULL DEFAULT false,
  retencao_percentual NUMERIC(5,2) NOT NULL DEFAULT 0
    CHECK (retencao_percentual >= 0 AND retencao_percentual <= 33),
  criterio_rateio TEXT NOT NULL DEFAULT 'partes_iguais'
    CHECK (criterio_rateio IN ('partes_iguais', 'pontos', 'horas')),
  descontar_taxa_cartao BOOLEAN NOT NULL DEFAULT false,
  periodo_padrao TEXT NOT NULL DEFAULT 'mensal'
    CHECK (periodo_padrao IN ('mensal', 'quinzenal')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES public.perfis(id) ON DELETE SET NULL,
  CONSTRAINT gorjeta_config_teto_regime_ck CHECK (
    (regime_tributario = 'simples' AND retencao_percentual <= 20)
    OR (regime_tributario = 'demais' AND retencao_percentual <= 33)
  )
);

INSERT INTO public.gorjeta_config (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.gorjeta_participantes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  colaborador_id UUID NOT NULL UNIQUE REFERENCES public.perfis(id) ON DELETE CASCADE,
  cargo_nome TEXT NOT NULL DEFAULT '',
  pontos NUMERIC(8,2) NOT NULL DEFAULT 1 CHECK (pontos > 0),
  ativo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.gorjeta_rateios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  periodo_inicio DATE NOT NULL,
  periodo_fim DATE NOT NULL,
  regime_tributario TEXT NOT NULL CHECK (regime_tributario IN ('simples', 'demais')),
  norma_coletiva_preve_retencao BOOLEAN NOT NULL,
  retencao_percentual_config NUMERIC(5,2) NOT NULL CHECK (retencao_percentual_config >= 0),
  retencao_percentual_efetivo NUMERIC(5,2) NOT NULL CHECK (retencao_percentual_efetivo >= 0),
  descontar_taxa_cartao BOOLEAN NOT NULL DEFAULT false,
  criterio_rateio TEXT NOT NULL CHECK (criterio_rateio IN ('partes_iguais', 'pontos', 'horas')),
  total_bruto_centavos INT NOT NULL CHECK (total_bruto_centavos >= 0),
  total_taxa_cartao_centavos INT NOT NULL DEFAULT 0 CHECK (total_taxa_cartao_centavos >= 0),
  total_taxa_descontada_centavos INT NOT NULL DEFAULT 0 CHECK (total_taxa_descontada_centavos >= 0),
  total_retencao_centavos INT NOT NULL DEFAULT 0 CHECK (total_retencao_centavos >= 0),
  total_distribuivel_centavos INT NOT NULL CHECK (total_distribuivel_centavos >= 0),
  centavos_residuo INT NOT NULL DEFAULT 0 CHECK (centavos_residuo >= 0),
  residuo_colaborador_id UUID REFERENCES public.perfis(id) ON DELETE SET NULL,
  observacoes TEXT,
  fechado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  fechado_por UUID REFERENCES public.perfis(id) ON DELETE SET NULL,
  CONSTRAINT gorjeta_rateios_periodo_ck CHECK (periodo_fim >= periodo_inicio),
  CONSTRAINT gorjeta_rateios_balanco_ck CHECK (
    total_bruto_centavos = total_taxa_descontada_centavos + total_retencao_centavos + total_distribuivel_centavos
  )
);

CREATE INDEX IF NOT EXISTS idx_gorjeta_rateios_periodo
  ON public.gorjeta_rateios (periodo_inicio, periodo_fim);

CREATE TABLE IF NOT EXISTS public.gorjeta_rateio_itens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rateio_id UUID NOT NULL REFERENCES public.gorjeta_rateios(id) ON DELETE RESTRICT,
  colaborador_id UUID NOT NULL REFERENCES public.perfis(id) ON DELETE RESTRICT,
  colaborador_nome TEXT NOT NULL,
  cargo_nome TEXT NOT NULL DEFAULT '',
  criterio TEXT NOT NULL CHECK (criterio IN ('partes_iguais', 'pontos', 'horas')),
  peso NUMERIC(10,2) NOT NULL CHECK (peso > 0),
  valor_bruto_centavos INT NOT NULL CHECK (valor_bruto_centavos >= 0),
  taxa_cartao_centavos INT NOT NULL DEFAULT 0 CHECK (taxa_cartao_centavos >= 0),
  retencao_centavos INT NOT NULL DEFAULT 0 CHECK (retencao_centavos >= 0),
  valor_liquido_centavos INT NOT NULL CHECK (valor_liquido_centavos >= 0),
  centavo_extra BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT gorjeta_rateio_itens_uk UNIQUE (rateio_id, colaborador_id),
  CONSTRAINT gorjeta_rateio_itens_balanco_ck CHECK (
    valor_bruto_centavos = taxa_cartao_centavos + retencao_centavos + valor_liquido_centavos
  )
);

CREATE INDEX IF NOT EXISTS idx_gorjeta_rateio_itens_colaborador
  ON public.gorjeta_rateio_itens (colaborador_id, rateio_id);

CREATE TABLE IF NOT EXISTS public.gorjeta_lancamentos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  origem TEXT NOT NULL CHECK (origem IN (
    'fechamento_mesa', 'fechamento_parcial', 'pedido_balcao', 'pedido_totem', 'pedido_online'
  )),
  tipo TEXT NOT NULL CHECK (tipo IN ('taxa_servico', 'espontanea')),
  fechamento_id UUID REFERENCES public.fechamentos(id) ON DELETE RESTRICT,
  pedido_id BIGINT REFERENCES public.pedidos(id) ON DELETE RESTRICT,
  forma_pagamento TEXT NOT NULL DEFAULT 'dinheiro' CHECK (forma_pagamento IN (
    'dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'outros', 'conta_cliente'
  )),
  valor_centavos INT NOT NULL CHECK (valor_centavos > 0),
  taxa_cartao_percentual NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (taxa_cartao_percentual >= 0),
  taxa_cartao_centavos INT NOT NULL DEFAULT 0 CHECK (taxa_cartao_centavos >= 0),
  data_operacional DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Sao_Paulo')::date),
  estornado BOOLEAN NOT NULL DEFAULT false,
  estornado_em TIMESTAMPTZ,
  estornado_por UUID REFERENCES public.perfis(id) ON DELETE SET NULL,
  motivo_estorno TEXT,
  rateio_id UUID REFERENCES public.gorjeta_rateios(id) ON DELETE RESTRICT,
  idempotency_key TEXT UNIQUE,
  criado_por UUID REFERENCES public.perfis(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_gorjeta_lanc_fech_tipo_forma
  ON public.gorjeta_lancamentos (fechamento_id, tipo, forma_pagamento)
  WHERE fechamento_id IS NOT NULL AND NOT estornado;

CREATE INDEX IF NOT EXISTS idx_gorjeta_lancamentos_data
  ON public.gorjeta_lancamentos (data_operacional, estornado, rateio_id);

CREATE INDEX IF NOT EXISTS idx_gorjeta_lancamentos_fechamento
  ON public.gorjeta_lancamentos (fechamento_id)
  WHERE fechamento_id IS NOT NULL;

-- 4. Triggers de integridade e imutabilidade -----------------------------------

CREATE OR REPLACE FUNCTION public.fn_gorjeta_config_validar()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_teto NUMERIC(5,2);
BEGIN
  v_teto := CASE WHEN NEW.regime_tributario = 'simples' THEN 20.00 ELSE 33.00 END;
  IF COALESCE(NEW.retencao_percentual, 0) < 0 THEN
    RAISE EXCEPTION 'Percentual de retenção não pode ser negativo.';
  END IF;
  IF COALESCE(NEW.retencao_percentual, 0) > v_teto THEN
    RAISE EXCEPTION 'Para o regime %, o limite legal de retenção é de %.',
      CASE WHEN NEW.regime_tributario = 'simples' THEN 'Simples Nacional' ELSE 'Demais regimes' END,
      trim(to_char(v_teto, 'FM990')) || '%';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_gorjeta_config_validar() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_gorjeta_config_validar ON public.gorjeta_config;
CREATE TRIGGER trg_gorjeta_config_validar
  BEFORE INSERT OR UPDATE ON public.gorjeta_config
  FOR EACH ROW EXECUTE FUNCTION public.fn_gorjeta_config_validar();

CREATE OR REPLACE FUNCTION public.fn_gorjeta_lancamento_bloquear_periodo_fechado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rateio_id UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT r.id INTO v_rateio_id
    FROM public.gorjeta_rateios r
    WHERE NEW.data_operacional BETWEEN r.periodo_inicio AND r.periodo_fim
    LIMIT 1;

    IF v_rateio_id IS NOT NULL THEN
      RAISE EXCEPTION 'Período fechado pelo rateio %. Não é permitido lançar gorjetas neste período.', v_rateio_id;
    END IF;
    RETURN NEW;
  END IF;

  -- Permite apenas o vínculo inicial OLD.rateio_id IS NULL -> NEW.rateio_id IS NOT NULL durante fechamento
  IF TG_OP = 'UPDATE'
     AND OLD.rateio_id IS NULL
     AND NEW.rateio_id IS NOT NULL
     AND NEW.valor_centavos = OLD.valor_centavos
     AND NEW.estornado = OLD.estornado
     AND NEW.data_operacional = OLD.data_operacional
     AND NEW.forma_pagamento = OLD.forma_pagamento
     AND NEW.tipo = OLD.tipo THEN
    RETURN NEW;
  END IF;

  IF OLD.rateio_id IS NOT NULL THEN
    RAISE EXCEPTION 'Período fechado pelo rateio %. Não é permitido alterar ou estornar gorjetas deste período.', OLD.rateio_id;
  END IF;

  SELECT r.id INTO v_rateio_id
  FROM public.gorjeta_rateios r
  WHERE OLD.data_operacional BETWEEN r.periodo_inicio AND r.periodo_fim
  LIMIT 1;

  IF v_rateio_id IS NOT NULL THEN
    RAISE EXCEPTION 'Período fechado pelo rateio %. Não é permitido alterar ou estornar gorjetas deste período.', v_rateio_id;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_gorjeta_lancamento_bloquear_periodo_fechado() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_gorjeta_lanc_bloquear_fechado ON public.gorjeta_lancamentos;
CREATE TRIGGER trg_gorjeta_lanc_bloquear_fechado
  BEFORE INSERT OR UPDATE OR DELETE ON public.gorjeta_lancamentos
  FOR EACH ROW EXECUTE FUNCTION public.fn_gorjeta_lancamento_bloquear_periodo_fechado();

CREATE OR REPLACE FUNCTION public.fn_gorjeta_rateio_imutavel()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Rateio fechado é imutável e não pode ser alterado ou excluído.';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_gorjeta_rateio_imutavel() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_gorjeta_rateios_imutavel ON public.gorjeta_rateios;
CREATE TRIGGER trg_gorjeta_rateios_imutavel
  BEFORE UPDATE OR DELETE ON public.gorjeta_rateios
  FOR EACH ROW EXECUTE FUNCTION public.fn_gorjeta_rateio_imutavel();

DROP TRIGGER IF EXISTS trg_gorjeta_rateio_itens_imutavel ON public.gorjeta_rateio_itens;
CREATE TRIGGER trg_gorjeta_rateio_itens_imutavel
  BEFORE UPDATE OR DELETE ON public.gorjeta_rateio_itens
  FOR EACH ROW EXECUTE FUNCTION public.fn_gorjeta_rateio_imutavel();

-- 5. RLS e privilégios ---------------------------------------------------------

ALTER TABLE public.gorjeta_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gorjeta_participantes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gorjeta_rateios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gorjeta_rateio_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gorjeta_lancamentos ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.gorjeta_config, public.gorjeta_participantes,
  public.gorjeta_rateios, public.gorjeta_rateio_itens, public.gorjeta_lancamentos
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, UPDATE ON public.gorjeta_config TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gorjeta_participantes TO authenticated;
GRANT SELECT ON public.gorjeta_rateios, public.gorjeta_rateio_itens, public.gorjeta_lancamentos TO authenticated;
GRANT ALL ON public.gorjeta_config, public.gorjeta_participantes,
  public.gorjeta_rateios, public.gorjeta_rateio_itens, public.gorjeta_lancamentos
  TO service_role;

DROP POLICY IF EXISTS gorjeta_config_gestao ON public.gorjeta_config;
CREATE POLICY gorjeta_config_gestao ON public.gorjeta_config FOR ALL TO authenticated
  USING (public.tem_permissao('admin.gorjetas'))
  WITH CHECK (public.tem_permissao('admin.gorjetas'));

DROP POLICY IF EXISTS gorjeta_participantes_gestao ON public.gorjeta_participantes;
CREATE POLICY gorjeta_participantes_gestao ON public.gorjeta_participantes FOR ALL TO authenticated
  USING (public.tem_permissao('admin.gorjetas'))
  WITH CHECK (public.tem_permissao('admin.gorjetas'));

DROP POLICY IF EXISTS gorjeta_rateios_select ON public.gorjeta_rateios;
CREATE POLICY gorjeta_rateios_select ON public.gorjeta_rateios FOR SELECT TO authenticated
  USING (public.tem_permissao('admin.gorjetas'));

DROP POLICY IF EXISTS gorjeta_lancamentos_select ON public.gorjeta_lancamentos;
CREATE POLICY gorjeta_lancamentos_select ON public.gorjeta_lancamentos FOR SELECT TO authenticated
  USING (public.tem_permissao('admin.gorjetas'));

-- RNF03 / CA12: colaborador vê apenas o próprio rateio; gestão vê todos
DROP POLICY IF EXISTS gorjeta_rateio_itens_select ON public.gorjeta_rateio_itens;
CREATE POLICY gorjeta_rateio_itens_select ON public.gorjeta_rateio_itens FOR SELECT TO authenticated
  USING (
    public.tem_permissao('admin.gorjetas')
    OR colaborador_id = auth.uid()
  );

-- 6. Helpers internos de alocação em centavos e registro de gorjeta ------------

CREATE OR REPLACE FUNCTION public.fn_alocar_centavos(
  p_total INT,
  p_pesos NUMERIC[]
)
RETURNS INT[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_n INT := COALESCE(array_length(p_pesos, 1), 0);
  v_soma NUMERIC := 0;
  v_cotas INT[] := ARRAY[]::INT[];
  v_alocado INT := 0;
  v_residuo INT := 0;
  v_i INT;
  v_ord INT[];
  v_idx INT;
BEGIN
  IF v_n = 0 THEN
    RETURN ARRAY[]::INT[];
  END IF;

  IF COALESCE(p_total, 0) <= 0 THEN
    FOR v_i IN 1..v_n LOOP
      v_cotas := array_append(v_cotas, 0);
    END LOOP;
    RETURN v_cotas;
  END IF;

  FOR v_i IN 1..v_n LOOP
    v_soma := v_soma + GREATEST(0, COALESCE(p_pesos[v_i], 0));
  END LOOP;

  IF v_soma <= 0 THEN
    RAISE EXCEPTION 'Soma dos pesos para alocação deve ser maior que zero.';
  END IF;

  FOR v_i IN 1..v_n LOOP
    v_cotas := array_append(v_cotas, FLOOR(p_total::NUMERIC * GREATEST(0, COALESCE(p_pesos[v_i], 0)) / v_soma)::INT);
    v_alocado := v_alocado + v_cotas[v_i];
  END LOOP;

  v_residuo := p_total - v_alocado;

  IF v_residuo > 0 THEN
    -- RF04 / CA07: centavo restante vai para o maior valor (desempate: maior peso, menor índice)
    SELECT array_agg(idx ORDER BY cota DESC, peso DESC, idx ASC)
    INTO v_ord
    FROM (
      SELECT g.i AS idx, v_cotas[g.i] AS cota, GREATEST(0, COALESCE(p_pesos[g.i], 0)) AS peso
      FROM generate_series(1, v_n) AS g(i)
    ) t;

    v_i := 1;
    WHILE v_residuo > 0 LOOP
      v_idx := v_ord[((v_i - 1) % v_n) + 1];
      v_cotas[v_idx] := v_cotas[v_idx] + 1;
      v_residuo := v_residuo - 1;
      v_i := v_i + 1;
    END LOOP;
  END IF;

  RETURN v_cotas;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_alocar_centavos(INT, NUMERIC[]) FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.fn_normalizar_forma_gorjeta(p_forma TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN lower(btrim(COALESCE(p_forma, ''))) IN ('credito', 'cartao_credito', 'cartão de crédito') THEN 'cartao_credito'
    WHEN lower(btrim(COALESCE(p_forma, ''))) IN ('debito', 'cartao_debito', 'cartão de débito') THEN 'cartao_debito'
    WHEN lower(btrim(COALESCE(p_forma, ''))) = 'dinheiro' THEN 'dinheiro'
    WHEN lower(btrim(COALESCE(p_forma, ''))) = 'pix' THEN 'pix'
    WHEN lower(btrim(COALESCE(p_forma, ''))) = 'conta_cliente' THEN 'conta_cliente'
    ELSE 'outros'
  END;
$$;

-- Helper interno: rateia uma gorjeta de fechamento proporcionalmente às formas pagas
CREATE OR REPLACE FUNCTION public.fn_registrar_gorjeta_fechamento(
  p_fechamento_id UUID,
  p_origem TEXT,
  p_tipo TEXT,
  p_valor_centavos INT,
  p_pedido_id BIGINT DEFAULT NULL,
  p_criado_por UUID DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

REVOKE EXECUTE ON FUNCTION public.fn_registrar_gorjeta_fechamento(UUID, TEXT, TEXT, INT, BIGINT, UUID)
  FROM PUBLIC, anon, authenticated;

-- 7. Atualiza registrar_pagamento_parcial_mesa (assinatura preservada) ----------

CREATE OR REPLACE FUNCTION public.registrar_pagamento_parcial_mesa(
  p_mesa_codigo TEXT,
  p_pagamentos JSONB,
  p_itens JSONB DEFAULT '[]'::jsonb,
  p_valor_abatimento NUMERIC DEFAULT 0,
  p_taxa_servico NUMERIC DEFAULT 0,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

REVOKE EXECUTE ON FUNCTION public.registrar_pagamento_parcial_mesa(TEXT, JSONB, JSONB, NUMERIC, NUMERIC, TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.registrar_pagamento_parcial_mesa(TEXT, JSONB, JSONB, NUMERIC, NUMERIC, TEXT) TO authenticated, service_role;

-- 8. fechar_conta_mesa (9 args preservados, corpo único) + fechar_conta_mesa_com_gorjeta

CREATE OR REPLACE FUNCTION public.fechar_conta_mesa(
  p_mesa_codigo TEXT,
  p_pagamentos JSONB,
  p_taxa_servico NUMERIC DEFAULT 0,
  p_desconto_manual NUMERIC DEFAULT 0,
  p_desconto_motivo TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_cupom_codigo TEXT DEFAULT NULL,
  p_campanha_id BIGINT DEFAULT NULL,
  p_autorizacao_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

REVOKE EXECUTE ON FUNCTION public.fechar_conta_mesa(TEXT, JSONB, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, BIGINT, UUID) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fechar_conta_mesa(TEXT, JSONB, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, BIGINT, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fechar_conta_mesa_com_gorjeta(
  p_mesa_codigo TEXT,
  p_pagamentos JSONB,
  p_taxa_servico NUMERIC DEFAULT 0,
  p_gorjeta_espontanea NUMERIC DEFAULT 0,
  p_desconto_manual NUMERIC DEFAULT 0,
  p_desconto_motivo TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_cupom_codigo TEXT DEFAULT NULL,
  p_campanha_id BIGINT DEFAULT NULL,
  p_autorizacao_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res JSONB;
BEGIN
  PERFORM public.exigir_cargo_ou_permissao('pdv.fechar_conta', 'barista', 'admin');

  IF COALESCE(p_gorjeta_espontanea, 0) < 0 THEN
    RAISE EXCEPTION 'Gorjeta espontânea não pode ser negativa.';
  END IF;

  PERFORM set_config('caf.gorjeta_espontanea_tmp', COALESCE(p_gorjeta_espontanea, 0)::text, true);
  BEGIN
    v_res := public.fechar_conta_mesa(
      p_mesa_codigo, p_pagamentos, p_taxa_servico, p_desconto_manual,
      p_desconto_motivo, p_idempotency_key, p_cupom_codigo, p_campanha_id,
      p_autorizacao_id
    );
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('caf.gorjeta_espontanea_tmp', '', true);
    RAISE;
  END;
  PERFORM set_config('caf.gorjeta_espontanea_tmp', '', true);

  RETURN v_res;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fechar_conta_mesa_com_gorjeta(TEXT, JSONB, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, BIGINT, UUID) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fechar_conta_mesa_com_gorjeta(TEXT, JSONB, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, BIGINT, UUID) TO authenticated, service_role;

-- 9. RPC para registrar gorjeta espontânea em pedido de balcão/totem/online ----

CREATE OR REPLACE FUNCTION public.registrar_gorjeta_espontanea(
  p_origem TEXT,
  p_forma_pagamento TEXT,
  p_valor NUMERIC,
  p_pedido_id BIGINT DEFAULT NULL,
  p_fechamento_id UUID DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_valor_cents INT;
  v_forma_norm TEXT;
  v_pct NUMERIC(5,2) := 0;
  v_taxa_cents INT := 0;
  v_existing RECORD;
  v_id UUID;
BEGIN
  PERFORM public.exigir_cargo_ou_permissao('pdv.fechar_conta', 'barista', 'admin');

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    SELECT id, valor_centavos, taxa_cartao_centavos INTO v_existing
    FROM public.gorjeta_lancamentos
    WHERE idempotency_key = p_idempotency_key;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'id', v_existing.id,
        'valor_centavos', v_existing.valor_centavos,
        'taxa_cartao_centavos', v_existing.taxa_cartao_centavos,
        'idempotent', true
      );
    END IF;
  END IF;

  IF p_origem NOT IN ('fechamento_mesa', 'fechamento_parcial', 'pedido_balcao', 'pedido_totem', 'pedido_online') THEN
    RAISE EXCEPTION 'Origem de gorjeta inválida: %.', p_origem;
  END IF;

  v_valor_cents := ROUND(COALESCE(p_valor, 0) * 100)::INT;
  IF v_valor_cents <= 0 THEN
    RAISE EXCEPTION 'Valor da gorjeta deve ser maior que zero.';
  END IF;

  v_forma_norm := public.fn_normalizar_forma_gorjeta(p_forma_pagamento);

  SELECT COALESCE(taxa_percentual, 0) INTO v_pct
  FROM public.formas_pagamento_taxas
  WHERE forma = v_forma_norm;
  IF NOT FOUND THEN
    v_pct := 0;
  END IF;

  v_taxa_cents := ROUND(v_valor_cents::NUMERIC * v_pct / 100.0)::INT;

  INSERT INTO public.gorjeta_lancamentos (
    origem, tipo, fechamento_id, pedido_id, forma_pagamento,
    valor_centavos, taxa_cartao_percentual, taxa_cartao_centavos,
    data_operacional, idempotency_key, criado_por
  ) VALUES (
    p_origem, 'espontanea', p_fechamento_id, p_pedido_id, v_forma_norm,
    v_valor_cents, v_pct, v_taxa_cents,
    (now() AT TIME ZONE 'America/Sao_Paulo')::date,
    NULLIF(trim(COALESCE(p_idempotency_key, '')), ''),
    v_uid
  ) RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'id', v_id,
    'valor_centavos', v_valor_cents,
    'taxa_cartao_centavos', v_taxa_cents,
    'idempotent', false
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.registrar_gorjeta_espontanea(TEXT, TEXT, NUMERIC, BIGINT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_gorjeta_espontanea(TEXT, TEXT, NUMERIC, BIGINT, UUID, TEXT) TO authenticated, service_role;

-- 10. Caixa separado: vendas e gorjetas em linhas distintas (RF02 / CA03) -------

CREATE OR REPLACE FUNCTION public.fn_calcular_totais_caixa_interno(p_caixa_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

-- Atualiza get_totais_caixa para também ocultar gorjetas quando conferência cega está ativa
CREATE OR REPLACE FUNCTION public.get_totais_caixa(p_caixa_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_cfg JSONB;
  v_cega BOOLEAN;
  v_totais JSONB;
  v_fechado_em TIMESTAMPTZ;
BEGIN
  v_role := public.exigir_cargo_ou_permissao('caixa.abrir_fechar', 'barista', 'admin');

  v_cfg := public.fn_get_config_caixa();
  v_cega := COALESCE((v_cfg->>'conferencia_cega')::BOOLEAN, true);

  v_totais := public.fn_calcular_totais_caixa_interno(p_caixa_id);
  v_fechado_em := (v_totais->>'fechado_em')::TIMESTAMPTZ;

  IF v_cega AND v_fechado_em IS NULL AND v_role != 'admin' THEN
    RETURN jsonb_build_object(
      'caixa_id', p_caixa_id,
      'modo_cego', true,
      'conferencia_cega', true,
      'limite_diferenca_obs', (v_cfg->>'limite_diferenca_obs')::NUMERIC(10,2),
      'fundo_troco', (v_totais->>'fundo_troco')::NUMERIC(10,2),
      'sangrias', (v_totais->>'sangrias')::NUMERIC(10,2),
      'suprimentos', (v_totais->>'suprimentos')::NUMERIC(10,2),
      'dinheiro_esperado', NULL,
      'total_gorjetas', NULL,
      'gorjetas_dinheiro', NULL,
      'itens', '[]'::jsonb,
      'pagamentos', '{}'::jsonb,
      'gorjetas', '{}'::jsonb
    );
  END IF;

  RETURN v_totais || jsonb_build_object(
    'modo_cego', false,
    'conferencia_cega', v_cega,
    'limite_diferenca_obs', (v_cfg->>'limite_diferenca_obs')::NUMERIC(10,2)
  );
END;
$$;

-- 11. RPCs de configuração, apuração, fechamento, estorno e autoatendimento ----

CREATE OR REPLACE FUNCTION public.listar_colaboradores_gorjetas()
RETURNS TABLE(id UUID, nome TEXT, role TEXT, ativo BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.exigir_permissao('admin.gorjetas');
  RETURN QUERY
    SELECT p.id, p.nome::TEXT, p.role::TEXT, p.ativo
    FROM public.perfis p
    WHERE p.ativo IS TRUE
    ORDER BY p.nome ASC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.listar_colaboradores_gorjetas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_colaboradores_gorjetas() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.salvar_config_gorjetas(
  p_regime_tributario TEXT,
  p_norma_coletiva_preve_retencao BOOLEAN,
  p_retencao_percentual NUMERIC,
  p_criterio_rateio TEXT,
  p_descontar_taxa_cartao BOOLEAN DEFAULT false,
  p_periodo_padrao TEXT DEFAULT 'mensal'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.gorjeta_config%ROWTYPE;
BEGIN
  PERFORM public.exigir_permissao('admin.gorjetas');

  IF p_regime_tributario NOT IN ('simples', 'demais') THEN
    RAISE EXCEPTION 'Regime tributário inválido. Use simples ou demais.';
  END IF;

  IF p_criterio_rateio NOT IN ('partes_iguais', 'pontos', 'horas') THEN
    RAISE EXCEPTION 'Critério de rateio inválido. Use partes_iguais, pontos ou horas.';
  END IF;

  IF p_periodo_padrao NOT IN ('mensal', 'quinzenal') THEN
    RAISE EXCEPTION 'Período padrão inválido. Use mensal ou quinzenal.';
  END IF;

  UPDATE public.gorjeta_config
  SET
    regime_tributario = p_regime_tributario,
    norma_coletiva_preve_retencao = COALESCE(p_norma_coletiva_preve_retencao, false),
    retencao_percentual = COALESCE(p_retencao_percentual, 0),
    criterio_rateio = p_criterio_rateio,
    descontar_taxa_cartao = COALESCE(p_descontar_taxa_cartao, false),
    periodo_padrao = p_periodo_padrao,
    updated_at = now(),
    updated_by = auth.uid()
  WHERE id = true
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.salvar_config_gorjetas(TEXT, BOOLEAN, NUMERIC, TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.salvar_config_gorjetas(TEXT, BOOLEAN, NUMERIC, TEXT, BOOLEAN, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.apurar_rateio_gorjetas(
  p_inicio DATE,
  p_fim DATE,
  p_horas JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg public.gorjeta_config%ROWTYPE;
  v_retencao_efetiva NUMERIC(5,2) := 0;
  v_total_bruto INT := 0;
  v_total_taxa_cartao INT := 0;
  v_total_taxa_descontada INT := 0;
  v_base_retencao INT := 0;
  v_total_retencao INT := 0;
  v_total_distribuivel INT := 0;
  v_qtd_lancamentos INT := 0;
  v_col_ids UUID[] := ARRAY[]::UUID[];
  v_col_nomes TEXT[] := ARRAY[]::TEXT[];
  v_col_cargos TEXT[] := ARRAY[]::TEXT[];
  v_pesos NUMERIC[] := ARRAY[]::NUMERIC[];
  v_part RECORD;
  v_peso NUMERIC;
  v_n INT := 0;
  v_dist_cotas INT[] := ARRAY[]::INT[];
  v_ret_cotas INT[] := ARRAY[]::INT[];
  v_taxa_cotas INT[] := ARRAY[]::INT[];
  v_floors INT[] := ARRAY[]::INT[];
  v_soma_pesos NUMERIC := 0;
  v_soma_floors INT := 0;
  v_residuo INT := 0;
  v_residuo_col_id UUID := NULL;
  v_itens JSONB := '[]'::jsonb;
  v_por_forma JSONB := '{}'::jsonb;
  v_i INT;
  v_bruto_i INT;
  v_extra_i BOOLEAN;
  v_residuo_restante INT := 0;
  v_ord INT[];
  v_extra_flags BOOLEAN[] := ARRAY[]::BOOLEAN[];
BEGIN
  PERFORM public.exigir_permissao('admin.gorjetas');

  IF p_inicio IS NULL OR p_fim IS NULL OR p_fim < p_inicio THEN
    RAISE EXCEPTION 'Período inválido para apuração de gorjetas.';
  END IF;

  SELECT * INTO v_cfg FROM public.gorjeta_config WHERE id = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Configuração de gorjetas não encontrada.';
  END IF;

  -- CA05: sem norma coletiva prevista, retenção efetiva é sempre 0%
  v_retencao_efetiva := CASE
    WHEN v_cfg.norma_coletiva_preve_retencao THEN COALESCE(v_cfg.retencao_percentual, 0)
    ELSE 0
  END;

  SELECT
    COUNT(*)::INT,
    COALESCE(SUM(valor_centavos), 0)::INT,
    COALESCE(SUM(taxa_cartao_centavos), 0)::INT
  INTO v_qtd_lancamentos, v_total_bruto, v_total_taxa_cartao
  FROM public.gorjeta_lancamentos
  WHERE NOT estornado
    AND rateio_id IS NULL
    AND data_operacional BETWEEN p_inicio AND p_fim;

  SELECT COALESCE(jsonb_object_agg(forma_pagamento, jsonb_build_object(
    'valor_centavos', total_val,
    'taxa_cartao_centavos', total_taxa
  )), '{}'::jsonb)
  INTO v_por_forma
  FROM (
    SELECT forma_pagamento, SUM(valor_centavos)::INT AS total_val, SUM(taxa_cartao_centavos)::INT AS total_taxa
    FROM public.gorjeta_lancamentos
    WHERE NOT estornado
      AND rateio_id IS NULL
      AND data_operacional BETWEEN p_inicio AND p_fim
    GROUP BY forma_pagamento
  ) f;

  v_total_taxa_descontada := CASE WHEN v_cfg.descontar_taxa_cartao THEN v_total_taxa_cartao ELSE 0 END;
  v_base_retencao := GREATEST(0, v_total_bruto - v_total_taxa_descontada);
  v_total_retencao := ROUND(v_base_retencao::NUMERIC * v_retencao_efetiva / 100.0)::INT;
  v_total_distribuivel := GREATEST(0, v_total_bruto - v_total_taxa_descontada - v_total_retencao);

  FOR v_part IN
    SELECT gp.colaborador_id, p.nome AS colaborador_nome, COALESCE(NULLIF(gp.cargo_nome, ''), p.role) AS cargo_nome, gp.pontos
    FROM public.gorjeta_participantes gp
    JOIN public.perfis p ON p.id = gp.colaborador_id
    WHERE gp.ativo = true
    ORDER BY p.nome ASC, gp.colaborador_id ASC
  LOOP
    IF v_cfg.criterio_rateio = 'partes_iguais' THEN
      v_peso := 1;
    ELSIF v_cfg.criterio_rateio = 'pontos' THEN
      v_peso := COALESCE(v_part.pontos, 1);
    ELSE
      v_peso := COALESCE((p_horas->>v_part.colaborador_id::text)::NUMERIC, 0);
    END IF;

    IF v_peso > 0 THEN
      v_col_ids := array_append(v_col_ids, v_part.colaborador_id);
      v_col_nomes := array_append(v_col_nomes, v_part.colaborador_nome);
      v_col_cargos := array_append(v_col_cargos, v_part.cargo_nome);
      v_pesos := array_append(v_pesos, v_peso);
      v_soma_pesos := v_soma_pesos + v_peso;
    END IF;
  END LOOP;

  v_n := COALESCE(array_length(v_col_ids, 1), 0);

  IF v_total_bruto > 0 AND v_n = 0 THEN
    RAISE EXCEPTION 'Nenhum participante elegível encontrado para o critério %.', v_cfg.criterio_rateio;
  END IF;

  IF v_n > 0 THEN
    FOR v_i IN 1..v_n LOOP
      v_floors := array_append(v_floors, FLOOR(v_total_distribuivel::NUMERIC * v_pesos[v_i] / v_soma_pesos)::INT);
      v_soma_floors := v_soma_floors + v_floors[v_i];
      v_extra_flags := array_append(v_extra_flags, false);
    END LOOP;

    v_residuo := v_total_distribuivel - v_soma_floors;
    v_dist_cotas := public.fn_alocar_centavos(v_total_distribuivel, v_pesos);
    v_ret_cotas := public.fn_alocar_centavos(v_total_retencao, v_pesos);
    v_taxa_cotas := public.fn_alocar_centavos(v_total_taxa_descontada, v_pesos);

    IF v_residuo > 0 THEN
      SELECT array_agg(idx ORDER BY cota DESC, peso DESC, idx ASC)
      INTO v_ord
      FROM (
        SELECT g.i AS idx, v_floors[g.i] AS cota, v_pesos[g.i] AS peso
        FROM generate_series(1, v_n) AS g(i)
      ) t;

      v_residuo_col_id := v_col_ids[v_ord[1]];
      v_residuo_restante := v_residuo;
      v_i := 1;
      WHILE v_residuo_restante > 0 LOOP
        v_extra_flags[v_ord[((v_i - 1) % v_n) + 1]] := true;
        v_residuo_restante := v_residuo_restante - 1;
        v_i := v_i + 1;
      END LOOP;
    END IF;

    FOR v_i IN 1..v_n LOOP
      v_bruto_i := v_dist_cotas[v_i] + v_ret_cotas[v_i] + v_taxa_cotas[v_i];
      v_extra_i := v_extra_flags[v_i];
      v_itens := v_itens || jsonb_build_array(
        jsonb_build_object(
          'colaborador_id', v_col_ids[v_i],
          'colaborador_nome', v_col_nomes[v_i],
          'cargo_nome', v_col_cargos[v_i],
          'criterio', v_cfg.criterio_rateio,
          'peso', v_pesos[v_i],
          'valor_bruto_centavos', v_bruto_i,
          'taxa_cartao_centavos', v_taxa_cotas[v_i],
          'retencao_centavos', v_ret_cotas[v_i],
          'valor_liquido_centavos', v_dist_cotas[v_i],
          'centavo_extra', v_extra_i
        )
      );
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'periodo_inicio', p_inicio,
    'periodo_fim', p_fim,
    'regime_tributario', v_cfg.regime_tributario,
    'norma_coletiva_preve_retencao', v_cfg.norma_coletiva_preve_retencao,
    'retencao_percentual_config', v_cfg.retencao_percentual,
    'retencao_percentual_efetivo', v_retencao_efetiva,
    'descontar_taxa_cartao', v_cfg.descontar_taxa_cartao,
    'criterio_rateio', v_cfg.criterio_rateio,
    'qtd_lancamentos', v_qtd_lancamentos,
    'total_bruto_centavos', v_total_bruto,
    'total_taxa_cartao_centavos', v_total_taxa_cartao,
    'total_taxa_descontada_centavos', v_total_taxa_descontada,
    'total_retencao_centavos', v_total_retencao,
    'total_distribuivel_centavos', v_total_distribuivel,
    'centavos_residuo', v_residuo,
    'residuo_colaborador_id', v_residuo_col_id,
    'por_forma', v_por_forma,
    'itens', v_itens
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apurar_rateio_gorjetas(DATE, DATE, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apurar_rateio_gorjetas(DATE, DATE, JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fechar_rateio_gorjetas(
  p_inicio DATE,
  p_fim DATE,
  p_horas JSONB DEFAULT NULL,
  p_observacoes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conflito UUID;
  v_apuracao JSONB;
  v_rateio_id UUID;
  v_item JSONB;
BEGIN
  PERFORM public.exigir_permissao('admin.gorjetas');

  SELECT id INTO v_conflito
  FROM public.gorjeta_rateios
  WHERE p_inicio <= periodo_fim AND p_fim >= periodo_inicio
  LIMIT 1;

  IF v_conflito IS NOT NULL THEN
    RAISE EXCEPTION 'Período já possui sobreposição com o rateio fechado %.', v_conflito;
  END IF;

  v_apuracao := public.apurar_rateio_gorjetas(p_inicio, p_fim, p_horas);

  INSERT INTO public.gorjeta_rateios (
    periodo_inicio, periodo_fim, regime_tributario,
    norma_coletiva_preve_retencao, retencao_percentual_config, retencao_percentual_efetivo,
    descontar_taxa_cartao, criterio_rateio,
    total_bruto_centavos, total_taxa_cartao_centavos, total_taxa_descontada_centavos,
    total_retencao_centavos, total_distribuivel_centavos,
    centavos_residuo, residuo_colaborador_id, observacoes, fechado_por
  ) VALUES (
    p_inicio, p_fim, v_apuracao->>'regime_tributario',
    (v_apuracao->>'norma_coletiva_preve_retencao')::BOOLEAN,
    (v_apuracao->>'retencao_percentual_config')::NUMERIC,
    (v_apuracao->>'retencao_percentual_efetivo')::NUMERIC,
    (v_apuracao->>'descontar_taxa_cartao')::BOOLEAN,
    v_apuracao->>'criterio_rateio',
    (v_apuracao->>'total_bruto_centavos')::INT,
    (v_apuracao->>'total_taxa_cartao_centavos')::INT,
    (v_apuracao->>'total_taxa_descontada_centavos')::INT,
    (v_apuracao->>'total_retencao_centavos')::INT,
    (v_apuracao->>'total_distribuivel_centavos')::INT,
    (v_apuracao->>'centavos_residuo')::INT,
    NULLIF(v_apuracao->>'residuo_colaborador_id', '')::UUID,
    NULLIF(trim(COALESCE(p_observacoes, '')), ''),
    auth.uid()
  ) RETURNING id INTO v_rateio_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_apuracao->'itens')
  LOOP
    INSERT INTO public.gorjeta_rateio_itens (
      rateio_id, colaborador_id, colaborador_nome, cargo_nome, criterio, peso,
      valor_bruto_centavos, taxa_cartao_centavos, retencao_centavos, valor_liquido_centavos, centavo_extra
    ) VALUES (
      v_rateio_id,
      (v_item->>'colaborador_id')::UUID,
      v_item->>'colaborador_nome',
      COALESCE(v_item->>'cargo_nome', ''),
      v_item->>'criterio',
      (v_item->>'peso')::NUMERIC,
      (v_item->>'valor_bruto_centavos')::INT,
      (v_item->>'taxa_cartao_centavos')::INT,
      (v_item->>'retencao_centavos')::INT,
      (v_item->>'valor_liquido_centavos')::INT,
      COALESCE((v_item->>'centavo_extra')::BOOLEAN, false)
    );
  END LOOP;

  -- Bloqueia todos os lançamentos do período vinculando ao rateio fechado
  UPDATE public.gorjeta_lancamentos
  SET rateio_id = v_rateio_id
  WHERE NOT estornado
    AND rateio_id IS NULL
    AND data_operacional BETWEEN p_inicio AND p_fim;

  RETURN v_apuracao || jsonb_build_object('rateio_id', v_rateio_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fechar_rateio_gorjetas(DATE, DATE, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fechar_rateio_gorjetas(DATE, DATE, JSONB, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.estornar_gorjeta_lancamento(
  p_lancamento_id UUID,
  p_motivo TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.exigir_permissao('admin.gorjetas');

  IF p_motivo IS NULL OR length(trim(p_motivo)) = 0 THEN
    RAISE EXCEPTION 'Motivo do estorno é obrigatório.';
  END IF;

  UPDATE public.gorjeta_lancamentos
  SET
    estornado = true,
    estornado_em = now(),
    estornado_por = auth.uid(),
    motivo_estorno = trim(p_motivo)
  WHERE id = p_lancamento_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lançamento de gorjeta não encontrado.';
  END IF;

  RETURN jsonb_build_object('id', p_lancamento_id, 'estornado', true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.estornar_gorjeta_lancamento(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.estornar_gorjeta_lancamento(UUID, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.obter_minhas_gorjetas()
RETURNS TABLE(
  rateio_id UUID,
  periodo_inicio DATE,
  periodo_fim DATE,
  criterio TEXT,
  peso NUMERIC,
  valor_bruto_centavos INT,
  taxa_cartao_centavos INT,
  retencao_centavos INT,
  valor_liquido_centavos INT,
  centavo_extra BOOLEAN,
  fechado_em TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  RETURN QUERY
    SELECT
      ri.rateio_id, r.periodo_inicio, r.periodo_fim, ri.criterio, ri.peso,
      ri.valor_bruto_centavos, ri.taxa_cartao_centavos, ri.retencao_centavos,
      ri.valor_liquido_centavos, ri.centavo_extra, r.fechado_em
    FROM public.gorjeta_rateio_itens ri
    JOIN public.gorjeta_rateios r ON r.id = ri.rateio_id
    WHERE ri.colaborador_id = v_uid
    ORDER BY r.periodo_fim DESC, r.fechado_em DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.obter_minhas_gorjetas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obter_minhas_gorjetas() TO authenticated, service_role;

-- 12. Registro da migration
INSERT INTO public.app_migrations (versao, arquivo)
VALUES ('144', 'migration_caf_000144_gorjetas_rateio_folha.sql')
ON CONFLICT (versao) DO NOTHING;

COMMIT;
