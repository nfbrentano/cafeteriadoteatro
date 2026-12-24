-- CAF-000138 (RF08 / CA12 / CT11): Testes-modelo comportamentais com helpers de papel
-- Cobre: (1) valor negativo rejeitado, (2) anon sem execução (42501), (3) cargo/role NULL negado.
BEGIN;
SELECT plan(6);

-- Prepara usuários sintéticos: admin, barista, sem perfil (role NULL) e sem cargo_id (cargo NULL)
SELECT tap.criar_usuario_teste('00000000-0000-0000-0000-000000001382', 'barista138@e2e.local', 'Barista 138', 'barista', 'Atendente / Barista');
SELECT tap.criar_usuario_teste('00000000-0000-0000-0000-000000001383', 'semperfil138@e2e.local', 'Sem Perfil', NULL, NULL);
SELECT tap.criar_usuario_teste('00000000-0000-0000-0000-000000001384', 'semcargo138@e2e.local', 'Sem Cargo', 'barista', NULL);

INSERT INTO public.clientes (id, nome, telefone, conta_habilitada, limite_credito)
VALUES ('00000000-0000-0000-0000-000000001385', 'Cliente Teste 138', '51999990138', true, 100.00)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.mesas (codigo, descricao, ativo)
VALUES ('M-138B', 'Mesa 138B', true)
ON CONFLICT (codigo) DO NOTHING;

-- 1. Valor negativo rejeitado em lancar_movimento_conta
SELECT throws_ok(
  $$SELECT tap.como_papel(
    'authenticated',
    '00000000-0000-0000-0000-000000001382',
    $inner$ SELECT public.lancar_movimento_conta('00000000-0000-0000-0000-000000001385'::uuid, 'consumo', -10.00) $inner$
  )$$,
  'P0001',
  'O valor do movimento deve ser maior que zero',
  'lancar_movimento_conta deve rejeitar valor negativo para consumo'
);

-- 2. anon sem execução (42501) em RPCs restritas
SELECT throws_ok(
  $$SELECT tap.como_papel(
    'anon',
    NULL,
    $inner$ SELECT public.lancar_movimento_conta('00000000-0000-0000-0000-000000001385'::uuid, 'consumo', 10.00) $inner$
  )$$,
  '42501',
  NULL,
  'anon deve receber 42501 ao chamar public.lancar_movimento_conta'
);

SELECT throws_ok(
  $$SELECT tap.como_papel(
    'anon',
    NULL,
    $inner$ SELECT public.obter_resumo_erros_cliente(24, NULL) $inner$
  )$$,
  '42501',
  NULL,
  'anon deve receber 42501 ao chamar public.obter_resumo_erros_cliente'
);

-- 3. Usuário autenticado sem perfil (get_user_role() IS NULL) negado em ação admin
SELECT throws_ok(
  $$SELECT tap.como_papel(
    'authenticated',
    '00000000-0000-0000-0000-000000001383',
    $inner$ SELECT public.obter_resumo_erros_cliente(24, NULL) $inner$
  )$$,
  'P0001',
  NULL,
  'Usuário autenticado sem perfil (role NULL) deve ser negado em obter_resumo_erros_cliente'
);

SELECT throws_ok(
  $$SELECT tap.como_papel(
    'authenticated',
    '00000000-0000-0000-0000-000000001383',
    format('SELECT public.regenerar_qr_token_mesa(%s)', (SELECT id FROM public.mesas WHERE codigo = 'M-138B'))
  )$$,
  '42501',
  NULL,
  'Usuário autenticado sem perfil (role NULL) deve ser negado em regenerar_qr_token_mesa'
);

-- 4. Usuário autenticado com cargo_id NULL (sem cargo de admin) negado em ação admin
SELECT throws_ok(
  $$SELECT tap.como_papel(
    'authenticated',
    '00000000-0000-0000-0000-000000001384',
    format('SELECT public.regenerar_qr_token_mesa(%s)', (SELECT id FROM public.mesas WHERE codigo = 'M-138B'))
  )$$,
  '42501',
  NULL,
  'Usuário autenticado com cargo_id NULL deve ser negado em regenerar_qr_token_mesa'
);

SELECT * FROM finish();
ROLLBACK;
