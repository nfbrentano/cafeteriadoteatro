-- ==============================================================================
-- Migration CAF-000154: escala da equipe por turno/espetáculo
--
-- A escala é dado pessoal: o colaborador lê só os próprios turnos publicados;
-- a escala da equipe sai por função que devolve apenas nome, horário e estação;
-- escrita só com a permissão 'admin.escala'. Horários são civis de São Paulo.
-- A escala é informativa: não interfere no login nem no PIN.
-- ==============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- 1. Tabelas -------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.turnos_modelo (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL CHECK (btrim(nome) <> ''),
  inicio TIME NOT NULL,
  fim TIME NOT NULL,
  estacao TEXT NOT NULL DEFAULT '',
  ativo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT turnos_modelo_duracao_ck CHECK (inicio <> fim)
);

-- Fim menor que o início significa que o turno cruza a meia-noite.
CREATE TABLE IF NOT EXISTS public.escala_turnos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  data DATE NOT NULL,
  colaborador_id UUID NOT NULL REFERENCES public.perfis(id) ON DELETE CASCADE,
  inicio TIME NOT NULL,
  fim TIME NOT NULL,
  estacao TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'planejado'
    CHECK (status IN ('planejado', 'publicado', 'trocado', 'cancelado')),
  observacao TEXT,
  inicio_em TIMESTAMP GENERATED ALWAYS AS (data + inicio) STORED,
  fim_em TIMESTAMP GENERATED ALWAYS AS (
    data + fim + CASE WHEN fim < inicio THEN INTERVAL '1 day' ELSE INTERVAL '0' END
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT escala_turnos_duracao_ck CHECK (inicio <> fim),
  CONSTRAINT escala_turnos_sem_sobreposicao EXCLUDE USING gist (
    colaborador_id WITH =,
    tsrange(inicio_em, fim_em) WITH &&
  ) WHERE (status <> 'cancelado')
);

CREATE INDEX IF NOT EXISTS idx_escala_turnos_data ON public.escala_turnos (data);
CREATE INDEX IF NOT EXISTS idx_escala_turnos_colaborador ON public.escala_turnos (colaborador_id, data);

-- O histórico da troca é a própria linha: quem pediu, quem aceitou e quem aprovou.
CREATE TABLE IF NOT EXISTS public.escala_trocas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  turno_id UUID NOT NULL REFERENCES public.escala_turnos(id) ON DELETE CASCADE,
  solicitante_id UUID NOT NULL REFERENCES public.perfis(id) ON DELETE CASCADE,
  colega_id UUID NOT NULL REFERENCES public.perfis(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pendente_colega' CHECK (status IN
    ('pendente_colega', 'pendente_gerente', 'aprovada', 'recusada_colega', 'recusada_gerente', 'cancelada')),
  motivo TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  respondido_em TIMESTAMPTZ,
  decidido_em TIMESTAMPTZ,
  decidido_por UUID REFERENCES public.perfis(id) ON DELETE SET NULL,
  CONSTRAINT escala_trocas_colega_ck CHECK (colega_id <> solicitante_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_escala_trocas_aberta
  ON public.escala_trocas (turno_id) WHERE status IN ('pendente_colega', 'pendente_gerente');

-- D02/D03: descanso de 11 h vem da própria regra; jornada máxima e pedidos por
-- pessoa/hora ficam vazios (sem alerta e sem sugestão) até alguém preencher.
CREATE TABLE IF NOT EXISTS public.escala_config (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  descanso_minimo_horas NUMERIC(4,1) NOT NULL DEFAULT 11
    CHECK (descanso_minimo_horas >= 0 AND descanso_minimo_horas <= 48),
  jornada_maxima_horas NUMERIC(4,1) CHECK (jornada_maxima_horas > 0 AND jornada_maxima_horas <= 24),
  pedidos_por_pessoa_hora NUMERIC(6,1) CHECK (pedidos_por_pessoa_hora > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.escala_config (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.espetaculos_agenda (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  data DATE NOT NULL,
  horario TIME NOT NULL,
  intervalo TIME NOT NULL,
  nome TEXT NOT NULL CHECK (btrim(nome) <> ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT espetaculos_agenda_data_horario_uk UNIQUE (data, horario)
);

-- 2. Permissão 'admin.escala' --------------------------------------------------

INSERT INTO public.cargo_permissoes (cargo_id, permissao)
SELECT id, 'admin.escala' FROM public.cargos WHERE nome IN ('Admin', 'Gerente')
ON CONFLICT DO NOTHING;

-- 3. RLS e privilégios ---------------------------------------------------------

ALTER TABLE public.turnos_modelo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escala_turnos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escala_trocas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escala_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.espetaculos_agenda ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.turnos_modelo, public.escala_turnos, public.escala_trocas,
  public.escala_config, public.espetaculos_agenda FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.turnos_modelo, public.escala_turnos,
  public.espetaculos_agenda TO authenticated;
GRANT SELECT, UPDATE ON public.escala_config TO authenticated;
GRANT SELECT ON public.escala_trocas TO authenticated;
GRANT ALL ON public.turnos_modelo, public.escala_turnos, public.escala_trocas,
  public.escala_config, public.espetaculos_agenda TO service_role;

DROP POLICY IF EXISTS turnos_modelo_gestao ON public.turnos_modelo;
CREATE POLICY turnos_modelo_gestao ON public.turnos_modelo FOR ALL TO authenticated
  USING (public.tem_permissao('admin.escala'))
  WITH CHECK (public.tem_permissao('admin.escala'));

DROP POLICY IF EXISTS espetaculos_agenda_gestao ON public.espetaculos_agenda;
CREATE POLICY espetaculos_agenda_gestao ON public.espetaculos_agenda FOR ALL TO authenticated
  USING (public.tem_permissao('admin.escala'))
  WITH CHECK (public.tem_permissao('admin.escala'));

DROP POLICY IF EXISTS escala_config_gestao ON public.escala_config;
CREATE POLICY escala_config_gestao ON public.escala_config FOR ALL TO authenticated
  USING (public.tem_permissao('admin.escala'))
  WITH CHECK (public.tem_permissao('admin.escala'));

DROP POLICY IF EXISTS escala_turnos_select ON public.escala_turnos;
CREATE POLICY escala_turnos_select ON public.escala_turnos FOR SELECT TO authenticated
  USING (
    public.tem_permissao('admin.escala')
    OR (colaborador_id = auth.uid() AND status IN ('publicado', 'trocado'))
  );

DROP POLICY IF EXISTS escala_turnos_insert ON public.escala_turnos;
CREATE POLICY escala_turnos_insert ON public.escala_turnos FOR INSERT TO authenticated
  WITH CHECK (public.tem_permissao('admin.escala'));

DROP POLICY IF EXISTS escala_turnos_update ON public.escala_turnos;
CREATE POLICY escala_turnos_update ON public.escala_turnos FOR UPDATE TO authenticated
  USING (public.tem_permissao('admin.escala'))
  WITH CHECK (public.tem_permissao('admin.escala'));

-- Turno já publicado não é apagado, é cancelado: o histórico fica.
DROP POLICY IF EXISTS escala_turnos_delete ON public.escala_turnos;
CREATE POLICY escala_turnos_delete ON public.escala_turnos FOR DELETE TO authenticated
  USING (public.tem_permissao('admin.escala') AND status = 'planejado');

DROP POLICY IF EXISTS escala_trocas_select ON public.escala_trocas;
CREATE POLICY escala_trocas_select ON public.escala_trocas FOR SELECT TO authenticated
  USING (
    solicitante_id = auth.uid()
    OR colega_id = auth.uid()
    OR public.tem_permissao('admin.escala')
  );

-- 4. Gatilho: mudança no turno invalida pedidos de troca em aberto -------------

CREATE OR REPLACE FUNCTION public.fn_escala_turno_alterado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.colaborador_id IS DISTINCT FROM OLD.colaborador_id
     OR NEW.data IS DISTINCT FROM OLD.data
     OR NEW.inicio IS DISTINCT FROM OLD.inicio
     OR NEW.fim IS DISTINCT FROM OLD.fim
     OR NEW.status NOT IN ('publicado', 'trocado') THEN
    UPDATE public.escala_trocas
    SET status = 'cancelada', decidido_em = now()
    WHERE turno_id = NEW.id AND status IN ('pendente_colega', 'pendente_gerente');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_escala_turno_alterado ON public.escala_turnos;
CREATE TRIGGER trg_escala_turno_alterado
  BEFORE UPDATE ON public.escala_turnos
  FOR EACH ROW EXECUTE FUNCTION public.fn_escala_turno_alterado();

-- CA10: sem isto, um UPDATE sem permissão não daria erro (a RLS só filtraria as linhas).
CREATE OR REPLACE FUNCTION public.fn_escala_exigir_gestao_na_edicao()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    PERFORM public.exigir_permissao('admin.escala');
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_escala_turno_permissao ON public.escala_turnos;
CREATE TRIGGER trg_escala_turno_permissao
  BEFORE UPDATE ON public.escala_turnos
  FOR EACH STATEMENT EXECUTE FUNCTION public.fn_escala_exigir_gestao_na_edicao();

-- 5. Funções -------------------------------------------------------------------

-- Usuário autenticado com perfil ativo; devolve o próprio id.
CREATE OR REPLACE FUNCTION public.fn_escala_exigir_equipe()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.perfis WHERE id = v_uid AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'Acesso negado: perfil da equipe não encontrado ou inativo' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END;
$$;

-- RNF01: a equipe vê a escala publicada só com nome, horário e estação.
CREATE OR REPLACE FUNCTION public.get_escala_equipe(p_inicio DATE, p_fim DATE)
RETURNS TABLE (data DATE, inicio TIME, fim TIME, estacao TEXT, nome TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.fn_escala_exigir_equipe();
  IF p_inicio IS NULL OR p_fim IS NULL OR p_fim < p_inicio OR p_fim - p_inicio > 62 THEN
    RAISE EXCEPTION 'Período inválido' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT t.data, t.inicio, t.fim, t.estacao, p.nome::TEXT
    FROM public.escala_turnos t
    JOIN public.perfis p ON p.id = t.colaborador_id
    WHERE t.data BETWEEN p_inicio AND p_fim AND t.status IN ('publicado', 'trocado')
    ORDER BY t.data, t.inicio, p.nome;
END;
$$;

-- Colegas disponíveis para um pedido de troca.
CREATE OR REPLACE FUNCTION public.get_colegas_escala()
RETURNS TABLE (id UUID, nome TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_uid UUID := public.fn_escala_exigir_equipe();
BEGIN
  RETURN QUERY
    SELECT p.id, p.nome::TEXT FROM public.perfis p
    WHERE p.ativo IS TRUE AND p.id <> v_uid
    ORDER BY p.nome;
END;
$$;

-- Linhas da grade: a permissão admin.escala não dá leitura direta de perfis.
CREATE OR REPLACE FUNCTION public.get_colaboradores_escala()
RETURNS TABLE (id UUID, nome TEXT, cargo TEXT, ativo BOOLEAN)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.exigir_permissao('admin.escala');
  RETURN QUERY
    SELECT p.id, p.nome::TEXT, c.nome::TEXT, COALESCE(p.ativo, false)
    FROM public.perfis p
    LEFT JOIN public.cargos c ON c.id = p.cargo_id
    ORDER BY p.nome;
END;
$$;

-- CA02: copia a semana anterior como "planejado"; o que conflita é contado e pulado.
CREATE OR REPLACE FUNCTION public.copiar_semana_escala(p_destino_inicio DATE)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_turno RECORD;
  v_criados INT := 0;
  v_ignorados INT := 0;
BEGIN
  PERFORM public.exigir_permissao('admin.escala');
  IF p_destino_inicio IS NULL THEN
    RAISE EXCEPTION 'Informe a semana de destino' USING ERRCODE = '22023';
  END IF;

  FOR v_turno IN
    SELECT t.data, t.colaborador_id, t.inicio, t.fim, t.estacao, t.observacao, p.ativo
    FROM public.escala_turnos t
    JOIN public.perfis p ON p.id = t.colaborador_id
    WHERE t.data >= p_destino_inicio - 7 AND t.data < p_destino_inicio AND t.status <> 'cancelado'
    ORDER BY t.data, t.inicio
  LOOP
    IF v_turno.ativo IS NOT TRUE THEN
      v_ignorados := v_ignorados + 1;
      CONTINUE;
    END IF;
    BEGIN
      INSERT INTO public.escala_turnos (data, colaborador_id, inicio, fim, estacao, observacao)
      VALUES (v_turno.data + 7, v_turno.colaborador_id, v_turno.inicio, v_turno.fim,
              v_turno.estacao, v_turno.observacao);
      v_criados := v_criados + 1;
    EXCEPTION WHEN exclusion_violation THEN
      v_ignorados := v_ignorados + 1;
    END;
  END LOOP;

  RETURN jsonb_build_object('criados', v_criados, 'ignorados', v_ignorados);
END;
$$;

CREATE OR REPLACE FUNCTION public.solicitar_troca_turno(p_turno_id UUID, p_colega_id UUID, p_motivo TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := public.fn_escala_exigir_equipe();
  v_turno public.escala_turnos%ROWTYPE;
  v_id UUID;
BEGIN
  SELECT * INTO v_turno FROM public.escala_turnos WHERE id = p_turno_id FOR UPDATE;
  IF NOT FOUND OR v_turno.colaborador_id <> v_uid OR v_turno.status NOT IN ('publicado', 'trocado') THEN
    RAISE EXCEPTION 'Só é possível trocar um turno seu já publicado' USING ERRCODE = '42501';
  END IF;
  IF v_turno.data < (now() AT TIME ZONE 'America/Sao_Paulo')::DATE THEN
    RAISE EXCEPTION 'Turno já passado não pode ser trocado' USING ERRCODE = '22023';
  END IF;
  IF p_colega_id IS NULL OR p_colega_id = v_uid
     OR NOT EXISTS (SELECT 1 FROM public.perfis WHERE id = p_colega_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'Escolha um colega ativo' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.escala_trocas
             WHERE turno_id = p_turno_id AND status IN ('pendente_colega', 'pendente_gerente')) THEN
    RAISE EXCEPTION 'Já existe um pedido de troca em aberto para este turno' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.escala_trocas (turno_id, solicitante_id, colega_id, motivo)
  VALUES (p_turno_id, v_uid, p_colega_id, NULLIF(left(btrim(COALESCE(p_motivo, '')), 280), ''))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.responder_troca_turno(p_troca_id UUID, p_aceitar BOOLEAN)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := public.fn_escala_exigir_equipe();
  v_status TEXT;
BEGIN
  UPDATE public.escala_trocas
  SET status = CASE WHEN p_aceitar IS TRUE THEN 'pendente_gerente' ELSE 'recusada_colega' END,
      respondido_em = now()
  WHERE id = p_troca_id AND colega_id = v_uid AND status = 'pendente_colega'
  RETURNING status INTO v_status;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Pedido de troca indisponível para você' USING ERRCODE = '42501';
  END IF;
  RETURN v_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancelar_troca_turno(p_troca_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := public.fn_escala_exigir_equipe();
BEGIN
  UPDATE public.escala_trocas
  SET status = 'cancelada', decidido_em = now()
  WHERE id = p_troca_id AND solicitante_id = v_uid AND status IN ('pendente_colega', 'pendente_gerente');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido de troca indisponível para você' USING ERRCODE = '42501';
  END IF;
  RETURN 'cancelada';
END;
$$;

-- CA08: aprovar muda o dono do turno e registra quem aprovou.
CREATE OR REPLACE FUNCTION public.decidir_troca_turno(p_troca_id UUID, p_aprovar BOOLEAN)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_troca public.escala_trocas%ROWTYPE;
  v_turno public.escala_turnos%ROWTYPE;
BEGIN
  PERFORM public.exigir_permissao('admin.escala');

  SELECT * INTO v_troca FROM public.escala_trocas WHERE id = p_troca_id FOR UPDATE;
  IF NOT FOUND OR v_troca.status <> 'pendente_gerente' THEN
    RAISE EXCEPTION 'Este pedido não está aguardando aprovação' USING ERRCODE = '22023';
  END IF;

  IF p_aprovar IS NOT TRUE THEN
    UPDATE public.escala_trocas
    SET status = 'recusada_gerente', decidido_em = now(), decidido_por = auth.uid()
    WHERE id = p_troca_id;
    RETURN 'recusada_gerente';
  END IF;

  SELECT * INTO v_turno FROM public.escala_turnos WHERE id = v_troca.turno_id FOR UPDATE;
  IF v_turno.colaborador_id <> v_troca.solicitante_id OR v_turno.status NOT IN ('publicado', 'trocado') THEN
    RAISE EXCEPTION 'O turno mudou desde o pedido de troca' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.perfis WHERE id = v_troca.colega_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'O colega não está mais ativo' USING ERRCODE = '22023';
  END IF;

  UPDATE public.escala_trocas
  SET status = 'aprovada', decidido_em = now(), decidido_por = auth.uid()
  WHERE id = p_troca_id;

  BEGIN
    UPDATE public.escala_turnos
    SET colaborador_id = v_troca.colega_id, status = 'trocado'
    WHERE id = v_turno.id;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'O colega já tem turno nesse horário' USING ERRCODE = '23P01';
  END;

  RETURN 'aprovada';
END;
$$;

-- p_todas = true exige admin.escala; sem isso, só os pedidos que envolvem quem chama.
CREATE OR REPLACE FUNCTION public.get_trocas_escala(p_todas BOOLEAN DEFAULT false)
RETURNS TABLE (
  id UUID, status TEXT, motivo TEXT, created_at TIMESTAMPTZ, respondido_em TIMESTAMPTZ,
  decidido_em TIMESTAMPTZ, turno_id UUID, data DATE, inicio TIME, fim TIME, estacao TEXT,
  solicitante_id UUID, solicitante_nome TEXT, colega_id UUID, colega_nome TEXT, decidido_por_nome TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_uid UUID := public.fn_escala_exigir_equipe();
BEGIN
  IF p_todas IS TRUE THEN
    PERFORM public.exigir_permissao('admin.escala');
  END IF;
  RETURN QUERY
    SELECT x.id, x.status, x.motivo, x.created_at, x.respondido_em, x.decidido_em,
           t.id, t.data, t.inicio, t.fim, t.estacao,
           x.solicitante_id, s.nome::TEXT, x.colega_id, c.nome::TEXT, d.nome::TEXT
    FROM public.escala_trocas x
    JOIN public.escala_turnos t ON t.id = x.turno_id
    JOIN public.perfis s ON s.id = x.solicitante_id
    JOIN public.perfis c ON c.id = x.colega_id
    LEFT JOIN public.perfis d ON d.id = x.decidido_por
    WHERE p_todas IS TRUE OR x.solicitante_id = v_uid OR x.colega_id = v_uid
    ORDER BY (x.status IN ('pendente_colega', 'pendente_gerente')) DESC, x.created_at DESC
    LIMIT 100;
END;
$$;

-- RF04: média de pedidos por hora nas últimas semanas para o mesmo dia da semana,
-- só com os dias do mesmo tipo (com ou sem espetáculo) da data consultada.
CREATE OR REPLACE FUNCTION public.get_media_pedidos_hora(p_data DATE, p_semanas INT DEFAULT 8)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hoje DATE := (now() AT TIME ZONE 'America/Sao_Paulo')::DATE;
  v_semanas INT := LEAST(GREATEST(COALESCE(p_semanas, 8), 1), 52);
  v_espetaculo BOOLEAN;
  v_resultado JSONB;
BEGIN
  PERFORM public.exigir_permissao('admin.escala');
  IF p_data IS NULL THEN
    RAISE EXCEPTION 'Informe a data' USING ERRCODE = '22023';
  END IF;

  v_espetaculo := EXISTS (SELECT 1 FROM public.espetaculos_agenda a WHERE a.data = p_data)
    OR (
      EXISTS (SELECT 1 FROM public.configuracoes_sistema
              WHERE chave = 'espetaculo_ativo' AND valor::TEXT ILIKE '%true%')
      AND EXISTS (SELECT 1 FROM public.configuracoes_sistema
                  WHERE chave = 'espetaculo_data' AND btrim(valor::TEXT, '"') = to_char(p_data, 'YYYY-MM-DD'))
    );

  WITH candidatas AS (
    SELECT p_data - 7 * n AS dia
    FROM generate_series(1, 260) AS n
    WHERE p_data - 7 * n < v_hoje
    ORDER BY 1 DESC
    LIMIT v_semanas
  ),
  vendas AS (
    SELECT c.dia,
           EXTRACT(HOUR FROM (p.created_at AT TIME ZONE 'America/Sao_Paulo'))::INT AS hora,
           (p.is_intervalo IS TRUE OR NULLIF(btrim(p.espetaculo_nome), '') IS NOT NULL) AS marcado
    FROM candidatas c
    JOIN public.pedidos p
      ON p.created_at >= (c.dia::TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')
     AND p.created_at < ((c.dia + 1)::TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')
    WHERE p.status <> 'cancelado'
  ),
  dias AS (
    -- Dia sem nenhum pedido é dia fechado: não entra na média
    SELECT v.dia,
           bool_or(v.marcado) OR EXISTS (SELECT 1 FROM public.espetaculos_agenda a WHERE a.data = v.dia) AS show
    FROM vendas v
    GROUP BY v.dia
  ),
  base AS (
    SELECT dia FROM dias WHERE show = v_espetaculo
  ),
  horas AS (
    SELECT v.hora, ROUND(COUNT(*)::NUMERIC / (SELECT COUNT(*) FROM base), 2) AS media
    FROM vendas v
    JOIN base b ON b.dia = v.dia
    GROUP BY v.hora
  )
  SELECT jsonb_build_object(
    'data', p_data,
    'espetaculo', v_espetaculo,
    'dias_base', (SELECT COUNT(*) FROM base),
    'horas', COALESCE((SELECT jsonb_agg(jsonb_build_object('hora', hora, 'media', media) ORDER BY hora) FROM horas), '[]'::JSONB)
  ) INTO v_resultado;

  RETURN v_resultado;
END;
$$;

-- RF05: o espetáculo de hoje da agenda alimenta o Modo Dia de Espetáculo (CAF-000062).
CREATE OR REPLACE FUNCTION public.aplicar_modo_espetaculo_agenda(p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_show public.espetaculos_agenda%ROWTYPE;
BEGIN
  PERFORM public.exigir_permissao('admin.escala');
  SELECT * INTO v_show FROM public.espetaculos_agenda WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Espetáculo não encontrado na agenda' USING ERRCODE = '22023';
  END IF;
  -- Data futura ligaria o modo já hoje nas telas: só o dia do espetáculo
  IF v_show.data <> (now() AT TIME ZONE 'America/Sao_Paulo')::DATE THEN
    RAISE EXCEPTION 'O modo espetáculo só pode ser ligado no dia do espetáculo' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.configuracoes_sistema (chave, valor, updated_at) VALUES
    ('espetaculo_ativo', 'true'::JSONB, now()),
    ('espetaculo_nome', to_jsonb(v_show.nome), now()),
    ('espetaculo_data', to_jsonb(to_char(v_show.data, 'YYYY-MM-DD')), now()),
    ('espetaculo_horario_intervalo', to_jsonb(to_char(v_show.intervalo, 'HH24:MI')), now())
  ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, updated_at = EXCLUDED.updated_at;

  RETURN jsonb_build_object('nome', v_show.nome, 'intervalo', to_char(v_show.intervalo, 'HH24:MI'));
END;
$$;

-- 6. Privilégios das funções ---------------------------------------------------

REVOKE EXECUTE ON FUNCTION public.fn_escala_turno_alterado() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_escala_exigir_gestao_na_edicao() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_escala_exigir_equipe() FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.get_escala_equipe(DATE, DATE) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_colegas_escala() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_colaboradores_escala() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.copiar_semana_escala(DATE) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.solicitar_troca_turno(UUID, UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.responder_troca_turno(UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cancelar_troca_turno(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.decidir_troca_turno(UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_trocas_escala(BOOLEAN) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_media_pedidos_hora(DATE, INT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.aplicar_modo_espetaculo_agenda(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_escala_equipe(DATE, DATE) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_colegas_escala() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_colaboradores_escala() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.copiar_semana_escala(DATE) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.solicitar_troca_turno(UUID, UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.responder_troca_turno(UUID, BOOLEAN) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancelar_troca_turno(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.decidir_troca_turno(UUID, BOOLEAN) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_trocas_escala(BOOLEAN) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_media_pedidos_hora(DATE, INT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.aplicar_modo_espetaculo_agenda(UUID) TO authenticated, service_role;

COMMIT;
