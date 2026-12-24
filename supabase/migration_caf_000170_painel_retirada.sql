-- ==============================================================================
-- Migration CAF-000170: painel de retirada volta a receber os pedidos prontos
--
-- 1. pronto_em passa a ser COALESCE(pronto_em, concluido_em): a conclusão pela
--    cozinha grava só pedidos.concluido_em, e a view devolvia a data nula.
-- 2. eh_mesa: único dado sobre o destino do pedido (sem expor o código da mesa).
-- 3. View recriada: repete a escrita revogada da CAF-000163.
--
-- O recorte de linhas (dia em São Paulo, status, agendados) é o da CAF-000082.
-- security_invoker = false como na CAF-000127: a TV lê sem login.
-- ==============================================================================

BEGIN;

DROP VIEW IF EXISTS public.v_painel_retirada;
CREATE VIEW public.v_painel_retirada WITH (security_invoker = false) AS
SELECT
  numero_pedido,
  split_part(trim(coalesce(cliente_nome, '')), ' ', 1) AS primeiro_nome,
  status,
  COALESCE(pronto_em, concluido_em) AS pronto_em,
  (
    NOT COALESCE(para_viagem, false)
    AND upper(trim(COALESCE(mesa_codigo, ''))) NOT IN ('', 'BALCAO', 'BALCÃO', 'VIAGEM', 'RETIRADA')
  ) AS eh_mesa
FROM public.pedidos
WHERE (
    (created_at AT TIME ZONE 'America/Sao_Paulo')::date = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date
    OR (retirada_em IS NOT NULL AND (retirada_em AT TIME ZONE 'America/Sao_Paulo')::date = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date)
  )
  AND status IN ('pendente', 'em_preparo', 'concluido')
  AND (retirada_em IS NULL OR retirada_em <= now() + INTERVAL '25 minutes');

COMMENT ON VIEW public.v_painel_retirada IS 'View pública mínima (LGPD) da TV de retirada: primeiro nome, número, status, horário de pronto e se é de mesa (CAF-000170)';

REVOKE ALL ON public.v_painel_retirada FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_painel_retirada TO anon, authenticated;

COMMIT;
