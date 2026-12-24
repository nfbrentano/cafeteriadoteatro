-- Rollback CAF-000170: restaura a view de 4 colunas (CAF-000082 / CAF-000127).
-- Atenção: a coluna "Pronto" do painel volta a ficar vazia para pedidos
-- concluídos pela cozinha.

BEGIN;

DROP VIEW IF EXISTS public.v_painel_retirada;
CREATE VIEW public.v_painel_retirada WITH (security_invoker = false) AS
SELECT
  numero_pedido,
  split_part(trim(coalesce(cliente_nome, '')), ' ', 1) AS primeiro_nome,
  status,
  pronto_em
FROM public.pedidos
WHERE (
    (created_at AT TIME ZONE 'America/Sao_Paulo')::date = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date
    OR (retirada_em IS NOT NULL AND (retirada_em AT TIME ZONE 'America/Sao_Paulo')::date = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date)
  )
  AND status IN ('pendente', 'em_preparo', 'concluido')
  AND (retirada_em IS NULL OR retirada_em <= now() + INTERVAL '25 minutes');

REVOKE ALL ON public.v_painel_retirada FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_painel_retirada TO anon, authenticated;

COMMIT;
