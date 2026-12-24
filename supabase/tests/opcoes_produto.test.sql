-- CAF-000143: grupos de opções. Preço e validação no servidor nas cinco RPCs, cópia das
-- opções no item, baixa de estoque com substituição/fator/soma e custo.
-- Latte 12,00 + M 2,00 + aveia 3,00 = 17,00.
BEGIN;
SELECT plan(37);

INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
VALUES ('cat-143', 'Categoria 143', 'bar', true, 143);
INSERT INTO public.produtos (id, categoria_id, nome, preco, ativo, disponivel, tipo_montagem, permite_adicionais)
VALUES ('latte-143', 'cat-143', 'Latte 143', 12.00, true, true, 'padrao', false),
       ('suco-143', 'cat-143', 'Suco 143', 9.00, true, true, 'padrao', false);

INSERT INTO public.estoque_itens (nome, unidade, quantidade, custo_medio)
VALUES ('Leite integral 143', 'ml', 10000, 0.005),
       ('Leite de aveia 143', 'ml', 10000, 0.02),
       ('Café 143', 'g', 1000, 0.1),
       ('Laranja 143', 'un', 100, 1);
CREATE TEMP TABLE e143 AS
SELECT (SELECT id FROM public.estoque_itens WHERE nome = 'Leite integral 143') AS integral,
       (SELECT id FROM public.estoque_itens WHERE nome = 'Leite de aveia 143') AS aveia,
       (SELECT id FROM public.estoque_itens WHERE nome = 'Café 143') AS cafe,
       (SELECT id FROM public.estoque_itens WHERE nome = 'Laranja 143') AS laranja;
GRANT SELECT ON e143 TO anon, authenticated;

INSERT INTO public.fichas_tecnicas (produto_id, estoque_item_id, quantidade)
SELECT 'latte-143', integral, 200 FROM e143
UNION ALL SELECT 'latte-143', cafe, 18 FROM e143
UNION ALL SELECT 'suco-143', laranja, 3 FROM e143;

INSERT INTO public.mesas (codigo, descricao, ativo, qr_token)
VALUES ('M-143', 'Mesa 143', true, 'tok-qr-143'), ('M-143B', 'Mesa 143 B', true, 'tok-qr-143b');
INSERT INTO public.totens (nome, token_hash, ativo)
VALUES ('Totem 143', encode(extensions.digest('tok-totem-143-abcdefghijk', 'sha256'), 'hex'), true);
UPDATE public.business_hours
SET seg_qui_abre = '00:00', seg_qui_fecha = '24:00',
    sex_abre = '00:00', sex_fecha = '24:00',
    sab_dom_abre = '00:00', sab_dom_fecha = '24:00', sab_dom_ativo = true;

SELECT tap.criar_usuario_teste('14300000-0000-0000-0000-000000000001', 'a143@teste.local', 'Admin 143', 'admin', NULL);
SELECT set_config('request.jwt.claim.sub', '14300000-0000-0000-0000-000000000001', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"14300000-0000-0000-0000-000000000001"}', true);

-- CA01: o admin grava os grupos
SELECT public.salvar_opcoes_produto('latte-143', jsonb_build_array(
  jsonb_build_object('nome', 'Tamanho', 'min_escolhas', 1, 'max_escolhas', 1, 'opcoes', jsonb_build_array(
    jsonb_build_object('nome', 'P', 'preco_delta', 0, 'padrao', true),
    jsonb_build_object('nome', 'M', 'preco_delta', 2),
    jsonb_build_object('nome', 'G', 'preco_delta', 4, 'insumos', jsonb_build_array(
      jsonb_build_object('acao', 'fator', 'fator', 1.5)))
  )),
  jsonb_build_object('nome', 'Leite', 'min_escolhas', 1, 'max_escolhas', 1, 'destaque_preparo', true, 'opcoes', jsonb_build_array(
    jsonb_build_object('nome', 'Integral', 'preco_delta', 0),
    jsonb_build_object('nome', 'Aveia', 'preco_delta', 3, 'insumos', (SELECT jsonb_build_array(
      jsonb_build_object('acao', 'substituir', 'substitui_item_id', integral, 'estoque_item_id', aveia)) FROM e143)),
    jsonb_build_object('nome', 'Soja', 'preco_delta', 2, 'disponivel', false)
  )),
  jsonb_build_object('nome', 'Extras', 'min_escolhas', 0, 'max_escolhas', 1, 'opcoes', jsonb_build_array(
    jsonb_build_object('nome', '+1 shot', 'preco_delta', 2.5, 'insumos', (SELECT jsonb_build_array(
      jsonb_build_object('acao', 'somar', 'estoque_item_id', cafe, 'quantidade', 9)) FROM e143)),
    jsonb_build_object('nome', 'Canela', 'preco_delta', 0)
  ))
));

SELECT is(
  (SELECT string_agg(g.nome || ':' || (SELECT string_agg(o.nome, ',' ORDER BY o.ordem) FROM public.produto_opcoes o WHERE o.grupo_id = g.id), ' | ' ORDER BY g.ordem)
     FROM public.produto_opcao_grupos g WHERE g.produto_id = 'latte-143'),
  'Tamanho:P,M,G | Leite:Integral,Aveia,Soja | Extras:+1 shot,Canela',
  'CA01: grupos e opções ligados ao produto na ordem definida'
);

CREATE TEMP TABLE o143 AS
SELECT o.nome, o.id::text AS id FROM public.produto_opcoes o
JOIN public.produto_opcao_grupos g ON g.id = o.grupo_id WHERE g.produto_id = 'latte-143';
GRANT SELECT ON o143 TO anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.ids(VARIADIC p_nomes text[]) RETURNS jsonb LANGUAGE sql AS $$
  SELECT COALESCE(jsonb_agg((SELECT id FROM o143 WHERE nome = n) ORDER BY ord), '[]'::jsonb)
  FROM unnest(p_nomes) WITH ORDINALITY AS t(n, ord)
$$;
-- preco e preco_unitario adulterados de propósito (CA03)
CREATE OR REPLACE FUNCTION pg_temp.item(p_opcoes jsonb, p_qtd int DEFAULT 1) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(jsonb_build_object(
    'produto_id', 'latte-143', 'quantidade', p_qtd, 'opcoes', p_opcoes, 'preco', 1, 'preco_unitario', 1))
$$;

-- CA02/CA03 nas cinco RPCs
CREATE TEMP TABLE r_cliente AS SELECT public.criar_pedido_cliente('tok-qr-143',
  jsonb_build_object('itens', pg_temp.item(pg_temp.ids('M', 'Aveia'))), NULL) AS r;
CREATE TEMP TABLE r_online AS SELECT public.criar_pedido_online(jsonb_build_object(
  'cliente_nome', 'Ana Teste', 'cliente_telefone', '51999990143', 'itens', pg_temp.item(pg_temp.ids('M', 'Aveia'))), NULL) AS r;
CREATE TEMP TABLE r_totem AS SELECT public.criar_pedido_totem('tok-totem-143-abcdefghijk', jsonb_build_object(
  'cliente_nome', 'Ana', 'forma_pagamento', 'dinheiro', 'itens', pg_temp.item(pg_temp.ids('M', 'Aveia'))), NULL) AS r;
CREATE TEMP TABLE r_pdv AS SELECT public.criar_pedido(jsonb_build_object('itens', pg_temp.item(pg_temp.ids('M', 'Aveia')))) AS r;

SELECT is((SELECT (r->>'total')::numeric FROM r_cliente), 17.00::numeric, 'criar_pedido_cliente: preço calculado no servidor');
SELECT is((SELECT (r->>'total')::numeric FROM r_online), 17.00::numeric, 'criar_pedido_online: preço calculado no servidor');
SELECT is((SELECT (r->>'total')::numeric FROM r_totem), 17.00::numeric, 'criar_pedido_totem: preço calculado no servidor');
SELECT is((SELECT (r->>'total')::numeric FROM r_pdv), 17.00::numeric, 'criar_pedido: preço calculado no servidor');

CREATE TEMP TABLE r_add AS SELECT public.adicionar_itens_pedido(
  (SELECT (r->>'id')::bigint FROM r_pdv), pg_temp.item(pg_temp.ids('M', 'Aveia'))) AS r;
SELECT is((SELECT (r->>'total')::numeric FROM r_add), 34.00::numeric, 'adicionar_itens_pedido: 17 + 17');

SELECT is(
  (SELECT string_agg(DISTINCT i.preco_unitario::text || '/' || i.preco_base::text || '/' || (
      SELECT string_agg(o.grupo_nome || '=' || o.nome || '+' || o.preco_delta, ';' ORDER BY o.ordem)
      FROM public.pedido_item_opcoes o WHERE o.pedido_item_id = i.id), ' & ')
     FROM public.pedido_itens i WHERE i.produto_id = 'latte-143'),
  '17.00/12.00/Tamanho=M+2.00;Leite=Aveia+3.00',
  'CA02: os cinco itens gravam 17,00 e as duas opções'
);
SELECT is(
  (SELECT count(*)::int FROM public.pedido_item_opcoes o JOIN public.pedido_itens i ON i.id = o.pedido_item_id
    WHERE i.produto_id = 'latte-143' AND o.destaque AND o.nome = 'Aveia'),
  5, 'a opção do grupo de preparo sai marcada em destaque'
);

-- CA04: grupo obrigatório e máximo, citando o grupo
SELECT throws_ok(
  format('SELECT public.criar_pedido_cliente(%L, %L::jsonb, NULL)', 'tok-qr-143b', jsonb_build_object('itens', pg_temp.item(pg_temp.ids('M')))),
  'Grupo "Leite": escolha pelo menos 1 opção(ões) para "Latte 143".', 'CA04: criar_pedido_cliente exige o grupo');
SELECT throws_ok(
  format('SELECT public.criar_pedido_online(%L::jsonb, NULL)', jsonb_build_object('cliente_nome', 'Bia Teste', 'cliente_telefone', '51999990144', 'itens', pg_temp.item(pg_temp.ids('Aveia')))),
  'Grupo "Tamanho": escolha pelo menos 1 opção(ões) para "Latte 143".', 'CA04: criar_pedido_online exige o grupo');
SELECT throws_ok(
  format('SELECT public.criar_pedido_totem(%L, %L::jsonb, NULL)', 'tok-totem-143-abcdefghijk', jsonb_build_object('cliente_nome', 'Ana', 'itens', pg_temp.item(NULL))),
  'Grupo "Tamanho": escolha pelo menos 1 opção(ões) para "Latte 143".', 'CA04: criar_pedido_totem rejeita sem opções');
SELECT throws_ok(
  format('SELECT public.criar_pedido(%L::jsonb)', jsonb_build_object('itens', pg_temp.item(pg_temp.ids('P', 'M', 'Aveia')))),
  'Grupo "Tamanho": escolha no máximo 1 opção(ões) para "Latte 143".', 'CA04: criar_pedido rejeita acima do máximo');
SELECT throws_ok(
  format('SELECT public.adicionar_itens_pedido(%s, %L::jsonb)', (SELECT r->>'id' FROM r_pdv), pg_temp.item(pg_temp.ids('M'))),
  'Grupo "Leite": escolha pelo menos 1 opção(ões) para "Latte 143".', 'CA04: adicionar_itens_pedido exige o grupo');

-- CA13 e opção de fora do produto
SELECT throws_ok(
  format('SELECT public.criar_pedido(%L::jsonb)', jsonb_build_object('itens', pg_temp.item(pg_temp.ids('M', 'Soja')))),
  'A opção "Soja" do grupo "Leite" está esgotada.', 'CA13: opção indisponível é recusada');
SELECT throws_ok(
  format('SELECT public.criar_pedido(%L::jsonb)', jsonb_build_object('itens', jsonb_build_array(jsonb_build_object(
    'produto_id', 'suco-143', 'quantidade', 1, 'opcoes', pg_temp.ids('M'))))),
  'Uma opção escolhida não está no cardápio de "Suco 143". Escolha novamente.', 'opção de outro produto é recusada');

-- Simulação do Totem soma o acréscimo
SELECT is(
  (public.simular_pedido_totem('tok-totem-143-abcdefghijk', jsonb_build_object('itens', pg_temp.item(pg_temp.ids('M', 'Aveia'), 2)))->>'total')::numeric,
  34.00::numeric, 'simular_pedido_totem: mesmo valor do pedido'
);

-- CA05: aveia no lugar do integral
CREATE TEMP TABLE item_aveia AS SELECT id FROM public.pedido_itens
WHERE pedido_id = (SELECT (r->>'pedido_id')::bigint FROM r_cliente);
SELECT is(
  (SELECT COALESCE(sum(quantidade), 0)::numeric(12,3) FROM public.estoque_movimentos, e143
    WHERE pedido_item_id = (SELECT id FROM item_aveia) AND item_id = e143.aveia),
  200.000::numeric(12,3), 'CA05: baixa 200 ml de aveia');
SELECT is(
  (SELECT count(*)::int FROM public.estoque_movimentos, e143
    WHERE pedido_item_id = (SELECT id FROM item_aveia) AND item_id = e143.integral),
  0, 'CA05: nada de leite integral');
SELECT is(
  (SELECT sum(quantidade)::numeric(12,3) FROM public.estoque_movimentos, e143
    WHERE pedido_item_id = (SELECT id FROM item_aveia) AND item_id = e143.cafe),
  18.000::numeric(12,3), 'CA05: o resto da receita continua');

-- CA06: G (fator 1,5) + aveia + shot, 2 unidades
CREATE TEMP TABLE r_g AS SELECT public.criar_pedido(jsonb_build_object('itens', pg_temp.item(pg_temp.ids('G', 'Aveia', '+1 shot'), 2))) AS r;
CREATE TEMP TABLE item_g AS SELECT id, custo_unitario, preco_unitario FROM public.pedido_itens
WHERE pedido_id = (SELECT (r->>'id')::bigint FROM r_g);
SELECT is((SELECT preco_unitario FROM item_g), 21.50::numeric, '12 + 4 + 3 + 2,50');
SELECT is(
  (SELECT sum(quantidade)::numeric(12,3) FROM public.estoque_movimentos, e143
    WHERE pedido_item_id = (SELECT id FROM item_g) AND item_id = e143.aveia),
  600.000::numeric(12,3), 'CA06: 2 x 200 ml x 1,5 de aveia');
SELECT is(
  (SELECT sum(quantidade)::numeric(12,3) FROM public.estoque_movimentos, e143
    WHERE pedido_item_id = (SELECT id FROM item_g) AND item_id = e143.cafe),
  72.000::numeric(12,3), 'CA06: 2 x (18 g x 1,5 + 9 g do shot)');
-- 300 ml x 0,02 + (27 + 9) g x 0,10
SELECT is((SELECT custo_unitario::numeric(10,4) FROM item_g), 9.6000::numeric(10,4), 'CA06: custo_unitario reflete fator, troca e soma');

-- Cancelar devolve exatamente o que saiu
UPDATE public.pedidos SET status = 'cancelado' WHERE id = (SELECT (r->>'id')::bigint FROM r_g);
SELECT is(
  (SELECT sum(CASE WHEN tipo = 'estorno' THEN -quantidade ELSE quantidade END)::numeric(12,3)
     FROM public.estoque_movimentos WHERE pedido_item_id = (SELECT id FROM item_g)),
  0.000::numeric(12,3), 'cancelamento estorna a receita efetiva');

-- CA14: produto sem grupos segue como antes
CREATE TEMP TABLE r_suco AS SELECT public.criar_pedido(jsonb_build_object('itens', jsonb_build_array(
  jsonb_build_object('produto_id', 'suco-143', 'quantidade', 2)))) AS r;
CREATE TEMP TABLE item_suco AS SELECT * FROM public.pedido_itens WHERE pedido_id = (SELECT (r->>'id')::bigint FROM r_suco);
SELECT is((SELECT preco_unitario FROM item_suco), 9.00::numeric, 'CA14: preço sem mudança');
SELECT is((SELECT opcao_ids FROM item_suco), NULL::uuid[], 'CA14: nada de opções no item');
SELECT is(
  (SELECT sum(quantidade)::numeric(12,3) FROM public.estoque_movimentos, e143
    WHERE pedido_item_id = (SELECT id FROM item_suco) AND item_id = e143.laranja),
  6.000::numeric(12,3), 'CA14: baixa da ficha sem mudança');
SELECT is((SELECT custo_unitario::numeric(10,4) FROM item_suco), 3.0000::numeric(10,4), 'CA14: custo sem mudança');

-- Edição mantém os ids; o que saiu é apagado sem perder o histórico
SELECT public.salvar_opcoes_produto('latte-143', (
  SELECT jsonb_agg(jsonb_build_object('id', g.id, 'nome', g.nome, 'min_escolhas', g.min_escolhas, 'max_escolhas', g.max_escolhas,
    'opcoes', (SELECT jsonb_agg(jsonb_build_object('id', o.id, 'nome', o.nome, 'preco_delta', o.preco_delta) ORDER BY o.ordem)
                 FROM public.produto_opcoes o WHERE o.grupo_id = g.id)) ORDER BY g.ordem)
  FROM public.produto_opcao_grupos g WHERE g.produto_id = 'latte-143' AND g.nome <> 'Extras'));
SELECT is(
  (SELECT count(*)::int FROM public.produto_opcoes o JOIN o143 t ON t.id = o.id::text),
  6, 'ids preservados na edição');
SELECT is(
  (SELECT count(*)::int FROM public.pedido_item_opcoes WHERE nome = '+1 shot'),
  1, 'histórico do pedido continua depois de apagar o grupo');

SELECT throws_ok(
  'SELECT public.salvar_opcoes_produto(''suco-143'', ''[{"nome":"Vazio","opcoes":[]}]''::jsonb)',
  'Grupo "Vazio": cadastre pelo menos 1 opção(ões) ativa(s).', 'grupo sem opção é recusado');

-- Permissões: anon lê o catálogo, não a ficha, e não chama o cálculo
SELECT is(has_function_privilege('anon', 'public.calcular_item_com_opcoes(text, jsonb)', 'EXECUTE'), false, 'anon não executa o cálculo');
SELECT is(has_function_privilege('anon', 'public.salvar_opcoes_produto(text, jsonb)', 'EXECUTE'), false, 'anon não grava grupos');
SELECT is(has_table_privilege('anon', 'public.produto_opcoes', 'SELECT'), true, 'anon lê as opções');
SELECT is(has_table_privilege('anon', 'public.produto_opcoes', 'UPDATE'), false, 'anon não altera opções');
SELECT is(has_table_privilege('anon', 'public.produto_opcao_insumos', 'SELECT'), false, 'anon não lê a ficha das opções');

SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok(
  'SELECT public.salvar_opcoes_produto(''suco-143'', ''[]''::jsonb)',
  'Acesso negado', 'sem perfil de admin não grava');

SELECT * FROM finish();
ROLLBACK;
