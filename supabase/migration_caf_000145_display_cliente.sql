-- ==============================================================================
-- Migration CAF-000145: display do cliente no balcão
--
-- A tela é pública e voltada ao cliente. Ela não tem login: entra por um código
-- de 6 dígitos (10 min de validade) e passa a usar um token revogável, do qual
-- só o hash fica no banco. O canal de sincronização é aleatório, nasce no
-- pareamento e é entregue apenas ao display pareado e à equipe do PDV.
-- ==============================================================================

BEGIN;

-- 1. Tabelas -------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.displays_cliente (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL CHECK (btrim(nome) <> ''),
  pdv_dispositivo TEXT,
  codigo_pareamento TEXT,
  codigo_expira_em TIMESTAMPTZ,
  token_hash TEXT UNIQUE,
  canal TEXT UNIQUE,
  ativo BOOLEAN NOT NULL DEFAULT true,
  pareado_em TIMESTAMPTZ,
  ultimo_acesso TIMESTAMPTZ,
  cliente_vinculado_id UUID REFERENCES public.clientes(id) ON DELETE SET NULL,
  cliente_vinculado_em TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.displays_cliente ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.displays_cliente FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.displays_cliente TO authenticated;

DROP POLICY IF EXISTS "displays_cliente_admin_all" ON public.displays_cliente;
CREATE POLICY "displays_cliente_admin_all"
  ON public.displays_cliente
  FOR ALL
  TO authenticated
  USING (public.get_user_role() = 'admin' OR public.tem_permissao('admin.configuracoes'))
  WITH CHECK (public.get_user_role() = 'admin' OR public.tem_permissao('admin.configuracoes'));

-- Contagem para os limites de tentativa (sem dado pessoal; expurgo em 1 dia)
CREATE TABLE IF NOT EXISTS public.display_tentativas (
  id BIGSERIAL PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('pareamento', 'cadastro')),
  display_id UUID REFERENCES public.displays_cliente(id) ON DELETE CASCADE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_display_tentativas_tipo ON public.display_tentativas (tipo, criado_em);
ALTER TABLE public.display_tentativas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.display_tentativas FROM anon, authenticated, PUBLIC;

-- Destaques da tela de repouso: vazio por padrão, escolhidos no Admin
INSERT INTO public.configuracoes_sistema (chave, valor)
VALUES ('display_destaques', '[]'::jsonb)
ON CONFLICT (chave) DO NOTHING;

-- 2. Admin: gerar o código de pareamento ---------------------------------------

CREATE OR REPLACE FUNCTION public.gerar_codigo_display(p_nome TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_codigo TEXT;
  v_display public.displays_cliente;
BEGIN
  PERFORM public.exigir_cargo_ou_permissao('admin.configuracoes', 'admin');

  IF p_nome IS NULL OR btrim(p_nome) = '' THEN
    RAISE EXCEPTION 'Informe o nome do display.';
  END IF;

  -- Códigos vencidos que ninguém usou não ficam na lista
  DELETE FROM public.displays_cliente
  WHERE pareado_em IS NULL AND codigo_expira_em < now();

  LOOP
    v_codigo := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.displays_cliente WHERE codigo_pareamento = v_codigo);
  END LOOP;

  INSERT INTO public.displays_cliente (nome, codigo_pareamento, codigo_expira_em)
  VALUES (left(btrim(p_nome), 60), v_codigo, now() + INTERVAL '10 minutes')
  RETURNING * INTO v_display;

  RETURN jsonb_build_object(
    'display_id', v_display.id,
    'codigo', v_codigo,
    'expira_em', v_display.codigo_expira_em
  );
END;
$$;

-- 3. Display (anon): parear e validar a sessão ---------------------------------

CREATE OR REPLACE FUNCTION public.parear_display(p_codigo TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_display public.displays_cliente;
  v_token TEXT;
BEGIN
  DELETE FROM public.display_tentativas WHERE criado_em < now() - INTERVAL '1 day';

  -- As falhas voltam como resposta (e não como exceção) para a contagem persistir
  IF (SELECT count(*) FROM public.display_tentativas
      WHERE tipo = 'pareamento' AND criado_em > now() - INTERVAL '10 minutes') >= 10 THEN
    RETURN jsonb_build_object('sucesso', false, 'motivo', 'MUITAS_TENTATIVAS');
  END IF;

  SELECT * INTO v_display
  FROM public.displays_cliente
  WHERE codigo_pareamento = btrim(COALESCE(p_codigo, ''))
    AND ativo = true
    AND codigo_expira_em > now()
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.display_tentativas (tipo) VALUES ('pareamento');
    RETURN jsonb_build_object('sucesso', false, 'motivo', 'CODIGO_INVALIDO');
  END IF;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');

  UPDATE public.displays_cliente
  SET token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex'),
      canal = encode(extensions.gen_random_bytes(32), 'hex'),
      codigo_pareamento = NULL,
      codigo_expira_em = NULL,
      pareado_em = now(),
      ultimo_acesso = now(),
      updated_at = now()
  WHERE id = v_display.id;

  RETURN jsonb_build_object('sucesso', true, 'display_id', v_display.id, 'nome', v_display.nome, 'token', v_token);
END;
$$;

-- Interna: display ativo dono do token (ou nenhuma linha)
CREATE OR REPLACE FUNCTION public.fn_display_por_token(p_token TEXT)
RETURNS SETOF public.displays_cliente
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT *
  FROM public.displays_cliente
  WHERE length(btrim(COALESCE(p_token, ''))) >= 32
    AND token_hash = encode(extensions.digest(btrim(p_token), 'sha256'), 'hex')
    AND ativo = true;
$$;

CREATE OR REPLACE FUNCTION public.validar_sessao_display(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_display public.displays_cliente;
  v_ids JSONB;
  v_destaques JSONB;
BEGIN
  SELECT * INTO v_display FROM public.fn_display_por_token(p_token);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('valido', false, 'motivo', 'NAO_AUTORIZADO');
  END IF;

  UPDATE public.displays_cliente SET ultimo_acesso = now() WHERE id = v_display.id;

  SELECT valor INTO v_ids FROM public.configuracoes_sistema WHERE chave = 'display_destaques';
  IF v_ids IS NULL OR jsonb_typeof(v_ids) <> 'array' THEN
    v_ids := '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('nome', d.nome, 'descricao', d.descricao, 'preco', d.preco) ORDER BY d.ord), '[]'::jsonb)
  INTO v_destaques
  FROM (
    SELECT p.nome, p.descricao, p.preco, e.ord
    FROM jsonb_array_elements_text(v_ids) WITH ORDINALITY AS e(id, ord)
    JOIN public.produtos p ON p.id::text = e.id
    WHERE p.ativo IS TRUE AND p.disponivel IS NOT FALSE
    ORDER BY e.ord
    LIMIT 3
  ) d;

  RETURN jsonb_build_object(
    'valido', true,
    'display_id', v_display.id,
    'nome', v_display.nome,
    'canal', v_display.canal,
    'destaques', v_destaques
  );
END;
$$;

-- 4. Display (anon): cadastro do próprio cliente -------------------------------
-- Devolve só "deu certo": nada sobre o cadastro volta para a tela pública.

CREATE OR REPLACE FUNCTION public.registrar_cliente_display(
  p_token TEXT,
  p_telefone TEXT,
  p_nome TEXT DEFAULT NULL,
  p_aceita_contato BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_display public.displays_cliente;
  v_digitos TEXT;
  v_nome TEXT;
  v_cliente_id UUID;
  v_ativo BOOLEAN;
  v_aceita BOOLEAN := COALESCE(p_aceita_contato, false);
BEGIN
  SELECT * INTO v_display FROM public.fn_display_por_token(p_token);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('sucesso', false, 'motivo', 'NAO_AUTORIZADO');
  END IF;
  IF v_display.pdv_dispositivo IS NULL THEN
    RETURN jsonb_build_object('sucesso', false, 'motivo', 'SEM_PDV');
  END IF;

  IF (SELECT count(*) FROM public.display_tentativas
      WHERE tipo = 'cadastro' AND display_id = v_display.id
        AND criado_em > now() - INTERVAL '10 minutes') >= 5 THEN
    RETURN jsonb_build_object('sucesso', false, 'motivo', 'MUITAS_TENTATIVAS');
  END IF;

  v_digitos := regexp_replace(COALESCE(p_telefone, ''), '\D', '', 'g');
  IF length(v_digitos) IN (12, 13) AND left(v_digitos, 2) = '55' THEN
    v_digitos := substr(v_digitos, 3);
  END IF;
  IF v_digitos !~ '^[1-9][0-9]{9,10}$' THEN
    RETURN jsonb_build_object('sucesso', false, 'motivo', 'TELEFONE_INVALIDO');
  END IF;

  INSERT INTO public.display_tentativas (tipo, display_id) VALUES ('cadastro', v_display.id);

  SELECT id, ativo INTO v_cliente_id, v_ativo
  FROM public.clientes
  WHERE telefone IN (v_digitos, '55' || v_digitos)
  LIMIT 1;

  IF v_cliente_id IS NULL THEN
    v_nome := left(btrim(regexp_replace(COALESCE(p_nome, ''), '[[:cntrl:]<>]', '', 'g')), 40);
    IF v_nome = '' THEN
      v_nome := 'Cliente ' || right(v_digitos, 4);
    END IF;

    INSERT INTO public.clientes (nome, telefone, aceita_contato, ativo)
    VALUES (v_nome, v_digitos, v_aceita, true)
    ON CONFLICT (telefone) DO NOTHING
    RETURNING id INTO v_cliente_id;

    IF v_cliente_id IS NULL THEN
      SELECT id INTO v_cliente_id FROM public.clientes WHERE telefone = '55' || v_digitos;
    END IF;
  ELSE
    IF v_ativo IS FALSE THEN
      RETURN jsonb_build_object('sucesso', false, 'motivo', 'PROCURE_O_ATENDENTE');
    END IF;
    -- Só liga o aceite; caixa desmarcada nunca revoga um aceite anterior (CAF-000132)
    IF v_aceita THEN
      UPDATE public.clientes SET aceita_contato = true WHERE id = v_cliente_id;
    END IF;
  END IF;

  UPDATE public.displays_cliente
  SET cliente_vinculado_id = v_cliente_id,
      cliente_vinculado_em = now()
  WHERE id = v_display.id;

  RETURN jsonb_build_object('sucesso', true);
END;
$$;

-- 5. PDV (equipe): escolher o display e receber o cliente ----------------------

CREATE OR REPLACE FUNCTION public.listar_displays_pdv()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.exigir_cargo_ou_permissao('pdv.vender', 'admin', 'barista');

  RETURN (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', id, 'nome', nome, 'pdv_dispositivo', pdv_dispositivo, 'canal', canal
    ) ORDER BY nome, pareado_em), '[]'::jsonb)
    FROM public.displays_cliente
    WHERE ativo = true AND token_hash IS NOT NULL AND canal IS NOT NULL
  );
END;
$$;

-- Liga (ou desliga, com p_display_id nulo) este aparelho de PDV a um display
CREATE OR REPLACE FUNCTION public.vincular_display_pdv(p_display_id UUID, p_dispositivo TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.exigir_cargo_ou_permissao('pdv.vender', 'admin', 'barista');

  IF p_dispositivo IS NULL OR length(btrim(p_dispositivo)) < 8 THEN
    RAISE EXCEPTION 'Identificação do PDV ausente.';
  END IF;

  UPDATE public.displays_cliente
  SET pdv_dispositivo = NULL, cliente_vinculado_id = NULL, cliente_vinculado_em = NULL, updated_at = now()
  WHERE pdv_dispositivo = btrim(p_dispositivo);

  IF p_display_id IS NOT NULL THEN
    UPDATE public.displays_cliente
    SET pdv_dispositivo = btrim(p_dispositivo), cliente_vinculado_id = NULL, cliente_vinculado_em = NULL, updated_at = now()
    WHERE id = p_display_id AND ativo = true AND token_hash IS NOT NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Display não autorizado.';
    END IF;
  END IF;

  RETURN jsonb_build_object('sucesso', true);
END;
$$;

-- Consome o cadastro feito no display: entrega uma vez, só ao PDV ligado a ele
CREATE OR REPLACE FUNCTION public.consultar_cadastro_display(p_display_id UUID, p_dispositivo TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cliente_id UUID;
  v_em TIMESTAMPTZ;
BEGIN
  PERFORM public.exigir_cargo_ou_permissao('pdv.vender', 'admin', 'barista');

  SELECT cliente_vinculado_id, cliente_vinculado_em INTO v_cliente_id, v_em
  FROM public.displays_cliente
  WHERE id = p_display_id AND ativo = true AND pdv_dispositivo = btrim(COALESCE(p_dispositivo, ''))
  FOR UPDATE;

  IF v_cliente_id IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE public.displays_cliente
  SET cliente_vinculado_id = NULL, cliente_vinculado_em = NULL
  WHERE id = p_display_id;

  IF v_em < now() - INTERVAL '10 minutes' THEN
    RETURN NULL;
  END IF;

  RETURN (
    SELECT jsonb_build_object(
      'id', c.id,
      'nome', c.nome,
      'telefone', c.telefone,
      'aceita_contato', c.aceita_contato,
      'conta_habilitada', c.conta_habilitada,
      'saldo', s.saldo,
      'limite_disponivel', s.limite_disponivel
    )
    FROM public.clientes c
    LEFT JOIN public.v_cliente_saldo s ON s.cliente_id = c.id
    WHERE c.id = v_cliente_id AND c.ativo IS TRUE
  );
END;
$$;

-- 6. Privilégios ---------------------------------------------------------------

REVOKE EXECUTE ON FUNCTION public.fn_display_por_token(TEXT) FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.gerar_codigo_display(TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.listar_displays_pdv() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vincular_display_pdv(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.consultar_cadastro_display(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gerar_codigo_display(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.listar_displays_pdv() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vincular_display_pdv(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.consultar_cadastro_display(UUID, TEXT) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.parear_display(TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.validar_sessao_display(TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.registrar_cliente_display(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.parear_display(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.validar_sessao_display(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.registrar_cliente_display(TEXT, TEXT, TEXT, BOOLEAN) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
