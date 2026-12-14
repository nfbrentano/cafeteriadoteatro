BEGIN;

-- ==============================================================================
-- Migração CAF-000147: Aviso de "pedido pronto" por Web Push (PWA) no aparelho do cliente
--   - Tabela push_assinaturas com RLS restritivo (sem leitura por anon/authenticated)
--   - Tabela push_envios para idempotência e auditoria de falhas sem bloquear KDS
--   - RPC registrar_push_pedido(p_pedido_token, p_assinatura) com limite de 3/pedido e validação HTTPS <= 1000 chars
--   - RPC revogar_push_pedido(p_pedido_token, p_endpoint) para opt-out do cliente
--   - Rotina limpar_push_assinaturas_expiradas() (> 24h ou pedido entregue)
--   - Trigger assíncrono/resiliente em pedidos para concluido, recusado (aguardando_aprovacao -> cancelado) e entregue
-- ==============================================================================

-- 1. Tabela de assinaturas Web Push
CREATE TABLE IF NOT EXISTS public.push_assinaturas (
  id BIGSERIAL PRIMARY KEY,
  pedido_id BIGINT NOT NULL REFERENCES public.pedidos(id) ON DELETE CASCADE,
  pedido_token TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  criada_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  expira_em TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '24 hours'),
  revogada_em TIMESTAMPTZ,
  CONSTRAINT chk_push_endpoint_https CHECK (endpoint ~ '^https://[^[:space:]]+' AND char_length(endpoint) <= 1000),
  CONSTRAINT uq_push_assinaturas_pedido_endpoint UNIQUE (pedido_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_assinaturas_pedido_token ON public.push_assinaturas (pedido_token);
CREATE INDEX IF NOT EXISTS idx_push_assinaturas_expira_em ON public.push_assinaturas (expira_em);

ALTER TABLE public.push_assinaturas ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.push_assinaturas FROM anon, authenticated, PUBLIC;
GRANT ALL ON TABLE public.push_assinaturas TO service_role;

-- 2. Tabela de controle de envios (idempotência por pedido + tipo_evento e log de erro)
CREATE TABLE IF NOT EXISTS public.push_envios (
  id BIGSERIAL PRIMARY KEY,
  pedido_id BIGINT NOT NULL REFERENCES public.pedidos(id) ON DELETE CASCADE,
  tipo_evento TEXT NOT NULL CHECK (tipo_evento IN ('pedido_pronto', 'pedido_recusado')),
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviado', 'erro', 'sem_assinatura')),
  total_enviados INT NOT NULL DEFAULT 0,
  total_removidos_410 INT NOT NULL DEFAULT 0,
  erro_detalhe TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  enviado_em TIMESTAMPTZ,
  CONSTRAINT uq_push_envios_pedido_evento UNIQUE (pedido_id, tipo_evento)
);

CREATE INDEX IF NOT EXISTS idx_push_envios_status ON public.push_envios (status, criado_em DESC);

ALTER TABLE public.push_envios ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.push_envios FROM anon, authenticated, PUBLIC;
GRANT ALL ON TABLE public.push_envios TO service_role;

-- 3. RPC registrar_push_pedido(p_pedido_token TEXT, p_assinatura JSONB)
CREATE OR REPLACE FUNCTION public.registrar_push_pedido(
  p_pedido_token TEXT,
  p_assinatura JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token TEXT;
  v_pedido RECORD;
  v_endpoint TEXT;
  v_p256dh TEXT;
  v_auth TEXT;
  v_exist_id BIGINT;
  v_ativas INT;
  v_id BIGINT;
  v_expira_em TIMESTAMPTZ;
BEGIN
  v_token := NULLIF(TRIM(COALESCE(p_pedido_token, '')), '');
  IF v_token IS NULL THEN
    RAISE EXCEPTION 'Token do pedido é obrigatório.';
  END IF;

  IF p_assinatura IS NULL OR jsonb_typeof(p_assinatura) <> 'object' THEN
    RAISE EXCEPTION 'Assinatura push inválida.';
  END IF;

  v_endpoint := NULLIF(TRIM(COALESCE(p_assinatura->>'endpoint', '')), '');
  IF v_endpoint IS NULL THEN
    RAISE EXCEPTION 'Endpoint de push é obrigatório.';
  END IF;

  IF char_length(v_endpoint) > 1000 THEN
    RAISE EXCEPTION 'Endpoint de push excede o limite de 1000 caracteres.';
  END IF;

  IF v_endpoint !~ '^https://[^[:space:]]+' THEN
    RAISE EXCEPTION 'Endpoint de push inválido: deve iniciar com https://.';
  END IF;

  v_p256dh := NULLIF(TRIM(COALESCE(p_assinatura->'keys'->>'p256dh', p_assinatura->>'p256dh', '')), '');
  v_auth := NULLIF(TRIM(COALESCE(p_assinatura->'keys'->>'auth', p_assinatura->>'auth', '')), '');

  IF v_p256dh IS NULL OR char_length(v_p256dh) < 10 OR v_auth IS NULL OR char_length(v_auth) < 8 THEN
    RAISE EXCEPTION 'Chaves de criptografia da assinatura push (p256dh/auth) são inválidas.';
  END IF;

  SELECT id, status, pedido_token::TEXT AS pedido_token
  INTO v_pedido
  FROM public.pedidos
  WHERE pedido_token::TEXT = v_token
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado para o token informado.';
  END IF;

  IF v_pedido.status IN ('entregue', 'cancelado', 'finalizado') THEN
    RAISE EXCEPTION 'Não é possível ativar aviso para pedido já encerrado (status: %).', v_pedido.status;
  END IF;

  v_expira_em := now() + INTERVAL '24 hours';

  -- Se o mesmo endpoint já está registrado para este pedido, renova (idempotente)
  SELECT id INTO v_exist_id
  FROM public.push_assinaturas
  WHERE pedido_id = v_pedido.id
    AND endpoint = v_endpoint;

  IF FOUND THEN
    UPDATE public.push_assinaturas
    SET p256dh = v_p256dh,
        auth = v_auth,
        revogada_em = NULL,
        expira_em = v_expira_em
    WHERE id = v_exist_id
    RETURNING id INTO v_id;

    RETURN jsonb_build_object(
      'sucesso', true,
      'id', v_id,
      'renovada', true,
      'expira_em', v_expira_em
    );
  END IF;

  -- Limite máximo de 3 assinaturas ativas por pedido (RNF05 / CA09)
  SELECT COUNT(*)::INT INTO v_ativas
  FROM public.push_assinaturas
  WHERE pedido_id = v_pedido.id
    AND revogada_em IS NULL
    AND expira_em > now();

  IF v_ativas >= 3 THEN
    RAISE EXCEPTION 'Limite máximo de 3 assinaturas push por pedido atingido.';
  END IF;

  INSERT INTO public.push_assinaturas (
    pedido_id, pedido_token, endpoint, p256dh, auth, criada_em, expira_em
  ) VALUES (
    v_pedido.id, v_pedido.pedido_token, v_endpoint, v_p256dh, v_auth, now(), v_expira_em
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'id', v_id,
    'renovada', false,
    'expira_em', v_expira_em
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.registrar_push_pedido(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.registrar_push_pedido(TEXT, JSONB) TO anon, authenticated, service_role;

-- 4. RPC revogar_push_pedido(p_pedido_token TEXT, p_endpoint TEXT DEFAULT NULL)
CREATE OR REPLACE FUNCTION public.revogar_push_pedido(
  p_pedido_token TEXT,
  p_endpoint TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token TEXT;
  v_removidas INT := 0;
BEGIN
  v_token := NULLIF(TRIM(COALESCE(p_pedido_token, '')), '');
  IF v_token IS NULL THEN
    RAISE EXCEPTION 'Token do pedido é obrigatório.';
  END IF;

  IF NULLIF(TRIM(COALESCE(p_endpoint, '')), '') IS NOT NULL THEN
    DELETE FROM public.push_assinaturas
    WHERE pedido_token = v_token
      AND endpoint = TRIM(p_endpoint);
  ELSE
    DELETE FROM public.push_assinaturas
    WHERE pedido_token = v_token;
  END IF;

  GET DIAGNOSTICS v_removidas = ROW_COUNT;

  RETURN jsonb_build_object(
    'sucesso', true,
    'removidas', v_removidas
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.revogar_push_pedido(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revogar_push_pedido(TEXT, TEXT) TO anon, authenticated, service_role;

-- 5. Rotina de limpeza de assinaturas expiradas (> 24h), revogadas ou de pedidos entregues (RF05 / CA07)
CREATE OR REPLACE FUNCTION public.limpar_push_assinaturas_expiradas()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_apagadas INT := 0;
BEGIN
  DELETE FROM public.push_assinaturas pa
  WHERE pa.expira_em <= now()
     OR pa.revogada_em IS NOT NULL
     OR EXISTS (
       SELECT 1
       FROM public.pedidos p
       WHERE p.id = pa.pedido_id
         AND p.status IN ('entregue', 'finalizado')
     );

  GET DIAGNOSTICS v_apagadas = ROW_COUNT;
  RETURN v_apagadas;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.limpar_push_assinaturas_expiradas() FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.limpar_push_assinaturas_expiradas() TO service_role;

-- 6. Trigger resiliente em public.pedidos (RF03, RF05, RF07, RNF04 / CA04, CA05, CA07, CA10)
CREATE OR REPLACE FUNCTION public.fn_notificar_push_pedido_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tipo_evento TEXT := NULL;
  v_tem_assinatura BOOLEAN := false;
  v_edge_url TEXT := NULL;
  v_edge_secret TEXT := NULL;
  v_payload JSONB;
BEGIN
  -- Ao entregar o pedido, apaga assinaturas imediatamente (RF05 / CA07)
  IF NEW.status = 'entregue' AND OLD.status IS DISTINCT FROM 'entregue' THEN
    BEGIN
      DELETE FROM public.push_assinaturas WHERE pedido_id = NEW.id;
    EXCEPTION WHEN OTHERS THEN
      -- Nunca bloqueia atualização de status do pedido
      NULL;
    END;
    RETURN NEW;
  END IF;

  -- Determina tipo de evento elegível para notificação push
  IF NEW.status = 'concluido' AND OLD.status IS DISTINCT FROM 'concluido' THEN
    v_tipo_evento := 'pedido_pronto';
  ELSIF NEW.status = 'cancelado' AND OLD.status = 'aguardando_aprovacao' THEN
    v_tipo_evento := 'pedido_recusado';
  ELSE
    RETURN NEW;
  END IF;

  -- Execução isolada em sub-bloco: falha nunca afeta conclusão no KDS ou recusa no PDV (RNF04 / CA05)
  BEGIN
    SELECT EXISTS (
      SELECT 1
      FROM public.push_assinaturas
      WHERE pedido_id = NEW.id
        AND revogada_em IS NULL
        AND expira_em > now()
    ) INTO v_tem_assinatura;

    IF NOT v_tem_assinatura THEN
      RETURN NEW;
    END IF;

    INSERT INTO public.push_envios (pedido_id, tipo_evento, status)
    VALUES (NEW.id, v_tipo_evento, 'pendente')
    ON CONFLICT (pedido_id, tipo_evento) DO NOTHING;

    -- Se pg_net estiver instalado e URL da Edge Function configurada, dispara webhook assíncrono
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'net')
       AND EXISTS (
         SELECT 1 FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'net' AND p.proname = 'http_post'
       ) THEN
      SELECT NULLIF(TRIM(BOTH '"' FROM (valor)::TEXT), '') INTO v_edge_url
      FROM public.configuracoes_sistema
      WHERE chave = 'push_edge_function_url'
      LIMIT 1;

      IF v_edge_url IS NOT NULL AND v_edge_url ~ '^https://' THEN
        v_payload := jsonb_build_object(
          'pedido_id', NEW.id,
          'numero_pedido', NEW.numero_pedido,
          'pedido_token', NEW.pedido_token,
          'mesa_codigo', NEW.mesa_codigo,
          'origem', NEW.origem,
          'para_viagem', NEW.para_viagem,
          'status', NEW.status,
          'motivo_cancelamento', NEW.motivo_cancelamento,
          'tipo_evento', v_tipo_evento
        );

        EXECUTE 'SELECT net.http_post(url := $1, body := $2, headers := $3)'
        USING v_edge_url, v_payload, '{"Content-Type":"application/json"}'::jsonb;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      INSERT INTO public.push_envios (pedido_id, tipo_evento, status, erro_detalhe)
      VALUES (NEW.id, v_tipo_evento, 'erro', SQLERRM)
      ON CONFLICT (pedido_id, tipo_evento) DO UPDATE
        SET status = CASE WHEN public.push_envios.status = 'enviado' THEN 'enviado' ELSE 'erro' END,
            erro_detalhe = EXCLUDED.erro_detalhe;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notificar_push_pedido_status ON public.pedidos;
CREATE TRIGGER trg_notificar_push_pedido_status
AFTER UPDATE OF status ON public.pedidos
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.fn_notificar_push_pedido_status();

REVOKE EXECUTE ON FUNCTION public.fn_notificar_push_pedido_status() FROM anon, authenticated, PUBLIC;

-- Registra a migração 147 em public.app_migrations
INSERT INTO public.app_migrations (versao, arquivo)
VALUES ('147', 'migration_caf_000147_web_push_pedido_pronto.sql')
ON CONFLICT (versao) DO UPDATE SET arquivo = EXCLUDED.arquivo;

COMMIT;
