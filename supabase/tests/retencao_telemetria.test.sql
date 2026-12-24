-- CAF-000141: expurgo agendado, limites da telemetria e contador somente leitura
BEGIN;

SELECT plan(20);

SELECT ok(
  EXISTS (SELECT 1 FROM public.app_migrations WHERE versao = '141'),
  'Migration 141 deve estar registrada'
);

-- Privilégios do expurgo (CT03)
SELECT is(has_function_privilege('anon', 'public.expurgar_dados_antigos()', 'EXECUTE'), false,
  'anon não executa o expurgo');
SELECT is(has_function_privilege('authenticated', 'public.expurgar_dados_antigos()', 'EXECUTE'), false,
  'authenticated não executa o expurgo');
SELECT is(has_function_privilege('service_role', 'public.expurgar_dados_antigos()', 'EXECUTE'), true,
  'service_role executa o expurgo');

-- CA01, CA02, CA03
DELETE FROM public.erros_cliente;
INSERT INTO public.erros_cliente (tela, mensagem, criado_em) VALUES
  ('teste', 'erro-31', timezone('utc', now()) - INTERVAL '31 days'),
  ('teste', 'erro-29', timezone('utc', now()) - INTERVAL '29 days');

INSERT INTO public.contador (numero, data_referencia, quantidade_acessos) VALUES
  (9001, (now() AT TIME ZONE 'America/Sao_Paulo')::date - 91, 7),
  (9002, (now() AT TIME ZONE 'America/Sao_Paulo')::date - 89, 3);
INSERT INTO public.acessos (pagina, data_visita) VALUES
  ('/caf141-consolidado', (now() AT TIME ZONE 'America/Sao_Paulo')::date - 91),
  ('/caf141-sem-contador', (now() AT TIME ZONE 'America/Sao_Paulo')::date - 92),
  ('/caf141-recente', (now() AT TIME ZONE 'America/Sao_Paulo')::date - 89);

SELECT lives_ok(
  $$SELECT tap.como_papel('service_role', NULL, 'SELECT public.expurgar_dados_antigos()')$$,
  'service_role roda o expurgo'
);

SELECT is(
  (SELECT string_agg(mensagem, ',') FROM public.erros_cliente),
  'erro-29',
  'CA01: só o erro de 31 dias é apagado'
);
SELECT is(
  (SELECT COUNT(*)::int FROM public.acessos WHERE pagina = '/caf141-consolidado'),
  0,
  'CA02: acesso de 91 dias de dia consolidado é apagado'
);
SELECT is(
  (SELECT quantidade_acessos::int FROM public.contador WHERE numero = 9001),
  7,
  'CA02: o total do dia em contador não muda'
);
SELECT is(
  (SELECT COUNT(*)::int FROM public.acessos WHERE pagina = '/caf141-sem-contador'),
  1,
  'CA03: acesso de dia sem linha em contador é preservado'
);
SELECT is(
  (SELECT COUNT(*)::int FROM public.acessos WHERE pagina = '/caf141-recente'),
  1,
  'Acesso com menos de 90 dias é preservado'
);

-- CA05: metadados grandes
DELETE FROM public.erros_cliente;

SELECT lives_ok(
  $$SELECT tap.como_papel('anon', NULL, $anon$
      SELECT public.registrar_erro_cliente(
        'teste', 'grande', p_metadados => jsonb_build_object('sessao', 'sessao-grande', 'lixo', repeat('x', 51200))
      )
    $anon$)$$,
  'CA05: anon envia 50 KB sem erro'
);
SELECT ok(
  (SELECT octet_length(metadados::text) <= 4096
      AND metadados->>'truncado' = 'true'
      AND (metadados->>'tamanho_original')::int > 51200
      AND metadados->>'sessao' = 'sessao-grande'
   FROM public.erros_cliente WHERE mensagem = 'grande'),
  'CA05: gravado com no máximo 4 KB, truncado e com o tamanho original'
);

-- CA06: limite por sessão
DELETE FROM public.erros_cliente;

SELECT public.registrar_erro_cliente('teste', 'sessao-a', p_metadados => '{"sessao":"a"}'::jsonb)
FROM generate_series(1, 30);

SELECT is(
  public.registrar_erro_cliente('teste', 'sessao-a', p_metadados => '{"sessao":"a"}'::jsonb),
  '{"success": true, "descartado": true}'::jsonb,
  'CA06: a 31ª chamada da sessão responde sem erro'
);
SELECT is(
  (SELECT COUNT(*)::int FROM public.erros_cliente WHERE metadados->>'sessao' = 'a'),
  30,
  'CA06: só 30 gravadas para a sessão'
);
SELECT is(
  public.registrar_erro_cliente('teste', 'sessao-b', p_metadados => '{"sessao":"b"}'::jsonb)->>'descartado',
  NULL,
  'Outra sessão continua gravando'
);

-- Limite total por minuto
SELECT public.registrar_erro_cliente('teste', 'total', p_metadados => jsonb_build_object('sessao', 's' || n))
FROM generate_series(1, 100) AS n;

SELECT is(
  (SELECT COUNT(*)::int FROM public.erros_cliente),
  120,
  'No máximo 120 registros por minuto no total'
);

-- CA09: contador somente leitura
SELECT throws_ok(
  $$SELECT tap.como_papel('anon', NULL, 'UPDATE public.contador SET quantidade_acessos = 0')$$,
  '42501', NULL,
  'CA09: anon não atualiza o contador'
);
SELECT throws_ok(
  $$SELECT tap.como_papel('anon', NULL, 'INSERT INTO public.contador (numero, data_referencia) VALUES (1, ''2001-01-01'')')$$,
  '42501', NULL,
  'anon não insere no contador'
);
SELECT throws_ok(
  $$SELECT tap.como_papel('authenticated', NULL, 'UPDATE public.contador SET quantidade_acessos = 0')$$,
  '42501', NULL,
  'authenticated não atualiza o contador'
);
SELECT lives_ok(
  $$SELECT tap.como_papel('service_role', NULL, 'SELECT public.consolidar_contador_dia_anterior()')$$,
  'A consolidação continua gravando no contador'
);

SELECT * FROM finish();
ROLLBACK;
