-- CAF-000151: Testes pgTAP de faixas de horário, preço por faixa, tolerância de 2 min,
-- cardápio expresso no intervalo e validação nas RPCs de pedido.
BEGIN;
SELECT plan(15);

-- 1. Estrutura de tabelas, colunas e funções
SELECT has_table('public', 'faixas_horario', 'Tabela faixas_horario deve existir');
SELECT has_table('public', 'produto_precos_faixa', 'Tabela produto_precos_faixa deve existir');
SELECT has_column('public', 'categorias', 'expresso', 'categorias deve ter coluna expresso');
SELECT has_column('public', 'produtos', 'expresso', 'produtos deve ter coluna expresso');
SELECT has_column('public', 'pedidos', 'faixa_tolerancia_aplicada', 'pedidos deve registrar faixa_tolerancia_aplicada');
SELECT has_function('public', 'fn_produto_vigente', ARRAY['text', 'timestamptz', 'timestamptz', 'boolean', 'text'], 'fn_produto_vigente deve existir');

-- 2. Setup de dados sintéticos (faixas em America/Sao_Paulo: -03:00)
INSERT INTO public.faixas_horario (id, nome, dias_semana, hora_inicio, hora_fim, ativo, ordem)
VALUES
  ('11111111-1111-4111-8111-111111111511', 'Manhã Universitária', ARRAY[0,1,2,3,4,5,6]::smallint[], '07:00', '10:00', true, 1),
  ('11111111-1111-4111-8111-111111111512', 'Almoço Executivo', ARRAY[1,2,3,4,5]::smallint[], '11:00', '14:00', true, 2)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.categorias (id, nome, estacao, ativo, expresso, disponivel_em_faixas, ordem)
VALUES
  ('cat-almoco-151', 'Almoço 151', 'cozinha', true, false, ARRAY['11111111-1111-4111-8111-111111111512']::uuid[], 151),
  ('cat-rapido-151', 'Balcão Expresso 151', 'bar', true, true, '{}'::uuid[], 152)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.produtos (id, categoria_id, nome, preco, ativo, disponivel, expresso)
VALUES
  ('prod-combo-univ-151', 'cat-rapido-151', 'Combo Universitário 151', 17.00, true, true, true),
  ('prod-almoco-151', 'cat-almoco-151', 'Prato Almoço 151', 28.00, true, true, false),
  ('prod-crepe-151', 'cat-almoco-151', 'Crepe Demorado 151', 22.00, true, true, false)
ON CONFLICT (id) DO NOTHING;

-- Produto sem vínculo específico de faixa na categoria rápida -> disponível o dia todo
UPDATE public.produtos SET disponivel_em_faixas = '{}'::uuid[] WHERE id = 'prod-crepe-151';

INSERT INTO public.produto_precos_faixa (produto_id, faixa_id, preco)
VALUES ('prod-combo-univ-151', '11111111-1111-4111-8111-111111111511', 14.00)
ON CONFLICT (produto_id, faixa_id) DO UPDATE SET preco = EXCLUDED.preco;

-- 3. CA01/CA03: Preço na faixa da manhã (09:00 SP) = 14.00; fora (11:00 SP) = 17.00
SELECT is(
  (public.fn_produto_vigente('prod-combo-univ-151', '2026-12-22 09:00:00-03'::timestamptz, NULL, false, 'cliente_qr')->>'preco')::numeric,
  14.00::numeric,
  'CA03: às 09h SP o Combo Universitário deve custar R$ 14,00'
);

SELECT is(
  (public.fn_produto_vigente('prod-combo-univ-151', '2026-12-22 11:00:00-03'::timestamptz, NULL, false, 'cliente_qr')->>'preco')::numeric,
  17.00::numeric,
  'CA03: às 11h SP o Combo Universitário deve custar R$ 17,00'
);

-- 4. CA01/CA04: Item da faixa Almoço (seg-sex 11h-14h) às 12h aparece; às 15h é recusado com mensagem
SELECT is(
  (public.fn_produto_vigente('prod-almoco-151', '2026-12-22 12:00:00-03'::timestamptz, NULL, false, 'cliente_qr')->>'disponivel')::boolean,
  true,
  'CA01: às 12h de terça item de almoço deve estar disponível'
);

SELECT is(
  (public.fn_produto_vigente('prod-almoco-151', '2026-12-22 15:00:00-03'::timestamptz, NULL, false, 'cliente_qr')->>'disponivel')::boolean,
  false,
  'CA04: às 15h de terça item de almoço deve ser recusado'
);

SELECT ok(
  position('11h às 14h' IN (public.fn_produto_vigente('prod-almoco-151', '2026-12-22 15:00:00-03'::timestamptz, NULL, false, 'cliente_qr')->>'motivo')) > 0,
  'CA04: mensagem de recusa deve informar faixa das 11h às 14h'
);

-- 5. CA08: Pré-pedido do intervalo recusa item não expresso e indica o item
SELECT is(
  (public.fn_produto_vigente('prod-almoco-151', '2026-12-22 12:00:00-03'::timestamptz, NULL, true, 'cliente_qr')->>'disponivel')::boolean,
  false,
  'CA08: pré-pedido do intervalo deve recusar item não expresso'
);

-- 6. CA11: Tolerância de 2 minutos na virada (9:59 -> 10:01 honra 14.00; 9:59 -> 10:03 cobra 17.00)
SELECT is(
  (public.fn_produto_vigente('prod-combo-univ-151', '2026-12-22 10:01:00-03'::timestamptz, '2026-12-22 09:59:30-03'::timestamptz, false, 'cliente_qr')->>'preco')::numeric,
  14.00::numeric,
  'CA11: carrinho iniciado às 09:59:30 e enviado às 10:01 honra R$ 14,00'
);

SELECT is(
  (public.fn_produto_vigente('prod-combo-univ-151', '2026-12-22 10:03:00-03'::timestamptz, '2026-12-22 09:59:30-03'::timestamptz, false, 'cliente_qr')->>'preco')::numeric,
  17.00::numeric,
  'CA11: carrinho enviado às 10:03 (fora da tolerância de 2 min) cobra R$ 17,00'
);

-- 7. Registro da migration 151
SELECT ok(
  EXISTS (SELECT 1 FROM public.app_migrations WHERE versao = '151'),
  'Migration 151 deve estar registrada em app_migrations'
);

SELECT * FROM finish();
ROLLBACK;
