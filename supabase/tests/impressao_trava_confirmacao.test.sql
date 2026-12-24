-- CAF-000134 (CT04): Trava de impressão com reserva, retomada > 2 min e confirmação (pgTAP)
BEGIN;
SELECT plan(8);

-- 1. Estrutura da tabela e funções
SELECT has_column(
  'public',
  'pedido_impressoes',
  'confirmado_em',
  'pedido_impressoes deve possuir coluna confirmado_em para distinguir reserva de impressão confirmada'
);

SELECT has_function(
  'public',
  'confirmar_impressao_pedido',
  ARRAY['bigint', 'text', 'text', 'text'],
  'RPC confirmar_impressao_pedido deve existir com assinatura (bigint, text, text, text)'
);

-- Prepara ambiente autenticado de cozinha + pedido sintético dentro da transação
SELECT set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000000134', 'role', 'authenticated', 'email', 'cozinha134@e2e.local')::text,
  true
);

INSERT INTO auth.users (id, aud, role, email)
VALUES ('00000000-0000-0000-0000-000000000134', 'authenticated', 'authenticated', 'cozinha134@e2e.local')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfis (id, nome, role, ativo)
VALUES ('00000000-0000-0000-0000-000000000134', 'Cozinha 134', 'cozinha', true)
ON CONFLICT (id) DO UPDATE SET role = 'cozinha', ativo = true;

INSERT INTO public.mesas (codigo, descricao, ativo)
VALUES ('M01', 'Mesa 01', true)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO public.pedidos (id, mesa_codigo, status, total)
VALUES (999134, 'M01', 'pendente', 25.00)
ON CONFLICT (id) DO NOTHING;

-- 2. Reserva inicial deve retornar true e deixar confirmado_em NULL
SELECT is(
  public.travar_impressao_pedido(999134, 'bar', 'comanda', 'Tablet Bar'),
  true,
  'Primeira reserva da comanda na estação bar deve ser aceita'
);

SELECT is(
  (SELECT confirmado_em FROM public.pedido_impressoes WHERE pedido_id = 999134 AND estacao = 'bar' AND tipo = 'comanda'),
  NULL::timestamptz,
  'Reserva recém-criada deve iniciar com confirmado_em = NULL'
);

-- 3. Segunda tentativa antes de 2 minutos deve ser bloqueada
SELECT is(
  public.travar_impressao_pedido(999134, 'bar', 'comanda', 'Tablet Bar 2'),
  false,
  'Reserva ativa há menos de 2 minutos não pode ser retomada'
);

-- 4. Avança impresso_em em 3 minutos e testa retomada
UPDATE public.pedido_impressoes
SET impresso_em = timezone('utc'::text, now()) - INTERVAL '3 minutes'
WHERE pedido_id = 999134 AND estacao = 'bar' AND tipo = 'comanda';

SELECT is(
  public.travar_impressao_pedido(999134, 'bar', 'comanda', 'Tablet Bar 2'),
  true,
  'Reserva não confirmada há mais de 2 minutos deve permitir retomada'
);

-- 5. Confirmação preenche confirmado_em e impede nova reserva automática mesmo após > 2 min
SELECT is(
  public.confirmar_impressao_pedido(999134, 'bar', 'comanda', 'Tablet Bar 2'),
  true,
  'confirmar_impressao_pedido deve confirmar a reserva existente'
);

UPDATE public.pedido_impressoes
SET impresso_em = timezone('utc'::text, now()) - INTERVAL '5 minutes'
WHERE pedido_id = 999134 AND estacao = 'bar' AND tipo = 'comanda';

SELECT is(
  public.travar_impressao_pedido(999134, 'bar', 'comanda', 'Tablet Bar 3'),
  false,
  'Comanda já confirmada nunca deve ser reimpressa automaticamente mesmo após 2 minutos'
);

SELECT * FROM finish();
ROLLBACK;
