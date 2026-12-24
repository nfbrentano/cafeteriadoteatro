-- Rollback CAF-000144: remove objetos criados para gorjetas, rateio e relatório de folha
BEGIN;

DROP FUNCTION IF EXISTS public.obter_minhas_gorjetas();
DROP FUNCTION IF EXISTS public.estornar_gorjeta_lancamento(UUID, TEXT);
DROP FUNCTION IF EXISTS public.fechar_rateio_gorjetas(DATE, DATE, JSONB, TEXT);
DROP FUNCTION IF EXISTS public.apurar_rateio_gorjetas(DATE, DATE, JSONB);
DROP FUNCTION IF EXISTS public.salvar_config_gorjetas(TEXT, BOOLEAN, NUMERIC, TEXT, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.listar_colaboradores_gorjetas();
DROP FUNCTION IF EXISTS public.registrar_gorjeta_espontanea(TEXT, TEXT, NUMERIC, BIGINT, UUID, TEXT);
DROP FUNCTION IF EXISTS public.fechar_conta_mesa_com_gorjeta(TEXT, JSONB, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, BIGINT, UUID);
DROP FUNCTION IF EXISTS public.fn_registrar_gorjeta_fechamento(UUID, TEXT, TEXT, INT, BIGINT, UUID);
DROP FUNCTION IF EXISTS public.fn_normalizar_forma_gorjeta(TEXT);
DROP FUNCTION IF EXISTS public.fn_alocar_centavos(INT, NUMERIC[]);

DROP TABLE IF EXISTS public.gorjeta_lancamentos;
DROP TABLE IF EXISTS public.gorjeta_rateio_itens;
DROP TABLE IF EXISTS public.gorjeta_rateios;
DROP TABLE IF EXISTS public.gorjeta_participantes;
DROP TABLE IF EXISTS public.gorjeta_config;

DROP FUNCTION IF EXISTS public.fn_gorjeta_rateio_imutavel();
DROP FUNCTION IF EXISTS public.fn_gorjeta_lancamento_bloquear_periodo_fechado();
DROP FUNCTION IF EXISTS public.fn_gorjeta_config_validar();

DELETE FROM public.cargo_permissoes WHERE permissao = 'admin.gorjetas';
DELETE FROM public.app_migrations WHERE versao = '144';

ALTER TABLE public.fechamentos DROP COLUMN IF EXISTS gorjeta_espontanea;

COMMIT;
