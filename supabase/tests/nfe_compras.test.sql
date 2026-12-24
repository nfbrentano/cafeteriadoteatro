-- CAF-000155 (CT03, CT05–CT10): entrada de estoque pelo XML da NF-e (pgTAP)
-- CNPJs e chaves de acesso sintéticos.
BEGIN;
SELECT plan(37);

SELECT has_table('public', 'nfe_compras', 'Tabela nfe_compras deve existir');
SELECT has_table('public', 'fornecedor_produto_mapa', 'Tabela fornecedor_produto_mapa deve existir');

-- CT10 / CA13: anon não executa nem lê
SELECT ok(
  NOT has_function_privilege('anon', 'public.importar_nfe_compra(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.consultar_nfe_compra(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.estornar_importacao_nfe(uuid,text)', 'EXECUTE'),
  'CA13: anon sem EXECUTE nas RPCs da NF-e'
);
SELECT ok(
  NOT has_table_privilege('anon', 'public.nfe_compras', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.nfe_compras', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.fornecedor_produto_mapa', 'UPDATE'),
  'Tabelas novas: anon não lê e a escrita é só pelas RPCs'
);
SELECT ok(
  (SELECT public IS FALSE FROM storage.buckets WHERE id = 'nfe-compras'),
  'RNF04: bucket dos XMLs é privado'
);

INSERT INTO auth.users (id, aud, role, email) VALUES
  ('00000000-0000-0000-0000-000000000155', 'authenticated', 'authenticated', 'admin155@e2e.local'),
  ('00000000-0000-0000-0000-000000001155', 'authenticated', 'authenticated', 'barista155@e2e.local')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfis (id, nome, role, ativo) VALUES
  ('00000000-0000-0000-0000-000000000155', 'Admin 155', 'admin', true),
  ('00000000-0000-0000-0000-000000001155', 'Barista 155', 'barista', true)
ON CONFLICT (id) DO UPDATE SET nome = EXCLUDED.nome, role = EXCLUDED.role, ativo = true;

INSERT INTO public.cargos (id, nome) VALUES ('00000000-0000-0000-0000-000000015500', 'Só estoque 155');
INSERT INTO public.cargo_permissoes (cargo_id, permissao) VALUES ('00000000-0000-0000-0000-000000015500', 'admin.estoque');
UPDATE public.perfis SET cargo_id = '00000000-0000-0000-0000-000000015500'
WHERE id = '00000000-0000-0000-0000-000000001155';

SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000155","role":"authenticated"}', true);

INSERT INTO public.estoque_itens (id, nome, unidade, quantidade, estoque_minimo, custo_medio, ativo) VALUES
  (991551, 'Leite integral 155', 'l', 0, 0, 0, true),
  (991552, 'Copo 155', 'un', 0, 0, 0, true),
  (991553, 'Desativado 155', 'un', 0, 0, 0, false);
INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, custo_unitario, motivo)
VALUES (991551, 'entrada', 10, 4.00, 'Saldo inicial');

-- Anexos (no app o XML sobe ao Storage antes da RPC)
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('nfe-compras', '43261211222333000181550010000001011123456785/a.xml'),
  ('nfe-compras', '43261211222333000181550010000001021123456782/a.xml'),
  ('nfe-compras', '43261211222333000181550010000001031123456780/a.xml'),
  ('nfe-compras', '43261211222333000181550010000001041123456787/a.xml');

CREATE OR REPLACE FUNCTION pg_temp.nota(p_numero INT, p_chave TEXT, p_total BIGINT, p_itens JSONB, p_extra JSONB DEFAULT '{}')
RETURNS JSONB LANGUAGE sql AS $f$
  SELECT jsonb_build_object(
    'chave_acesso', p_chave, 'numero', p_numero, 'serie', 1, 'data_emissao', '2026-12-10',
    'emitente', jsonb_build_object('cnpj', '11.222.333/0001-81', 'nome', 'Laticínio Fictício 155'),
    'destinatario_cnpj', '99888777000100',
    'total_centavos', p_total,
    'total_produtos_centavos', (SELECT sum((i->>'valor_centavos')::BIGINT) FROM jsonb_array_elements(p_itens) i),
    'criar_fornecedor', true,
    'xml_path', p_chave || '/a.xml',
    'itens', p_itens
  ) || p_extra;
$f$;

CREATE TEMP TABLE notas155 (nome TEXT PRIMARY KEY, payload JSONB) ON COMMIT DROP;
INSERT INTO notas155 VALUES
  ('a', pg_temp.nota(101, '43261211222333000181550010000001011123456785', 60000, '[
     {"n":1,"codigo":"LT-CX12","descricao":"LEITE INT 1L CX12","unidade":"CX","quantidade":3,"valor_centavos":18000,
      "estoque_item_id":991551,"fator":12,
      "lotes":[{"lote":"L1","validade":"2027-03-01","quantidade":1},{"lote":"L2","validade":"2027-04-01","quantidade":2}]},
     {"n":2,"codigo":"COPO","descricao":"COPO 180ML","unidade":"UN","quantidade":100,"valor_centavos":38000,
      "estoque_item_id":991552,"fator":1},
     {"n":3,"codigo":"LIMP","descricao":"DETERGENTE","unidade":"UN","quantidade":2,"valor_centavos":4000,"nao_estocar":true}
   ]', '{"duplicatas":[{"vencimento":"2026-12-25","valor_centavos":30000},{"vencimento":"2027-01-09","valor_centavos":30000}]}')),
  ('falha', pg_temp.nota(102, '43261211222333000181550010000001021123456782', 3000, '[
     {"n":1,"codigo":"LT-CX12","descricao":"LEITE","unidade":"CX","quantidade":1,"valor_centavos":2000,"estoque_item_id":991551,"fator":12},
     {"n":2,"codigo":"XYZ","descricao":"ITEM COM PROBLEMA","unidade":"UN","quantidade":1,"valor_centavos":1000,"estoque_item_id":991553,"fator":1}
   ]')),
  ('rateio', pg_temp.nota(103, '43261211222333000181550010000001031123456780', 11000, '[
     {"n":1,"codigo":"A","descricao":"A","unidade":"UN","quantidade":10,"valor_centavos":6000,"estoque_item_id":991552,"fator":1},
     {"n":2,"codigo":"B","descricao":"B","unidade":"UN","quantidade":4,"valor_centavos":4000,"estoque_item_id":991552,"fator":1}
   ]', '{"ratear":true}'));

-- Sem CNPJ configurado a importação fica bloqueada
DELETE FROM public.configuracoes_sistema WHERE chave = 'nfe_compra_cnpj';
SELECT throws_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload FROM notas155 WHERE nome = 'a'))$$,
  'P0001', 'Importação bloqueada: preencha o CNPJ da cafeteria em Configurações (Compras por NF-e).',
  'Sem CNPJ configurado a importação é bloqueada'
);
INSERT INTO public.configuracoes_sistema (chave, valor) VALUES ('nfe_compra_cnpj', '"99.888.777/0001-00"'::jsonb);

-- CA13: quem tem só uma das permissões é recusado
SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000001155","role":"authenticated"}', true);
SELECT throws_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload FROM notas155 WHERE nome = 'a'))$$,
  '42501', NULL, 'CA13: barista sem admin.financeiro não importa'
);
SELECT throws_ok(
  $$SELECT public.consultar_nfe_compra('{"chave_acesso":"x"}'::jsonb)$$,
  '42501', NULL, 'CA13: barista sem admin.financeiro não consulta'
);
SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000155","role":"authenticated"}', true);

-- CT06 / CA08
SELECT lives_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload FROM notas155 WHERE nome = 'a'))$$,
  'CA08: nota com 2 duplicatas e rastro é importada'
);
SELECT is(
  (SELECT quantidade::TEXT FROM public.estoque_itens WHERE id = 991551), '46.000',
  'CA06: 3 caixas com fator 12 somam 36 L'
);
SELECT is(
  (SELECT string_agg(lote_codigo || ':' || quantidade_restante || '@' || custo_unitario || ':' || data_validade, ',' ORDER BY data_validade)
   FROM public.estoque_lotes WHERE item_id = 991551),
  'L1:12.000@5.0000:2027-03-01,L2:24.000@5.0000:2027-04-01',
  'CA06/CA08: lotes e validades do rastro, a R$ 5,00/L'
);
SELECT is(
  (SELECT string_agg(valor || '@' || vencimento, ',' ORDER BY vencimento) FROM public.despesas
   WHERE nfe_compra_id IS NOT NULL AND documento = 'NF-e 101/1'),
  '300.00@2026-12-25,300.00@2027-01-09',
  'CA08: uma despesa por duplicata, somando o total da nota'
);
SELECT is(
  (SELECT count(*)::INT FROM public.estoque_movimentos WHERE motivo LIKE 'Entrada NF-e 101/1%'), 3,
  'CA07: o item "não estocar" não gera movimento'
);
SELECT is(
  (SELECT documento FROM public.fornecedores WHERE nome = 'Laticínio Fictício 155'), '11222333000181',
  'CA03: fornecedor criado com razão social e CNPJ'
);
SELECT is(
  (SELECT fator_conversao::TEXT || ':' || estoque_item_id FROM public.fornecedor_produto_mapa WHERE codigo_produto = 'LT-CX12'),
  '12.0000:991551',
  'CA04: de-para memorizado por fornecedor e código'
);
SELECT is(
  public.consultar_nfe_compra(jsonb_build_object(
    'chave_acesso', '43261211222333000181550010000001011123456785',
    'emitente_cnpj', '11222333000181',
    'codigos', '["LT-CX12","LIMP"]'::jsonb
  )) #>> '{ja_importada,importado_por_nome}',
  'Admin 155',
  'CA10: a consulta informa quem importou'
);
SELECT is(
  (SELECT string_agg((m->>'codigo_produto') || ':' || COALESCE(m->>'fator_conversao', '') || ':' || (m->>'nao_estocar'), ',' ORDER BY m->>'codigo_produto')
   FROM jsonb_array_elements(public.consultar_nfe_compra(
     '{"chave_acesso":"outra","emitente_cnpj":"11.222.333/0001-81","codigos":["LT-CX12","LIMP"]}'::jsonb) -> 'mapa') m),
  'LIMP:1.0000:true,LT-CX12:12.0000:false',
  'CA05: a segunda nota já traz o item ligado com fator 12'
);

-- CT08 / CA10 e CA11
SELECT throws_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload FROM notas155 WHERE nome = 'a'))$$,
  'P0001', NULL, 'CA10: a mesma chave não é importada duas vezes'
);
SELECT throws_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload || '{"destinatario_cnpj":"12345678000195"}' FROM notas155 WHERE nome = 'rateio'))$$,
  'P0001', 'A nota não foi emitida para o CNPJ da cafeteria.', 'CA11: outro destinatário é recusado'
);
SELECT throws_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload || '{"chave_acesso":"43261211222333000181550010000001031123456781"}' FROM notas155 WHERE nome = 'rateio'))$$,
  'P0001', 'Chave de acesso inválida.', 'Servidor revalida o dígito da chave de acesso'
);
SELECT throws_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload || '{"total_produtos_centavos":9999}' FROM notas155 WHERE nome = 'rateio'))$$,
  'P0001', 'A soma dos itens não confere com o total de produtos da nota.', 'Servidor revalida os valores'
);
SELECT throws_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload || '{"duplicatas":[{"vencimento":"2026-12-30","valor_centavos":99999}]}' FROM notas155 WHERE nome = 'rateio'))$$,
  'P0001', 'A soma das duplicatas é maior que o total da nota.', 'RNF03: parcelas não passam do total'
);

-- CT07 / CA09: falha no meio não grava nada
CREATE TEMP TABLE antes155 ON COMMIT DROP AS
SELECT (SELECT count(*) FROM public.nfe_compras) AS notas,
       (SELECT count(*) FROM public.despesas) AS despesas,
       (SELECT count(*) FROM public.estoque_movimentos) AS movimentos;
SELECT throws_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload FROM notas155 WHERE nome = 'falha'))$$,
  'P0001', 'Item 2 (ITEM COM PROBLEMA): o insumo "Desativado 155" está desativado.',
  'CA09: o erro aponta o item com problema'
);
SELECT ok(
  (SELECT a.notas = (SELECT count(*) FROM public.nfe_compras)
      AND a.despesas = (SELECT count(*) FROM public.despesas)
      AND a.movimentos = (SELECT count(*) FROM public.estoque_movimentos)
   FROM antes155 a),
  'CA09: nada gravado (nem nota, nem despesa, nem entrada)'
);

-- Rateio de frete/outras despesas, sem duplicata
SELECT lives_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload FROM notas155 WHERE nome = 'rateio'))$$,
  'Nota com rateio é importada'
);
SELECT is(
  (SELECT string_agg(custo_total_centavos::TEXT, ',' ORDER BY n_item) FROM public.nfe_compra_itens i
   JOIN public.nfe_compras n ON n.id = i.nfe_compra_id WHERE n.numero = 103),
  '6600,4400',
  'RF04: a diferença é rateada pelo valor dos itens'
);
SELECT is(
  (SELECT valor || '@' || vencimento FROM public.despesas WHERE documento = 'NF-e 103/1'),
  '110.00@2026-12-10',
  'Sem duplicata: uma despesa com o total, na data de emissão'
);

-- CT09 / CA12: estorno
UPDATE public.despesas SET pago_em = '2026-12-12', valor_pago = valor
WHERE documento = 'NF-e 101/1' AND vencimento = '2026-12-25';

SELECT throws_ok(
  $$SELECT public.estornar_importacao_nfe((SELECT id FROM public.nfe_compras WHERE numero = 101), ' ')$$,
  'P0001', 'Informe o motivo do estorno.', 'CA12: estorno exige motivo'
);
SELECT is(
  (public.estornar_importacao_nfe((SELECT id FROM public.nfe_compras WHERE numero = 101), 'Nota lançada errada')
    ->> 'despesas_canceladas'),
  '1',
  'CA12: só a despesa em aberto é cancelada'
);
SELECT is(
  (SELECT quantidade::TEXT || '@' || custo_medio FROM public.estoque_itens WHERE id = 991551),
  '10.000@4.0000',
  'CA12: saldo e custo médio voltam ao valor anterior'
);
SELECT is(
  (SELECT sum(quantidade_restante)::TEXT FROM public.estoque_lotes WHERE item_id = 991551), '0.000',
  'CA12: os lotes criados pela nota são zerados'
);
SELECT is(
  (SELECT string_agg(valor::TEXT, ',') FROM public.despesas WHERE documento = 'NF-e 101/1' AND pago_em IS NOT NULL),
  '300.00',
  'CA12: a despesa já paga é mantida'
);
SELECT throws_ok(
  $$SELECT public.estornar_importacao_nfe((SELECT id FROM public.nfe_compras WHERE numero = 101), 'de novo')$$,
  'P0001', 'Esta importação já foi estornada.', 'Não estorna duas vezes'
);
SELECT lives_ok(
  $$SELECT public.importar_nfe_compra((SELECT payload FROM notas155 WHERE nome = 'a'))$$,
  'Depois do estorno a nota pode ser importada de novo'
);

-- Estorno com parte já consumida: o restante sai dos outros lotes
INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, custo_unitario, validade, lote_codigo, motivo)
VALUES (991551, 'entrada', 20, 5.00, '2027-12-31', 'MANUAL', 'Outra compra');
INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, motivo)
VALUES (991551, 'perda', 14, 'Consumo antes do estorno');
SELECT lives_ok(
  $$SELECT public.estornar_importacao_nfe((SELECT id FROM public.nfe_compras WHERE numero = 101 AND estornado_em IS NULL), 'Mercadoria devolvida')$$,
  'Estorno após consumo parcial'
);
SELECT is(
  (SELECT quantidade::TEXT FROM public.estoque_itens WHERE id = 991551), '16.000',
  'CA12: saldo = inicial 10 + manual 20 - perda 14'
);
SELECT is(
  (SELECT string_agg(lote_codigo || ':' || quantidade_restante, ',' ORDER BY lote_codigo)
   FROM public.estoque_lotes WHERE item_id = 991551 AND quantidade_restante > 0),
  'MANUAL:6.000',
  'O já consumido é abatido dos demais lotes em ordem PEPS'
);

SELECT * FROM finish();
ROLLBACK;
