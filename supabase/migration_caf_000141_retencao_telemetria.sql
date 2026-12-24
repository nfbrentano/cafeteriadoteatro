-- ==============================================================================
-- MIGRATION: CAF-000141 - RETENÇÃO E TELEMETRIA
-- Implementa: CAF-000141 (RF01 a RF04 e RF06)
--   1. expurgar_dados_antigos(): erros_cliente > 30 dias e acessos > 90 dias já
--      consolidados em contador. Só service_role/postgres.
--   2. registrar_erro_cliente (base: CAF-000115): metadados até 4 KB e limite
--      de 30/min por sessão e 120/min no total.
--   3. contador: fim do INSERT/UPDATE direto; escrita só pela consolidação.
--   4. Agendamento diário por pg_cron, só se a extensão estiver disponível.
--
-- ANTES DE APLICAR: criar o secret SUPABASE_SERVICE_ROLE_KEY no GitHub
-- (Settings > Secrets and variables > Actions), usado por contador_diario.yml.
-- ==============================================================================

-- 1. Expurgo (RF01)
CREATE INDEX IF NOT EXISTS idx_erros_cliente_criado_em ON public.erros_cliente (criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_acessos_data_visita ON public.acessos (data_visita);

CREATE OR REPLACE FUNCTION public.expurgar_dados_antigos()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hoje DATE := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_erros BIGINT := 0;
  v_acessos BIGINT := 0;
BEGIN
  DELETE FROM public.erros_cliente
  WHERE criado_em < timezone('utc', now()) - INTERVAL '30 days';
  GET DIAGNOSTICS v_erros = ROW_COUNT;

  -- Dia sem linha em contador ainda não foi consolidado: o dado bruto fica
  DELETE FROM public.acessos a
  WHERE a.data_visita < v_hoje - 90
    AND EXISTS (SELECT 1 FROM public.contador c WHERE c.data_referencia = a.data_visita);
  GET DIAGNOSTICS v_acessos = ROW_COUNT;

  RETURN jsonb_build_object('erros_apagados', v_erros, 'acessos_apagados', v_acessos);
END;
$$;

REVOKE ALL ON FUNCTION public.expurgar_dados_antigos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expurgar_dados_antigos() TO service_role;

-- 2. Telemetria de erros com limites no servidor (RF03, RF04)
CREATE OR REPLACE FUNCTION public.registrar_erro_cliente(
  p_tela TEXT,
  p_mensagem TEXT,
  p_tipo TEXT DEFAULT 'uncaught_error',
  p_stack TEXT DEFAULT NULL,
  p_versao TEXT DEFAULT NULL,
  p_rpc_nome TEXT DEFAULT NULL,
  p_erro_codigo TEXT DEFAULT NULL,
  p_metadados JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_user_id UUID;
  v_user_email TEXT;
  v_msg TEXT;
  v_stack TEXT;
  v_metadados JSONB;
  v_tamanho INT;
  v_sessao TEXT;
  v_desde TIMESTAMPTZ;
BEGIN
  -- Limita tamanhos para proteção contra estouro de payload
  v_msg := LEFT(COALESCE(p_mensagem, 'Erro sem mensagem'), 1000);
  v_stack := LEFT(COALESCE(p_stack, ''), 3000);

  -- CAF-000141 (RF03): metadados acima de 4 KB viram um marcador.
  -- A sessão é preservada no marcador para o limite por sessão continuar valendo.
  v_sessao := NULLIF(LEFT(p_metadados->>'sessao', 64), '');
  v_metadados := COALESCE(p_metadados, '{}'::jsonb);
  v_tamanho := octet_length(v_metadados::text);
  IF v_tamanho > 4096 THEN
    v_metadados := jsonb_strip_nulls(jsonb_build_object(
      'truncado', true,
      'tamanho_original', v_tamanho,
      'sessao', v_sessao
    ));
  END IF;

  -- CAF-000141 (RF04): 30 registros por minuto por sessão e 120 no total.
  -- O lock serializa a contagem com a gravação; vale até o fim da transação.
  -- Nenhum IP é lido nem gravado (RNF04).
  PERFORM pg_advisory_xact_lock(hashtext('public.registrar_erro_cliente'));
  v_desde := timezone('utc', now()) - INTERVAL '1 minute';

  IF (SELECT COUNT(*) FROM public.erros_cliente WHERE criado_em > v_desde) >= 120
     OR (v_sessao IS NOT NULL AND (
       SELECT COUNT(*) FROM public.erros_cliente
       WHERE criado_em > v_desde
         AND LEFT(metadados->>'sessao', 64) = v_sessao
     ) >= 30)
  THEN
    -- Descarte silencioso: para o cliente é sucesso, para não reenfileirar (RNF03)
    RETURN jsonb_build_object('success', true, 'descartado', true);
  END IF;

  -- Tenta obter o usuário logado com tratamento de exceção seguro
  BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NOT NULL THEN
      SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_user_id := NULL;
    v_user_email := NULL;
  END;

  INSERT INTO public.erros_cliente (
    tela,
    tipo,
    mensagem,
    stack,
    rpc_nome,
    erro_codigo,
    versao_app,
    user_agent,
    usuario_id,
    usuario_email,
    metadados,
    criado_em
  ) VALUES (
    LEFT(COALESCE(p_tela, 'desconhecida'), 100),
    LEFT(COALESCE(p_tipo, 'uncaught_error'), 50),
    v_msg,
    NULLIF(v_stack, ''),
    LEFT(NULLIF(p_rpc_nome, ''), 100),
    LEFT(NULLIF(p_erro_codigo, ''), 50),
    LEFT(COALESCE(p_versao, '1.0.0'), 50),
    LEFT(COALESCE(p_metadados->>'userAgent', ''), 300),
    v_user_id,
    v_user_email,
    v_metadados,
    timezone('utc', now())
  ) RETURNING id INTO v_id;

  RETURN jsonb_build_object('success', true, 'id', v_id);
EXCEPTION WHEN OTHERS THEN
  -- Falhas na gravação do erro nunca devem propagar exceção para a tela
  RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

GRANT EXECUTE ON FUNCTION public.registrar_erro_cliente(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO authenticated, anon;

-- 3. Contador somente leitura para o front (RF06)
DROP POLICY IF EXISTS "Permitir inserção e atualização no contador" ON public.contador;
DROP POLICY IF EXISTS "contador_insert_public" ON public.contador;
DROP POLICY IF EXISTS "contador_update_public" ON public.contador;
REVOKE INSERT, UPDATE, TRUNCATE ON public.contador FROM PUBLIC, anon, authenticated;

-- 4. Agendamento (RF02 / D01): 03:10 UTC = 00:10 em São Paulo.
-- Sem pg_cron, o workflow contador_diario.yml faz o mesmo trabalho.
DO $agendamento$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_cron;
      PERFORM cron.schedule(
        'caf141_consolidar_e_expurgar',
        '10 3 * * *',
        'SELECT public.consolidar_contador_dia_anterior(); SELECT public.expurgar_dados_antigos();'
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE '[CAF-000141] pg_cron não agendado (%). Use o workflow contador_diario.yml.', SQLERRM;
    END;
  ELSE
    RAISE NOTICE '[CAF-000141] pg_cron indisponível. Use o workflow contador_diario.yml.';
  END IF;
END;
$agendamento$;

NOTIFY pgrst, 'reload schema';

-- 5. Controle de migrations
INSERT INTO public.app_migrations (versao, arquivo, aplicada_em, aplicada_por)
VALUES ('141', 'migration_caf_000141_retencao_telemetria.sql', timezone('utc', now()), current_user)
ON CONFLICT (versao) DO NOTHING;
