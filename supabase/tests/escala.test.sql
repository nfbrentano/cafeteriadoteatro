-- CAF-000154 (CT02, CT04, CT05, CT06, CT08): escala da equipe (pgTAP)
BEGIN;
SELECT plan(43);

INSERT INTO auth.users (id, aud, role, email) VALUES
  ('00000000-0000-0000-0000-000000000154', 'authenticated', 'authenticated', 'admin154@e2e.local'),
  ('00000000-0000-0000-0000-000000001154', 'authenticated', 'authenticated', 'ana154@e2e.local'),
  ('00000000-0000-0000-0000-000000002154', 'authenticated', 'authenticated', 'bia154@e2e.local'),
  ('00000000-0000-0000-0000-000000003154', 'authenticated', 'authenticated', 'caio154@e2e.local')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfis (id, nome, role, ativo) VALUES
  ('00000000-0000-0000-0000-000000000154', 'Admin 154', 'admin', true),
  ('00000000-0000-0000-0000-000000001154', 'Ana 154', 'barista', true),
  ('00000000-0000-0000-0000-000000002154', 'Bia 154', 'barista', true),
  ('00000000-0000-0000-0000-000000003154', 'Caio 154', 'barista', true)
ON CONFLICT (id) DO UPDATE SET nome = EXCLUDED.nome, role = EXCLUDED.role, ativo = true, cargo_id = NULL;

SELECT ok(
  NOT has_table_privilege('anon', 'public.escala_turnos', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.escala_trocas', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.espetaculos_agenda', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.escala_config', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.turnos_modelo', 'SELECT'),
  'CA10: anon não lê nenhuma tabela da escala'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.get_escala_equipe(date,date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.get_colegas_escala()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.get_colaboradores_escala()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.get_trocas_escala(boolean)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.get_media_pedidos_hora(date,integer)', 'EXECUTE'),
  'CA10: anon não executa as leituras'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.copiar_semana_escala(date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.solicitar_troca_turno(uuid,uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.responder_troca_turno(uuid,boolean)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.cancelar_troca_turno(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.decidir_troca_turno(uuid,boolean)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.aplicar_modo_espetaculo_agenda(uuid)', 'EXECUTE'),
  'CA10: anon não executa as escritas'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.escala_trocas', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.escala_trocas', 'UPDATE'),
  'CA08: trocas só mudam pelas funções'
);
SELECT ok(
  EXISTS (SELECT 1 FROM public.cargo_permissoes cp JOIN public.cargos c ON c.id = cp.cargo_id
          WHERE c.nome = 'Gerente' AND cp.permissao = 'admin.escala')
  AND NOT EXISTS (SELECT 1 FROM public.cargo_permissoes cp JOIN public.cargos c ON c.id = cp.cargo_id
          WHERE c.nome = 'Atendente / Barista' AND cp.permissao = 'admin.escala'),
  'RNF01: admin.escala vai para Gerente, não para o atendente'
);
SELECT ok(
    (SELECT descanso_minimo_horas = 11 AND jornada_maxima_horas IS NULL AND pedidos_por_pessoa_hora IS NULL
     FROM public.escala_config),
    'D02/D03: descanso de 11 h; jornada máxima e pedidos por pessoa vazios'
);

-- Semana de referência sempre no futuro (a troca não aceita turno passado)
CREATE TEMP TABLE ref154 ON COMMIT DROP AS
SELECT (date_trunc('week', (now() AT TIME ZONE 'America/Sao_Paulo'))::date + 14) AS seg;
GRANT SELECT ON ref154 TO authenticated;

-- CA01: gestor cria e publica
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-000000000154');

SELECT lives_ok($$
  INSERT INTO public.escala_turnos (data, colaborador_id, inicio, fim, estacao)
  SELECT seg, '00000000-0000-0000-0000-000000001154'::uuid, '14:00'::time, '20:00'::time, 'bar' FROM ref154
  UNION ALL SELECT seg + 1, '00000000-0000-0000-0000-000000001154'::uuid, '18:00'::time, '00:30'::time, 'bar' FROM ref154
  UNION ALL SELECT seg + 2, '00000000-0000-0000-0000-000000002154'::uuid, '08:00'::time, '12:00'::time, 'cozinha' FROM ref154
$$, 'CA01: quem tem admin.escala cria turnos');

SELECT is(
  (SELECT count(*)::int FROM public.escala_turnos t, ref154 r
   WHERE t.data BETWEEN r.seg AND r.seg + 6 AND t.status = 'planejado'),
  3, 'CA01: turnos nascem planejados'
);

-- CA03: sobreposição (inclusive atravessando a meia-noite)
SELECT throws_ok($$
  INSERT INTO public.escala_turnos (data, colaborador_id, inicio, fim)
  SELECT seg, '00000000-0000-0000-0000-000000001154', '19:00', '23:00' FROM ref154
$$, '23P01', NULL, 'CA03: 19h–23h sobre 14h–20h é bloqueado');
SELECT throws_ok($$
  INSERT INTO public.escala_turnos (data, colaborador_id, inicio, fim)
  SELECT seg + 2, '00000000-0000-0000-0000-000000001154', '00:00', '04:00' FROM ref154
$$, '23P01', NULL, 'RNF02: turno que cruza a meia-noite ocupa o dia seguinte');
SELECT lives_ok($$
  INSERT INTO public.escala_turnos (data, colaborador_id, inicio, fim)
  SELECT seg, '00000000-0000-0000-0000-000000001154', '20:00', '22:00' FROM ref154
$$, 'CA03: turno que começa quando o outro termina é aceito');
SELECT lives_ok($$
  DELETE FROM public.escala_turnos t USING ref154 r
  WHERE t.data = r.seg AND t.inicio = '20:00'
$$, 'Turno planejado pode ser apagado');

SELECT lives_ok($$
  UPDATE public.escala_turnos t SET status = 'publicado' FROM ref154 r
  WHERE t.data BETWEEN r.seg AND r.seg + 6 AND t.status = 'planejado'
$$, 'CA01: publicar a semana');

-- Turno publicado não é apagado
SELECT lives_ok($$
  DELETE FROM public.escala_turnos t USING ref154 r WHERE t.data = r.seg
$$, 'Apagar publicado não gera erro');
SELECT is(
  (SELECT count(*)::int FROM public.escala_turnos t, ref154 r WHERE t.data = r.seg),
  1, 'Turno publicado não é apagado (RLS): o histórico fica'
);

-- CA02: copiar semana
SELECT is(
  (SELECT public.copiar_semana_escala(seg + 7) FROM ref154),
  '{"criados": 3, "ignorados": 0}'::jsonb, 'CA02: copia os três turnos'
);
SELECT is(
  (SELECT count(*)::int FROM public.escala_turnos t, ref154 r
   WHERE t.data BETWEEN r.seg + 7 AND r.seg + 13 AND t.status = 'planejado'),
  3, 'CA02: cópia nasce como planejado nas datas novas'
);
SELECT is(
  (SELECT public.copiar_semana_escala(seg + 7) FROM ref154),
  '{"criados": 0, "ignorados": 3}'::jsonb, 'CA02: copiar de novo não duplica'
);

SELECT tap.restaurar_papel();

-- CA07 / CT05: Ana só vê os próprios turnos publicados
SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-000000001154');
SELECT is(
  (SELECT count(*)::int FROM public.escala_turnos), 2,
  'CA07: só os dois turnos próprios publicados (planejados e de colegas ficam fora)'
);
SELECT is(
  (SELECT count(*)::int FROM ref154 r, public.get_escala_equipe(r.seg, r.seg + 6)), 3,
  'RNF01: escala publicada da equipe'
);
SELECT throws_ok($$
  INSERT INTO public.escala_turnos (data, colaborador_id, inicio, fim)
  SELECT seg + 3, '00000000-0000-0000-0000-000000001154', '08:00', '10:00' FROM ref154
$$, '42501', NULL, 'CA10: barista não cria turno');
SELECT throws_ok($$UPDATE public.escala_turnos SET inicio = '15:00'$$, '42501', NULL, 'CA10: barista não edita turno');
SELECT throws_ok($$SELECT public.copiar_semana_escala(CURRENT_DATE)$$, '42501', NULL, 'CA10: barista não copia semana');
SELECT throws_ok($$SELECT * FROM public.get_trocas_escala(true)$$, '42501', NULL, 'CA10: barista não lista as trocas de todos');
SELECT throws_ok($$SELECT public.get_media_pedidos_hora(CURRENT_DATE)$$, '42501', NULL, 'CA10: barista não lê a média de vendas');

-- CA11: sem turno hoje, as permissões de acesso ao PDV continuam iguais
SELECT ok(
  public.tem_permissao('pdv.vender'),
  'CA11: operador sem turno hoje continua com pdv.vender'
);

-- CA08 / CT06: pedir, aceitar, aprovar
SELECT lives_ok($$
  SELECT public.solicitar_troca_turno(
    (SELECT t.id FROM public.escala_turnos t, ref154 r WHERE t.data = r.seg),
    '00000000-0000-0000-0000-000000002154', 'consulta médica')
$$, 'CA08: dona do turno pede troca');
SELECT throws_ok($$
  SELECT public.solicitar_troca_turno(
    (SELECT t.id FROM public.escala_turnos t, ref154 r WHERE t.data = r.seg),
    '00000000-0000-0000-0000-000000003154')
$$, '23505', NULL, 'CA08: um pedido aberto por turno');
SELECT throws_ok($$
  SELECT public.responder_troca_turno((SELECT id FROM public.escala_trocas), true)
$$, '42501', NULL, 'CA08: quem pediu não aceita pelo colega');
SELECT tap.restaurar_papel();

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-000000003154');
SELECT is((SELECT count(*)::int FROM public.escala_trocas), 0, 'Terceiro não vê o pedido');
SELECT tap.restaurar_papel();

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-000000002154');
SELECT is(
  public.responder_troca_turno((SELECT id FROM public.escala_trocas), true),
  'pendente_gerente', 'CA08: colega aceita e o pedido vai ao gerente'
);
SELECT throws_ok($$
  SELECT public.decidir_troca_turno((SELECT id FROM public.escala_trocas), true)
$$, '42501', NULL, 'CA08: colega não aprova');
SELECT tap.restaurar_papel();

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-000000000154');
SELECT is(
  public.decidir_troca_turno((SELECT id FROM public.escala_trocas), true),
  'aprovada', 'CA08: gerente aprova'
);
SELECT ok(
    (SELECT t.colaborador_id = '00000000-0000-0000-0000-000000002154' AND t.status = 'trocado'
     FROM public.escala_turnos t, ref154 r WHERE t.data = r.seg),
    'CA08: o turno muda de dono e vira "trocado"'
);
SELECT ok(
    (SELECT solicitante_id = '00000000-0000-0000-0000-000000001154'
        AND colega_id = '00000000-0000-0000-0000-000000002154'
        AND decidido_por = '00000000-0000-0000-0000-000000000154'
        AND respondido_em IS NOT NULL AND decidido_em IS NOT NULL
     FROM public.escala_trocas),
    'CA08: histórico registra quem pediu, aceitou e aprovou'
);
SELECT tap.restaurar_papel();

-- CA05 / CA06 / CT04: oito sábados com 30 pedidos entre 21h e 22h
CREATE TEMP TABLE sab154 ON COMMIT DROP AS
SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date
        - ((EXTRACT(DOW FROM (now() AT TIME ZONE 'America/Sao_Paulo'))::int + 1) % 7 + 1)
        - 7 * (n - 1)) AS dia, n
FROM generate_series(1, 8) AS n;
-- "dia" é sempre um sábado anterior a hoje
GRANT SELECT ON sab154 TO authenticated;

INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total, cliente_nome, created_at)
SELECT 154000 + s.n * 100 + i, 154000 + s.n * 100 + i, 'BALCAO', 'entregue', 10, 'Teste 154',
       (s.dia + TIME '21:10') AT TIME ZONE 'America/Sao_Paulo'
FROM sab154 s, generate_series(1, 30) AS i;
INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total, cliente_nome, created_at)
SELECT 154999, 154999, 'BALCAO', 'cancelado', 10, 'Cancelado 154', (dia + TIME '21:20') AT TIME ZONE 'America/Sao_Paulo'
FROM sab154 WHERE n = 1;

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-000000000154');
SELECT is(
  (SELECT public.get_media_pedidos_hora(dia + 14) FROM sab154 WHERE n = 1) -> 'horas',
  '[{"hora": 21, "media": 30.00}]'::jsonb,
  'CA05: média de 30 pedidos das 21h às 22h (cancelado não conta)'
);
SELECT is(
  ((SELECT public.get_media_pedidos_hora(dia + 14) FROM sab154 WHERE n = 1) ->> 'dias_base')::int,
  8, 'CA05: oito sábados na base'
);

-- Dois sábados passados e o consultado têm espetáculo
SELECT lives_ok($$
  INSERT INTO public.espetaculos_agenda (data, horario, intervalo, nome)
  SELECT dia, '20:00'::time, '21:00'::time, 'Peça 154' FROM sab154 WHERE n IN (2, 3)
  UNION ALL SELECT dia + 14, '20:00'::time, '21:00'::time, 'Estreia 154' FROM sab154 WHERE n = 1
$$, 'RF05: agenda cadastrada');
SELECT tap.restaurar_papel();

INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total, cliente_nome, created_at)
SELECT 155000 + s.n * 100 + i, 155000 + s.n * 100 + i, 'BALCAO', 'entregue', 10, 'Espetáculo 154',
       (s.dia + TIME '21:30') AT TIME ZONE 'America/Sao_Paulo'
FROM sab154 s, generate_series(1, 30) AS i WHERE s.n IN (2, 3);

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-000000000154');
SELECT is(
  (SELECT public.get_media_pedidos_hora(dia + 14) - 'data' FROM sab154 WHERE n = 1),
  '{"espetaculo": true, "dias_base": 2, "horas": [{"hora": 21, "media": 60.00}]}'::jsonb,
  'CA06: sábado com espetáculo usa só o histórico de dias de espetáculo'
);
SELECT is(
  (SELECT public.get_media_pedidos_hora(dia + 21) - 'data' FROM sab154 WHERE n = 1),
  '{"espetaculo": false, "dias_base": 6, "horas": [{"hora": 21, "media": 30.00}]}'::jsonb,
  'CA06: sábado comum ignora os dias de espetáculo'
);

-- RF05: só o espetáculo de hoje liga o modo
SELECT throws_ok($$
  SELECT public.aplicar_modo_espetaculo_agenda(
    (SELECT id FROM public.espetaculos_agenda WHERE nome = 'Estreia 154'))
$$, '22023', NULL, 'RF05: data futura não liga o modo');
INSERT INTO public.espetaculos_agenda (data, horario, intervalo, nome)
VALUES ((now() AT TIME ZONE 'America/Sao_Paulo')::date, '20:00', '21:15', 'Hoje 154');
SELECT lives_ok($$
  SELECT public.aplicar_modo_espetaculo_agenda(
    (SELECT id FROM public.espetaculos_agenda WHERE nome = 'Hoje 154'))
$$, 'RF05: o de hoje liga o modo espetáculo');
SELECT tap.restaurar_papel();
SELECT is(
  (SELECT btrim(valor::text, '"') FROM public.configuracoes_sistema WHERE chave = 'espetaculo_horario_intervalo'),
  '21:15', 'RF05: intervalo da agenda vai para a configuração do modo'
);

SELECT * FROM finish();
ROLLBACK;
