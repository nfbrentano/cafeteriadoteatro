-- =========================================================
-- MIGRATION: CAF-000149 - Fidelidade com níveis sobre o cashback
-- Implementa: CAF-000149
-- Nasce DESLIGADA (fidelidade_niveis_ativo = false): o cashback único continua valendo.
-- =========================================================

INSERT INTO public.cargo_permissoes (cargo_id, permissao)
SELECT id, 'admin.fidelidade' FROM public.cargos WHERE nome IN ('Admin', 'Gerente')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.fidelidade_niveis (
  id BIGSERIAL PRIMARY KEY,
  nome TEXT NOT NULL CHECK (length(btrim(nome)) BETWEEN 1 AND 40),
  ordem INT NOT NULL UNIQUE CHECK (ordem BETWEEN 1 AND 6),
  gasto_minimo NUMERIC(10,2) NOT NULL CHECK (gasto_minimo >= 0),
  percentual NUMERIC(5,2) NOT NULL CHECK (percentual >= 0 AND percentual <= 50)
);

CREATE TABLE IF NOT EXISTS public.fidelidade_clientes (
  cliente_id UUID PRIMARY KEY REFERENCES public.clientes(id) ON DELETE CASCADE,
  ordem INT NOT NULL,
  revisado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fidelidade_beneficios (
  id BIGSERIAL PRIMARY KEY,
  cliente_id UUID NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  ano INT NOT NULL,
  pedido_id BIGINT NOT NULL REFERENCES public.pedidos(id) ON DELETE CASCADE,
  valor NUMERIC(10,2) NOT NULL,
  aplicado_por UUID,
  aplicado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cliente_id, ano)
);

CREATE TABLE IF NOT EXISTS public.fidelidade_auditoria (
  id BIGSERIAL PRIMARY KEY,
  usuario_id UUID,
  detalhe JSONB NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.fidelidade_niveis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fidelidade_clientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fidelidade_beneficios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fidelidade_auditoria ENABLE ROW LEVEL SECURITY;
-- Escrita só pelas funções abaixo
REVOKE ALL ON public.fidelidade_niveis, public.fidelidade_clientes, public.fidelidade_beneficios, public.fidelidade_auditoria FROM anon, authenticated, PUBLIC;
GRANT SELECT ON public.fidelidade_niveis, public.fidelidade_auditoria TO authenticated;
DROP POLICY IF EXISTS fidelidade_niveis_select ON public.fidelidade_niveis;
CREATE POLICY fidelidade_niveis_select ON public.fidelidade_niveis FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS fidelidade_auditoria_select ON public.fidelidade_auditoria;
CREATE POLICY fidelidade_auditoria_select ON public.fidelidade_auditoria FOR SELECT TO authenticated
  USING (public.tem_permissao('admin.fidelidade'));

ALTER TABLE public.cliente_conta_movimentos ADD COLUMN IF NOT EXISTS nivel_fidelidade TEXT;
CREATE INDEX IF NOT EXISTS idx_pedidos_cliente_created ON public.pedidos (cliente_id, created_at);

INSERT INTO public.configuracoes_sistema (chave, valor) VALUES
  ('fidelidade_niveis_ativo', 'false'::jsonb),
  ('fidelidade_janela_dias', '180'::jsonb),
  ('fidelidade_temporada_inicio', '""'::jsonb),
  ('fidelidade_temporada_fim', '""'::jsonb),
  ('fidelidade_aniversario_valor_max', '15'::jsonb)
ON CONFLICT (chave) DO NOTHING;

-- RF02/RF03: gasto pago na janela. Conta do cliente (inclui cashback usado) e vale-presente não contam.
CREATE OR REPLACE FUNCTION public.fn_gasto_fidelidade(p_cliente_id UUID, p_excluir_pedido BIGINT DEFAULT NULL)
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH janela AS (
    SELECT NULLIF((SELECT valor #>> '{}' FROM public.configuracoes_sistema WHERE chave = 'fidelidade_temporada_inicio'), '')::date AS ini,
           NULLIF((SELECT valor #>> '{}' FROM public.configuracoes_sistema WHERE chave = 'fidelidade_temporada_fim'), '')::date AS fim,
           COALESCE((SELECT (valor #>> '{}')::int FROM public.configuracoes_sistema WHERE chave = 'fidelidade_janela_dias'), 180) AS dias
  )
  SELECT COALESCE(SUM(p.total), 0)
  FROM public.pedidos p, janela j
  WHERE p.cliente_id = p_cliente_id
    AND p.status <> 'cancelado'
    AND p.status_pagamento = 'pago'
    AND COALESCE(p.forma_pagamento, '') NOT IN ('conta_cliente', 'vale_presente')
    AND p.id IS DISTINCT FROM p_excluir_pedido
    AND CASE WHEN j.ini IS NOT NULL AND j.fim IS NOT NULL
             THEN (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN j.ini AND j.fim
             ELSE p.created_at >= now() - make_interval(days => j.dias) END;
$$;

-- RF05: sobe na hora; só desce na primeira avaliação de um mês novo
CREATE OR REPLACE FUNCTION public.fn_nivel_cliente(p_cliente_id UUID, p_excluir_pedido BIGINT DEFAULT NULL)
RETURNS public.fidelidade_niveis LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_nivel public.fidelidade_niveis;
  v_atual public.fidelidade_clientes;
  v_gasto NUMERIC;
  v_calculado INT;
  v_ordem INT;
  v_nova_revisao BOOLEAN;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.id = p_cliente_id
                 AND c.ativo AND NOT c.anonimizado AND c.aceita_contato) THEN
    RETURN NULL;
  END IF;
  v_gasto := public.fn_gasto_fidelidade(p_cliente_id, p_excluir_pedido);
  SELECT ordem INTO v_calculado FROM public.fidelidade_niveis WHERE gasto_minimo <= v_gasto ORDER BY ordem DESC LIMIT 1;
  IF v_calculado IS NULL THEN RETURN NULL; END IF;

  SELECT * INTO v_atual FROM public.fidelidade_clientes WHERE cliente_id = p_cliente_id FOR UPDATE;
  v_nova_revisao := v_atual.cliente_id IS NULL
    OR date_trunc('month', v_atual.revisado_em AT TIME ZONE 'America/Sao_Paulo')
       < date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo');
  v_ordem := CASE WHEN v_nova_revisao THEN v_calculado ELSE GREATEST(v_calculado, v_atual.ordem) END;

  INSERT INTO public.fidelidade_clientes (cliente_id, ordem, revisado_em) VALUES (p_cliente_id, v_ordem, now())
  ON CONFLICT (cliente_id) DO UPDATE SET ordem = EXCLUDED.ordem,
    revisado_em = CASE WHEN v_nova_revisao THEN now() ELSE public.fidelidade_clientes.revisado_em END;

  SELECT * INTO v_nivel FROM public.fidelidade_niveis WHERE ordem <= v_ordem ORDER BY ordem DESC LIMIT 1;
  RETURN v_nivel;
END;
$$;

-- RF01/RNF03: troca o conjunto de níveis de uma vez, validando e auditando
CREATE OR REPLACE FUNCTION public.salvar_fidelidade_niveis(p_niveis JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_item JSONB;
  v_ordem INT := 0;
  v_anterior NUMERIC := -1;
BEGIN
  IF NOT public.tem_permissao('admin.fidelidade') THEN
    RAISE EXCEPTION 'Sem permissão para configurar a fidelidade.';
  END IF;
  IF jsonb_typeof(p_niveis) IS DISTINCT FROM 'array' OR jsonb_array_length(p_niveis) NOT BETWEEN 2 AND 6 THEN
    RAISE EXCEPTION 'Cadastre de 2 a 6 níveis.';
  END IF;
  IF (p_niveis->0->>'gasto_minimo')::numeric IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'O primeiro nível precisa ter gasto mínimo 0.';
  END IF;

  DELETE FROM public.fidelidade_niveis WHERE true;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_niveis)
  LOOP
    v_ordem := v_ordem + 1;
    IF (v_item->>'gasto_minimo')::numeric <= v_anterior THEN
      RAISE EXCEPTION 'As faixas de gasto precisam ser crescentes (nível %).', v_ordem;
    END IF;
    v_anterior := (v_item->>'gasto_minimo')::numeric;
    INSERT INTO public.fidelidade_niveis (nome, ordem, gasto_minimo, percentual)
    VALUES (btrim(v_item->>'nome'), v_ordem, v_anterior, (v_item->>'percentual')::numeric);
  END LOOP;
  INSERT INTO public.fidelidade_auditoria (usuario_id, detalhe) VALUES (auth.uid(), jsonb_build_object('niveis', p_niveis));
END;
$$;

CREATE OR REPLACE FUNCTION public.salvar_fidelidade_config(p_config JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_chave TEXT;
BEGIN
  IF NOT public.tem_permissao('admin.fidelidade') THEN
    RAISE EXCEPTION 'Sem permissão para configurar a fidelidade.';
  END IF;
  IF COALESCE(p_config->>'fidelidade_niveis_ativo', 'false') = 'true'
     AND (SELECT COUNT(*) FROM public.fidelidade_niveis) < 2 THEN
    RAISE EXCEPTION 'Cadastre os níveis antes de ligar o programa.';
  END IF;
  FOR v_chave IN SELECT jsonb_object_keys(p_config)
  LOOP
    IF v_chave NOT IN ('fidelidade_niveis_ativo', 'fidelidade_janela_dias', 'fidelidade_temporada_inicio',
                       'fidelidade_temporada_fim', 'fidelidade_aniversario_valor_max') THEN
      RAISE EXCEPTION 'Configuração desconhecida: %', v_chave;
    END IF;
    INSERT INTO public.configuracoes_sistema (chave, valor, updated_at) VALUES (v_chave, p_config->v_chave, now())
    ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, updated_at = now();
  END LOOP;
  INSERT INTO public.fidelidade_auditoria (usuario_id, detalhe) VALUES (auth.uid(), jsonb_build_object('config', p_config));
END;
$$;

-- RF07: ficha para o PDV e o comprovante
CREATE OR REPLACE FUNCTION public.consultar_fidelidade_cliente(p_cliente_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_nivel public.fidelidade_niveis;
  v_prox public.fidelidade_niveis;
  v_gasto NUMERIC;
  v_nasc DATE;
  v_hoje DATE := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF NOT public.tem_permissao('pdv.vender') THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF COALESCE((SELECT valor #>> '{}' FROM public.configuracoes_sistema WHERE chave = 'fidelidade_niveis_ativo'), 'false') <> 'true' THEN
    RETURN jsonb_build_object('ativo', false);
  END IF;
  v_nivel := public.fn_nivel_cliente(p_cliente_id);
  IF v_nivel.id IS NULL THEN
    RETURN jsonb_build_object('ativo', true, 'participa', false);
  END IF;
  v_gasto := public.fn_gasto_fidelidade(p_cliente_id);
  SELECT * INTO v_prox FROM public.fidelidade_niveis WHERE ordem > v_nivel.ordem ORDER BY ordem LIMIT 1;
  SELECT data_nascimento INTO v_nasc FROM public.clientes WHERE id = p_cliente_id;
  RETURN jsonb_build_object(
    'ativo', true, 'participa', true,
    'nivel', v_nivel.nome, 'percentual', v_nivel.percentual, 'gasto', v_gasto,
    'proximo', v_prox.nome,
    'falta', CASE WHEN v_prox.id IS NULL THEN NULL ELSE GREATEST(0, v_prox.gasto_minimo - v_gasto) END,
    'aniversario_disponivel', v_nasc IS NOT NULL
      AND EXTRACT(MONTH FROM v_nasc) = EXTRACT(MONTH FROM v_hoje)
      AND NOT EXISTS (SELECT 1 FROM public.fidelidade_beneficios b
                      WHERE b.cliente_id = p_cliente_id AND b.ano = EXTRACT(YEAR FROM v_hoje)::int));
END;
$$;

-- RF06: uma bebida (estação bar) até o teto, 100% de desconto, uma vez por ano
CREATE OR REPLACE FUNCTION public.aplicar_beneficio_aniversario(p_pedido_id BIGINT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pedido RECORD;
  v_item RECORD;
  v_info JSONB;
  v_max NUMERIC := COALESCE((SELECT (valor #>> '{}')::numeric FROM public.configuracoes_sistema WHERE chave = 'fidelidade_aniversario_valor_max'), 15);
BEGIN
  IF NOT public.tem_permissao('pdv.vender') THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  SELECT * INTO v_pedido FROM public.pedidos WHERE id = p_pedido_id FOR UPDATE;
  IF NOT FOUND OR v_pedido.status = 'cancelado' OR v_pedido.status_pagamento = 'pago' THEN
    RAISE EXCEPTION 'O benefício só vale em pedido aberto.';
  END IF;
  IF v_pedido.cliente_id IS NULL THEN
    RAISE EXCEPTION 'Vincule o cliente ao pedido para aplicar o benefício.';
  END IF;
  v_info := public.consultar_fidelidade_cliente(v_pedido.cliente_id);
  IF NOT COALESCE((v_info->>'aniversario_disponivel')::boolean, false) THEN
    RAISE EXCEPTION 'Benefício de aniversário indisponível para este cliente.';
  END IF;
  SELECT pi.* INTO v_item FROM public.pedido_itens pi
  WHERE pi.pedido_id = p_pedido_id AND pi.cancelado_em IS NULL AND pi.estacao = 'bar'
    AND pi.preco_unitario <= v_max AND COALESCE(pi.desconto, 0) = 0
  ORDER BY pi.preco_unitario DESC, pi.id LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Nenhuma bebida de até R$ % no pedido.', replace(to_char(v_max, 'FM999990.00'), '.', ',');
  END IF;

  INSERT INTO public.fidelidade_beneficios (cliente_id, ano, pedido_id, valor, aplicado_por)
  VALUES (v_pedido.cliente_id, EXTRACT(YEAR FROM now() AT TIME ZONE 'America/Sao_Paulo')::int, p_pedido_id, v_item.preco_unitario, auth.uid());
  UPDATE public.pedido_itens SET desconto = v_item.preco_unitario WHERE id = v_item.id;
  UPDATE public.pedidos SET total = GREATEST(0, total - v_item.preco_unitario) WHERE id = p_pedido_id;
  RETURN jsonb_build_object('item', v_item.nome_produto, 'valor', v_item.preco_unitario);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_liberar_beneficio_cancelado()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'cancelado' AND OLD.status <> 'cancelado' THEN
    DELETE FROM public.fidelidade_beneficios WHERE pedido_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_liberar_beneficio_cancelado ON public.pedidos;
CREATE TRIGGER trg_liberar_beneficio_cancelado AFTER UPDATE OF status ON public.pedidos
  FOR EACH ROW EXECUTE FUNCTION public.fn_liberar_beneficio_cancelado();

-- RF08: painel do mês
CREATE OR REPLACE FUNCTION public.painel_fidelidade(p_mes DATE DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ini TIMESTAMPTZ := date_trunc('month', COALESCE(p_mes, (now() AT TIME ZONE 'America/Sao_Paulo')::date)::timestamp) AT TIME ZONE 'America/Sao_Paulo';
  v_fim TIMESTAMPTZ := (date_trunc('month', COALESCE(p_mes, (now() AT TIME ZONE 'America/Sao_Paulo')::date)::timestamp) + interval '1 month') AT TIME ZONE 'America/Sao_Paulo';
  v_cashback NUMERIC;
  v_beneficios NUMERIC;
  v_faturamento NUMERIC;
BEGIN
  IF NOT public.tem_permissao('admin.fidelidade') THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  SELECT COALESCE(SUM(valor), 0) INTO v_cashback FROM public.cliente_conta_movimentos
  WHERE forma_pagamento = 'cashback' AND created_at >= v_ini AND created_at < v_fim;
  SELECT COALESCE(SUM(valor), 0) INTO v_beneficios FROM public.fidelidade_beneficios
  WHERE aplicado_em >= v_ini AND aplicado_em < v_fim;
  SELECT COALESCE(SUM(total), 0) INTO v_faturamento FROM public.pedidos
  WHERE status <> 'cancelado' AND status_pagamento = 'pago' AND created_at >= v_ini AND created_at < v_fim;
  RETURN jsonb_build_object(
    'clientes_por_nivel', COALESCE((SELECT jsonb_agg(jsonb_build_object('nivel', n.nome,
        'clientes', (SELECT COUNT(*) FROM public.fidelidade_clientes f WHERE f.ordem = n.ordem),
        'cashback', (SELECT COALESCE(SUM(m.valor), 0) FROM public.cliente_conta_movimentos m
                     WHERE m.nivel_fidelidade = n.nome AND m.forma_pagamento = 'cashback'
                       AND m.created_at >= v_ini AND m.created_at < v_fim)) ORDER BY n.ordem)
      FROM public.fidelidade_niveis n), '[]'::jsonb),
    'cashback', v_cashback, 'beneficios', v_beneficios, 'faturamento', v_faturamento,
    'custo_percentual', CASE WHEN v_faturamento > 0 THEN ROUND((v_cashback + v_beneficios) * 100 / v_faturamento, 2) ELSE 0 END);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_gasto_fidelidade(UUID, BIGINT), public.fn_nivel_cliente(UUID, BIGINT),
  public.fn_liberar_beneficio_cancelado() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.salvar_fidelidade_niveis(JSONB), public.salvar_fidelidade_config(JSONB),
  public.consultar_fidelidade_cliente(UUID), public.aplicar_beneficio_aniversario(BIGINT), public.painel_fidelidade(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.salvar_fidelidade_niveis(JSONB), public.salvar_fidelidade_config(JSONB),
  public.consultar_fidelidade_cliente(UUID), public.aplicar_beneficio_aniversario(BIGINT), public.painel_fidelidade(DATE) TO authenticated;

-- processar_cashback_pedido: definição vigente (CAF-000129) com o percentual por nível
CREATE OR REPLACE FUNCTION public.processar_cashback_pedido(p_pedido_id bigint, p_cliente_id uuid DEFAULT NULL::uuid, p_valor_elegivel numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status_pedido TEXT;
  v_status_pagamento TEXT;
  v_cliente_real UUID;
  v_valor_base NUMERIC(10,2) := 0;
  v_percentual NUMERIC(5,2);
  v_minimo NUMERIC(10,2);
  v_cashback NUMERIC(10,2);
  v_novo_saldo NUMERIC(10,2);
  v_ativo BOOLEAN;
  v_mov_id BIGINT;
  v_nivel public.fidelidade_niveis;
  v_niveis_ativo BOOLEAN;
BEGIN
  PERFORM public.exigir_cargo_ou_permissao('pdv.vender', 'barista', 'admin');

  IF p_pedido_id IS NULL THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'p_pedido_id é obrigatório.');
  END IF;

  -- 1. Verifica se cashback está ativo
  SELECT COALESCE((valor)::text::boolean, false)
  INTO v_ativo
  FROM public.configuracoes_sistema
  WHERE chave = 'cashback_ativo';

  IF NOT COALESCE(v_ativo, false) THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Cashback desativado no sistema.');
  END IF;

  -- 2. Verifica pedido existente e seus status
  SELECT status, status_pagamento, cliente_id
  INTO v_status_pedido, v_status_pagamento, v_cliente_real
  FROM public.pedidos
  WHERE id = p_pedido_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Pedido não encontrado.');
  END IF;

  IF v_status_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Pedido cancelado não pode receber cashback.');
  END IF;

  -- CA10 / RF06: Exige status_pagamento = 'pago'
  IF v_status_pagamento IS NULL OR v_status_pagamento != 'pago' THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Pedido ainda não pago.');
  END IF;

  IF v_cliente_real IS NULL THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Pedido sem cliente vinculado.');
  END IF;

  -- CA09 / RF06: O cliente é estritamente o do pedido. Se p_cliente_id foi fornecido e diverge, rejeita.
  IF p_cliente_id IS NOT NULL AND p_cliente_id <> v_cliente_real THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Cliente informado diverge do cliente do pedido.');
  END IF;

  p_cliente_id := v_cliente_real;

  -- 3. Cálculo da base a partir dos pagamentos registrados no banco
  -- 1º: Pagamentos em fechamento_pagamentos
  SELECT COALESCE(SUM(
    GREATEST(0, fp.valor - CASE WHEN fp.forma = 'dinheiro' THEN COALESCE(f.troco, 0) ELSE 0 END)
  ), 0.00)
  INTO v_valor_base
  FROM public.fechamento_pagamentos fp
  JOIN public.fechamentos f ON f.id = fp.fechamento_id
  JOIN public.fechamento_pedidos fped ON fped.fechamento_id = f.id
  WHERE fped.pedido_id = p_pedido_id
    AND LOWER(fp.forma) IN ('pix', 'dinheiro', 'cartao', 'cartao_credito', 'cartao_debito');

  -- 2º: Se não encontrou em fechamento_pagamentos (ex: pedido direto pago em balcão)
  IF v_valor_base <= 0 THEN
    SELECT COALESCE(
      CASE 
        WHEN LOWER(COALESCE(p.forma_pagamento, '')) IN ('pix', 'dinheiro', 'cartao', 'cartao_credito', 'cartao_debito')
        THEN p.total
        ELSE 0
      END,
      0.00
    )
    INTO v_valor_base
    FROM public.pedidos p
    WHERE p.id = p_pedido_id;
  END IF;

  -- RF06: Sem fallback por valor livre (p_valor_elegivel é ignorado)

  -- Obtém percentual e valor mínimo
  SELECT COALESCE((valor)::text::numeric, 5.0)
  INTO v_percentual
  FROM public.configuracoes_sistema
  WHERE chave = 'cashback_percentual';

  SELECT COALESCE((valor)::text::numeric, 10.0)
  INTO v_minimo
  FROM public.configuracoes_sistema
  WHERE chave = 'cashback_valor_minimo';

  -- CAF-000149: percentual do nível do cliente, sem contar o próprio pedido
  v_niveis_ativo := COALESCE((SELECT valor #>> '{}' FROM public.configuracoes_sistema WHERE chave = 'fidelidade_niveis_ativo'), 'false') = 'true';
  IF v_niveis_ativo THEN
    IF EXISTS (SELECT 1 FROM public.clientes WHERE id = p_cliente_id AND anonimizado) THEN
      RETURN jsonb_build_object('creditado', false, 'motivo', 'Cliente anonimizado não participa do programa.');
    END IF;
    v_nivel := public.fn_nivel_cliente(p_cliente_id, p_pedido_id);
    IF v_nivel.id IS NOT NULL THEN
      v_percentual := v_nivel.percentual;
    END IF;
  END IF;

  IF v_valor_base < v_minimo THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Valor abaixo do mínimo para cashback.');
  END IF;

  v_cashback := ROUND((v_valor_base * v_percentual) / 100.0, 2);

  IF v_cashback <= 0 THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Valor de cashback nulo.');
  END IF;

  -- 4. Inserção atômica com ON CONFLICT DO NOTHING (RF06 / CA11)
  INSERT INTO public.cliente_conta_movimentos (
    cliente_id,
    pedido_id,
    tipo,
    valor,
    motivo,
    forma_pagamento,
    nivel_fidelidade,
    created_at
  ) VALUES (
    p_cliente_id,
    p_pedido_id,
    'deposito',
    v_cashback,
    format('Cashback automático (%s%%) — Pedido #%s', v_percentual, p_pedido_id),
    'cashback',
    v_nivel.nome,
    now()
  )
  ON CONFLICT (pedido_id) WHERE tipo = 'deposito' AND forma_pagamento = 'cashback'
  DO NOTHING
  RETURNING id INTO v_mov_id;

  IF v_mov_id IS NULL THEN
    RETURN jsonb_build_object('creditado', false, 'motivo', 'Cashback já creditado para este pedido.');
  END IF;

  -- Atualiza saldo_conta em clientes
  UPDATE public.clientes
  SET saldo_conta = COALESCE(saldo_conta, 0) + v_cashback
  WHERE id = p_cliente_id;

  SELECT COALESCE(SUM(valor), 0.00)
  INTO v_novo_saldo
  FROM public.cliente_conta_movimentos
  WHERE cliente_id = p_cliente_id;

  RETURN jsonb_build_object(
    'creditado', true,
    'valor_cashback', v_cashback,
    'percentual', v_percentual,
    'nivel', v_nivel.nome,
    'novo_saldo', v_novo_saldo
  );
END;
$function$
;
