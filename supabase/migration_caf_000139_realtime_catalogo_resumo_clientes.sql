-- ==============================================================================
-- Migration CAF-000139: realtime do catálogo e resumo de pedidos por cliente
--
-- 1. As tabelas de catálogo entram na publicação supabase_realtime (em produção
--    só havia pedidos, pedido_itens e pix_cobrancas: o site nunca recebia
--    mudança de catálogo). A RLS de cada tabela continua valendo nos eventos.
--    A lista é a mesma de TABELAS_CATALOGO em js/db.js.
-- 2. resumo_pedidos_clientes: primeiro pedido, frequência e valor por cliente,
--    em um único JSON (sem o corte de 1000 linhas do PostgREST).
--    SECURITY INVOKER: enxerga só o que a RLS já permite a quem chama.
--
-- Idempotente: pode ser aplicada mais de uma vez.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_tabela TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;

  FOREACH v_tabela IN ARRAY ARRAY[
    'categorias', 'produtos', 'adicionais', 'adicional_vinculos',
    'promocoes', 'promocao_itens', 'promotions',
    'faixas_horario', 'produto_precos_faixa',
    'business_hours', 'hero_home', 'site_settings', 'configuracoes_sistema'
  ] LOOP
    IF to_regclass(format('public.%I', v_tabela)) IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tabela
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tabela);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.resumo_pedidos_clientes(
  p_inicio TIMESTAMPTZ DEFAULT NULL,
  p_fim TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH validos AS (
    SELECT p.cliente_id, p.cliente_nome, p.total, p.created_at
    FROM public.pedidos p
    WHERE p.cliente_id IS NOT NULL
      AND COALESCE(p.status, '') <> 'cancelado'
  ),
  periodo AS (
    SELECT
      v.cliente_id,
      MAX(v.cliente_nome) AS cliente_nome,
      COUNT(*)::int AS qtd_pedidos,
      COALESCE(SUM(v.total), 0) AS valor_total,
      MAX(v.created_at) AS ultimo_pedido,
      COUNT(*) FILTER (WHERE v.created_at >= now() - INTERVAL '90 days')::int AS pedidos_90d
    FROM validos v
    WHERE (p_inicio IS NULL OR v.created_at >= p_inicio)
      AND (p_fim IS NULL OR v.created_at <= p_fim)
    GROUP BY v.cliente_id
  ),
  primeiro AS (
    SELECT v.cliente_id, MIN(v.created_at) AS primeiro_pedido
    FROM validos v
    WHERE v.cliente_id IN (SELECT cliente_id FROM periodo)
    GROUP BY v.cliente_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'cliente_id', pe.cliente_id,
    'nome', COALESCE(c.nome, pe.cliente_nome),
    'telefone', c.telefone,
    'qtd_pedidos', pe.qtd_pedidos,
    'valor_total', pe.valor_total,
    'primeiro_pedido', pr.primeiro_pedido,
    'ultimo_pedido', pe.ultimo_pedido,
    'pedidos_90d', pe.pedidos_90d
  ) ORDER BY pe.valor_total DESC, pe.cliente_id), '[]'::jsonb)
  FROM periodo pe
  JOIN primeiro pr ON pr.cliente_id = pe.cliente_id
  LEFT JOIN public.clientes c ON c.id = pe.cliente_id;
$$;

REVOKE ALL ON FUNCTION public.resumo_pedidos_clientes(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resumo_pedidos_clientes(TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;

COMMENT ON FUNCTION public.resumo_pedidos_clientes(TIMESTAMPTZ, TIMESTAMPTZ) IS
  'Resumo de pedidos não cancelados por cliente no período, com o primeiro pedido de todo o histórico (CAF-000139)';

COMMIT;
