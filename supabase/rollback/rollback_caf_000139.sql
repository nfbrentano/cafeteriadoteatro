-- Rollback CAF-000139: retira o catálogo da publicação realtime e remove o resumo.
-- Publique antes o front anterior: o relatório de clientes usa a função.

BEGIN;

DO $$
DECLARE
  v_tabela TEXT;
BEGIN
  FOREACH v_tabela IN ARRAY ARRAY[
    'categorias', 'produtos', 'adicionais', 'adicional_vinculos',
    'promocoes', 'promocao_itens', 'promotions',
    'faixas_horario', 'produto_precos_faixa',
    'business_hours', 'hero_home', 'site_settings', 'configuracoes_sistema'
  ] LOOP
    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tabela
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', v_tabela);
    END IF;
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.resumo_pedidos_clientes(TIMESTAMPTZ, TIMESTAMPTZ);

COMMIT;
