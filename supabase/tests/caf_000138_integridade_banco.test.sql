-- CAF-000138 (CA01, CA03, CA04, CA05): Integridade do banco reconstruído pelo manifesto
-- Verifica objetos legados da baseline, assinatura alinhada a produção, pgcrypto em `extensions`
-- e detector de chamadas pgcrypto sem schema.
BEGIN;
SELECT plan(22);

-- CA01: Tabelas legadas consolidadas pela baseline
SELECT has_table('public', 'adicionais', 'Tabela public.adicionais deve existir');
SELECT has_table('public', 'adicional_vinculos', 'Tabela public.adicional_vinculos deve existir');
SELECT has_table('public', 'pedido_item_adicionais', 'Tabela public.pedido_item_adicionais deve existir');
SELECT has_table('public', 'pedido_item_sabores', 'Tabela public.pedido_item_sabores deve existir');
SELECT has_table('public', 'cortesia_regras', 'Tabela public.cortesia_regras deve existir');
SELECT has_table('public', 'promocoes', 'Tabela public.promocoes deve existir');
SELECT has_table('public', 'promocao_itens', 'Tabela public.promocao_itens deve existir');

-- CA01: Triggers legados consolidados pela baseline
SELECT has_trigger('public', 'pedido_itens', 'trg_validar_cortesia', 'Trigger trg_validar_cortesia deve existir');
SELECT has_trigger('public', 'pedidos', 'trg_cancelar_itens_por_pedido', 'Trigger trg_cancelar_itens_por_pedido deve existir');
SELECT has_trigger('public', 'pedido_itens', 'trg_cancelar_cortesia_em_cascata', 'Trigger trg_cancelar_cortesia_em_cascata deve existir');

-- CA01: RPCs legadas executam sem erro
SELECT has_function('public', 'promocoes_do_dia', ARRAY['date'], 'RPC promocoes_do_dia(date) deve existir');
SELECT has_function('public', 'consolidar_contador_dia_anterior', ARRAY[]::text[], 'RPC consolidar_contador_dia_anterior() deve existir');
SELECT lives_ok(
  $$ SELECT * FROM public.promocoes_do_dia() $$,
  'SELECT * FROM public.promocoes_do_dia() deve executar sem erro'
);

-- CA03 / CT04: Assinatura alinhada ao snapshot de produção (p_fechamento_id uuid)
SELECT has_function(
  'public',
  'lancar_movimento_conta',
  ARRAY['uuid', 'text', 'numeric', 'bigint', 'uuid', 'text', 'text', 'boolean', 'uuid'],
  'lancar_movimento_conta deve usar p_fechamento_id uuid como em produção'
);
SELECT col_type_is(
  'public',
  'cliente_conta_movimentos',
  'fechamento_id',
  'uuid',
  'cliente_conta_movimentos.fechamento_id deve ser do tipo uuid'
);

-- CA04 / CT05: pgcrypto instalado exclusivamente em extensions e funcionando com search_path=public
SELECT is(
  (SELECT extnamespace::regnamespace::text FROM pg_extension WHERE extname = 'pgcrypto'),
  'extensions',
  'pgcrypto deve estar instalado no schema extensions'
);

INSERT INTO public.mesas (codigo, descricao, ativo, qr_token)
VALUES ('M-138', 'Mesa Teste 138', true, NULL);

SELECT ok(
  (SELECT qr_token IS NOT NULL AND length(qr_token) = 16 FROM public.mesas WHERE codigo = 'M-138'),
  'Trigger fn_gerar_qr_token_mesa deve gerar qr_token via extensions.gen_random_bytes'
);

SELECT tap.criar_usuario_teste(
  '00000000-0000-0000-0000-000000001381',
  'admin138@e2e.local',
  'Admin 138',
  'admin',
  'Admin'
);

SELECT tap.assumir_papel('authenticated', '00000000-0000-0000-0000-000000001381', 'admin138@e2e.local');
SELECT ok(
  (SELECT (public.regenerar_qr_token_mesa((SELECT id FROM public.mesas WHERE codigo = 'M-138'))->>'sucesso')::boolean),
  'regenerar_qr_token_mesa deve funcionar com pgcrypto apenas em extensions'
);
SELECT tap.restaurar_papel();

INSERT INTO public.totens (nome, codigo_pareamento, ativo)
VALUES ('Totem 138', '138999', true);

SELECT ok(
  (
    WITH p AS (SELECT public.parear_totem('138999') AS res)
    SELECT (res->>'sucesso')::boolean
       AND (public.validar_sessao_totem(res->>'token')->>'valido')::boolean
    FROM p
  ),
  'parear_totem e validar_sessao_totem devem funcionar com pgcrypto apenas em extensions'
);

-- CA05 / CT06: Zero funções em public chamando pgcrypto sem schema; detector captura função ofensora
SELECT is(
  tap.funcoes_pgcrypto_sem_schema(),
  '',
  'Nenhuma função em public pode chamar digest/gen_random_bytes/crypt/gen_salt sem extensions.'
);

CREATE OR REPLACE FUNCTION public.fn_teste_pgcrypto_invalida_138()
RETURNS TEXT
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RETURN encode(digest('teste', 'sha256'), 'hex');
END;
$$;

SELECT ok(
  position('fn_teste_pgcrypto_invalida_138' IN tap.funcoes_pgcrypto_sem_schema()) > 0,
  'Detector pgcrypto deve falhar e nomear função com search_path=public que chama digest() sem schema'
);

-- Registro das migrations da CAF-000138
SELECT ok(
  EXISTS (SELECT 1 FROM public.app_migrations WHERE versao = '138'),
  'Migration 138 deve estar registrada em public.app_migrations'
);

SELECT * FROM finish();
ROLLBACK;
