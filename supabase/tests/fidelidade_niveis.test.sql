-- CAF-000149: fidelidade com níveis (pgTAP)
BEGIN;
SELECT plan(13);

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-00000000a149', 'admin149@teste.local'),
  ('00000000-0000-0000-0000-00000000b149', 'barista149@teste.local') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.perfis (id, nome, role, ativo) VALUES
  ('00000000-0000-0000-0000-00000000a149', 'Admin 149', 'admin', true),
  ('00000000-0000-0000-0000-00000000b149', 'Barista 149', 'barista', true)
ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, ativo = true, cargo_id = NULL;
UPDATE public.configuracoes_sistema SET valor = 'true'::jsonb WHERE chave = 'cashback_ativo';
INSERT INTO public.clientes (id, nome, telefone, aceita_contato, data_nascimento) VALUES
  ('00000000-0000-0000-0000-000000000149', 'Cliente 149', '5551999990149', true, ((now() AT TIME ZONE 'America/Sao_Paulo')::date - interval '20 years')::date);

CREATE FUNCTION pg_temp.pedido(p_valor numeric, p_status text DEFAULT 'entregue', p_pago text DEFAULT 'pago') RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO public.pedidos (mesa_codigo, status, status_pagamento, forma_pagamento, total, cliente_id)
  VALUES ('RETIRADA', p_status, p_pago, 'pix', p_valor, '00000000-0000-0000-0000-000000000149') RETURNING id $$;

-- CA12
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000b149');
SELECT throws_ok($$ SELECT public.salvar_fidelidade_niveis('[]') $$, NULL, 'Sem permissão para configurar a fidelidade.', 'CA12: barista não altera níveis');
SELECT tap.restaurar_papel();

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a149');
SELECT throws_ok($$ SELECT public.salvar_fidelidade_niveis('[{"nome":"A","gasto_minimo":10,"percentual":3},{"nome":"B","gasto_minimo":20,"percentual":5}]') $$,
  NULL, 'O primeiro nível precisa ter gasto mínimo 0.', 'CA02: exige nível com gasto 0');
SELECT throws_ok($$ SELECT public.salvar_fidelidade_niveis('[{"nome":"A","gasto_minimo":0,"percentual":3},{"nome":"B","gasto_minimo":0,"percentual":5}]') $$,
  NULL, 'As faixas de gasto precisam ser crescentes (nível 2).', 'CA02: recusa faixas fora de ordem');
SELECT lives_ok($$ SELECT public.salvar_fidelidade_niveis('[{"nome":"Plateia","gasto_minimo":0,"percentual":3},{"nome":"Camarote","gasto_minimo":300,"percentual":5},{"nome":"Coxia","gasto_minimo":800,"percentual":8}]') $$,
  'CA01: salva os três níveis');
SELECT public.salvar_fidelidade_config('{"fidelidade_niveis_ativo": true}');
SELECT tap.restaurar_papel();

SELECT pg_temp.pedido(350);
SELECT pg_temp.pedido(100, 'cancelado');
-- CA03/CA04
SELECT is((public.fn_nivel_cliente('00000000-0000-0000-0000-000000000149')).nome, 'Camarote', 'CA03/CA04: R$ 350 (cancelado fora) é Camarote');

-- CA05
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000b149');
CREATE TEMP TABLE r149 AS SELECT public.processar_cashback_pedido(pg_temp.pedido(40)) AS r;
SELECT is((SELECT (r->>'valor_cashback')::numeric FROM r149), 2.00, 'CA05: Camarote pagando R$ 40 credita R$ 2');
SELECT is((public.consultar_fidelidade_cliente('00000000-0000-0000-0000-000000000149')->>'falta')::numeric, 410.00, 'CA09: faltam R$ 410 para Coxia');
SELECT tap.restaurar_papel();
SELECT is((SELECT nivel_fidelidade FROM public.cliente_conta_movimentos WHERE forma_pagamento = 'cashback' AND cliente_id = '00000000-0000-0000-0000-000000000149'),
  'Camarote', 'CA05: o movimento registra o nível');

-- CA06: queda só na revisão do mês seguinte
UPDATE public.pedidos SET created_at = now() - interval '200 days' WHERE cliente_id = '00000000-0000-0000-0000-000000000149' AND total = 350;
SELECT is((public.fn_nivel_cliente('00000000-0000-0000-0000-000000000149')).nome, 'Camarote', 'CA06: antes da revisão continua Camarote');
UPDATE public.fidelidade_clientes SET revisado_em = now() - interval '40 days';
SELECT is((public.fn_nivel_cliente('00000000-0000-0000-0000-000000000149')).nome, 'Plateia', 'CA06: depois da revisão desce');

-- CA07/CA08: aniversário
CREATE TEMP TABLE p149 AS SELECT pg_temp.pedido(12, 'pendente', 'pendente') AS id;
GRANT SELECT ON p149 TO authenticated;
INSERT INTO public.pedido_itens (pedido_id, produto_id, nome_produto, quantidade, preco_unitario, estacao)
SELECT id, 'x149', 'Latte', 1, 12, 'bar' FROM p149;
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000b149');
SELECT public.aplicar_beneficio_aniversario((SELECT id FROM p149));
SELECT throws_ok($$ SELECT public.aplicar_beneficio_aniversario((SELECT id FROM p149)) $$,
  NULL, 'Benefício de aniversário indisponível para este cliente.', 'CA08: só uma vez por ano');
SELECT tap.restaurar_papel();
SELECT is((SELECT total FROM public.pedidos WHERE id = (SELECT id FROM p149)), 0.00, 'CA07: bebida sai de graça');

-- CA11: cliente anonimizado sai do programa
UPDATE public.clientes SET anonimizado = true WHERE id = '00000000-0000-0000-0000-000000000149';
SELECT ok((public.fn_nivel_cliente('00000000-0000-0000-0000-000000000149')).nome IS NULL, 'CA11: anonimizado fica sem nível');

SELECT * FROM finish();
ROLLBACK;
