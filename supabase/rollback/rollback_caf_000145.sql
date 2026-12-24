-- Rollback CAF-000145: remove o display do cliente.
-- Os clientes cadastrados pela tela permanecem na tabela clientes.

BEGIN;

DROP FUNCTION IF EXISTS public.consultar_cadastro_display(UUID, TEXT);
DROP FUNCTION IF EXISTS public.vincular_display_pdv(UUID, TEXT);
DROP FUNCTION IF EXISTS public.listar_displays_pdv();
DROP FUNCTION IF EXISTS public.registrar_cliente_display(TEXT, TEXT, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.validar_sessao_display(TEXT);
DROP FUNCTION IF EXISTS public.fn_display_por_token(TEXT);
DROP FUNCTION IF EXISTS public.parear_display(TEXT);
DROP FUNCTION IF EXISTS public.gerar_codigo_display(TEXT);

DROP TABLE IF EXISTS public.display_tentativas;
DROP TABLE IF EXISTS public.displays_cliente;

DELETE FROM public.configuracoes_sistema WHERE chave = 'display_destaques';

NOTIFY pgrst, 'reload schema';

COMMIT;
