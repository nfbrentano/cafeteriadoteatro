-- CAF-000168: meio a meio nunca sai com preço zero ou pela metade (todos os canais),
-- criar_pedido_totem grava retirada_em e simular_pedido_totem é igual à gravação.
BEGIN;
SELECT plan(20);

INSERT INTO public.totens (nome, token_hash, ativo)
VALUES ('Totem 168', encode(extensions.digest('tok-totem-168-abcdefghijk', 'sha256'), 'hex'), true);

INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
VALUES ('cat-168', 'Categoria 168', 'cozinha', true, 168);

INSERT INTO public.produtos (id, categoria_id, nome, preco, ativo, disponivel, tipo_montagem, expresso)
VALUES
  ('mm-168', 'cat-168', 'Crepe Meio a Meio 168', 30.00, true, true, 'meio_a_meio', false),
  ('sab-a-168', 'cat-168', 'Sabor A 168', 20.00, true, true, 'simples', true),
  ('sab-b-168', 'cat-168', 'Sabor B 168', 24.00, true, true, 'simples', false),
  ('cafe-168', 'cat-168', 'Café 168', 10.00, true, true, 'simples', false),
  ('leve-168', 'cat-168', 'Cookie 168', 6.00, true, true, 'simples', false),
  ('segunda-168', 'cat-168', 'Suco 168', 9.00, true, true, 'simples', false);

INSERT INTO public.promocoes (id, nome, tipo, percentual, qtd_compra, qtd_leva, dias_semana, ativo)
VALUES
  (999681, 'Café 20', 'percentual', 20, NULL, NULL, ARRAY[0,1,2,3,4,5,6]::smallint[], true),
  (999682, 'Leve 3 Pague 2', 'compre_leve', NULL, 2, 3, ARRAY[0,1,2,3,4,5,6]::smallint[], true),
  (999683, 'Segunda 50', 'segunda_unidade', 50, NULL, NULL, ARRAY[0,1,2,3,4,5,6]::smallint[], true);
INSERT INTO public.promocao_itens (promocao_id, produto_id)
VALUES (999681, 'cafe-168'), (999682, 'leve-168'), (999683, 'segunda-168');

-- Chama criar_pedido_totem e devolve o JSON de retorno
CREATE FUNCTION pg_temp.totem(p_itens jsonb, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.criar_pedido_totem(
    'tok-totem-168-abcdefghijk',
    jsonb_build_object('cliente_nome', 'Ana', 'forma_pagamento', 'dinheiro', 'itens', p_itens) || p_extra,
    NULL
  );
$$;

-- 1. Totem recusa sabores vazios, ausentes e um sabor só
SELECT throws_ok(
  $$ SELECT pg_temp.totem('[{"produto_id":"mm-168","quantidade":1,"sabores":[]}]') $$,
  'P0001', 'Item meio a meio "Crepe Meio a Meio 168" precisa de 2 sabores.',
  'Totem: sabores vazio é recusado'
);
SELECT throws_ok(
  $$ SELECT pg_temp.totem('[{"produto_id":"mm-168","quantidade":1}]') $$,
  'P0001', 'Item meio a meio "Crepe Meio a Meio 168" precisa de 2 sabores.',
  'Totem: chave sabores ausente é recusada'
);
SELECT throws_ok(
  $$ SELECT pg_temp.totem('[{"produto_id":"mm-168","quantidade":1,"sabores":[{"lado":"1","produto_id":"sab-a-168"}]}]') $$,
  'P0001', 'Item meio a meio "Crepe Meio a Meio 168" precisa de 2 sabores.',
  'Totem: um sabor só é recusado'
);

-- 2. Totem aceita dois sabores com lado 1 e 2 e cobra as duas metades
SELECT is(
  (pg_temp.totem('[{"produto_id":"mm-168","quantidade":1,"sabores":[{"lado":"1","produto_id":"sab-a-168"},{"lado":"2","produto_id":"sab-b-168"}]}]')->>'total')::numeric,
  22.00::numeric,
  'Totem: dois sabores cobram 10 + 12'
);

SELECT lives_ok(
  $$ SET CONSTRAINTS trg_exigir_sabores_meio_a_meio IMMEDIATE $$,
  'A trigger adiada aprova o pedido completo'
);
SET CONSTRAINTS trg_exigir_sabores_meio_a_meio DEFERRED;

-- 3. Demais canais: a trigger adiada barra no COMMIT (aqui forçada por SET CONSTRAINTS)
SELECT tap.criar_usuario_teste(
  '16800000-0000-0000-0000-000000000168', 'b168@teste.local', 'Barista 168', 'barista', NULL
);
SELECT set_config('request.jwt.claim.sub', '16800000-0000-0000-0000-000000000168', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"16800000-0000-0000-0000-000000000168"}', true);

CREATE FUNCTION pg_temp.pdv_criar(p_item jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.criar_pedido(jsonb_build_object('itens', jsonb_build_array(p_item)));
  SET CONSTRAINTS trg_exigir_sabores_meio_a_meio IMMEDIATE;
END $$;

CREATE FUNCTION pg_temp.pdv_adicionar(p_item jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id bigint;
BEGIN
  v_id := (public.criar_pedido('{"itens":[{"produto_id":"cafe-168","quantidade":1}]}'::jsonb)->>'id')::bigint;
  PERFORM public.adicionar_itens_pedido(v_id, jsonb_build_array(p_item));
  SET CONSTRAINTS trg_exigir_sabores_meio_a_meio IMMEDIATE;
END $$;

SELECT throws_ok(
  $$ SELECT pg_temp.pdv_criar('{"produto_id":"mm-168","quantidade":1,"sabores":[]}') $$,
  'P0001', 'Item meio a meio "Crepe Meio a Meio 168" precisa de 2 sabores.',
  'criar_pedido: sabores vazio é recusado'
);
SELECT throws_ok(
  $$ SELECT pg_temp.pdv_criar('{"produto_id":"mm-168","quantidade":1,"sabores":[{"lado":"doce","produto_id":"sab-a-168"}]}') $$,
  'P0001', 'Item meio a meio "Crepe Meio a Meio 168" precisa de 2 sabores.',
  'criar_pedido: um sabor só é recusado'
);
SELECT throws_ok(
  $$ SELECT pg_temp.pdv_adicionar('{"produto_id":"mm-168","quantidade":1}') $$,
  'P0001', 'Item meio a meio "Crepe Meio a Meio 168" precisa de 2 sabores.',
  'adicionar_itens_pedido: sem sabores é recusado'
);
SELECT lives_ok(
  $$ SELECT pg_temp.pdv_criar('{"produto_id":"mm-168","quantidade":1,"sabores":[{"lado":"doce","produto_id":"sab-a-168"},{"lado":"salgado","produto_id":"sab-b-168"}]}') $$,
  'criar_pedido: doce e salgado continuam aceitos'
);
SET CONSTRAINTS trg_exigir_sabores_meio_a_meio DEFERRED;

-- criar_pedido_cliente e criar_pedido_online usam a mesma trigger sobre pedido_itens
SELECT has_trigger('public', 'pedido_itens', 'trg_exigir_sabores_meio_a_meio', 'Trigger cobre qualquer RPC que insira itens');

SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claim.role', '', true);
SELECT set_config('request.jwt.claims', '', true);

-- 4. Reserva do intervalo grava retirada_em
CREATE TEMP TABLE t168 AS
SELECT pg_temp.totem(
  '[{"produto_id":"sab-a-168","quantidade":1}]',
  jsonb_build_object('is_intervalo', true, 'retirada_em', LEAST(now() + interval '1 minute', public.fn_fim_dia_sp()))
) AS r;

SELECT ok(
  (SELECT is_intervalo AND retirada_em > now() FROM public.pedidos WHERE id = (SELECT (r->>'pedido_id')::bigint FROM t168)),
  'retirada_em futura é gravada com is_intervalo'
);

CREATE TEMP TABLE t168b AS
SELECT pg_temp.totem(
  '[{"produto_id":"sab-a-168","quantidade":1}]',
  jsonb_build_object('is_intervalo', true, 'retirada_em', now() - interval '5 minutes')
) AS r;

SELECT ok(
  (SELECT retirada_em IS NULL FROM public.pedidos WHERE id = (SELECT (r->>'pedido_id')::bigint FROM t168b)),
  'retirada_em passada não derruba o pedido e não é gravada'
);

-- 5. Simulação x gravação
CREATE FUNCTION pg_temp.simular(p_itens jsonb, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.simular_pedido_totem('tok-totem-168-abcdefghijk', jsonb_build_object('itens', p_itens) || p_extra);
$$;

SELECT is(
  (pg_temp.simular('[{"produto_id":"cafe-168","quantidade":1}]')->>'total')::numeric,
  8.00::numeric,
  'CA09: café de 10 com 20% simula 8'
);
SELECT is(
  (pg_temp.totem('[{"produto_id":"cafe-168","quantidade":1}]')->>'total')::numeric,
  8.00::numeric,
  'CA09: e grava 8'
);
SELECT is(
  (pg_temp.simular('[{"produto_id":"leve-168","quantidade":2}]')->>'desconto_promocoes')::numeric,
  0::numeric,
  'CA10: abaixo da condição não há desconto'
);
SELECT is(
  (pg_temp.simular('[{"produto_id":"leve-168","quantidade":3},{"produto_id":"segunda-168","quantidade":2}]')->>'total')::numeric,
  25.50::numeric,
  'CA10: leve 3 pague 2 (12) + segunda unidade (13,50)'
);
SELECT is(
  (pg_temp.totem('[{"produto_id":"leve-168","quantidade":3},{"produto_id":"segunda-168","quantidade":2}]')->>'total')::numeric,
  25.50::numeric,
  'CA10: gravação igual à simulação'
);

-- Preço por faixa de horário (CAF-000151) também entra na simulação
INSERT INTO public.faixas_horario (id, nome, dias_semana, hora_inicio, hora_fim, ativo, ordem)
VALUES
  ('16800000-0000-4000-8000-000000000001', 'Dia 168 A', ARRAY[0,1,2,3,4,5,6]::smallint[], '00:00', '12:00', true, 1),
  ('16800000-0000-4000-8000-000000000002', 'Dia 168 B', ARRAY[0,1,2,3,4,5,6]::smallint[], '12:00', '00:00', true, 1);
INSERT INTO public.produto_precos_faixa (produto_id, faixa_id, preco)
VALUES
  ('cafe-168', '16800000-0000-4000-8000-000000000001', 5.00),
  ('cafe-168', '16800000-0000-4000-8000-000000000002', 5.00);

SELECT is(
  (pg_temp.simular('[{"produto_id":"cafe-168","quantidade":2}]')->>'total')::numeric,
  (pg_temp.totem('[{"produto_id":"cafe-168","quantidade":2}]')->>'total')::numeric,
  'Preço de faixa com promoção: simulação igual à gravação (8)'
);

-- 6. Permissões: anon simula com o token, sem acesso a simular_promocoes
SELECT throws_ok(
  $$ SELECT public.simular_pedido_totem('token-invalido-000000000', '{"itens":[]}') $$,
  'P0001', 'TOTEM_REVOGADO: Totem não autenticado.',
  'D01: token inválido é recusado'
);
SELECT ok(
  has_function_privilege('anon', 'public.simular_pedido_totem(text, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.simular_promocoes(jsonb)', 'EXECUTE'),
  'D01: anon só tem a função que valida o token'
);

SELECT * FROM finish();
ROLLBACK;
