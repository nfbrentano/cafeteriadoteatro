-- ==============================================================================
-- ROLLBACK: CAF-000141 - RETENÇÃO E TELEMETRIA
-- Atenção: devolve o INSERT/UPDATE de anon em contador (estado da CAF-000107).
-- Linhas já expurgadas não voltam (só por restauração de backup).
-- ==============================================================================

DO $agendamento$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('caf141_consolidar_e_expurgar');
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE '[CAF-000141] job não removido: %', SQLERRM;
    END;
  END IF;
END;
$agendamento$;

DROP FUNCTION IF EXISTS public.expurgar_dados_antigos();

-- registrar_erro_cliente como definido na CAF-000115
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
BEGIN
  -- Limita tamanhos para proteção contra estouro de payload
  v_msg := LEFT(COALESCE(p_mensagem, 'Erro sem mensagem'), 1000);
  v_stack := LEFT(COALESCE(p_stack, ''), 3000);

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
    COALESCE(p_metadados, '{}'::jsonb),
    timezone('utc', now())
  ) RETURNING id INTO v_id;

  RETURN jsonb_build_object('success', true, 'id', v_id);
EXCEPTION WHEN OTHERS THEN
  -- Falhas na gravação do erro nunca devem propagar exceção para a tela
  RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

GRANT EXECUTE ON FUNCTION public.registrar_erro_cliente(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO authenticated, anon;

DROP POLICY IF EXISTS "contador_insert_public" ON public.contador;
CREATE POLICY "contador_insert_public" ON public.contador FOR INSERT TO anon, authenticated WITH CHECK (id IS NOT NULL);
DROP POLICY IF EXISTS "contador_update_public" ON public.contador;
CREATE POLICY "contador_update_public" ON public.contador FOR UPDATE TO anon, authenticated USING (id IS NOT NULL) WITH CHECK (id IS NOT NULL);
GRANT INSERT, UPDATE ON public.contador TO anon, authenticated;

DELETE FROM public.app_migrations WHERE versao = '141';

NOTIFY pgrst, 'reload schema';
