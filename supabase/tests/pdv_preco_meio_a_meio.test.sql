-- CAF-000137 (CA03): criar_pedido grava o mesmo valor de meio a meio que o PDV calcula
-- em calcularPrecoItemCents (metade de cada sabor, arredondada antes de somar).
-- O caso com adicional depende da CAF-000171 (id textual).
BEGIN;
SELECT plan(5);

INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
VALUES ('cat-137', 'Categoria 137', 'cozinha', true, 137);

INSERT INTO public.produtos (id, categoria_id, nome, preco, ativo, disponivel, tipo_montagem)
VALUES
  ('mm-137', 'cat-137', 'Crepe Meio a Meio 137', 30.00, true, true, 'meio_a_meio'),
  ('doce-137', 'cat-137', 'Sabor Doce 137', 20.00, true, true, 'simples'),
  ('salg-137', 'cat-137', 'Sabor Salgado 137', 25.00, true, true, 'simples'),
  ('impar-137', 'cat-137', 'Sabor Ímpar 137', 0.57, true, true, 'simples');

SELECT tap.criar_usuario_teste(
  '13700000-0000-0000-0000-000000000137', 'b137@teste.local', 'Barista 137', 'barista', NULL
);
SELECT set_config('request.jwt.claim.sub', '13700000-0000-0000-0000-000000000137', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"13700000-0000-0000-0000-000000000137"}', true);

CREATE TEMP TABLE t137 AS
SELECT (public.criar_pedido('{"itens":[{"produto_id":"mm-137","quantidade":1,"sabores":[{"lado":"doce","produto_id":"doce-137"},{"lado":"salgado","produto_id":"salg-137"}]}]}'::jsonb)->>'id')::bigint AS id;

SELECT is(
  (SELECT preco_unitario FROM public.pedido_itens WHERE pedido_id = (SELECT id FROM t137)),
  22.50::numeric,
  'valor unitário: 10,00 + 12,50'
);
SELECT is(
  (SELECT total FROM public.pedidos WHERE id = (SELECT id FROM t137)),
  22.50::numeric,
  'total do pedido igual ao valor unitário'
);

CREATE TEMP TABLE t137b AS
SELECT (public.criar_pedido('{"itens":[{"produto_id":"mm-137","quantidade":1,"sabores":[{"lado":"doce","produto_id":"impar-137"},{"lado":"salgado","produto_id":"impar-137"}]}]}'::jsonb)->>'id')::bigint AS id;

SELECT is(
  (SELECT preco_unitario FROM public.pedido_itens WHERE pedido_id = (SELECT id FROM t137b)),
  0.58::numeric,
  'cada metade é arredondada antes de somar (0,29 + 0,29)'
);

INSERT INTO public.adicionais (id, nome, preco, ativo)
VALUES ('chantilly-137', 'Chantilly 137', 3.00, true);
UPDATE public.produtos SET permite_adicionais = true WHERE id = 'mm-137';
INSERT INTO public.adicional_vinculos (adicional_id, produto_id)
VALUES ('chantilly-137', 'mm-137');

CREATE TEMP TABLE t137c AS
SELECT (public.criar_pedido('{"itens":[{"produto_id":"mm-137","quantidade":1,"sabores":[{"lado":"doce","produto_id":"doce-137"},{"lado":"salgado","produto_id":"salg-137"}],"adicionais":["chantilly-137"]}]}'::jsonb)->>'id')::bigint AS id;

SELECT is(
  (SELECT preco_unitario FROM public.pedido_itens WHERE pedido_id = (SELECT id FROM t137c)),
  25.50::numeric,
  'CA03: 10,00 + 12,50 + 3,00 de adicional'
);
SELECT is(
  (SELECT total FROM public.pedidos WHERE id = (SELECT id FROM t137c)),
  25.50::numeric,
  'CA03: total do pedido inclui o adicional'
);

SELECT * FROM finish();
ROLLBACK;
