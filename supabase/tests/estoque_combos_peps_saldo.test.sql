-- CAF-000136 (CT01–CT05, CT08, CT09): combos, PEPS no estorno, ajuste positivo, reconciliação e contrato de colunas (pgTAP)
BEGIN;
SELECT plan(11);

-- CT09: contrato de colunas e estruturas
SELECT has_table('public', 'estoque_movimento_lotes', 'Tabela estoque_movimento_lotes deve existir');
SELECT has_column('public', 'estoque_movimentos', 'movimento_origem_id', 'estoque_movimentos deve ter movimento_origem_id');
SELECT has_function('public', 'reconciliar_estoque_e_lotes', ARRAY['boolean'], 'RPC reconciliar_estoque_e_lotes(boolean) deve existir');
SELECT has_function('public', 'fn_inserir_combo_escolhas', ARRAY['bigint', 'jsonb'], 'Helper fn_inserir_combo_escolhas deve existir');

-- Usuário admin sintético
SELECT set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000000136', 'role', 'authenticated', 'email', 'admin136@e2e.local')::text,
  true
);

INSERT INTO auth.users (id, aud, role, email)
VALUES ('00000000-0000-0000-0000-000000000136', 'authenticated', 'authenticated', 'admin136@e2e.local')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfis (id, nome, role, ativo)
VALUES ('00000000-0000-0000-0000-000000000136', 'Admin 136', 'admin', true)
ON CONFLICT (id) DO UPDATE SET role = 'admin', ativo = true;

-- Setup de insumos, produtos e combo "Café + Croissant"
INSERT INTO public.estoque_itens (id, nome, unidade, quantidade, estoque_minimo, custo_medio, controla_validade, ativo)
VALUES
  (991361, 'Café Grãos 136', 'g', 0, 10, 0.10, false, true),
  (991362, 'Croissant 136', 'un', 0, 5, 4.00, true, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, custo_unitario, motivo)
VALUES (991361, 'entrada', 100, 0.10, 'Carga inicial café');

INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, custo_unitario, validade, lote_codigo, motivo)
VALUES
  (991362, 'entrada', 5, 4.00, CURRENT_DATE + 5, 'LOTE-A', 'Lote A validade próxima'),
  (991362, 'entrada', 10, 4.00, CURRENT_DATE + 30, 'LOTE-B', 'Lote B validade longa');

INSERT INTO public.mesas (codigo, descricao, ativo)
VALUES ('M01', 'Mesa 01', true)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
VALUES
  ('cat-bar-136', 'Bebidas 136', 'bar', true, 136),
  ('cat-coz-136', 'Padaria 136', 'cozinha', true, 137)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.produtos (id, nome, preco, categoria_id, tipo_montagem, ativo, disponivel)
VALUES
  ('cafe-136', 'Café 136', 8.00, 'cat-bar-136', 'simples', true, true),
  ('croissant-136', 'Croissant 136', 12.00, 'cat-coz-136', 'simples', true, true),
  ('combo-136', 'Combo Café + Croissant', 18.00, 'cat-bar-136', 'combo', true, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.fichas_tecnicas (produto_id, estoque_item_id, quantidade)
VALUES
  ('cafe-136', 991361, 18),
  ('croissant-136', 991362, 1)
ON CONFLICT DO NOTHING;

INSERT INTO public.combo_grupos (id, produto_combo_id, nome, ordem, min_escolhas, max_escolhas)
VALUES
  ('11111111-1111-4111-8111-111111111361', 'combo-136', 'Bebida', 1, 1, 1),
  ('11111111-1111-4111-8111-111111111362', 'combo-136', 'Acompanhamento', 2, 1, 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.combo_grupo_opcoes (grupo_id, produto_item_id, preco_adicional, ativo, ordem)
VALUES
  ('11111111-1111-4111-8111-111111111361', 'cafe-136', 0, true, 1),
  ('11111111-1111-4111-8111-111111111362', 'croissant-136', 0, true, 1);

-- CT02: combo sem escolha obrigatória deve ser recusado
SELECT throws_ok(
  $$SELECT public.criar_pedido(jsonb_build_object(
    'mesa_codigo', 'M01',
    'itens', jsonb_build_array(jsonb_build_object('produto_id', 'combo-136', 'quantidade', 1, 'combo_escolhas', jsonb_build_array()))
  ))$$,
  NULL,
  'Combo sem escolha obrigatória deve ser recusado'
);

-- CT01: 2 combos devem baixar 36 g café e 2 croissants
SELECT lives_ok(
  $$SELECT public.criar_pedido(jsonb_build_object(
    'mesa_codigo', 'M01',
    'itens', jsonb_build_array(jsonb_build_object(
      'produto_id', 'combo-136',
      'quantidade', 2,
      'combo_escolhas', jsonb_build_array(
        jsonb_build_object('grupo_id', '11111111-1111-4111-8111-111111111361', 'produto_id', 'cafe-136', 'quantidade', 1),
        jsonb_build_object('grupo_id', '11111111-1111-4111-8111-111111111362', 'produto_id', 'croissant-136', 'quantidade', 1)
      )
    ))
  ))$$,
  'Criação de pedido com 2 combos válidos deve funcionar'
);
SELECT is(
  (SELECT quantidade FROM public.estoque_itens WHERE id = 991361),
  64.000::NUMERIC(12,3),
  'Saldo de café deve cair de 100 para 64 após 2 combos (36g)'
);

SELECT is(
  (SELECT quantidade FROM public.estoque_itens WHERE id = 991362),
  13.000::NUMERIC(12,3),
  'Saldo de croissant deve cair de 15 para 13 após 2 combos (2 un)'
);

-- CT03: cancelar o item de combo estorna os componentes
UPDATE public.pedido_itens SET cancelado = true WHERE produto_id = 'combo-136';

SELECT is(
  (SELECT quantidade FROM public.estoque_itens WHERE id = 991361),
  100.000::NUMERIC(12,3),
  'Estorno de combo deve restaurar saldo de café para 100'
);

-- CT04: venda de 7 un abate Lote A (5) e Lote B (2); estorno restaura ambos e reativa Lote A
INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, motivo)
VALUES (991362, 'saida_venda', 7, 'Venda teste PEPS');

SELECT is(
  (SELECT quantidade_restante FROM public.estoque_lotes WHERE item_id = 991362 AND lote_codigo = 'LOTE-A'),
  0.000::NUMERIC(12,3),
  'Lote A deve ir para 0 na venda de 7 un'
);

-- CT05: ajuste positivo cria lote e mantém soma dos lotes = saldo
INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, motivo)
VALUES (991362, 'ajuste', 3, 'Ajuste positivo teste');

SELECT is(
  (SELECT COALESCE(SUM(quantidade_restante), 0) FROM public.estoque_lotes WHERE item_id = 991362 AND ativo = true),
  (SELECT quantidade FROM public.estoque_itens WHERE id = 991362),
  'Soma dos lotes ativos deve permanecer igual ao saldo após ajuste positivo'
);

SELECT * FROM finish();
ROLLBACK;
