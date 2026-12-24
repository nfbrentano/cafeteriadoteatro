-- CAF-000171: as cinco RPCs de pedido aceitam adicional de id textual (slug do nome)
-- e cobram o preço dele. Item: 12,00 + 3,00 + 2,50 = 17,50; quantidade 2 = 35,00.
BEGIN;
SELECT plan(14);

INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
VALUES ('cat-171', 'Categoria 171', 'bar', true, 171);
INSERT INTO public.produtos (id, categoria_id, nome, preco, ativo, disponivel, tipo_montagem, permite_adicionais)
VALUES ('cafe-171', 'cat-171', 'Café 171', 12.00, true, true, 'simples', true);
INSERT INTO public.adicionais (id, nome, preco, ativo)
VALUES ('chantilly', 'Chantilly', 3.00, true)
ON CONFLICT (id) DO UPDATE SET preco = 3.00, ativo = true;
INSERT INTO public.adicionais (id, nome, preco, ativo)
VALUES ('leite-de-aveia-171', 'Leite de aveia 171', 2.50, true);
INSERT INTO public.adicional_vinculos (adicional_id, produto_id)
VALUES ('chantilly', 'cafe-171'), ('leite-de-aveia-171', 'cafe-171');

INSERT INTO public.mesas (codigo, descricao, ativo, qr_token)
VALUES ('M-171', 'Mesa 171', true, 'tok-qr-171');
INSERT INTO public.totens (nome, token_hash, ativo)
VALUES ('Totem 171', encode(extensions.digest('tok-totem-171-abcdefghijk', 'sha256'), 'hex'), true);
UPDATE public.business_hours
SET seg_qui_abre = '00:00', seg_qui_fecha = '24:00',
    sex_abre = '00:00', sex_fecha = '24:00',
    sab_dom_abre = '00:00', sab_dom_fecha = '24:00', sab_dom_ativo = true;

CREATE TEMP TABLE p171 AS SELECT jsonb_build_array(jsonb_build_object(
  'produto_id', 'cafe-171', 'quantidade', 2,
  'adicionais', jsonb_build_array('chantilly', 'leite-de-aveia-171')
)) AS itens;

-- Canais públicos (sem sessão)
CREATE TEMP TABLE r_cliente AS
SELECT public.criar_pedido_cliente('tok-qr-171', jsonb_build_object('itens', itens), NULL) AS r FROM p171;
SELECT is((SELECT (r->>'total')::numeric FROM r_cliente), 35.00::numeric, 'criar_pedido_cliente: total com adicionais');

CREATE TEMP TABLE r_online AS
SELECT public.criar_pedido_online(jsonb_build_object(
  'cliente_nome', 'Ana Teste', 'cliente_telefone', '51999990171', 'itens', itens), NULL) AS r FROM p171;
SELECT is((SELECT (r->>'total')::numeric FROM r_online), 35.00::numeric, 'criar_pedido_online: total com adicionais');

CREATE TEMP TABLE r_totem AS
SELECT public.criar_pedido_totem('tok-totem-171-abcdefghijk', jsonb_build_object(
  'cliente_nome', 'Ana', 'forma_pagamento', 'dinheiro', 'itens', itens), NULL) AS r FROM p171;
SELECT is((SELECT (r->>'total')::numeric FROM r_totem), 35.00::numeric, 'criar_pedido_totem: total com adicionais');

-- PDV
SELECT tap.criar_usuario_teste(
  '17100000-0000-0000-0000-000000000171', 'b171@teste.local', 'Barista 171', 'barista', NULL
);
SELECT set_config('request.jwt.claim.sub', '17100000-0000-0000-0000-000000000171', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"17100000-0000-0000-0000-000000000171"}', true);

CREATE TEMP TABLE r_pdv AS
SELECT public.criar_pedido(jsonb_build_object('itens', itens)) AS r FROM p171;
SELECT is((SELECT (r->>'total')::numeric FROM r_pdv), 35.00::numeric, 'criar_pedido: total com adicionais');

CREATE TEMP TABLE r_add AS
SELECT public.adicionar_itens_pedido((SELECT (r->>'id')::bigint FROM r_pdv), itens) AS r FROM p171;
SELECT is((SELECT (r->>'total')::numeric FROM r_add), 70.00::numeric, 'adicionar_itens_pedido: 35 + 35');

-- O que ficou gravado, por canal
CREATE TEMP TABLE pedidos171 AS
SELECT 'criar_pedido_cliente' AS canal, (r->>'pedido_id')::bigint AS id FROM r_cliente
UNION ALL SELECT 'criar_pedido_online', (r->>'pedido_id')::bigint FROM r_online
UNION ALL SELECT 'criar_pedido_totem', (r->>'pedido_id')::bigint FROM r_totem
UNION ALL SELECT 'criar_pedido + adicionar_itens_pedido', (r->>'id')::bigint FROM r_pdv;

SELECT is(
  (SELECT string_agg(i.preco_unitario::text, ',' ORDER BY i.id) FROM public.pedido_itens i WHERE i.pedido_id = p.id),
  CASE WHEN p.canal LIKE '%adicionar%' THEN '17.50,17.50' ELSE '17.50' END,
  p.canal || ': preço unitário com os adicionais'
) FROM pedidos171 p ORDER BY p.canal;

SELECT is(
  (SELECT string_agg(a.adicional_id || '=' || a.preco, ',' ORDER BY i.id, a.adicional_id)
     FROM public.pedido_itens i JOIN public.pedido_item_adicionais a ON a.pedido_item_id = i.id
    WHERE i.pedido_id = p.id),
  CASE WHEN p.canal LIKE '%adicionar%'
    THEN 'chantilly=3.00,leite-de-aveia-171=2.50,chantilly=3.00,leite-de-aveia-171=2.50'
    ELSE 'chantilly=3.00,leite-de-aveia-171=2.50' END,
  p.canal || ': adicionais gravados'
) FROM pedidos171 p ORDER BY p.canal;

-- Permissões inalteradas
SELECT ok(
  has_function_privilege('anon', 'public.criar_pedido_cliente(text, jsonb, text)', 'EXECUTE')
  AND has_function_privilege('anon', 'public.criar_pedido_online(jsonb, text)', 'EXECUTE')
  AND has_function_privilege('anon', 'public.criar_pedido_totem(text, jsonb, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.criar_pedido(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.adicionar_itens_pedido(bigint, jsonb)', 'EXECUTE'),
  'anon mantém só as RPCs dos canais públicos'
);

SELECT * FROM finish();
ROLLBACK;
