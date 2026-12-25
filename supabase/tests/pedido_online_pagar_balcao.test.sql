-- Pedido online com "Pagar no Balcão": a forma ainda não é conhecida, então o front
-- envia forma_pagamento NULL (mesma convenção do PDV para pedido a pagar).
-- 'balcao' não é forma de pagamento e continua barrado pela constraint.
BEGIN;
SELECT plan(3);

INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
VALUES ('cat-balcao-on', 'Categoria balcão online', 'bar', true, 172);
INSERT INTO public.produtos (id, categoria_id, nome, preco, ativo, disponivel, tipo_montagem)
VALUES ('cafe-balcao-on', 'cat-balcao-on', 'Café balcão', 10.00, true, true, 'simples');
UPDATE public.business_hours
SET seg_qui_abre = '00:00', seg_qui_fecha = '24:00',
    sex_abre = '00:00', sex_fecha = '24:00',
    sab_dom_abre = '00:00', sab_dom_fecha = '24:00', sab_dom_ativo = true;

CREATE TEMP TABLE p_balcao AS SELECT jsonb_build_object(
  'cliente_nome', 'Ana Teste', 'cliente_telefone', '51999990172',
  'itens', jsonb_build_array(jsonb_build_object('produto_id', 'cafe-balcao-on', 'quantidade', 1))
) AS payload;

SELECT throws_ok(
  $$SELECT public.criar_pedido_online(payload || '{"forma_pagamento":"balcao"}'::jsonb, NULL) FROM p_balcao$$,
  '23514', NULL,
  'forma_pagamento balcao viola pedidos_forma_pagamento_check'
);

CREATE TEMP TABLE r_balcao AS
SELECT public.criar_pedido_online(payload || '{"forma_pagamento":null}'::jsonb, NULL) AS r FROM p_balcao;

SELECT is(
  (SELECT r->>'status' FROM r_balcao), 'aguardando_aprovacao',
  'sem forma de pagamento o pedido vai para aprovação, sem exigir Pix'
);
SELECT ok(
  (SELECT p.forma_pagamento IS NULL AND p.status_pagamento = 'pendente'
     FROM public.pedidos p WHERE p.id = (SELECT (r->>'pedido_id')::bigint FROM r_balcao)),
  'pedido gravado a pagar, sem forma definida'
);

SELECT * FROM finish();
ROLLBACK;
