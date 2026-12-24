-- ==============================================================================
-- Helpers Comportamentais pgTAP (CAF-000138 / RF08)
-- Instalados no schema `tap` (nunca poluem `public`).
-- ==============================================================================

CREATE SCHEMA IF NOT EXISTS tap;
GRANT USAGE ON SCHEMA tap TO anon, authenticated, service_role;

-- Cria usuário sintético em auth.users e, opcionalmente, seu perfil em public.perfis.
-- Passe p_role = NULL para simular usuário autenticado sem perfil/role (get_user_role() IS NULL).
-- Passe p_cargo_nome = NULL com p_role preenchido para simular cargo_id IS NULL.
CREATE OR REPLACE FUNCTION tap.criar_usuario_teste(
  p_user_id UUID,
  p_email TEXT,
  p_nome TEXT,
  p_role TEXT DEFAULT NULL,
  p_cargo_nome TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_cargo_id UUID := NULL;
BEGIN
  INSERT INTO auth.users (id, aud, role, email)
  VALUES (p_user_id, 'authenticated', 'authenticated', p_email)
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email;

  IF p_role IS NULL THEN
    DELETE FROM public.perfis WHERE id = p_user_id;
  ELSE
    IF p_cargo_nome IS NOT NULL THEN
      SELECT id INTO v_cargo_id FROM public.cargos WHERE nome = p_cargo_nome LIMIT 1;
    END IF;

    INSERT INTO public.perfis (id, nome, role, ativo, cargo_id)
    VALUES (p_user_id, p_nome, p_role, true, v_cargo_id)
    ON CONFLICT (id) DO UPDATE SET
      nome = EXCLUDED.nome,
      role = EXCLUDED.role,
      ativo = true,
      cargo_id = EXCLUDED.cargo_id;
  END IF;

  RETURN p_user_id;
END;
$$;

-- Configura claims JWT e assume o role do Postgres (anon / authenticated / service_role).
CREATE OR REPLACE FUNCTION tap.assumir_papel(
  p_pg_role TEXT,
  p_user_id UUID DEFAULT NULL,
  p_email TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_sub TEXT := COALESCE(p_user_id::text, '');
  v_claims JSONB;
BEGIN
  IF p_pg_role NOT IN ('anon', 'authenticated', 'service_role') THEN
    RAISE EXCEPTION 'Papel inválido para teste pgTAP: %', p_pg_role;
  END IF;

  v_claims := jsonb_build_object(
    'role', p_pg_role,
    'aud', 'authenticated'
  );
  IF v_sub <> '' THEN
    v_claims := v_claims || jsonb_build_object('sub', v_sub);
  END IF;
  IF p_email IS NOT NULL AND p_email <> '' THEN
    v_claims := v_claims || jsonb_build_object('email', p_email);
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_sub, true);
  PERFORM set_config('request.jwt.claim.role', p_pg_role, true);
  PERFORM set_config('request.jwt.claims', v_claims::text, true);
  EXECUTE format('SET LOCAL ROLE %I', p_pg_role);
END;
$$;

-- Restaura papel original da sessão de teste e limpa claims JWT.
CREATE OR REPLACE FUNCTION tap.restaurar_papel()
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
END;
$$;

-- Executa um bloco SQL assumindo temporariamente um papel/JWT e restaura ao final.
-- Quando usado dentro de throws_ok(), qualquer erro reverte automaticamente a subtransação.
CREATE OR REPLACE FUNCTION tap.como_papel(
  p_pg_role TEXT,
  p_user_id UUID,
  p_sql TEXT
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM tap.assumir_papel(p_pg_role, p_user_id, NULL);
  EXECUTE p_sql;
  PERFORM tap.restaurar_papel();
END;
$$;

-- Auditoria de catálogo (CA05): lista funções em public que chamam funções do
-- pgcrypto (digest/gen_random_bytes/crypt/gen_salt) sem qualificação extensions.
-- Ignora comentários SQL (-- ...) para evitar falsos positivos.
CREATE OR REPLACE FUNCTION tap.funcoes_pgcrypto_sem_schema()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    string_agg(format('%s(%s)', p.proname, pg_get_function_identity_arguments(p.oid)), ', ' ORDER BY p.proname),
    ''
  )
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prokind = 'f'
    AND regexp_replace(pg_get_functiondef(p.oid), '--[^\n]*', '', 'g')
        ~* '(^|[^a-z0-9_.])(digest|gen_random_bytes|crypt|gen_salt)[[:space:]]*[(]';
$$;

GRANT EXECUTE ON FUNCTION tap.criar_usuario_teste(UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION tap.assumir_papel(TEXT, UUID, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION tap.restaurar_papel() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION tap.como_papel(TEXT, UUID, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION tap.funcoes_pgcrypto_sem_schema() TO anon, authenticated, service_role;
