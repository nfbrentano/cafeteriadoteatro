-- Rollback CAF-000154: remove a escala da equipe.
-- APAGA turnos, trocas, modelos, agenda de espetáculos e a configuração da escala.
-- Exporte antes o que precisar guardar. A extensão btree_gist permanece.
BEGIN;

DROP FUNCTION IF EXISTS public.aplicar_modo_espetaculo_agenda(UUID);
DROP FUNCTION IF EXISTS public.get_media_pedidos_hora(DATE, INT);
DROP FUNCTION IF EXISTS public.get_trocas_escala(BOOLEAN);
DROP FUNCTION IF EXISTS public.decidir_troca_turno(UUID, BOOLEAN);
DROP FUNCTION IF EXISTS public.cancelar_troca_turno(UUID);
DROP FUNCTION IF EXISTS public.responder_troca_turno(UUID, BOOLEAN);
DROP FUNCTION IF EXISTS public.solicitar_troca_turno(UUID, UUID, TEXT);
DROP FUNCTION IF EXISTS public.copiar_semana_escala(DATE);
DROP FUNCTION IF EXISTS public.get_colaboradores_escala();
DROP FUNCTION IF EXISTS public.get_colegas_escala();
DROP FUNCTION IF EXISTS public.get_escala_equipe(DATE, DATE);
DROP FUNCTION IF EXISTS public.fn_escala_exigir_equipe();

DROP TABLE IF EXISTS public.escala_trocas;
DROP TABLE IF EXISTS public.escala_turnos;
DROP FUNCTION IF EXISTS public.fn_escala_turno_alterado();
DROP FUNCTION IF EXISTS public.fn_escala_exigir_gestao_na_edicao();
DROP TABLE IF EXISTS public.turnos_modelo;
DROP TABLE IF EXISTS public.escala_config;
DROP TABLE IF EXISTS public.espetaculos_agenda;

DELETE FROM public.cargo_permissoes WHERE permissao = 'admin.escala';

COMMIT;
