-- CAF-000145: pareamento, revogação, cadastro pelo display e privilégios
BEGIN;
SELECT plan(31);

-- Privilégios
SELECT is(has_table_privilege('anon', 'public.displays_cliente', 'SELECT'), false, 'RNF02: anon não lê a tabela de displays');
SELECT is(has_table_privilege('anon', 'public.display_tentativas', 'SELECT'), false, 'anon não lê as tentativas');
SELECT is(has_function_privilege('anon', 'public.parear_display(text)', 'EXECUTE'), true, 'anon pareia o display');
SELECT is(has_function_privilege('anon', 'public.validar_sessao_display(text)', 'EXECUTE'), true, 'anon valida a sessão do display');
SELECT is(has_function_privilege('anon', 'public.registrar_cliente_display(text,text,text,boolean)', 'EXECUTE'), true, 'anon cadastra pelo display (com token)');
SELECT is(has_function_privilege('anon', 'public.listar_displays_pdv()', 'EXECUTE'), false, 'anon não descobre os canais');
SELECT is(has_function_privilege('anon', 'public.gerar_codigo_display(text)', 'EXECUTE'), false, 'anon não gera código');
SELECT is(has_function_privilege('anon', 'public.consultar_cadastro_display(uuid,text)', 'EXECUTE'), false, 'anon não lê o cliente vinculado');
SELECT is(has_function_privilege('anon', 'public.fn_display_por_token(text)', 'EXECUTE'), false, 'função interna fechada');

-- Código válido e código expirado
INSERT INTO public.displays_cliente (id, nome, codigo_pareamento, codigo_expira_em)
VALUES
  ('14500000-0000-0000-0000-000000000001', 'Balcão', '111222', now() + INTERVAL '10 minutes'),
  ('14500000-0000-0000-0000-000000000002', 'Vencido', '333444', now() - INTERVAL '1 minute');

SELECT is(public.parear_display('333444')->>'motivo', 'CODIGO_INVALIDO', 'CA02: código expirado é recusado');
SELECT is((SELECT count(*)::int FROM public.display_tentativas WHERE tipo = 'pareamento'), 1, 'a falha fica contada');

CREATE TEMP TABLE t_par AS SELECT public.parear_display('111222') AS r;

SELECT is((SELECT r->>'sucesso' FROM t_par), 'true', 'CA01: código válido pareia');
SELECT is(
  (SELECT token_hash = encode(extensions.digest((SELECT r->>'token' FROM t_par), 'sha256'), 'hex')
     FROM public.displays_cliente WHERE id = '14500000-0000-0000-0000-000000000001'),
  true,
  'só o hash do token é guardado'
);
SELECT is(
  (SELECT length(canal) FROM public.displays_cliente WHERE id = '14500000-0000-0000-0000-000000000001'),
  64,
  'canal aleatório de 256 bits'
);
SELECT is(public.parear_display('111222')->>'sucesso', 'false', 'CA02: código não é reutilizado');
SELECT is(
  public.validar_sessao_display((SELECT r->>'token' FROM t_par))->>'valido',
  'true',
  'CA01: token válido abre a sessão'
);
SELECT is(public.validar_sessao_display(repeat('a', 64))->>'valido', 'false', 'CA02: token desconhecido é negado');

-- Cadastro: sem PDV ligado não há quem receba
SELECT is(
  public.registrar_cliente_display((SELECT r->>'token' FROM t_par), '51999991234', 'Ana', false)->>'motivo',
  'SEM_PDV',
  'sem PDV ligado o cadastro é recusado'
);

UPDATE public.displays_cliente SET pdv_dispositivo = 'pdv-teste-145'
WHERE id = '14500000-0000-0000-0000-000000000001';

SELECT is(
  public.registrar_cliente_display((SELECT r->>'token' FROM t_par), '123', 'Ana', false)->>'motivo',
  'TELEFONE_INVALIDO',
  'telefone curto é recusado'
);
SELECT is(
  public.registrar_cliente_display((SELECT r->>'token' FROM t_par), '(51) 99999-1234', 'Ana'),
  '{"sucesso": true}'::jsonb,
  'CA08/RNF02: a resposta não devolve nada do cadastro'
);
SELECT is(
  (SELECT aceita_contato FROM public.clientes WHERE telefone = '5551999991234'),
  false,
  'CA09: sem marcar o aceite, aceita_contato fica falso'
);
SELECT is(
  (SELECT cliente_vinculado_id = (SELECT id FROM public.clientes WHERE telefone = '5551999991234')
     FROM public.displays_cliente WHERE id = '14500000-0000-0000-0000-000000000001'),
  true,
  'CA08: cliente fica à disposição do PDV'
);

SELECT is(
  public.registrar_cliente_display((SELECT r->>'token' FROM t_par), '51999991234', 'Outro Nome', true)->>'sucesso',
  'true',
  'CA08: telefone já cadastrado é reaproveitado'
);
SELECT is((SELECT count(*)::int FROM public.clientes WHERE telefone = '5551999991234'), 1, 'sem cliente duplicado');
SELECT is((SELECT nome FROM public.clientes WHERE telefone = '5551999991234'), 'Ana', 'o nome existente não é sobrescrito');
SELECT is((SELECT aceita_contato FROM public.clientes WHERE telefone = '5551999991234'), true, 'aceite marcado pelo titular é gravado');

-- Limite de tentativas por display (2 usadas acima + 3 = 5)
SELECT public.registrar_cliente_display((SELECT r->>'token' FROM t_par), '51999991234', NULL, false) FROM generate_series(1, 3);
SELECT is(
  public.registrar_cliente_display((SELECT r->>'token' FROM t_par), '51988887777', NULL, false)->>'motivo',
  'MUITAS_TENTATIVAS',
  'limite de 5 cadastros em 10 minutos'
);
SELECT is((SELECT count(*)::int FROM public.clientes WHERE telefone = '5551988887777'), 0, 'acima do limite nada é criado');

-- Revogação
UPDATE public.displays_cliente SET ativo = false WHERE id = '14500000-0000-0000-0000-000000000001';

SELECT is(
  public.validar_sessao_display((SELECT r->>'token' FROM t_par))->>'valido',
  'false',
  'CA02: display revogado perde a sessão'
);
SELECT is(
  public.registrar_cliente_display((SELECT r->>'token' FROM t_par), '51977776666', NULL, false)->>'motivo',
  'NAO_AUTORIZADO',
  'CA02: display revogado não cadastra'
);

-- Limite de pareamento
INSERT INTO public.display_tentativas (tipo) SELECT 'pareamento' FROM generate_series(1, 10);
SELECT is(public.parear_display('999000')->>'motivo', 'MUITAS_TENTATIVAS', 'força bruta no código é contida');

SELECT * FROM finish();
ROLLBACK;
