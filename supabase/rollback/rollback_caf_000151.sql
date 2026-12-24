-- Rollback CAF-000151: Remove estruturas de dayparting e cardápio expresso
BEGIN;

DROP FUNCTION IF EXISTS public.fn_produto_vigente(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.fn_intervalo_expresso_ativo(TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.fn_faixa_horario_ativa(UUID, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.fn_formatar_hora_faixa(TIME);

DROP TABLE IF EXISTS public.produto_precos_faixa;
DROP TABLE IF EXISTS public.faixas_horario;

ALTER TABLE public.pedidos
  DROP COLUMN IF EXISTS faixa_tolerancia_detalhe,
  DROP COLUMN IF EXISTS faixa_tolerancia_aplicada;

ALTER TABLE public.produtos
  DROP COLUMN IF EXISTS expresso,
  DROP COLUMN IF EXISTS disponivel_em_faixas;

ALTER TABLE public.categorias
  DROP COLUMN IF EXISTS expresso,
  DROP COLUMN IF EXISTS disponivel_em_faixas;

DELETE FROM public.app_migrations WHERE versao = '151';

NOTIFY pgrst, 'reload schema';

COMMIT;
