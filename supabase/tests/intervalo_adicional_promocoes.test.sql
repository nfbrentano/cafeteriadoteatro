-- CAF-000135 (CT01, CT03, CT04, CT09): intervalo, pedido_origem_id e simular_promocoes (pgTAP)
BEGIN;
SELECT plan(9);

SELECT has_function(
  'public',
  'simular_promocoes',
  ARRAY['jsonb'],
  'RPC simular_promocoes(jsonb) deve existir'
);

SELECT has_function(
  'public',
  'aplicar_promocoes_pedido',
  ARRAY['bigint'],
  'RPC aplicar_promocoes_pedido(bigint) deve existir'
);

-- Prepara usuário barista sintético na transação
SELECT set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000000135', 'role', 'authenticated', 'email', 'barista135@e2e.local')::text,
  true
);

INSERT INTO auth.users (id, aud, role, email)
VALUES ('00000000-0000-0000-0000-000000000135', 'authenticated', 'authenticated', 'barista135@e2e.local')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfis (id, nome, role, ativo)
VALUES ('00000000-0000-0000-0000-000000000135', 'Barista 135', 'barista', true)
ON CONFLICT (id) DO UPDATE SET role = 'barista', ativo = true;

INSERT INTO public.mesas (codigo, descricao, ativo)
VALUES
  ('M05', 'Mesa 05', true),
  ('M06', 'Mesa 06', true)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
VALUES ('cat-salg-135', 'Salgados 135', 'cozinha', true, 99)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.produtos (id, nome, preco, categoria_id, ativo, disponivel)
VALUES
  ('coxinha-135', 'Coxinha 135', 8.00, 'cat-salg-135', true, true),
  ('empada-135', 'Empada 135', 10.00, 'cat-salg-135', true, true)
ON CONFLICT (id) DO NOTHING;

-- CT01 / CA03: Payload antigo (sem is_intervalo, retirada_em, pedido_origem_id)
-- Separa a escrita da leitura em statements distintos para enxergar o novo CommandId no MVCC do Postgres.
SELECT set_config(
  'test.pedido_legado_id',
  (public.criar_pedido(jsonb_build_object(
    'mesa_codigo', 'M05',
    'itens', jsonb_build_array(jsonb_build_object('produto_id', 'coxinha-135', 'quantidade', 1))
  ))->>'id'),
  true
);

SELECT is(
  (SELECT is_intervalo IS FALSE AND retirada_em IS NULL AND pedido_origem_id IS NULL
   FROM public.pedidos
   WHERE id = current_setting('test.pedido_legado_id')::BIGINT),
  true,
  'Payload legado deve gravar is_intervalo=false, retirada_em=NULL, pedido_origem_id=NULL'
);

-- CT03 / CA04: Origem válida (mesma mesa, não cancelado)
INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total)
VALUES (9991351, 120, 'M05', 'pendente', 8.00)
ON CONFLICT (id) DO NOTHING;

SELECT set_config(
  'test.pedido_adicional_id',
  (public.criar_pedido(jsonb_build_object(
    'mesa_codigo', 'M05',
    'pedido_origem_id', 9991351,
    'itens', jsonb_build_array(jsonb_build_object('produto_id', 'coxinha-135', 'quantidade', 1))
  ))->>'id'),
  true
);

SELECT is(
  (SELECT pedido_origem_id
   FROM public.pedidos
   WHERE id = current_setting('test.pedido_adicional_id')::BIGINT),
  9991351::BIGINT,
  'Pedido adicional válido deve gravar pedido_origem_id'
);

-- CT04 / CA05: Origem de outra mesa deve falhar
SELECT throws_ok(
  $$SELECT public.criar_pedido(jsonb_build_object(
    'mesa_codigo', 'M06',
    'pedido_origem_id', 9991351,
    'itens', jsonb_build_array(jsonb_build_object('produto_id', 'coxinha-135', 'quantidade', 1))
  ))$$,
  NULL,
  'Pedido de origem de outra mesa deve ser recusado'
);

-- CT04 / CA05: Origem inexistente deve falhar
SELECT throws_ok(
  $$SELECT public.criar_pedido(jsonb_build_object(
    'mesa_codigo', 'M05',
    'pedido_origem_id', 999999999,
    'itens', jsonb_build_array(jsonb_build_object('produto_id', 'coxinha-135', 'quantidade', 1))
  ))$$,
  NULL,
  'Pedido de origem inexistente deve ser recusado'
);

-- CT04 / CA05: Origem cancelada deve falhar
INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total)
VALUES (9991352, 121, 'M05', 'cancelado', 8.00)
ON CONFLICT (id) DO NOTHING;

SELECT throws_ok(
  $$SELECT public.criar_pedido(jsonb_build_object(
    'mesa_codigo', 'M05',
    'pedido_origem_id', 9991352,
    'itens', jsonb_build_array(jsonb_build_object('produto_id', 'coxinha-135', 'quantidade', 1))
  ))$$,
  NULL,
  'Pedido de origem cancelado deve ser recusado'
);

-- CT01 / CA01: retirada_em no passado deve ser recusada
SELECT throws_ok(
  $$SELECT public.criar_pedido(jsonb_build_object(
    'mesa_codigo', 'M05',
    'is_intervalo', true,
    'retirada_em', (NOW() - INTERVAL '10 minutes')::text,
    'itens', jsonb_build_array(jsonb_build_object('produto_id', 'coxinha-135', 'quantidade', 1))
  ))$$,
  NULL,
  'retirada_em no passado deve ser recusada'
);

-- CT09 / CA09: simular_promocoes com 2 coxinhas + 1 empada em "Leve 3 Pague 2" por categoria dá 0 (igual ao servidor)
INSERT INTO public.promocoes (id, nome, tipo, qtd_compra, qtd_leva, dias_semana, ativo, ordem)
VALUES (999135, 'Leve 3 Pague 2 Salgados 135', 'compre_leve', 2, 3, ARRAY[0,1,2,3,4,5,6], true, 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.promocao_itens (promocao_id, categoria_id)
VALUES (999135, 'cat-salg-135');

SELECT is(
  (public.simular_promocoes(jsonb_build_array(
    jsonb_build_object('index', 0, 'produto_id', 'coxinha-135', 'quantidade', 2),
    jsonb_build_object('index', 1, 'produto_id', 'empada-135', 'quantidade', 1)
  ))->>'total_desconto')::NUMERIC,
  0::NUMERIC,
  'simular_promocoes deve retornar 0 para 2 coxinhas + 1 empada (mesma regra por produto do servidor)'
);

SELECT * FROM finish();
ROLLBACK;
