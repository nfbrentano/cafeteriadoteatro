-- ==============================================================================
-- Migration CAF-000138 (Baseline Legado): Consolidação idempotente dos objetos
-- pré-manifesto necessários para reconstruir o banco de produção do zero
-- (absorve migration_fase2.sql, migration_fase3_final.sql, contador_rotina.sql
--  e migration_business_hours_fix.sql).
--
-- 100% idempotente: pode ser re-executada sobre um banco já migrado sem erros
-- e sem alterar/rebaixar objetos criados por migrations posteriores.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Colunas base em public.pedidos e public.produtos
-- ------------------------------------------------------------------------------
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS pronto_em TIMESTAMPTZ;

ALTER TABLE public.produtos
  ADD COLUMN IF NOT EXISTS permite_adicionais BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tipo_montagem TEXT NOT NULL DEFAULT 'simples';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'produtos_tipo_montagem_check'
      AND conrelid = 'public.produtos'::regclass
  ) THEN
    ALTER TABLE public.produtos
      ADD CONSTRAINT produtos_tipo_montagem_check
      CHECK (tipo_montagem IN ('simples', 'padrao', 'meio_a_meio', 'combo'));
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 2. Tabela business_hours (absorve migration_business_hours_fix.sql sem erro de NOTIFY)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_hours (
  id SERIAL PRIMARY KEY,
  seg_qui_abre TEXT,
  seg_qui_fecha TEXT,
  sex_abre TEXT,
  sex_fecha TEXT,
  sab_dom_ativo BOOLEAN DEFAULT false,
  sab_dom_abre TEXT,
  sab_dom_fecha TEXT,
  aviso_especial TEXT,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE public.business_hours ADD COLUMN IF NOT EXISTS seg_qui_abre TEXT;
ALTER TABLE public.business_hours ADD COLUMN IF NOT EXISTS seg_qui_fecha TEXT;
ALTER TABLE public.business_hours ADD COLUMN IF NOT EXISTS sex_abre TEXT;
ALTER TABLE public.business_hours ADD COLUMN IF NOT EXISTS sex_fecha TEXT;
ALTER TABLE public.business_hours ADD COLUMN IF NOT EXISTS sab_dom_ativo BOOLEAN DEFAULT false;
ALTER TABLE public.business_hours ADD COLUMN IF NOT EXISTS sab_dom_abre TEXT;
ALTER TABLE public.business_hours ADD COLUMN IF NOT EXISTS sab_dom_fecha TEXT;
ALTER TABLE public.business_hours ADD COLUMN IF NOT EXISTS aviso_especial TEXT;
ALTER TABLE public.business_hours ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE public.business_hours ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'business_hours'
      AND policyname IN ('business_hours_select', 'business_hours_select_public')
  ) THEN
    CREATE POLICY "business_hours_select" ON public.business_hours FOR SELECT USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'business_hours'
      AND policyname IN ('business_hours_admin', 'business_hours_write_admin')
  ) THEN
    CREATE POLICY "business_hours_admin" ON public.business_hours
      FOR ALL
      USING (public.get_user_role() = 'admin')
      WITH CHECK (public.get_user_role() = 'admin');
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 3. Tabelas de Adicionais (absorve migration_fase2.sql)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.adicionais (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  preco NUMERIC(10,2) NOT NULL DEFAULT 0,
  ativo BOOLEAN NOT NULL DEFAULT true,
  ordem INT NOT NULL DEFAULT 0
);

ALTER TABLE public.adicionais ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'adicionais'
      AND policyname = 'adicionais_select'
  ) THEN
    CREATE POLICY "adicionais_select" ON public.adicionais FOR SELECT USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'adicionais'
      AND policyname = 'adicionais_all_admin'
  ) THEN
    CREATE POLICY "adicionais_all_admin" ON public.adicionais
      FOR ALL
      USING (public.get_user_role() = 'admin')
      WITH CHECK (public.get_user_role() = 'admin');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.adicional_vinculos (
  id BIGSERIAL PRIMARY KEY,
  adicional_id TEXT NOT NULL REFERENCES public.adicionais(id) ON DELETE CASCADE,
  categoria_id TEXT REFERENCES public.categorias(id) ON DELETE CASCADE,
  produto_id   TEXT REFERENCES public.produtos(id)   ON DELETE CASCADE,
  CHECK (num_nonnulls(categoria_id, produto_id) = 1)
);

ALTER TABLE public.adicional_vinculos ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'adicional_vinculos'
      AND policyname = 'adicional_vinculos_select'
  ) THEN
    CREATE POLICY "adicional_vinculos_select" ON public.adicional_vinculos FOR SELECT USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'adicional_vinculos'
      AND policyname = 'adicional_vinculos_all_admin'
  ) THEN
    CREATE POLICY "adicional_vinculos_all_admin" ON public.adicional_vinculos
      FOR ALL
      USING (public.get_user_role() = 'admin')
      WITH CHECK (public.get_user_role() = 'admin');
  END IF;
END $$;

ALTER TABLE public.pedido_itens
  ADD COLUMN IF NOT EXISTS preco_base NUMERIC(10,2);

CREATE TABLE IF NOT EXISTS public.pedido_item_adicionais (
  id BIGSERIAL PRIMARY KEY,
  pedido_item_id BIGINT NOT NULL REFERENCES public.pedido_itens(id) ON DELETE CASCADE,
  adicional_id TEXT NOT NULL REFERENCES public.adicionais(id),
  nome TEXT NOT NULL,
  preco NUMERIC(10,2) NOT NULL
);

ALTER TABLE public.pedido_item_adicionais ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pedido_item_adicionais'
      AND policyname = 'pedido_item_adicionais_select'
  ) THEN
    CREATE POLICY "pedido_item_adicionais_select" ON public.pedido_item_adicionais FOR SELECT USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pedido_item_adicionais'
      AND policyname = 'pedido_item_adicionais_insert_barista'
  ) THEN
    CREATE POLICY "pedido_item_adicionais_insert_barista" ON public.pedido_item_adicionais
      FOR INSERT WITH CHECK (public.get_user_role() IN ('barista', 'admin'));
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 4. Tabelas de Cortesias, Sabores e Promoções (absorve migration_fase3_final.sql)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cortesia_regras (
  id BIGSERIAL PRIMARY KEY,
  produto_cortesia_id TEXT NOT NULL REFERENCES public.produtos(id),
  categoria_liberadora_id TEXT REFERENCES public.categorias(id),
  produto_liberador_id    TEXT REFERENCES public.produtos(id),
  qtd_por_unidade INT NOT NULL DEFAULT 1 CHECK (qtd_por_unidade > 0),
  ativo BOOLEAN NOT NULL DEFAULT true,
  CHECK (num_nonnulls(categoria_liberadora_id, produto_liberador_id) = 1)
);

ALTER TABLE public.cortesia_regras ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.pedido_itens
  ADD COLUMN IF NOT EXISTS cortesia_de_item_id BIGINT REFERENCES public.pedido_itens(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS cancelado BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancelado_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS promocao_id BIGINT,
  ADD COLUMN IF NOT EXISTS desconto NUMERIC(10,2) NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_pedido_itens_cortesia_de ON public.pedido_itens(cortesia_de_item_id);

-- Atualiza coluna gerada subtotal apenas se ainda não incluir desconto
DO $$
DECLARE
  v_expr TEXT;
BEGIN
  SELECT generation_expression INTO v_expr
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'pedido_itens'
    AND column_name = 'subtotal';

  IF v_expr IS NULL OR position('desconto' IN lower(v_expr)) = 0 THEN
    ALTER TABLE public.pedido_itens DROP COLUMN IF EXISTS subtotal;
    ALTER TABLE public.pedido_itens
      ADD COLUMN subtotal NUMERIC(10,2) GENERATED ALWAYS AS (quantidade * preco_unitario - desconto) STORED;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.pedido_item_sabores (
  id BIGSERIAL PRIMARY KEY,
  pedido_item_id BIGINT NOT NULL REFERENCES public.pedido_itens(id) ON DELETE CASCADE,
  lado TEXT NOT NULL CHECK (lado IN ('doce','salgado')),
  produto_id TEXT NOT NULL REFERENCES public.produtos(id),
  nome TEXT NOT NULL,
  preco NUMERIC(10,2) NOT NULL,
  UNIQUE (pedido_item_id, lado)
);

ALTER TABLE public.pedido_item_sabores ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.promocoes (
  id BIGSERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  descricao TEXT,
  tipo TEXT NOT NULL CHECK (tipo IN ('percentual','compre_leve','segunda_unidade')),
  percentual NUMERIC(5,2) CHECK (percentual > 0 AND percentual <= 100),
  qtd_compra INT CHECK (qtd_compra > 0),
  qtd_leva   INT CHECK (qtd_leva > qtd_compra),
  dias_semana SMALLINT[] NOT NULL,
  vigencia_inicio DATE,
  vigencia_fim DATE,
  imagem_url TEXT,
  ativo BOOLEAN NOT NULL DEFAULT true,
  ordem INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (tipo = 'percentual'      AND percentual IS NOT NULL) OR
    (tipo = 'segunda_unidade' AND percentual IS NOT NULL) OR
    (tipo = 'compre_leve'     AND qtd_compra IS NOT NULL AND qtd_leva IS NOT NULL)
  )
);

ALTER TABLE public.promocoes ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.promocao_itens (
  id BIGSERIAL PRIMARY KEY,
  promocao_id BIGINT NOT NULL REFERENCES public.promocoes(id) ON DELETE CASCADE,
  produto_id   TEXT REFERENCES public.produtos(id)   ON DELETE CASCADE,
  categoria_id TEXT REFERENCES public.categorias(id) ON DELETE CASCADE,
  CHECK (num_nonnulls(produto_id, categoria_id) = 1)
);

ALTER TABLE public.promocao_itens ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 5. Views base (sem sobrescrever versões mais novas criadas por 075/107)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'v_adicionais_produto'
  ) THEN
    CREATE VIEW public.v_adicionais_produto
    WITH (security_invoker = true)
    AS
    SELECT DISTINCT
      p.id AS produto_id,
      a.id AS adicional_id,
      a.nome,
      a.preco,
      a.ordem
    FROM public.produtos p
    JOIN public.adicional_vinculos v ON (v.produto_id = p.id OR v.categoria_id = p.categoria_id)
    JOIN public.adicionais a ON a.id = v.adicional_id
    WHERE p.permite_adicionais = true
      AND a.ativo = true;

    GRANT SELECT ON public.v_adicionais_produto TO anon, authenticated, service_role;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'produto_adicionais_permitidos'
  ) THEN
    CREATE VIEW public.produto_adicionais_permitidos
    WITH (security_invoker = true)
    AS
    SELECT produto_id, adicional_id FROM public.v_adicionais_produto;

    GRANT SELECT ON public.produto_adicionais_permitidos TO anon, authenticated, service_role;
  END IF;
END $$;

CREATE OR REPLACE VIEW public.v_cortesias_disponiveis
WITH (security_invoker = true)
AS
SELECT
  p.mesa_codigo,
  pi.id AS pedido_item_origem_id,
  pi.nome_produto AS nome_prato_origem,
  cr.produto_cortesia_id,
  (pi.quantidade * cr.qtd_por_unidade) - COALESCE(
    (SELECT SUM(quantidade) FROM public.pedido_itens
     WHERE cortesia_de_item_id = pi.id AND cancelado = false), 0
  ) AS saldo_disponivel
FROM public.pedido_itens pi
JOIN public.pedidos p ON p.id = pi.pedido_id
JOIN public.cortesia_regras cr ON (
  cr.produto_liberador_id = pi.produto_id
  OR cr.categoria_liberadora_id = (SELECT categoria_id FROM public.produtos WHERE id = pi.produto_id)
)
WHERE cr.ativo = true
  AND pi.cancelado = false
  AND p.status <> 'cancelado'
  AND p.created_at >= CURRENT_DATE;

GRANT SELECT ON public.v_cortesias_disponiveis TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. Triggers de Cortesias e Cancelamento em Cascata
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validar_cortesia()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_is_cortesia BOOLEAN;
  v_regra_valida BOOLEAN;
  v_mesa_origem TEXT;
  v_mesa_nova TEXT;
  v_qtd_cortesias_concedidas INT;
  v_qtd_maxima_permitida INT;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.cortesia_regras WHERE produto_cortesia_id = NEW.produto_id AND ativo = true
  ) INTO v_is_cortesia;

  IF v_is_cortesia THEN
    IF NEW.cortesia_de_item_id IS NULL THEN
      RAISE EXCEPTION 'Um item cortesia deve estar referenciado a um item principal (cortesia_de_item_id)';
    END IF;

    SELECT
      p.mesa_codigo,
      (SELECT TRUE FROM public.cortesia_regras cr
       WHERE cr.produto_cortesia_id = NEW.produto_id
       AND cr.ativo = true
       AND (cr.produto_liberador_id = pi_origem.produto_id
            OR cr.categoria_liberadora_id = (SELECT categoria_id FROM public.produtos WHERE id = pi_origem.produto_id))
       LIMIT 1
      ),
      (pi_origem.quantidade * (
         SELECT COALESCE(MAX(cr.qtd_por_unidade), 1)
         FROM public.cortesia_regras cr
         WHERE cr.produto_cortesia_id = NEW.produto_id AND cr.ativo = true
           AND (cr.produto_liberador_id = pi_origem.produto_id
                OR cr.categoria_liberadora_id = (SELECT categoria_id FROM public.produtos WHERE id = pi_origem.produto_id))
      ))
    INTO v_mesa_origem, v_regra_valida, v_qtd_maxima_permitida
    FROM public.pedido_itens pi_origem
    JOIN public.pedidos p ON p.id = pi_origem.pedido_id
    WHERE pi_origem.id = NEW.cortesia_de_item_id AND pi_origem.cancelado = false;

    IF v_mesa_origem IS NULL THEN
      RAISE EXCEPTION 'Item de origem não encontrado ou cancelado';
    END IF;

    IF NOT COALESCE(v_regra_valida, false) THEN
      RAISE EXCEPTION 'Item de origem não libera esta cortesia';
    END IF;

    SELECT mesa_codigo INTO v_mesa_nova FROM public.pedidos WHERE id = NEW.pedido_id;
    IF v_mesa_nova != v_mesa_origem THEN
      RAISE EXCEPTION 'Cortesia deve pertencer à mesma mesa do item de origem';
    END IF;

    SELECT COALESCE(SUM(quantidade), 0) INTO v_qtd_cortesias_concedidas
    FROM public.pedido_itens
    WHERE cortesia_de_item_id = NEW.cortesia_de_item_id AND cancelado = false
    AND id != COALESCE(NEW.id, -1);

    IF (v_qtd_cortesias_concedidas + NEW.quantidade) > v_qtd_maxima_permitida THEN
      RAISE EXCEPTION 'Limite de cortesias excedido para este prato. Permitido: %, Usado/Sendo inserido: %', v_qtd_maxima_permitida, (v_qtd_cortesias_concedidas + NEW.quantidade);
    END IF;
  ELSE
    IF NEW.cortesia_de_item_id IS NOT NULL THEN
      RAISE EXCEPTION 'Apenas produtos configurados como cortesia podem ter cortesia_de_item_id definido';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validar_cortesia ON public.pedido_itens;
CREATE TRIGGER trg_validar_cortesia
BEFORE INSERT OR UPDATE ON public.pedido_itens
FOR EACH ROW EXECUTE FUNCTION public.validar_cortesia();

CREATE OR REPLACE FUNCTION public.cancelar_itens_por_pedido()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'cancelado' AND OLD.status != 'cancelado' THEN
    UPDATE public.pedido_itens
    SET cancelado = true, cancelado_em = now()
    WHERE pedido_id = NEW.id AND cancelado = false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cancelar_itens_por_pedido ON public.pedidos;
CREATE TRIGGER trg_cancelar_itens_por_pedido
AFTER UPDATE OF status ON public.pedidos
FOR EACH ROW EXECUTE FUNCTION public.cancelar_itens_por_pedido();

CREATE OR REPLACE FUNCTION public.cancelar_cortesia_em_cascata()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.cancelado = true AND OLD.cancelado = false THEN
    UPDATE public.pedido_itens
    SET cancelado = true, cancelado_em = now()
    WHERE cortesia_de_item_id = NEW.id AND cancelado = false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cancelar_cortesia_em_cascata ON public.pedido_itens;
CREATE TRIGGER trg_cancelar_cortesia_em_cascata
AFTER UPDATE OF cancelado ON public.pedido_itens
FOR EACH ROW EXECUTE FUNCTION public.cancelar_cortesia_em_cascata();

-- ------------------------------------------------------------------------------
-- 7. RPCs de Promoções (sem rebaixar aplicar_promocoes_pedido da CAF-000135)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.promocoes_do_dia(
  p_data DATE DEFAULT ((now() AT TIME ZONE 'America/Sao_Paulo')::date)
)
RETURNS TABLE (
  id BIGINT,
  nome TEXT,
  descricao TEXT,
  tipo TEXT,
  percentual NUMERIC,
  qtd_compra INT,
  qtd_leva INT,
  produto_id TEXT,
  categoria_id TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id, p.nome, p.descricao, p.tipo, p.percentual, p.qtd_compra, p.qtd_leva, pi.produto_id, pi.categoria_id
  FROM public.promocoes p
  LEFT JOIN public.promocao_itens pi ON pi.promocao_id = p.id
  WHERE p.ativo = true
    AND EXTRACT(DOW FROM p_data) = ANY(p.dias_semana)
    AND (p.vigencia_inicio IS NULL OR p_data >= p.vigencia_inicio)
    AND (p.vigencia_fim IS NULL OR p_data <= p.vigencia_fim)
  ORDER BY p.ordem ASC;
$$;

REVOKE EXECUTE ON FUNCTION public.promocoes_do_dia(DATE) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.promocoes_do_dia(DATE) TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'aplicar_promocoes_pedido'
  ) THEN
    EXECUTE $fn$
      CREATE FUNCTION public.aplicar_promocoes_pedido(p_pedido_id BIGINT)
      RETURNS VOID
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      DECLARE
        v_item RECORD;
        v_promo RECORD;
        v_desconto_item NUMERIC(10,2);
        v_melhor_desconto NUMERIC(10,2);
        v_melhor_promo_id BIGINT;
        v_gratis INT;
      BEGIN
        FOR v_item IN
          SELECT produto_id, SUM(quantidade) AS total_qtd
          FROM public.pedido_itens
          WHERE pedido_id = p_pedido_id AND cancelado = false
          GROUP BY produto_id
        LOOP
          v_melhor_desconto := 0;
          v_melhor_promo_id := NULL;

          FOR v_promo IN
            SELECT * FROM public.promocoes_do_dia() p
            WHERE p.produto_id = v_item.produto_id
               OR p.categoria_id = (SELECT categoria_id FROM public.produtos WHERE id = v_item.produto_id)
          LOOP
            v_desconto_item := 0;
            IF v_promo.tipo = 'percentual' THEN
              v_desconto_item := (v_item.total_qtd * (SELECT preco_base FROM public.pedido_itens WHERE pedido_id = p_pedido_id AND produto_id = v_item.produto_id LIMIT 1)) * (v_promo.percentual / 100.0);
            ELSIF v_promo.tipo = 'compre_leve' THEN
              v_gratis := FLOOR(v_item.total_qtd / v_promo.qtd_leva) * (v_promo.qtd_leva - v_promo.qtd_compra);
              v_desconto_item := v_gratis * (SELECT preco_base FROM public.pedido_itens WHERE pedido_id = p_pedido_id AND produto_id = v_item.produto_id LIMIT 1);
            ELSIF v_promo.tipo = 'segunda_unidade' THEN
              v_desconto_item := FLOOR(v_item.total_qtd / 2) * (SELECT preco_base FROM public.pedido_itens WHERE pedido_id = p_pedido_id AND produto_id = v_item.produto_id LIMIT 1) * (v_promo.percentual / 100.0);
            END IF;

            IF v_desconto_item > v_melhor_desconto THEN
              v_melhor_desconto := v_desconto_item;
              v_melhor_promo_id := v_promo.id;
            END IF;
          END LOOP;

          IF v_melhor_promo_id IS NOT NULL AND v_melhor_desconto > 0 THEN
            UPDATE public.pedido_itens
            SET promocao_id = v_melhor_promo_id,
                desconto = v_melhor_desconto
            WHERE id = (
              SELECT id FROM public.pedido_itens
              WHERE pedido_id = p_pedido_id AND produto_id = v_item.produto_id AND cancelado = false
              LIMIT 1
            );
          END IF;
        END LOOP;
      END;
      $body$;
    $fn$;
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 8. Tabelas acessos/contador e RPC consolidar_contador_dia_anterior (absorve contador_rotina.sql)
--    Defaults alinhados ao snapshot real de produção (CA11): created_at DEFAULT now()
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.acessos (
  id BIGSERIAL PRIMARY KEY,
  pagina TEXT DEFAULT '/',
  data_visita DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Sao_Paulo')::date),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_acessos_data_visita ON public.acessos(data_visita);
ALTER TABLE public.acessos ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.contador (
  id BIGSERIAL PRIMARY KEY,
  numero BIGINT NOT NULL,
  data_referencia DATE NOT NULL UNIQUE DEFAULT CURRENT_DATE,
  quantidade_acessos BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.contador ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consolidar_contador_dia_anterior()
RETURNS public.contador
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  data_ontem DATE;
  total_acessos_ontem BIGINT;
  proximo_numero BIGINT;
  registro_contador public.contador;
BEGIN
  data_ontem := ((now() AT TIME ZONE 'America/Sao_Paulo')::date - INTERVAL '1 day')::date;

  SELECT COUNT(*) INTO total_acessos_ontem
  FROM public.acessos
  WHERE data_visita = data_ontem;

  SELECT COALESCE(MAX(numero), 0) + 1 INTO proximo_numero
  FROM public.contador;

  INSERT INTO public.contador (numero, data_referencia, quantidade_acessos, created_at)
  VALUES (proximo_numero, data_ontem, total_acessos_ontem, now())
  ON CONFLICT (data_referencia)
  DO UPDATE SET
    quantidade_acessos = EXCLUDED.quantidade_acessos,
    created_at = now()
  RETURNING * INTO registro_contador;

  RETURN registro_contador;
END;
$$;

GRANT EXECUTE ON FUNCTION public.consolidar_contador_dia_anterior() TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 9. Registro em app_migrations (somente se a tabela já existir)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'app_migrations'
  ) THEN
    INSERT INTO public.app_migrations (versao, arquivo)
    VALUES ('138_baseline', 'migration_caf_000138_baseline_legado.sql')
    ON CONFLICT (versao) DO NOTHING;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
