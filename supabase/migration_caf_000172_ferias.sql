-- Implementa: CAF-000172
-- Loja fechada durante o período de férias
CREATE OR REPLACE FUNCTION public.loja_esta_aberta(p_quando timestamptz DEFAULT now())
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_bh public.business_hours%ROWTYPE;
  v_dow INT;
  v_hora_sp TIME;
  v_abertura TIME;
  v_fechamento TIME;
BEGIN
  -- Lê estritamente da tabela business_hours (fonte única da verdade)
  SELECT * INTO v_bh
  FROM public.business_hours
  ORDER BY id ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- CAF-000172: período de férias (datas AAAA-MM-DD inclusivas em site_settings)
  IF to_char(p_quando AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') BETWEEN
       (SELECT NULLIF(TRIM(value), '') FROM public.site_settings WHERE key = 'ferias_inicio')
       AND (SELECT NULLIF(TRIM(value), '') FROM public.site_settings WHERE key = 'ferias_fim') THEN
    RETURN false;
  END IF;

  -- Extrai dia da semana e hora no fuso horário de São Paulo (-03:00)
  -- 0=Domingo, 1=Segunda, 2=Terça, 3=Quarta, 4=Quinta, 5=Sexta, 6=Sábado
  v_dow := EXTRACT(DOW FROM (p_quando AT TIME ZONE 'America/Sao_Paulo'))::int;
  v_hora_sp := (p_quando AT TIME ZONE 'America/Sao_Paulo')::time;

  IF v_dow IN (1, 2, 3, 4) THEN
    -- Segunda a Quinta
    v_abertura := NULLIF(TRIM(v_bh.seg_qui_abre), '')::time;
    v_fechamento := NULLIF(TRIM(v_bh.seg_qui_fecha), '')::time;
  ELSIF v_dow = 5 THEN
    -- Sexta-feira
    v_abertura := NULLIF(TRIM(v_bh.sex_abre), '')::time;
    v_fechamento := NULLIF(TRIM(v_bh.sex_fecha), '')::time;
  ELSIF v_dow IN (6, 0) THEN
    -- Sábado ou Domingo: respeita a flag sab_dom_ativo
    IF NOT COALESCE(v_bh.sab_dom_ativo, false) THEN
      RETURN false;
    END IF;
    v_abertura := NULLIF(TRIM(v_bh.sab_dom_abre), '')::time;
    v_fechamento := NULLIF(TRIM(v_bh.sab_dom_fecha), '')::time;
  ELSE
    RETURN false;
  END IF;

  IF v_abertura IS NULL OR v_fechamento IS NULL THEN
    RETURN false;
  END IF;

  RETURN (v_hora_sp >= v_abertura AND v_hora_sp <= v_fechamento);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.loja_esta_aberta(timestamptz) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.loja_esta_aberta(timestamptz) TO authenticated;
