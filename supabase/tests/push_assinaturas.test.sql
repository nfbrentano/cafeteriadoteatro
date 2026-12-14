-- CAF-000147 (CT02, CT04, CT06): RLS, limites da RPC, conclusão KDS resiliente e limpeza (pgTAP)
BEGIN;
SELECT plan(8);

SELECT has_table('public', 'push_assinaturas', 'Tabela push_assinaturas deve existir');
SELECT has_function('public', 'registrar_push_pedido', ARRAY['text', 'jsonb'], 'RPC registrar_push_pedido deve existir');
SELECT has_function('public', 'limpar_push_assinaturas_expiradas', ARRAY[]::text[], 'Função limpar_push_assinaturas_expiradas deve existir');

-- RLS habilitado em push_assinaturas
SELECT is(
  (SELECT relrowsecurity FROM pg_class WHERE relname = 'push_assinaturas'),
  true,
  'RLS deve estar habilitado em push_assinaturas'
);

-- Prepara pedido sintético
INSERT INTO public.mesas (codigo, descricao, ativo)
VALUES ('M47', 'Mesa 47', true)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total, pedido_token)
VALUES (999147, 470, 'M47', 'pendente', 15.00, '11111111-1111-4111-8111-111111111147')
ON CONFLICT (id) DO NOTHING;

-- Registra 3 assinaturas válidas
SELECT is(
  (public.registrar_push_pedido(
    '11111111-1111-4111-8111-111111111147',
    jsonb_build_object('endpoint', 'https://fcm.googleapis.com/fcm/send/sub-1', 'keys', jsonb_build_object('p256dh', 'BEl62iUYgUivxIkv69yViEuiBIa', 'auth', 'tBHItJI5svbpez7KI4CCXg'))
  )->>'sucesso')::boolean,
  true,
  '1a assinatura válida deve ser aceita'
);

SELECT public.registrar_push_pedido(
  '11111111-1111-4111-8111-111111111147',
  jsonb_build_object('endpoint', 'https://fcm.googleapis.com/fcm/send/sub-2', 'keys', jsonb_build_object('p256dh', 'BEl62iUYgUivxIkv69yViEuiBIb', 'auth', 'tBHItJI5svbpez7KI4CCXh'))
);
SELECT public.registrar_push_pedido(
  '11111111-1111-4111-8111-111111111147',
  jsonb_build_object('endpoint', 'https://fcm.googleapis.com/fcm/send/sub-3', 'keys', jsonb_build_object('p256dh', 'BEl62iUYgUivxIkv69yViEuiBIc', 'auth', 'tBHItJI5svbpez7KI4CCXi'))
);

-- CA09: 4a assinatura deve ser recusada
SELECT throws_ok(
  $$SELECT public.registrar_push_pedido(
    '11111111-1111-4111-8111-111111111147',
    jsonb_build_object('endpoint', 'https://fcm.googleapis.com/fcm/send/sub-4', 'keys', jsonb_build_object('p256dh', 'BEl62iUYgUivxIkv69yViEuiBId', 'auth', 'tBHItJI5svbpez7KI4CCXj'))
  )$$,
  NULL,
  '4a assinatura para o mesmo pedido deve ser recusada'
);

-- CA09: endpoint http:// deve ser recusado
SELECT throws_ok(
  $$SELECT public.registrar_push_pedido(
    '11111111-1111-4111-8111-111111111147',
    jsonb_build_object('endpoint', 'http://inseguro.example.com/push', 'keys', jsonb_build_object('p256dh', 'BEl62iUYgUivxIkv69yViEuiBIe', 'auth', 'tBHItJI5svbpez7KI4CCXk'))
  )$$,
  NULL,
  'Endpoint http:// deve ser recusado'
);

-- CA07: limpeza remove assinaturas expiradas
UPDATE public.push_assinaturas
SET expira_em = now() - INTERVAL '1 hour'
WHERE pedido_id = 999147;

SELECT is(
  public.limpar_push_assinaturas_expiradas(),
  3,
  'limpar_push_assinaturas_expiradas deve apagar as 3 assinaturas vencidas'
);

SELECT * FROM finish();
ROLLBACK;
