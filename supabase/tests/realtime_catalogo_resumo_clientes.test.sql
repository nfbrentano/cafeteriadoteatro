-- CAF-000139: publicação realtime do catálogo e resumo de pedidos por cliente
BEGIN;
SELECT plan(8);

SELECT is(
  (SELECT count(*)::int FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
      AND tablename = ANY (ARRAY[
        'categorias', 'produtos', 'adicionais', 'adicional_vinculos',
        'promocoes', 'promocao_itens', 'promotions',
        'faixas_horario', 'produto_precos_faixa',
        'business_hours', 'hero_home', 'site_settings', 'configuracoes_sistema'
      ])),
  13,
  'CA11: as 13 tabelas de catálogo estão na publicação'
);

SELECT is(
  has_function_privilege('anon', 'public.resumo_pedidos_clientes(timestamptz, timestamptz)', 'EXECUTE'),
  false,
  'anon não executa o resumo'
);
SELECT is(
  has_function_privilege('authenticated', 'public.resumo_pedidos_clientes(timestamptz, timestamptz)', 'EXECUTE'),
  true,
  'authenticated executa o resumo'
);
SELECT is(
  (SELECT prosecdef FROM pg_proc WHERE oid = 'public.resumo_pedidos_clientes(timestamptz, timestamptz)'::regprocedure),
  false,
  'resumo roda com a RLS de quem chama'
);

INSERT INTO public.mesas (codigo, descricao, ativo)
VALUES ('M139', 'Mesa 139', true)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO public.clientes (id, nome, telefone)
SELECT ('00000139-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
       'Cliente ' || i,
       '5551' || lpad((139000000 + i)::text, 9, '0')
FROM generate_series(1, 1500) i;

-- Um pedido antigo (fora do período) e um no período para cada cliente
INSERT INTO public.pedidos (numero_pedido, mesa_codigo, status, total, cliente_id, created_at)
SELECT 139000 + i, 'M139', 'concluido', 10,
       ('00000139-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
       '2001-01-10T12:00:00Z'::timestamptz
FROM generate_series(1, 1500) i;

INSERT INTO public.pedidos (numero_pedido, mesa_codigo, status, total, cliente_id, created_at)
SELECT 141000 + i, 'M139', 'concluido', 25,
       ('00000139-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
       '2002-03-10T12:00:00Z'::timestamptz
FROM generate_series(1, 1500) i;

-- Cancelado não conta
INSERT INTO public.pedidos (numero_pedido, mesa_codigo, status, total, cliente_id, created_at)
VALUES (143000, 'M139', 'cancelado', 999, '00000139-0000-0000-0000-000000000001', '2002-03-11T12:00:00Z');

CREATE TEMP TABLE resumo_139 AS
SELECT r.* FROM jsonb_to_recordset(
  public.resumo_pedidos_clientes('2002-03-01T00:00:00Z', '2002-03-31T23:59:59Z')
) AS r(cliente_id uuid, nome text, qtd_pedidos int, valor_total numeric, primeiro_pedido timestamptz);

SELECT is((SELECT count(*)::int FROM resumo_139), 1500, 'CA08: os 1500 clientes voltam, sem corte em 1000');
SELECT is(
  (SELECT count(*)::int FROM resumo_139 WHERE primeiro_pedido = '2001-01-10T12:00:00Z'),
  1500,
  'CA08: primeira compra de todo o histórico preenchida para os 1500'
);
SELECT is(
  (SELECT qtd_pedidos FROM resumo_139 WHERE cliente_id = '00000139-0000-0000-0000-000000000001'),
  1,
  'frequência conta só o período e ignora cancelado'
);
SELECT is(
  (SELECT valor_total FROM resumo_139 WHERE cliente_id = '00000139-0000-0000-0000-000000000001')::int,
  25,
  'valor soma só o período e ignora cancelado'
);

SELECT * FROM finish();
ROLLBACK;
