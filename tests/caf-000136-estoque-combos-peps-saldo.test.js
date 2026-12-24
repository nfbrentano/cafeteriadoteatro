import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { createE2EDatabase } from '../scripts/e2e-db.mjs';
import { calcularChecksum } from '../scripts/db-migrate.mjs';

const ADMIN_ID = '00000000-0000-0000-0000-000000000136';
const BARISTA_ID = '00000000-0000-0000-0000-000000000236';
const ADMIN_CLAIMS = { sub: ADMIN_ID, role: 'authenticated', email: 'admin136@e2e.local', name: 'Admin 136' };
const BARISTA_CLAIMS = { sub: BARISTA_ID, role: 'authenticated', email: 'barista136@e2e.local', name: 'Barista 136' };
const ANON_CLAIMS = { sub: '', role: 'anon' };

describe('CAF-000136 — Estoque: combos, PEPS no estorno, ajuste positivo e saldo incremental', () => {
  let db;

  beforeAll(async () => {
    db = await createE2EDatabase();

    await db.client.query(`
      INSERT INTO auth.users (id, aud, role, email)
      VALUES
        ($1, 'authenticated', 'authenticated', 'admin136@e2e.local'),
        ($2, 'authenticated', 'authenticated', 'barista136@e2e.local')
      ON CONFLICT (id) DO NOTHING
    `, [ADMIN_ID, BARISTA_ID]);

    await db.client.query(`
      INSERT INTO public.perfis (id, nome, role, ativo)
      VALUES
        ($1, 'Admin 136', 'admin', true),
        ($2, 'Barista 136', 'barista', true)
      ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, ativo = true
    `, [ADMIN_ID, BARISTA_ID]);

    await db.client.query(`
      INSERT INTO public.mesas (codigo, descricao, ativo, qr_token)
      VALUES ('M36', 'Mesa 36', true, 'qr-mesa-136-token')
      ON CONFLICT (codigo) DO UPDATE SET ativo = true, qr_token = EXCLUDED.qr_token
    `);

    await db.client.query(`
      INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
      VALUES
        ('cat-bar-136', 'Bebidas 136', 'bar', true, 136),
        ('cat-coz-136', 'Padaria 136', 'cozinha', true, 137)
      ON CONFLICT (id) DO NOTHING
    `);

    await db.client.query(`
      INSERT INTO public.produtos (id, nome, preco, categoria_id, tipo_montagem, ativo, disponivel)
      VALUES
        ('cafe-136', 'Café 136', 8.00, 'cat-bar-136', 'padrao', true, true),
        ('croissant-136', 'Croissant 136', 12.00, 'cat-coz-136', 'padrao', true, true),
        ('suco-esgotado-136', 'Suco Esgotado 136', 10.00, 'cat-bar-136', 'padrao', true, false),
        ('combo-136', 'Combo Café + Croissant', 18.00, 'cat-bar-136', 'combo', true, true)
      ON CONFLICT (id) DO UPDATE SET
        preco = EXCLUDED.preco,
        tipo_montagem = EXCLUDED.tipo_montagem,
        ativo = EXCLUDED.ativo,
        disponivel = EXCLUDED.disponivel
    `);

    await db.client.query(`
      INSERT INTO public.combo_grupos (id, produto_combo_id, nome, ordem, min_escolhas, max_escolhas)
      VALUES
        ('11111111-1111-4111-8111-111111111361', 'combo-136', 'Bebida', 1, 1, 1),
        ('11111111-1111-4111-8111-111111111362', 'combo-136', 'Acompanhamento', 2, 1, 1)
      ON CONFLICT (id) DO NOTHING
    `);

    await db.client.query(`
      INSERT INTO public.combo_grupo_opcoes (grupo_id, produto_item_id, preco_adicional, ativo, ordem)
      VALUES
        ('11111111-1111-4111-8111-111111111361', 'cafe-136', 0, true, 1),
        ('11111111-1111-4111-8111-111111111361', 'suco-esgotado-136', 2.00, true, 2),
        ('11111111-1111-4111-8111-111111111362', 'croissant-136', 0, true, 1)
    `);
  }, 60000);

  afterAll(async () => {
    if (db) await db.close();
  });

  it('manifesto registra migration 136 com checksum íntegro e rollback existente', () => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations.manifest.json'), 'utf8'));
    const entry = manifest.migrations.find(m => m.versao === '136');
    expect(entry).toBeDefined();
    expect(entry.arquivo).toBe('migration_caf_000136_estoque_combos_peps_saldo.sql');
    const sql = fs.readFileSync(path.resolve(process.cwd(), 'supabase', entry.arquivo), 'utf8');
    expect(calcularChecksum(sql)).toBe(entry.checksum);
    expect(fs.existsSync(path.resolve(process.cwd(), 'supabase/rollback', entry.rollback))).toBe(true);
  });

  it('CT09: contrato de colunas, RLS em estoque_movimento_lotes e presença de FOR UPDATE no trigger', async () => {
    const { rows: cols } = await db.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'estoque_movimentos'
        AND column_name IN ('item_id', 'pedido_item_id', 'created_at', 'movimento_origem_id')
    `);
    expect(cols.map(c => c.column_name).sort()).toEqual([
      'created_at', 'item_id', 'movimento_origem_id', 'pedido_item_id'
    ]);

    const { rows: rls } = await db.query(`
      SELECT relrowsecurity FROM pg_class WHERE relname = 'estoque_movimento_lotes'
    `);
    expect(rls[0]?.relrowsecurity).toBe(true);

    // Anon não pode ler estoque_movimento_lotes
    await expect(
      db.withJwtClaims(ANON_CLAIMS, async (tx) => {
        await tx.query('SELECT * FROM public.estoque_movimento_lotes');
      })
    ).rejects.toThrow(/permission denied|row-level security/i);

    const { rows: [fnRow] } = await db.query(`
      SELECT prosrc FROM pg_proc WHERE proname = 'fn_estoque_recalcular_saldo'
    `);
    expect(fnRow.prosrc).toMatch(/FOR UPDATE/i);
    expect(fnRow.prosrc).not.toMatch(/SUM\s*\(/i);
  });

  it('CA01 & CA03 / CT01 & CT03: combo baixa fichas técnicas dos componentes e cancelamento estorna tudo', async () => {
    const { rows: [cafeItem] } = await db.query(`
      INSERT INTO public.estoque_itens (nome, unidade, quantidade, estoque_minimo, custo_medio, controla_validade, ativo)
      VALUES ('Café Grãos CA01', 'g', 0, 10, 0.10, false, true)
      RETURNING id
    `);
    const { rows: [croissantItem] } = await db.query(`
      INSERT INTO public.estoque_itens (nome, unidade, quantidade, estoque_minimo, custo_medio, controla_validade, ativo)
      VALUES ('Croissant CA01', 'un', 0, 5, 4.00, false, true)
      RETURNING id
    `);

    await db.query(`INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, custo_unitario, motivo) VALUES ($1, 'entrada', 100, 0.10, 'Carga')`, [cafeItem.id]);
    await db.query(`INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, custo_unitario, motivo) VALUES ($1, 'entrada', 10, 4.00, 'Carga')`, [croissantItem.id]);

    await db.query(`DELETE FROM public.fichas_tecnicas WHERE produto_id IN ('cafe-136', 'croissant-136')`);
    await db.query(`
      INSERT INTO public.fichas_tecnicas (produto_id, estoque_item_id, quantidade)
      VALUES ('cafe-136', $1, 18), ('croissant-136', $2, 1)
    `, [cafeItem.id, croissantItem.id]);

    const comboPayload = {
      mesa_codigo: 'M36',
      itens: [{
        produto_id: 'combo-136',
        quantidade: 2,
        combo_escolhas: [
          { grupo_id: '11111111-1111-4111-8111-111111111361', produto_id: 'cafe-136', quantidade: 1 },
          { grupo_id: '11111111-1111-4111-8111-111111111362', produto_id: 'croissant-136', quantidade: 1 }
        ]
      }]
    };

    const pedId = await db.withJwtClaims(BARISTA_CLAIMS, async (tx) => {
      const { rows: [r] } = await tx.query(`SELECT public.criar_pedido($1::jsonb) AS res`, [JSON.stringify(comboPayload)]);
      return r.res.id;
    });

    const { rows: [itemRow] } = await db.query(`SELECT id, preco_unitario FROM public.pedido_itens WHERE pedido_id = $1`, [pedId]);
    expect(Number(itemRow.preco_unitario)).toBe(18);

    // Verifica gravação em pedido_item_combo_escolhas
    const { rows: escolhas } = await db.query(`SELECT produto_id, estacao FROM public.pedido_item_combo_escolhas WHERE pedido_item_id = $1 ORDER BY produto_id`, [itemRow.id]);
    expect(escolhas).toEqual([
      { produto_id: 'cafe-136', estacao: 'bar' },
      { produto_id: 'croissant-136', estacao: 'cozinha' }
    ]);

    // Movimentos saida_venda de 36g café e 2 croissants ligados ao pedido_item_id
    const { rows: movsVenda } = await db.query(`
      SELECT item_id, tipo, quantidade::float AS quantidade
      FROM public.estoque_movimentos
      WHERE pedido_item_id = $1 AND tipo = 'saida_venda'
      ORDER BY item_id ASC
    `, [itemRow.id]);
    expect(movsVenda).toEqual([
      { item_id: cafeItem.id, tipo: 'saida_venda', quantidade: 36 },
      { item_id: croissantItem.id, tipo: 'saida_venda', quantidade: 2 }
    ]);

    const { rows: saldosAposVenda } = await db.query(`
      SELECT id, quantidade::float AS quantidade FROM public.estoque_itens WHERE id IN ($1, $2) ORDER BY id ASC
    `, [cafeItem.id, croissantItem.id]);
    expect(saldosAposVenda).toEqual([
      { id: cafeItem.id, quantidade: 64 },
      { id: croissantItem.id, quantidade: 8 }
    ]);

    // CA03: cancelar o item de combo estorna os componentes e restaura os saldos
    await db.query(`UPDATE public.pedido_itens SET cancelado = true, motivo_cancelamento = 'Teste estorno combo' WHERE id = $1`, [itemRow.id]);

    const { rows: movsEstorno } = await db.query(`
      SELECT item_id, tipo, quantidade::float AS quantidade, movimento_origem_id
      FROM public.estoque_movimentos
      WHERE pedido_item_id = $1 AND tipo = 'estorno'
      ORDER BY item_id ASC
    `, [itemRow.id]);
    expect(movsEstorno).toHaveLength(2);
    expect(movsEstorno.every(m => m.movimento_origem_id !== null)).toBe(true);
    expect(movsEstorno.map(m => m.quantidade)).toEqual([36, 2]);

    const { rows: saldosAposEstorno } = await db.query(`
      SELECT id, quantidade::float AS quantidade FROM public.estoque_itens WHERE id IN ($1, $2) ORDER BY id ASC
    `, [cafeItem.id, croissantItem.id]);
    expect(saldosAposEstorno).toEqual([
      { id: cafeItem.id, quantidade: 100 },
      { id: croissantItem.id, quantidade: 10 }
    ]);
  });

  it('CA02 / CT02 / RNF02: combo inválido (grupo obrigatório vazio ou produto esgotado) é recusado inteiro sem gravar nada', async () => {
    const { rows: [antes] } = await db.query(`
      SELECT
        (SELECT COUNT(*)::int FROM public.pedidos) AS peds,
        (SELECT COUNT(*)::int FROM public.pedido_item_combo_escolhas) AS esc,
        (SELECT COUNT(*)::int FROM public.estoque_movimentos) AS movs
    `);

    // Grupo obrigatório sem escolha
    await expect(
      db.withJwtClaims(BARISTA_CLAIMS, async (tx) => {
        await tx.query(`SELECT public.criar_pedido($1::jsonb)`, [JSON.stringify({
          mesa_codigo: 'M36',
          itens: [{ produto_id: 'combo-136', quantidade: 1, combo_escolhas: [] }]
        })]);
      })
    ).rejects.toThrow(/Selecione ao menos/i);

    // Produto esgotado no grupo
    await expect(
      db.withJwtClaims(BARISTA_CLAIMS, async (tx) => {
        await tx.query(`SELECT public.criar_pedido($1::jsonb)`, [JSON.stringify({
          mesa_codigo: 'M36',
          itens: [{
            produto_id: 'combo-136',
            quantidade: 1,
            combo_escolhas: [
              { grupo_id: '11111111-1111-4111-8111-111111111361', produto_id: 'suco-esgotado-136', quantidade: 1 },
              { grupo_id: '11111111-1111-4111-8111-111111111362', produto_id: 'croissant-136', quantidade: 1 }
            ]
          }]
        })]);
      })
    ).rejects.toThrow(/esgotado/i);

    // Também verifica adicionar_itens_pedido e criar_pedido_cliente com combo inválido
    const { rows: [pedBase] } = await db.query(`
      INSERT INTO public.pedidos (mesa_codigo, status, total) VALUES ('M36', 'pendente', 0) RETURNING id
    `);
    await expect(
      db.withJwtClaims(BARISTA_CLAIMS, async (tx) => {
        await tx.query(`SELECT public.adicionar_itens_pedido($1, $2::jsonb)`, [
          pedBase.id,
          JSON.stringify([{ produto_id: 'combo-136', quantidade: 1, combo_escolhas: [] }])
        ]);
      })
    ).rejects.toThrow(/Selecione ao menos/i);

    await expect(
      db.withJwtClaims(ANON_CLAIMS, async (tx) => {
        await tx.query(`SELECT public.criar_pedido_cliente('qr-mesa-136-token', $1::jsonb)`, [JSON.stringify({
          cliente_nome: 'Cliente Teste',
          itens: [{ produto_id: 'combo-136', quantidade: 1, combo_escolhas: [] }]
        })]);
      })
    ).rejects.toThrow(/Selecione ao menos/i);

    const { rows: [depois] } = await db.query(`
      SELECT
        (SELECT COUNT(*)::int FROM public.pedidos) - 1 AS peds,
        (SELECT COUNT(*)::int FROM public.pedido_item_combo_escolhas) AS esc,
        (SELECT COUNT(*)::int FROM public.estoque_movimentos) AS movs
    `);
    expect(depois).toEqual(antes);
  });

  it('CA02 (adicional): adicionar_itens_pedido, criar_pedido_cliente, criar_pedido_online e criar_pedido_totem gravam combo_escolhas', async () => {
    const { rows: [ped] } = await db.query(`
      INSERT INTO public.pedidos (mesa_codigo, status, total) VALUES ('M36', 'pendente', 0) RETURNING id
    `);
    const escolhasValidas = [
      { grupo_id: '11111111-1111-4111-8111-111111111361', produto_id: 'cafe-136', quantidade: 1 },
      { grupo_id: '11111111-1111-4111-8111-111111111362', produto_id: 'croissant-136', quantidade: 1 }
    ];

    // adicionar_itens_pedido
    await db.withJwtClaims(BARISTA_CLAIMS, async (tx) => {
      await tx.query(`SELECT public.adicionar_itens_pedido($1, $2::jsonb)`, [
        ped.id,
        JSON.stringify([{ produto_id: 'combo-136', quantidade: 1, combo_escolhas: escolhasValidas }])
      ]);
    });
    const { rows: escAdd } = await db.query(`
      SELECT pice.produto_id
      FROM public.pedido_item_combo_escolhas pice
      JOIN public.pedido_itens pi ON pi.id = pice.pedido_item_id
      WHERE pi.pedido_id = $1
    `, [ped.id]);
    expect(escAdd).toHaveLength(2);

    // Verifica que criar_pedido_cliente, criar_pedido_online e criar_pedido_totem chamam validar_e_calcular_combo + fn_inserir_combo_escolhas
    const { rows: rpcs } = await db.query(`
      SELECT proname, prosrc
      FROM pg_proc
      WHERE proname IN ('criar_pedido', 'adicionar_itens_pedido', 'criar_pedido_cliente', 'criar_pedido_online', 'criar_pedido_totem')
    `);
    expect(rpcs).toHaveLength(5);
    for (const r of rpcs) {
      expect(r.prosrc, `${r.proname} deve validar combo`).toContain('validar_e_calcular_combo');
      expect(r.prosrc, `${r.proname} deve gravar combo_escolhas`).toContain('fn_inserir_combo_escolhas');
    }
  });

  it('CA04 & CA05 / CT04 & CT05: estorno restaura e reativa lotes PEPS e ajuste positivo cria lote mantendo soma = saldo', async () => {
    const { rows: [insumo] } = await db.query(`
      INSERT INTO public.estoque_itens (nome, unidade, quantidade, estoque_minimo, custo_medio, controla_validade, ativo)
      VALUES ('Leite Lote CA04', 'un', 0, 2, 5.00, true, true)
      RETURNING id
    `);

    await db.query(`
      INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, custo_unitario, validade, lote_codigo, motivo)
      VALUES
        ($1, 'entrada', 5, 5.00, CURRENT_DATE + 3, 'LOTE-A', 'Entrada A'),
        ($1, 'entrada', 10, 5.00, CURRENT_DATE + 30, 'LOTE-B', 'Entrada B')
    `, [insumo.id]);

    // Cria pedido_item para associar à venda de 7 un e poder estornar via cancelamento
    const { rows: [ped] } = await db.query(`
      INSERT INTO public.pedidos (mesa_codigo, status, total) VALUES ('M36', 'pendente', 10) RETURNING id
    `);
    const { rows: [pi] } = await db.query(`
      INSERT INTO public.pedido_itens (pedido_id, produto_id, nome_produto, quantidade, preco_base, preco_unitario)
      VALUES ($1, 'cafe-136', 'Café Teste', 1, 8, 8)
      RETURNING id
    `, [ped.id]);

    const { rows: [movVenda] } = await db.query(`
      INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, pedido_item_id, motivo)
      VALUES ($1, 'saida_venda', 7, $2, 'Venda 7 un')
      RETURNING id
    `, [insumo.id, pi.id]);

    const { rows: lotesPosVenda } = await db.query(`
      SELECT lote_codigo, quantidade_restante::float AS rest, ativo
      FROM public.estoque_lotes WHERE item_id = $1 ORDER BY lote_codigo ASC
    `, [insumo.id]);
    expect(lotesPosVenda).toEqual([
      { lote_codigo: 'LOTE-A', rest: 0, ativo: false },
      { lote_codigo: 'LOTE-B', rest: 8, ativo: true }
    ]);

    const { rows: movLotes } = await db.query(`
      SELECT quantidade::float AS quantidade FROM public.estoque_movimento_lotes WHERE movimento_id = $1 ORDER BY id ASC
    `, [movVenda.id]);
    expect(movLotes.map(m => m.quantidade)).toEqual([5, 2]);

    // Estorno devolve 5 para Lote A (reativado) e 2 para Lote B
    await db.query(`
      INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, pedido_item_id, movimento_origem_id, motivo)
      VALUES ($1, 'estorno', 7, $2, $3, 'Cancelamento teste')
    `, [insumo.id, pi.id, movVenda.id]);

    const { rows: lotesPosEstorno } = await db.query(`
      SELECT lote_codigo, quantidade_restante::float AS rest, ativo
      FROM public.estoque_lotes WHERE item_id = $1 ORDER BY lote_codigo ASC
    `, [insumo.id]);
    expect(lotesPosEstorno).toEqual([
      { lote_codigo: 'LOTE-A', rest: 5, ativo: true },
      { lote_codigo: 'LOTE-B', rest: 10, ativo: true }
    ]);

    // CA05: ajuste positivo de +3 un cria lote e mantém soma dos lotes = saldo
    await db.query(`
      INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, motivo)
      VALUES ($1, 'ajuste', 3, 'Contagem física +3')
    `, [insumo.id]);

    const { rows: [conferencia] } = await db.query(`
      SELECT
        ei.quantidade::float AS saldo,
        (SELECT COALESCE(SUM(l.quantidade_restante), 0)::float FROM public.estoque_lotes l WHERE l.item_id = ei.id AND l.ativo = true) AS soma_lotes,
        (SELECT COUNT(*)::int FROM public.estoque_lotes l WHERE l.item_id = ei.id AND l.lote_codigo LIKE 'AJUSTE-%') AS lotes_ajuste
      FROM public.estoque_itens ei WHERE ei.id = $1
    `, [insumo.id]);
    expect(conferencia.lotes_ajuste).toBe(1);
    expect(conferencia.saldo).toBe(18);
    expect(conferencia.soma_lotes).toBe(18);
  });

  it('CA06 / CT06: 20 vendas simultâneas de 1 un sobre saldo 50 resultam em saldo exato 30', async () => {
    const { rows: [item] } = await db.query(`
      INSERT INTO public.estoque_itens (nome, unidade, quantidade, estoque_minimo, custo_medio, ativo)
      VALUES ('Insumo Concorrência CA06', 'un', 0, 5, 1.00, true)
      RETURNING id
    `);
    await db.query(`
      INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, custo_unitario, motivo)
      VALUES ($1, 'entrada', 50, 1.00, 'Saldo inicial 50')
    `, [item.id]);

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        db.query(
          `INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, motivo) VALUES ($1, 'saida_venda', 1, $2)`,
          [item.id, `Venda concorrente #${i + 1}`]
        )
      )
    );

    const { rows: [res] } = await db.query(`SELECT quantidade::float AS quantidade FROM public.estoque_itens WHERE id = $1`, [item.id]);
    expect(res.quantidade).toBe(30);
  });

  it('CA07 / CT07 / RNF01: item com 10.000 movimentos mantém inserção incremental rápida (< 15 ms/op média em PGlite WASM)', async () => {
    const { rows: [item] } = await db.query(`
      INSERT INTO public.estoque_itens (nome, unidade, quantidade, estoque_minimo, custo_medio, ativo)
      VALUES ('Insumo Benchmark CA07', 'un', 0, 1, 1.00, true)
      RETURNING id
    `);

    // Carga de 10.000 movimentos históricos (sem disparar trigger linha a linha na carga)
    await db.client.exec(`ALTER TABLE public.estoque_movimentos DISABLE TRIGGER trg_estoque_recalcular_saldo`);
    await db.client.exec(`ALTER TABLE public.estoque_movimentos DISABLE TRIGGER trg_estoque_abater_lotes_peps`);
    await db.client.exec(`ALTER TABLE public.estoque_movimentos DISABLE TRIGGER trg_estoque_criar_lote_entrada`);
    await db.query(`
      INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, motivo)
      SELECT $1, 'entrada', 1, 'hist' FROM generate_series(1, 10000)
    `, [item.id]);
    await db.query(`UPDATE public.estoque_itens SET quantidade = 10000 WHERE id = $1`, [item.id]);
    await db.client.exec(`ALTER TABLE public.estoque_movimentos ENABLE TRIGGER trg_estoque_recalcular_saldo`);
    await db.client.exec(`ALTER TABLE public.estoque_movimentos ENABLE TRIGGER trg_estoque_abater_lotes_peps`);
    await db.client.exec(`ALTER TABLE public.estoque_movimentos ENABLE TRIGGER trg_estoque_criar_lote_entrada`);

    // Aquece 1 inserção e mede 10 inserções incrementais
    await db.query(`INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, motivo) VALUES ($1, 'saida_venda', 1, 'warmup')`, [item.id]);
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) {
      await db.query(`INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, motivo) VALUES ($1, 'saida_venda', 1, 'bench')`, [item.id]);
    }
    const mediaMs = (performance.now() - t0) / 10;

    const { rows: [finalRow] } = await db.query(`SELECT quantidade::float AS quantidade FROM public.estoque_itens WHERE id = $1`, [item.id]);
    expect(finalRow.quantidade).toBe(9989);
    expect(mediaMs).toBeLessThan(15); // margem segura para WASM/PGlite em CI (O(1) sem scan de 10k linhas)
  });

  it('CA08 / CT08 / RNF03: reconciliar_estoque_e_lotes lista divergências em modo relatório e corrige em modo aplicar', async () => {
    const { rows: [item] } = await db.query(`
      INSERT INTO public.estoque_itens (nome, unidade, quantidade, estoque_minimo, custo_medio, controla_validade, ativo)
      VALUES ('Insumo Divergente CA08', 'un', 0, 1, 2.00, true, true)
      RETURNING id
    `);
    await db.query(`
      INSERT INTO public.estoque_movimentos (item_id, tipo, quantidade, custo_unitario, lote_codigo, motivo)
      VALUES ($1, 'entrada', 12, 2.00, 'LOTE-REC', 'Entrada real')
    `, [item.id]);

    // Introduz divergência artificial no saldo e no lote
    await db.query(`UPDATE public.estoque_itens SET quantidade = 99 WHERE id = $1`, [item.id]);
    await db.query(`UPDATE public.estoque_lotes SET quantidade_restante = 5 WHERE item_id = $1`, [item.id]);

    // Barista não pode executar reconciliação
    await expect(
      db.withJwtClaims(BARISTA_CLAIMS, async (tx) => {
        await tx.query(`SELECT public.reconciliar_estoque_e_lotes(false)`);
      })
    ).rejects.toThrow(/Acesso negado|cargo/i);

    // Admin em modo relatório: lista sem alterar
    const relatorio = await db.withJwtClaims(ADMIN_CLAIMS, async (tx) => {
      const { rows: [r] } = await tx.query(`SELECT public.reconciliar_estoque_e_lotes(false) AS res`);
      return r.res;
    });
    expect(relatorio.aplicado).toBe(false);
    const div = relatorio.divergencias.find(d => d.item_id === item.id);
    expect(div).toBeDefined();
    expect(Number(div.saldo_atual)).toBe(99);
    expect(Number(div.saldo_historico)).toBe(12);
    expect(Number(div.soma_lotes)).toBe(5);

    // Confirma que nada foi alterado
    const { rows: [antesAplicar] } = await db.query(`SELECT quantidade::float AS quantidade FROM public.estoque_itens WHERE id = $1`, [item.id]);
    expect(antesAplicar.quantidade).toBe(99);

    // Admin em modo aplicar: corrige saldo e lotes
    const aplicado = await db.withJwtClaims(ADMIN_CLAIMS, async (tx) => {
      const { rows: [r] } = await tx.query(`SELECT public.reconciliar_estoque_e_lotes(true) AS res`);
      return r.res;
    });
    expect(aplicado.aplicado).toBe(true);

    const { rows: [aposAplicar] } = await db.query(`
      SELECT
        ei.quantidade::float AS saldo,
        (SELECT COALESCE(SUM(l.quantidade_restante), 0)::float FROM public.estoque_lotes l WHERE l.item_id = ei.id AND l.ativo = true) AS soma_lotes
      FROM public.estoque_itens ei WHERE ei.id = $1
    `, [item.id]);
    expect(aposAplicar.saldo).toBe(12);
    expect(aposAplicar.soma_lotes).toBe(12);
  });
});
