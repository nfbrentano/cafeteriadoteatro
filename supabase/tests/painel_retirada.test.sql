-- CAF-000170: view do painel de retirada (colunas mínimas, pronto pela conclusão, somente leitura)
BEGIN;
SELECT plan(9);

SELECT columns_are(
  'public',
  'v_painel_retirada',
  ARRAY['numero_pedido', 'primeiro_nome', 'status', 'pronto_em', 'eh_mesa'],
  'CA11: só as colunas mínimas (sem id, sobrenome, telefone, valores, itens ou código da mesa)'
);

SELECT is(has_table_privilege('anon', 'public.v_painel_retirada', 'SELECT'), true, 'CA11: anon lê o painel');
SELECT is(has_table_privilege('anon', 'public.v_painel_retirada', 'INSERT'), false, 'RNF02: anon não insere');
SELECT is(has_table_privilege('anon', 'public.v_painel_retirada', 'UPDATE'), false, 'RNF02: anon não altera');
SELECT is(has_table_privilege('anon', 'public.v_painel_retirada', 'DELETE'), false, 'RNF02: anon não apaga');
SELECT is(has_table_privilege('authenticated', 'public.v_painel_retirada', 'UPDATE'), false, 'RNF02: authenticated não altera');

INSERT INTO public.mesas (codigo, descricao, ativo)
VALUES ('M170', 'Mesa 170', true)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total, cliente_nome, concluido_em)
VALUES (999170, 999170, 'M170', 'concluido', 10, 'João Pereira', now());

SELECT is(
  (SELECT pronto_em IS NOT NULL FROM public.v_painel_retirada WHERE numero_pedido = 999170),
  true,
  'CA01: concluído sem pronto_em usa concluido_em'
);

SELECT is(
  (SELECT primeiro_nome FROM public.v_painel_retirada WHERE numero_pedido = 999170),
  'João',
  'CA11: apenas o primeiro nome'
);

SELECT is(
  (SELECT eh_mesa FROM public.v_painel_retirada WHERE numero_pedido = 999170),
  true,
  'CA06: pedido de mesa é identificado'
);

SELECT * FROM finish();
ROLLBACK;
