-- CAF-000146: capacidade por janela e tempo estimado (pgTAP)
BEGIN;
SELECT plan(16);

UPDATE public.business_hours SET seg_qui_abre = '00:00', seg_qui_fecha = '23:59', sex_abre = '00:00', sex_fecha = '23:59',
  sab_dom_ativo = true, sab_dom_abre = '00:00', sab_dom_fecha = '23:59';

INSERT INTO public.categorias (id, nome, estacao, tempo_alvo_min) VALUES ('t146-bar', 'Teste 146', 'bar', 5);
INSERT INTO public.produtos (id, nome, preco, categoria_id, ativo, disponivel, tempo_alvo_min) VALUES
  ('t146-capp', 'Cappuccino 146', 10, 't146-bar', true, true, 5),
  ('t146-frappe', 'Frappe 146', 15, 't146-bar', true, true, 7);

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-00000000a146', 'admin146@teste.local') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.perfis (id, nome, role, ativo) VALUES ('00000000-0000-0000-0000-00000000a146', 'Admin 146', 'admin', true)
ON CONFLICT (id) DO UPDATE SET role = 'admin', ativo = true, cargo_id = NULL;

-- Dia de espetáculo daqui a 2 dias, intervalo às 21:00
CREATE TEMP TABLE t146 ON COMMIT DROP AS SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + 2) AS dia;
GRANT SELECT ON t146 TO anon, authenticated;
CREATE FUNCTION pg_temp.as_hora(p_hora text) RETURNS timestamptz LANGUAGE sql AS
  $$ SELECT ((SELECT dia FROM t146)::text || ' ' || p_hora)::timestamp AT TIME ZONE 'America/Sao_Paulo' $$;
UPDATE public.configuracoes_sistema SET valor = 'true'::jsonb WHERE chave = 'espetaculo_ativo';
UPDATE public.configuracoes_sistema SET valor = to_jsonb((SELECT dia FROM t146)::text) WHERE chave = 'espetaculo_data';

-- CA11: desligada
SELECT is(public.consultar_disponibilidade_janelas((SELECT dia FROM t146), '[]'::jsonb), '{"ativo":false}'::jsonb,
  'CA11: desligada não devolve janelas');

-- CA01
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a146');
SELECT lives_ok($$ INSERT INTO public.capacidade_producao (estacao, modo, minutos_por_janela) VALUES ('bar', 'espetaculo', 20) $$,
  'CA01: admin grava a capacidade do bar em dia de espetáculo');
SELECT tap.restaurar_papel();
UPDATE public.configuracoes_sistema SET valor = 'true'::jsonb WHERE chave = 'capacidade_dinamica_ativa';

-- CA02
SELECT is(public.fn_carga_pedido('[{"produto_id":"t146-capp","quantidade":2},{"produto_id":"t146-frappe","quantidade":1}]'),
  '{"bar":17}'::jsonb, 'CA02: 2 cappuccinos e 1 frappé são 17 minutos de bar');

-- CA05
SELECT is((SELECT fim - inicio FROM public.fn_janela_retirada(pg_temp.as_hora('21:07'))), interval '5 minutes',
  'CA05: no intervalo a janela é de 5 minutos');
SELECT is((SELECT inicio FROM public.fn_janela_retirada(pg_temp.as_hora('21:07'))), pg_temp.as_hora('21:05'),
  'CA05: janela 21:05');
SELECT is((SELECT fim - inicio FROM public.fn_janela_retirada(pg_temp.as_hora('18:07'))), interval '15 minutes',
  'CA05: fora do intervalo a janela é de 15 minutos');

-- CA03 + CA08: 3 itens de 5 min já lançados no balcão/totem (sem retirada_em) às 21:06
INSERT INTO public.pedidos (mesa_codigo, status, total, created_at) VALUES ('RETIRADA', 'pendente', 30, pg_temp.as_hora('21:06'));
INSERT INTO public.pedido_itens (pedido_id, produto_id, nome_produto, quantidade, preco_unitario, estacao)
SELECT max(id), 't146-capp', 'Cappuccino 146', 3, 10, 'bar' FROM public.pedidos;
SELECT is(public.fn_carga_janela(pg_temp.as_hora('21:05'), pg_temp.as_hora('21:10')), '{"bar":15}'::jsonb,
  'CA08: consumo imediato ocupa a janela em que foi lançado');
SELECT throws_ok($$ SELECT public.fn_reservar_capacidade(pg_temp.as_hora('21:05'), '{"bar":7}') $$,
  NULL, 'Este horário está lotado. Escolha outro, por favor.', 'CA03: carga 7 não cabe em 15/20');
SELECT lives_ok($$ SELECT public.fn_reservar_capacidade(pg_temp.as_hora('21:05'), '{"bar":5}') $$,
  'CA03: carga 5 cabe');
SELECT is(public.fn_proximas_janelas_livres(pg_temp.as_hora('21:05'), '{"bar":7}'), '["21:10","21:15"]'::jsonb,
  'CA10: sugere as duas próximas janelas livres');

-- Pedido online de ponta a ponta: aceita até a capacidade e recusa o excedente (CA04, em série)
CREATE FUNCTION pg_temp.pedir(p_tel text, p_hora text, p_qtd int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.criar_pedido_online(jsonb_build_object(
    'cliente_nome', 'Cliente Teste', 'cliente_telefone', p_tel, 'modo_retirada', 'agendado',
    'retirada_em', pg_temp.as_hora(p_hora), 'forma_pagamento', 'pix',
    'itens', jsonb_build_array(jsonb_build_object('produto_id', 't146-capp', 'quantidade', p_qtd))))
$$;
SELECT lives_ok($$ SELECT pg_temp.pedir('51999990001', '21:10', 4) $$, 'CA04: 20 minutos cabem na janela vazia');
SELECT throws_ok($$ SELECT pg_temp.pedir('51999990002', '21:10', 1) $$,
  NULL, 'Este horário está lotado. Escolha outro, por favor.', 'CA04: nada além de 20 minutos entra');

-- CA06
SELECT tap.assumir_papel('anon', NULL);
SELECT ok((SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(j) k) = ARRAY['disponivel', 'inicio'])
  FROM jsonb_array_elements(public.consultar_disponibilidade_janelas((SELECT dia FROM t146),
    '[{"produto_id":"t146-capp","quantidade":1}]')->'janelas') j),
  'CA06: o anônimo recebe só início e disponibilidade');
SELECT ok(NOT has_function_privilege('anon', 'public.consultar_ocupacao_intervalo(date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.pausar_reservas_capacidade(boolean)', 'EXECUTE'),
  'CA06: painel e pausa não são do anônimo');
SELECT tap.restaurar_papel();

-- CA07: 30 min de fila, 4 min/min, um latte de 5 min = 15 min
DELETE FROM public.pedidos;
UPDATE public.configuracoes_sistema SET valor = '""'::jsonb WHERE chave = 'espetaculo_data';
UPDATE public.configuracoes_sistema SET valor = 'false'::jsonb WHERE chave = 'espetaculo_ativo';
INSERT INTO public.capacidade_producao (estacao, modo, minutos_por_janela) VALUES ('bar', 'normal', 60);
INSERT INTO public.pedidos (mesa_codigo, status, total) VALUES ('RETIRADA', 'pendente', 60);
INSERT INTO public.pedido_itens (pedido_id, produto_id, nome_produto, quantidade, preco_unitario, estacao)
SELECT max(id), 't146-capp', 'Cappuccino 146', 6, 10, 'bar' FROM public.pedidos;
SELECT is(public.fn_tempo_estimado_retirada('{"bar":5}'), 15, 'CA07: 7,5 + 5 arredonda para 15');

-- CA09
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a146');
SELECT public.pausar_reservas_capacidade(true);
SELECT tap.restaurar_papel();
SELECT ok((SELECT bool_and(NOT (j->>'disponivel')::boolean)
  FROM jsonb_array_elements(public.consultar_disponibilidade_janelas((SELECT dia FROM t146), '[]')->'janelas') j),
  'CA09: pausado, nenhuma janela disponível');

SELECT * FROM finish();
ROLLBACK;
