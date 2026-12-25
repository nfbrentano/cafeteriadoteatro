-- CAF-000148: vale-presente (pgTAP)
BEGIN;
SELECT plan(17);

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-00000000a148', 'admin148@teste.local'),
  ('00000000-0000-0000-0000-00000000b148', 'barista148@teste.local') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.perfis (id, nome, role, ativo) VALUES
  ('00000000-0000-0000-0000-00000000a148', 'Admin 148', 'admin', true),
  ('00000000-0000-0000-0000-00000000b148', 'Barista 148', 'barista', true)
ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, ativo = true, cargo_id = NULL;
INSERT INTO public.mesas (codigo, descricao, ativo) VALUES ('M148', 'Mesa 148', true) ON CONFLICT (codigo) DO NOTHING;
UPDATE public.configuracoes_sistema SET valor = 'true'::jsonb WHERE chave = 'vale_presente_ativo';
CREATE TEMP TABLE v148 (codigo text, id bigint);
GRANT ALL ON v148 TO authenticated, anon;

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000b148');
INSERT INTO v148 SELECT r->>'codigo', (r->>'id')::bigint FROM public.vender_vale_presente(50, 'dinheiro') r;
SELECT ok((SELECT codigo ~ '^[A-HJ-NP-Z2-9]{12}$' FROM v148), 'CA01: código de 12 caracteres sem ambiguidade');
SELECT throws_ok($$ SELECT public.vender_vale_presente(5, 'dinheiro') $$, NULL, 'O valor do vale deve ficar entre R$ 10 e R$ 1000.', 'RNF04: valor mínimo');
SELECT throws_ok($$ SELECT public.cancelar_vale_presente((SELECT id FROM v148), 'teste') $$, NULL, 'Sem permissão para cancelar vales.', 'CA10: barista não cancela');
SELECT tap.restaurar_papel();

-- CA04: conta de R$ 18 quitada com o vale
CREATE FUNCTION pg_temp.conta(p_valor numeric) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO public.pedidos (mesa_codigo, status, total) VALUES ('M148', 'entregue', p_valor) RETURNING id $$;
CREATE TEMP TABLE p148 AS SELECT pg_temp.conta(18) AS id;
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a148');
SELECT lives_ok($$ SELECT public.fechar_conta_mesa('M148', jsonb_build_array(jsonb_build_object('forma', 'vale_presente', 'valor', 18, 'codigo', (SELECT codigo FROM v148)))) $$,
  'CA04: fecha a conta com o vale');
SELECT tap.restaurar_papel();
SELECT is((SELECT saldo FROM public.vales_presente WHERE id = (SELECT id FROM v148)), 32.00, 'CA04: restam R$ 32');

-- CA07 (em série): o segundo resgate acima do saldo é recusado e nada é gravado
SELECT pg_temp.conta(40);
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a148');
SELECT throws_ok($$ SELECT public.fechar_conta_mesa('M148', jsonb_build_array(jsonb_build_object('forma', 'vale_presente', 'valor', 40, 'codigo', (SELECT codigo FROM v148)))) $$,
  NULL, 'Saldo do vale insuficiente: restam R$ 32,00.', 'CA07: não deixa saldo negativo');
-- Taxa de serviço não sai do vale
SELECT throws_ok($$ SELECT public.fechar_conta_mesa('M148', jsonb_build_array(jsonb_build_object('forma', 'vale_presente', 'valor', 44, 'codigo', (SELECT codigo FROM v148))), 4) $$,
  NULL, 'O vale-presente não pode passar do consumo (não paga taxa de serviço nem gorjeta).', 'vale não paga a taxa de serviço');
-- CA05: vale cobre parte, o resto em pix
SELECT lives_ok($$ SELECT public.fechar_conta_mesa('M148', jsonb_build_array(
    jsonb_build_object('forma', 'vale_presente', 'valor', 30, 'codigo', (SELECT codigo FROM v148)),
    jsonb_build_object('forma', 'pix', 'valor', 10))) $$, 'CA05: combina vale e Pix');
SELECT tap.restaurar_papel();

-- CA09: cancelar o pedido de R$ 18 devolve ao mesmo vale
UPDATE public.pedidos SET status = 'cancelado' WHERE id = (SELECT id FROM p148);
SELECT is((SELECT saldo FROM public.vales_presente WHERE id = (SELECT id FROM v148)), 20.00, 'CA09: estorno volta ao vale');

-- CA08
SELECT tap.assumir_papel('anon', NULL);
SELECT is((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(public.consultar_vale((SELECT codigo FROM v148), 'dev148')) k),
  ARRAY['encontrado', 'saldo', 'situacao', 'validade'], 'CA08: só saldo e validade');
SELECT public.consultar_vale('ERRADO' || i, 'dev148') FROM generate_series(1, 10) i;
SELECT is(public.consultar_vale('ERRADO11', 'dev148'), '{"bloqueado":true}'::jsonb, 'CA08: 11ª consulta errada é bloqueada');
SELECT tap.restaurar_papel();

-- CA02 e CA10
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a148');
CREATE TEMP TABLE painel148 AS SELECT public.painel_vales() AS p;
SELECT is((SELECT (p->>'vendido')::numeric - (p->>'resgatado')::numeric - (p->>'expirado')::numeric - (p->>'cancelado')::numeric FROM painel148),
  (SELECT (p->>'em_aberto')::numeric FROM painel148), 'CA10: em aberto = vendido - resgatado - expirado - cancelado');
SELECT tap.restaurar_papel();
SELECT is((SELECT SUM(total) FROM public.pedidos WHERE mesa_codigo = 'M148' AND status <> 'cancelado' AND status_pagamento = 'pago'),
  40.00, 'CA02: a venda do vale não vira pedido nem receita');

-- Pagamento parcial também debita o vale
SELECT pg_temp.conta(25);
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a148');
SELECT public.registrar_pagamento_parcial_mesa(p_mesa_codigo => 'M148',
  p_pagamentos => jsonb_build_array(jsonb_build_object('forma', 'vale_presente', 'valor', 5, 'codigo', (SELECT codigo FROM v148))),
  p_valor_abatimento => 5);
SELECT tap.restaurar_papel();
SELECT is((SELECT saldo FROM public.vales_presente WHERE id = (SELECT id FROM v148)), 15.00, 'parcial: debita o vale');

-- CA06: vencido e cancelado não são aceitos
UPDATE public.vales_presente SET validade = current_date - 2 WHERE id = (SELECT id FROM v148);
SELECT throws_ok($$ SELECT public.fn_debitar_vale((SELECT codigo FROM v148), 1, NULL, NULL) $$, NULL,
  format('Vale-presente vencido em %s.', to_char(current_date - 2, 'DD/MM/YYYY')), 'CA06: vencido');
UPDATE public.vales_presente SET validade = current_date + 30, status = 'cancelado' WHERE id = (SELECT id FROM v148);
SELECT throws_ok($$ SELECT public.fn_debitar_vale((SELECT codigo FROM v148), 1, NULL, NULL) $$, NULL, 'Vale-presente cancelado.', 'CA06: cancelado');
UPDATE public.vales_presente SET status = 'ativo' WHERE id = (SELECT id FROM v148);

-- CA02: o caixa mostra a venda do vale separada
INSERT INTO public.caixas (aberto_em, fundo_troco, aberto_por) VALUES (now() - interval '1 hour', 0, '00000000-0000-0000-0000-00000000a148');
SELECT is((public.fn_calcular_totais_caixa_interno((SELECT id FROM public.caixas ORDER BY aberto_em DESC LIMIT 1))->>'total_venda_vales')::numeric,
  50.00, 'CA02: caixa mostra R$ 50 em venda de vale');

SELECT * FROM finish();
ROLLBACK;
