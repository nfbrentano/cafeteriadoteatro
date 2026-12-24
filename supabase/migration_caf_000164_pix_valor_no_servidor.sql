-- ==============================================================================
-- Migration CAF-000164: o valor da cobrança Pix é decidido pelo servidor
-- Redefine criar_cobranca_pix e processar_webhook_pix a partir da CAF-000130.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.criar_cobranca_pix(p_pedido_id bigint DEFAULT NULL::bigint, p_mesa_codigo text DEFAULT NULL::text, p_valor numeric DEFAULT NULL::numeric, p_canal text DEFAULT 'totem'::text, p_txid text DEFAULT NULL::text, p_brcode text DEFAULT NULL::text, p_provedor text DEFAULT 'sandbox'::text, p_expiracao_min integer DEFAULT NULL::integer, p_parte_nome text DEFAULT NULL::text, p_fechamento_payload jsonb DEFAULT NULL::jsonb, p_psp_transacao_id text DEFAULT NULL::text, p_qr_code_base64 text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_canal TEXT;
  v_provedor TEXT;
  v_valor NUMERIC(10,2);
  v_expiracao_min INT;
  v_expira_em TIMESTAMPTZ;
  v_txid TEXT;
  v_brcode TEXT;
  v_cobranca_id UUID;
  v_equipe BOOLEAN;
  v_pedido RECORD;
  v_mesa_codigo TEXT := p_mesa_codigo;
  v_parte_nome TEXT := p_parte_nome;
BEGIN
  v_canal := LOWER(TRIM(COALESCE(p_canal, 'totem')));
  IF v_canal NOT IN ('totem', 'online', 'pdv', 'cliente_qr') THEN
    v_canal := 'totem';
  END IF;

  v_provedor := LOWER(TRIM(COALESCE(p_provedor, 'sandbox')));
  IF v_provedor NOT IN ('mercadopago', 'asaas', 'sandbox', 'estatico') THEN
    v_provedor := 'sandbox';
  END IF;

  -- CAF-000164: só a equipe escolhe canal pdv, mesa avulsa e dados de fechamento
  v_equipe := auth.uid() IS NOT NULL
    AND (COALESCE(public.get_user_role(), '') IN ('admin', 'barista')
         OR COALESCE(public.tem_permissao('pdv.vender'), false));

  IF NOT v_equipe THEN
    IF p_pedido_id IS NULL OR v_canal = 'pdv' OR p_fechamento_payload IS NOT NULL THEN
      RAISE EXCEPTION 'Cobrança Pix restrita à equipe.';
    END IF;
    v_parte_nome := NULL;
  END IF;

  -- Expirar pendentes vencidas antes de gerar nova cobrança
  UPDATE public.pix_cobrancas
  SET status = 'expirada',
      updated_at = now()
  WHERE status = 'pendente'
    AND expira_em <= now();

  -- Resolver valor (CAF-000164: cobrança de pedido usa sempre o total gravado no servidor)
  v_valor := ROUND(COALESCE(p_valor, 0), 2);
  IF p_pedido_id IS NOT NULL THEN
    SELECT total, status, status_pagamento, mesa_codigo
    INTO v_pedido
    FROM public.pedidos
    WHERE id = p_pedido_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pedido não encontrado.';
    END IF;
    IF v_pedido.status = 'cancelado' OR v_pedido.status_pagamento = 'pago' THEN
      RAISE EXCEPTION 'Este pedido não pode ser cobrado (cancelado ou já pago).';
    END IF;
    IF v_valor > 0 AND ABS(v_valor - ROUND(v_pedido.total, 2)) > 0.009 THEN
      RAISE EXCEPTION 'Valor da cobrança diverge do total do pedido.';
    END IF;

    v_valor := ROUND(v_pedido.total, 2);
    IF NOT v_equipe THEN
      v_mesa_codigo := v_pedido.mesa_codigo;
    END IF;
  END IF;

  IF v_valor IS NULL OR v_valor <= 0 THEN
    RAISE EXCEPTION 'Valor da cobrança Pix deve ser maior que zero.';
  END IF;

  -- Cancelar cobranças anteriores ainda pendentes para o mesmo pedido ou mesa/parte (CA09)
  IF p_pedido_id IS NOT NULL THEN
    UPDATE public.pix_cobrancas
    SET status = 'cancelada',
        motivo_conferencia = COALESCE(motivo_conferencia, 'Substituída por nova cobrança Pix'),
        updated_at = now()
    WHERE pedido_id = p_pedido_id
      AND status = 'pendente';
  ELSIF v_mesa_codigo IS NOT NULL AND v_canal = 'pdv' THEN
    UPDATE public.pix_cobrancas
    SET status = 'cancelada',
        motivo_conferencia = COALESCE(motivo_conferencia, 'Substituída por nova cobrança Pix na mesa'),
        updated_at = now()
    WHERE mesa_codigo = v_mesa_codigo
      AND canal = 'pdv'
      AND COALESCE(parte_nome, '') = COALESCE(v_parte_nome, '')
      AND status = 'pendente';
  END IF;

  -- Resolver validade configurada por canal
  IF p_expiracao_min IS NOT NULL AND p_expiracao_min > 0 THEN
    v_expiracao_min := p_expiracao_min;
  ELSIF v_canal = 'online' THEN
    SELECT COALESCE(NULLIF(regexp_replace(valor::text, '[^0-9]', '', 'g'), '')::int, 30)
    INTO v_expiracao_min
    FROM public.configuracoes_sistema
    WHERE chave = 'pix_expiracao_online_min';
    v_expiracao_min := COALESCE(v_expiracao_min, 30);
  ELSIF v_canal = 'pdv' THEN
    SELECT COALESCE(NULLIF(regexp_replace(valor::text, '[^0-9]', '', 'g'), '')::int, 10)
    INTO v_expiracao_min
    FROM public.configuracoes_sistema
    WHERE chave = 'pix_expiracao_pdv_min';
    v_expiracao_min := COALESCE(v_expiracao_min, 10);
  ELSE
    SELECT COALESCE(NULLIF(regexp_replace(valor::text, '[^0-9]', '', 'g'), '')::int, 10)
    INTO v_expiracao_min
    FROM public.configuracoes_sistema
    WHERE chave = 'pix_expiracao_totem_min';
    v_expiracao_min := COALESCE(v_expiracao_min, 10);
  END IF;

  v_expiracao_min := GREATEST(1, LEAST(1440, v_expiracao_min));
  v_expira_em := now() + (v_expiracao_min || ' minutes')::interval;

  v_txid := regexp_replace(UPPER(TRIM(COALESCE(p_txid, ''))), '[^A-Z0-9]', '', 'g');
  IF v_txid = '' THEN
    v_txid := 'PIX' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 20));
  END IF;
  v_txid := LEFT(v_txid, 25);

  v_brcode := COALESCE(NULLIF(TRIM(p_brcode), ''), 'PIX:' || v_txid);

  INSERT INTO public.pix_cobrancas (
    pedido_id,
    mesa_codigo,
    parte_nome,
    canal,
    provedor,
    txid,
    psp_transacao_id,
    valor,
    brcode,
    qr_code_base64,
    status,
    expira_em,
    fechamento_payload
  ) VALUES (
    p_pedido_id,
    v_mesa_codigo,
    v_parte_nome,
    v_canal,
    v_provedor,
    v_txid,
    NULLIF(TRIM(COALESCE(p_psp_transacao_id, '')), ''),
    v_valor,
    v_brcode,
    p_qr_code_base64,
    'pendente',
    v_expira_em,
    p_fechamento_payload
  ) RETURNING id INTO v_cobranca_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'cobranca_id', v_cobranca_id,
    'pedido_id', p_pedido_id,
    'mesa_codigo', v_mesa_codigo,
    'canal', v_canal,
    'provedor', v_provedor,
    'txid', v_txid,
    'valor', v_valor,
    'status', 'pendente',
    'expira_em', v_expira_em,
    'expiracao_min', v_expiracao_min,
    'brcode', v_brcode,
    'qr_code_base64', p_qr_code_base64
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.processar_webhook_pix(p_txid text, p_psp_transacao_id text DEFAULT NULL::text, p_valor_pago numeric DEFAULT NULL::numeric, p_taxa_psp numeric DEFAULT NULL::numeric, p_provedor text DEFAULT 'mercadopago'::text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_txid TEXT := UPPER(TRIM(COALESCE(p_txid, '')));
  v_psp_id TEXT := NULLIF(TRIM(COALESCE(p_psp_transacao_id, '')), '');
  v_cobranca RECORD;
  v_existing_tx RECORD;
  v_taxa_pct NUMERIC(5,2) := 0;
  v_taxa_fixa NUMERIC(10,2) := 0;
  v_taxa_valor NUMERIC(10,2) := 0;
  v_valor_liquido NUMERIC(10,2) := 0;
  v_pago_em TIMESTAMPTZ := now();
  v_fechamento_res JSONB := NULL;
  v_fechamento_id UUID := NULL;
  v_pagamentos_fech JSONB := NULL;
  v_qtd_pedidos_abertos INT := 0;
  v_valor_pago_num NUMERIC(10,2);
  v_total_pedido NUMERIC(10,2);
BEGIN
  IF auth.uid() IS NOT NULL
     AND public.get_user_role() NOT IN ('admin', 'barista')
     AND NOT public.tem_permissao('pdv.vender') THEN
    RAISE EXCEPTION 'Acesso negado ao processamento de webhook Pix.';
  END IF;

  -- Idempotência pelo psp_transacao_id se já tiver quitado alguma cobrança (CA04)
  IF v_psp_id IS NOT NULL THEN
    SELECT id, pedido_id, fechamento_id, status, txid
    INTO v_existing_tx
    FROM public.pix_cobrancas
    WHERE psp_transacao_id = v_psp_id
      AND status = 'pago'
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'sucesso', true,
        'idempotente', true,
        'status', 'pago',
        'cobranca_id', v_existing_tx.id,
        'pedido_id', v_existing_tx.pedido_id,
        'fechamento_id', v_existing_tx.fechamento_id,
        'txid', v_existing_tx.txid
      );
    END IF;
  END IF;

  SELECT * INTO v_cobranca
  FROM public.pix_cobrancas
  WHERE txid = v_txid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'status', 'nao_encontrada',
      'motivo', 'COBRANCA_NAO_ENCONTRADA',
      'txid', v_txid
    );
  END IF;

  -- Idempotência pela própria cobrança já paga (CA04)
  IF v_cobranca.status = 'pago' THEN
    RETURN jsonb_build_object(
      'sucesso', true,
      'idempotente', true,
      'status', 'pago',
      'cobranca_id', v_cobranca.id,
      'pedido_id', v_cobranca.pedido_id,
      'fechamento_id', v_cobranca.fechamento_id,
      'txid', v_cobranca.txid
    );
  END IF;

  v_valor_pago_num := ROUND(COALESCE(p_valor_pago, 0), 2);

  -- Cobrança expirada ou cancelada não pode quitar o pedido (CA09 / RF07)
  IF v_cobranca.status IN ('expirada', 'cancelada') OR v_cobranca.expira_em <= now() THEN
    UPDATE public.pix_cobrancas
    SET status = 'divergente',
        valor_pago = v_valor_pago_num,
        psp_transacao_id = COALESCE(NULLIF(v_psp_id, ''), psp_transacao_id),
        motivo_conferencia = 'Pagamento recebido após expiração ou substituição da cobrança.',
        webhook_payload = COALESCE(p_payload, '{}'::jsonb),
        updated_at = now()
    WHERE id = v_cobranca.id;

    RETURN jsonb_build_object(
      'sucesso', false,
      'status', 'divergente',
      'motivo', 'COBRANCA_EXPIRADA',
      'cobranca_id', v_cobranca.id,
      'pedido_id', v_cobranca.pedido_id
    );
  END IF;

  -- Divergência de valor não quita o pedido e marca para conferência no Admin (CA05 / RF07)
  IF ABS(v_valor_pago_num - v_cobranca.valor) > 0.009 THEN
    UPDATE public.pix_cobrancas
    SET status = 'divergente',
        valor_pago = v_valor_pago_num,
        psp_transacao_id = COALESCE(NULLIF(v_psp_id, ''), psp_transacao_id),
        motivo_conferencia = format('Valor pago (R$ %s) diverge do cobrado (R$ %s).', v_valor_pago_num, v_cobranca.valor),
        webhook_payload = COALESCE(p_payload, '{}'::jsonb),
        updated_at = now()
    WHERE id = v_cobranca.id;

    RETURN jsonb_build_object(
      'sucesso', false,
      'status', 'divergente',
      'motivo', 'VALOR_DIVERGENTE',
      'cobranca_id', v_cobranca.id,
      'pedido_id', v_cobranca.pedido_id,
      'valor_esperado', v_cobranca.valor,
      'valor_pago', v_valor_pago_num
    );
  END IF;

  -- CAF-000164: o pagamento precisa cobrir o total atual do pedido
  IF v_cobranca.pedido_id IS NOT NULL THEN
    SELECT total INTO v_total_pedido
    FROM public.pedidos
    WHERE id = v_cobranca.pedido_id
    FOR UPDATE;

    IF v_valor_pago_num < COALESCE(v_total_pedido, 0) - 0.009 THEN
      UPDATE public.pix_cobrancas
      SET status = 'divergente',
          valor_pago = v_valor_pago_num,
          psp_transacao_id = COALESCE(NULLIF(v_psp_id, ''), psp_transacao_id),
          motivo_conferencia = format('Valor pago (R$ %s) menor que o total do pedido (R$ %s).', v_valor_pago_num, v_total_pedido),
          webhook_payload = COALESCE(p_payload, '{}'::jsonb),
          updated_at = now()
      WHERE id = v_cobranca.id;

      RETURN jsonb_build_object(
        'sucesso', false,
        'status', 'divergente',
        'motivo', 'VALOR_MENOR_QUE_PEDIDO',
        'cobranca_id', v_cobranca.id,
        'pedido_id', v_cobranca.pedido_id,
        'valor_esperado', v_total_pedido,
        'valor_pago', v_valor_pago_num
      );
    END IF;
  END IF;

  -- Calcula taxa PSP real ou herda taxa configurada em formas_pagamento_taxas (CA10)
  IF p_taxa_psp IS NOT NULL AND p_taxa_psp >= 0 THEN
    v_taxa_valor := LEAST(v_valor_pago_num, ROUND(p_taxa_psp, 2));
    IF v_valor_pago_num > 0 THEN
      v_taxa_pct := ROUND((v_taxa_valor / v_valor_pago_num) * 100.0, 2);
    END IF;
    v_taxa_fixa := 0;
  ELSE
    SELECT COALESCE(taxa_percentual, 0), COALESCE(taxa_fixa, 0)
    INTO v_taxa_pct, v_taxa_fixa
    FROM public.formas_pagamento_taxas
    WHERE forma = 'pix';

    v_taxa_valor := LEAST(v_valor_pago_num, ROUND((v_valor_pago_num * (COALESCE(v_taxa_pct, 0) / 100.0)) + COALESCE(v_taxa_fixa, 0), 2));
  END IF;

  v_valor_liquido := GREATEST(0, ROUND(v_valor_pago_num - v_taxa_valor, 2));

  UPDATE public.pix_cobrancas
  SET status = 'pago',
      valor_pago = v_valor_pago_num,
      taxa_psp_percentual = COALESCE(v_taxa_pct, 0),
      taxa_psp_fixa = COALESCE(v_taxa_fixa, 0),
      taxa_psp_valor = v_taxa_valor,
      valor_liquido = v_valor_liquido,
      psp_transacao_id = COALESCE(NULLIF(v_psp_id, ''), psp_transacao_id),
      provedor = COALESCE(NULLIF(LOWER(TRIM(p_provedor)), ''), provedor),
      pago_em = v_pago_em,
      webhook_payload = COALESCE(p_payload, '{}'::jsonb),
      updated_at = now()
  WHERE id = v_cobranca.id;

  -- Caso 1: Pedido direto (Totem / Online / QR Cliente)
  IF v_cobranca.pedido_id IS NOT NULL THEN
    UPDATE public.pedidos
    SET status = CASE
          WHEN status IN ('aguardando_pagamento', 'aguardando_aprovacao') THEN 'pendente'
          ELSE status
        END,
        status_pagamento = 'pago',
        forma_pagamento = 'pix',
        pago_em = COALESCE(pago_em, v_pago_em),
        taxa_pagamento_percentual = COALESCE(v_taxa_pct, 0),
        taxa_pagamento_fixa = COALESCE(v_taxa_fixa, 0),
        taxa_pagamento_valor = v_taxa_valor,
        valor_liquido = v_valor_liquido,
        updated_at = now()
    WHERE id = v_cobranca.pedido_id
      AND status <> 'cancelado';
  END IF;

  -- Caso 2: Fechamento de conta de mesa no PDV (CA08)
  IF v_cobranca.canal = 'pdv'
     AND v_cobranca.mesa_codigo IS NOT NULL
     AND COALESCE((v_cobranca.fechamento_payload->>'auto_fechar')::boolean, true) THEN
    SELECT COUNT(*)::int INTO v_qtd_pedidos_abertos
    FROM public.pedidos
    WHERE mesa_codigo = v_cobranca.mesa_codigo
      AND status <> 'cancelado'
      AND (status_pagamento IS NULL OR status_pagamento <> 'pago');

    IF v_qtd_pedidos_abertos > 0 THEN
      IF jsonb_typeof(v_cobranca.fechamento_payload->'pagamentos') = 'array'
         AND jsonb_array_length(v_cobranca.fechamento_payload->'pagamentos') > 0 THEN
        v_pagamentos_fech := v_cobranca.fechamento_payload->'pagamentos';
      ELSE
        v_pagamentos_fech := jsonb_build_array(
          jsonb_build_object('forma', 'pix', 'valor', v_cobranca.valor)
        );
      END IF;

      v_fechamento_res := public.fechar_conta_mesa(
        p_mesa_codigo := v_cobranca.mesa_codigo,
        p_pagamentos := v_pagamentos_fech,
        p_taxa_servico := COALESCE((v_cobranca.fechamento_payload->>'taxa_servico')::numeric, 0),
        p_desconto_manual := COALESCE((v_cobranca.fechamento_payload->>'desconto_manual')::numeric, 0),
        p_desconto_motivo := NULLIF(v_cobranca.fechamento_payload->>'desconto_motivo', ''),
        p_idempotency_key := COALESCE(NULLIF(v_cobranca.fechamento_payload->>'idempotency_key', ''), 'PIX-' || v_cobranca.txid),
        p_cupom_codigo := NULLIF(v_cobranca.fechamento_payload->>'cupom_codigo', ''),
        p_campanha_id := NULLIF(v_cobranca.fechamento_payload->>'campanha_id', '')::bigint
      );

      v_fechamento_id := NULLIF(v_fechamento_res->>'fechamento_id', '')::uuid;

      IF v_fechamento_id IS NOT NULL THEN
        IF v_taxa_valor > 0 THEN
          UPDATE public.fechamento_pagamentos
          SET taxa_percentual = COALESCE(v_taxa_pct, 0),
              taxa_fixa = COALESCE(v_taxa_fixa, 0),
              taxa_valor = v_taxa_valor,
              valor_liquido = GREATEST(0, ROUND(valor - v_taxa_valor, 2))
          WHERE fechamento_id = v_fechamento_id
            AND forma = 'pix';
        END IF;

        UPDATE public.pix_cobrancas
        SET fechamento_id = v_fechamento_id,
            updated_at = now()
        WHERE id = v_cobranca.id;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'sucesso', true,
    'idempotente', false,
    'status', 'pago',
    'cobranca_id', v_cobranca.id,
    'pedido_id', v_cobranca.pedido_id,
    'fechamento_id', v_fechamento_id,
    'txid', v_cobranca.txid,
    'valor', v_valor_pago_num,
    'taxa_psp', v_taxa_valor,
    'valor_liquido', v_valor_liquido
  );
END;
$function$;

COMMIT;
