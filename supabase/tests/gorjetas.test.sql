-- CAF-000144: Gorjetas, rateio da taxa de serviço (Lei 13.419/2017) e folha (pgTAP)
BEGIN;
SELECT plan(19);

-- 1. Estrutura e RLS
SELECT ok(
  (SELECT COUNT(*)::int FROM pg_tables
   WHERE schemaname = 'public'
     AND tablename IN ('gorjeta_config', 'gorjeta_participantes', 'gorjeta_lancamentos', 'gorjeta_rateios', 'gorjeta_rateio_itens')
     AND rowsecurity = true) = 5,
  'Todas as 5 tabelas de gorjetas devem ter RLS habilitado'
);

-- 2. Config padrão segura (D01-D05)
SELECT is(
  (SELECT jsonb_build_object(
    'regime', regime_tributario,
    'norma', norma_coletiva_preve_retencao,
    'retencao', retencao_percentual,
    'criterio', criterio_rateio,
    'descontar_taxa', descontar_taxa_cartao,
    'periodo', periodo_padrao
  ) FROM public.gorjeta_config WHERE id = true),
  '{"regime":"simples","norma":false,"retencao":0.00,"criterio":"partes_iguais","descontar_taxa":false,"periodo":"mensal"}'::jsonb,
  'Configuração inicial segue padrões seguros (simples, sem norma, 0%, partes_iguais, não desconta taxa, mensal)'
);

-- 3. CA12: privilégios de execução revogados para anon
SELECT ok(
  NOT has_function_privilege('anon', 'public.apurar_rateio_gorjetas(date,date,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fechar_rateio_gorjetas(date,date,jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.salvar_config_gorjetas(text,boolean,numeric,text,boolean,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fechar_conta_mesa_com_gorjeta(text,jsonb,numeric,numeric,numeric,text,text,text,bigint,uuid)', 'EXECUTE'),
  'RPCs de gorjetas não podem ser executadas por anon'
);

-- Setup de usuários para testes autenticados
INSERT INTO auth.users (id, email)
VALUES
  ('00000000-0000-0000-0000-00000000a144', 'admin144@teste.local'),
  ('00000000-0000-0000-0000-00000000b144', 'barista144a@teste.local'),
  ('00000000-0000-0000-0000-00000000c144', 'barista144b@teste.local'),
  ('00000000-0000-0000-0000-00000000d144', 'cozinha144@teste.local')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfis (id, nome, role, ativo)
VALUES
  ('00000000-0000-0000-0000-00000000a144', 'Admin Teste 144', 'admin', true),
  ('00000000-0000-0000-0000-00000000b144', 'Barista Um', 'barista', true),
  ('00000000-0000-0000-0000-00000000c144', 'Barista Dois', 'barista', true),
  ('00000000-0000-0000-0000-00000000d144', 'Cozinha Tres', 'cozinha', true)
ON CONFLICT (id) DO UPDATE SET nome = EXCLUDED.nome, role = EXCLUDED.role, ativo = true, cargo_id = NULL;

INSERT INTO public.mesas (codigo, descricao, ativo)
VALUES
  ('M144A', 'Mesa Teste 144A', true),
  ('M144B', 'Mesa Teste 144B', true),
  ('M144CX', 'Mesa Teste 144CX', true),
  ('M144DRE', 'Mesa Teste 144DRE', true)
ON CONFLICT (codigo) DO NOTHING;

-- Atua como admin para operações de configuração e fechamento
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a144');

-- 4. CA04: Simples Nacional recusa 25%
SELECT throws_ok(
  $$ SELECT public.salvar_config_gorjetas('simples', true, 25, 'pontos', false, 'mensal') $$,
  NULL,
  'Para o regime Simples Nacional, o limite legal de retenção é de 20%.',
  'CA04: Regime Simples deve recusar retenção de 25%'
);

-- 5. Regime demais regimes aceita até 33% e recusa 35%
SELECT throws_ok(
  $$ SELECT public.salvar_config_gorjetas('demais', true, 35, 'pontos', false, 'mensal') $$,
  NULL,
  'Para o regime Demais regimes, o limite legal de retenção é de 33%.',
  'Demais regimes deve recusar retenção acima de 33%'
);

-- 6. CA05: norma coletiva desmarcada zera retenção efetiva mesmo com percentual salvo
SELECT lives_ok(
  $$ SELECT public.salvar_config_gorjetas('simples', false, 20, 'pontos', false, 'mensal') $$,
  'Pode salvar percentual <= 20% mesmo com norma coletiva desmarcada'
);

-- 7. CA01: fechamento de mesa R$ 100 com R$ 10 de taxa cria lançamento único de 1000 centavos
INSERT INTO public.pedidos (mesa_codigo, status, status_pagamento, total, created_at, pago_em)
VALUES ('M144A', 'entregue', 'pendente', 100.00, now(), NULL);

SELECT public.fechar_conta_mesa(
  'M144A',
  '[{"forma":"dinheiro","valor":110.00}]'::jsonb,
  10.00, 0, NULL, 'idem-144-ca01', NULL, NULL, NULL
);

SELECT is(
  (SELECT COALESCE(SUM(valor_centavos), 0)::int
   FROM public.gorjeta_lancamentos gl
   JOIN public.fechamentos f ON f.id = gl.fechamento_id
   WHERE f.idempotency_key = 'idem-144-ca01' AND gl.tipo = 'taxa_servico'),
  1000,
  'CA01: fechamento de mesa R$ 100 com 10% gera lançamento de gorjeta de R$ 10,00'
);

-- 8. CA02: fechamento parcial em 2 partes soma exatamente sem duplicar
INSERT INTO public.pedidos (mesa_codigo, status, status_pagamento, total, created_at)
VALUES ('M144B', 'entregue', 'pendente', 100.00, now());

SELECT public.registrar_pagamento_parcial_mesa(
  'M144B', '[{"forma":"pix","valor":55.00}]'::jsonb, '[]'::jsonb, 50.00, 5.00, 'idem-144-p1'
);
SELECT public.registrar_pagamento_parcial_mesa(
  'M144B', '[{"forma":"pix","valor":55.00}]'::jsonb, '[]'::jsonb, 50.00, 5.00, 'idem-144-p2'
);

SELECT is(
  (SELECT COUNT(*)::int FROM public.gorjeta_lancamentos gl
   JOIN public.fechamentos f ON f.id = gl.fechamento_id
   WHERE f.idempotency_key IN ('idem-144-p1', 'idem-144-p2')),
  2,
  'CA02: duas partes geram exatamente 2 lançamentos sem duplicação'
);

SELECT is(
  (SELECT COALESCE(SUM(valor_centavos), 0)::int FROM public.gorjeta_lancamentos gl
   JOIN public.fechamentos f ON f.id = gl.fechamento_id
   WHERE f.idempotency_key IN ('idem-144-p1', 'idem-144-p2')),
  1000,
  'CA02: soma das gorjetas das duas partes é igual à taxa total (R$ 10,00)'
);

-- 9. CA03: caixa separa vendas (R$ 500) e gorjetas em dinheiro (R$ 40); esperado = R$ 540
RESET ROLE;
INSERT INTO public.caixas (id, aberto_por, aberto_em, fechado_em, fundo_troco)
VALUES (
  '00000000-0000-0000-0000-00000000f144',
  '00000000-0000-0000-0000-00000000a144',
  now() + interval '1 hour',
  now() + interval '2 hours',
  0
);

INSERT INTO public.pedidos (mesa_codigo, status, status_pagamento, total, created_at)
VALUES ('M144CX', 'entregue', 'pendente', 500.00, now() + interval '1 hour 5 minutes');

-- Fecha mesa e posiciona fechamento dentro da janela do caixa
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a144');
SELECT public.fechar_conta_mesa(
  'M144CX', '[{"forma":"dinheiro","valor":540.00}]'::jsonb,
  40.00, 0, NULL, 'idem-144-cx', NULL, NULL, NULL
);

RESET ROLE;
UPDATE public.fechamentos SET created_at = now() + interval '1 hour 10 minutes' WHERE idempotency_key = 'idem-144-cx';

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a144');

SELECT is(
  (SELECT jsonb_build_object(
    'vendas_dinheiro', (t->>'vendas_dinheiro')::numeric,
    'gorjetas_dinheiro', (t->>'gorjetas_dinheiro')::numeric,
    'dinheiro_esperado', (t->>'dinheiro_esperado')::numeric
  ) FROM public.get_totais_caixa('00000000-0000-0000-0000-00000000f144') AS t),
  '{"vendas_dinheiro":500.00,"gorjetas_dinheiro":40.00,"dinheiro_esperado":540.00}'::jsonb,
  'CA03: caixa separa vendas (500) e gorjetas (40) em dinheiro e espera 540 na gaveta'
);

-- 10. CA05 + CA06: pontos 2/1/1 com retenção 20% sobre R$ 1.000,00
RESET ROLE;
DELETE FROM public.gorjeta_lancamentos;
INSERT INTO public.gorjeta_participantes (colaborador_id, cargo_nome, pontos, ativo)
VALUES
  ('00000000-0000-0000-0000-00000000b144', 'Garçom', 2, true),
  ('00000000-0000-0000-0000-00000000c144', 'Barista', 1, true),
  ('00000000-0000-0000-0000-00000000d144', 'Cozinha', 1, true);

INSERT INTO public.gorjeta_lancamentos (origem, tipo, forma_pagamento, valor_centavos, data_operacional)
VALUES ('pedido_balcao', 'espontanea', 'pix', 100000, '2026-10-15');

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a144');

-- Com norma desmarcada: retenção = 0 (CA05)
SELECT is(
  ((public.apurar_rateio_gorjetas('2026-10-01', '2026-10-31'))->>'total_retencao_centavos')::int,
  0,
  'CA05: norma coletiva desmarcada zera retenção mesmo com 20% salvo'
);

-- Com norma marcada: retenção = 20000 e cotas = 40000 / 20000 / 20000 (CA06)
SELECT public.salvar_config_gorjetas('simples', true, 20, 'pontos', false, 'mensal');

SELECT is(
  (SELECT jsonb_build_object(
    'retido', (r->>'total_retencao_centavos')::int,
    'cotas', (SELECT jsonb_agg((e->>'valor_liquido_centavos')::int ORDER BY (e->>'valor_liquido_centavos')::int DESC)
              FROM jsonb_array_elements(r->'itens') e)
  ) FROM public.apurar_rateio_gorjetas('2026-10-01', '2026-10-31') AS r),
  '{"retido":20000,"cotas":[40000,20000,20000]}'::jsonb,
  'CA06: R$ 1.000 com 20% retenção e pontos 2/1/1 resulta em 200 retido e 400/200/200'
);

-- 11. CA07: R$ 100,00 entre 3 pessoas em partes iguais = 3334 + 3333 + 3333 com centavo registrado
RESET ROLE;
INSERT INTO public.gorjeta_lancamentos (origem, tipo, forma_pagamento, valor_centavos, data_operacional)
VALUES ('pedido_balcao', 'espontanea', 'pix', 10000, '2026-11-10');

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a144');

SELECT public.salvar_config_gorjetas('simples', false, 0, 'partes_iguais', false, 'mensal');

SELECT is(
  (SELECT jsonb_build_object(
    'residuo', (r->>'centavos_residuo')::int,
    'soma', (SELECT SUM((e->>'valor_liquido_centavos')::int) FROM jsonb_array_elements(r->'itens') e),
    'cotas', (SELECT jsonb_agg((e->>'valor_liquido_centavos')::int ORDER BY (e->>'valor_liquido_centavos')::int DESC)
              FROM jsonb_array_elements(r->'itens') e)
  ) FROM public.apurar_rateio_gorjetas('2026-11-01', '2026-11-30') AS r),
  '{"residuo":1,"soma":10000,"cotas":[3334,3333,3333]}'::jsonb,
  'CA07: R$ 100 em 3 partes iguais soma exatamente 10000 com centavo extra registrado'
);

-- 12. CA08: fechar período bloqueia estorno e edição de gorjeta do período
SELECT lives_ok(
  $$ SELECT public.fechar_rateio_gorjetas('2026-11-01', '2026-11-30', NULL, 'Fechamento teste') $$,
  'Fechar período de novembro deve suceder'
);

SELECT throws_ok(
  $$ SELECT public.estornar_gorjeta_lancamento(
       (SELECT id FROM public.gorjeta_lancamentos WHERE data_operacional = '2026-11-10' LIMIT 1),
       'Teste estorno'
     ) $$,
  'P0001',
  NULL,
  'CA08: estorno em período fechado deve ser recusado'
);

-- 13. CA11: taxa de cartão proporcional de 3% sobre R$ 10,00 = R$ 0,30
RESET ROLE;
UPDATE public.formas_pagamento_taxas SET taxa_percentual = 3.00 WHERE forma = 'cartao_credito';

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a144');

SELECT is(
  ((public.registrar_gorjeta_espontanea('pedido_balcao', 'cartao_credito', 10.00, NULL, NULL, 'idem-144-ca11'))->>'taxa_cartao_centavos')::int,
  30,
  'CA11: gorjeta de R$ 10,00 no crédito (3%) calcula R$ 0,30 (30 centavos) de taxa proporcional'
);

-- 14. CA12: barista sem admin.gorjetas não executa apuração e vê só o próprio rateio_item
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000b144');

SELECT throws_ok(
  $$ SELECT public.apurar_rateio_gorjetas('2026-10-01', '2026-10-31') $$,
  '42501',
  NULL,
  'CA12: barista sem admin.gorjetas recebe erro ao chamar apuração'
);

SELECT is(
  (SELECT COUNT(*)::int FROM public.gorjeta_rateio_itens WHERE colaborador_id <> '00000000-0000-0000-0000-00000000b144'),
  0,
  'CA12: barista não enxerga gorjeta_rateio_itens de outros colaboradores via RLS'
);

-- 15. CA13: DRE do mês não inclui taxas de serviço na receita bruta
RESET ROLE;
DELETE FROM public.pedidos;
INSERT INTO public.pedidos (mesa_codigo, status, status_pagamento, total, desconto_cupom, created_at, pago_em)
VALUES ('M144DRE', 'entregue', 'pago', 1000.00, 0, '2026-09-15 15:00:00-03', '2026-09-15 15:05:00-03');
INSERT INTO public.fechamentos (mesa_codigo, total_conta, troco, taxa_servico, desconto_manual, created_at)
VALUES ('M144DRE', 3000.00, 0, 2000.00, 0, '2026-09-15 15:05:00-03');

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-00000000a144');

SELECT is(
  ((public.obter_dre_gerencial('2026-09-01', '2026-09-30', 'caixa'))->>'faturamento_bruto')::numeric,
  1000.00,
  'CA13: receita bruta do DRE não inclui R$ 2.000,00 de taxa de serviço'
);

SELECT * FROM finish();
ROLLBACK;
