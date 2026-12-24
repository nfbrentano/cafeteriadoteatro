-- ==============================================================================
-- ROLLBACK: CAF-000155 - ENTRADA DE ESTOQUE PELO XML DA NF-e
-- Os movimentos de estoque e as despesas já gravados permanecem; perde-se o
-- registro das importações e o de-para dos fornecedores. O bucket 'nfe-compras'
-- e os XMLs ficam (guarda fiscal de 5 anos).
-- ==============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.estornar_importacao_nfe(UUID, TEXT);
DROP FUNCTION IF EXISTS public.importar_nfe_compra(JSONB);
DROP FUNCTION IF EXISTS public.consultar_nfe_compra(JSONB);
DROP FUNCTION IF EXISTS public.fn_nfe_chave_valida(TEXT);
DROP FUNCTION IF EXISTS public.fn_normalizar_cnpj(TEXT);

DROP POLICY IF EXISTS "nfe_compras_xml_select" ON storage.objects;
DROP POLICY IF EXISTS "nfe_compras_xml_insert" ON storage.objects;
DROP POLICY IF EXISTS "nfe_compras_xml_delete_orfao" ON storage.objects;

DROP INDEX IF EXISTS public.idx_despesas_nfe_compra;
ALTER TABLE public.despesas DROP COLUMN IF EXISTS nfe_compra_id;

DROP TABLE IF EXISTS public.fornecedor_produto_mapa;
DROP TABLE IF EXISTS public.nfe_compra_itens;
DROP TABLE IF EXISTS public.nfe_compras;

DELETE FROM public.app_migrations WHERE versao = '155';

COMMIT;
