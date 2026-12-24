import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import { createE2EDatabase } from '../scripts/e2e-db.mjs';

const ANON = { role: 'anon' };
const AUTENTICADO = { sub: '00000000-0000-0000-0000-000000000170', role: 'authenticated' };
const COLUNAS = ['numero_pedido', 'primeiro_nome', 'status', 'pronto_em', 'eh_mesa'];

describe('CAF-000170: v_painel_retirada recebe os pedidos prontos', () => {
  let db;

  async function criarPedido(numero, campos = {}) {
    const dados = {
      mesa_codigo: 'BALCAO',
      status: 'pendente',
      cliente_nome: 'Maria da Silva',
      para_viagem: true,
      total: 10,
      ...campos
    };
    const chaves = Object.keys(dados);
    const { rows } = await db.query(
      `INSERT INTO public.pedidos (numero_pedido, ${chaves.join(', ')})
       VALUES ($1, ${chaves.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`,
      [numero, ...chaves.map(k => dados[k])]
    );
    return rows[0].id;
  }

  const lerPainel = async (claims = ANON) => {
    const { rows } = await db.withJwtClaims(claims, tx =>
      tx.query('SELECT * FROM public.v_painel_retirada ORDER BY numero_pedido')
    );
    return rows;
  };
  const linha = async (numero) => (await lerPainel()).find(r => r.numero_pedido === numero);

  beforeAll(async () => {
    db = await createE2EDatabase();
    await db.exec(`
      INSERT INTO public.mesas (codigo, descricao, ativo)
      VALUES ('BALCAO', 'Balcão', true), ('RETIRADA', 'Retirada', true), ('M17', 'Mesa 17', true)
      ON CONFLICT (codigo) DO NOTHING;
    `);
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  it('CA01: pedido concluído pela cozinha (concluido_em, sem pronto_em) chega com horário de pronto', async () => {
    const id = await criarPedido(1701);
    await db.query(
      `INSERT INTO public.pedido_itens (pedido_id, produto_id, nome_produto, quantidade, preco_unitario)
       VALUES ($1, 'cafe-170', 'Café', 1, 10)`,
      [id]
    );

    expect(await linha(1701)).toMatchObject({ status: 'pendente', pronto_em: null });

    // É o que a conclusão no KDS faz: marca os itens e o gatilho conclui o pedido
    await db.query('UPDATE public.pedido_itens SET pronto_em = now() WHERE pedido_id = $1', [id]);

    const { rows } = await db.query('SELECT pronto_em, concluido_em FROM public.pedidos WHERE id = $1', [id]);
    expect(rows[0].pronto_em).toBeNull();
    expect(rows[0].concluido_em).not.toBeNull();

    const noPainel = await linha(1701);
    expect(noPainel.status).toBe('concluido');
    expect(new Date(noPainel.pronto_em).getTime()).toBe(new Date(rows[0].concluido_em).getTime());
  });

  it('CA01: pronto_em do pedido, quando existe, tem precedência', async () => {
    await criarPedido(1702, {
      status: 'concluido',
      pronto_em: '2026-01-01T10:00:00Z',
      concluido_em: '2026-01-01T11:00:00Z'
    });
    expect(new Date((await linha(1702)).pronto_em).toISOString()).toBe('2026-01-01T10:00:00.000Z');
  });

  it('CA03: entregue e cancelado não aparecem', async () => {
    await criarPedido(1703, { status: 'entregue', concluido_em: new Date().toISOString() });
    await criarPedido(1704, { status: 'cancelado' });
    expect(await linha(1703)).toBeUndefined();
    expect(await linha(1704)).toBeUndefined();
  });

  it('CA06: eh_mesa distingue mesa de balcão, viagem e retirada', async () => {
    await criarPedido(1705, { mesa_codigo: 'M17', para_viagem: false });
    await criarPedido(1706, { mesa_codigo: 'M17', para_viagem: true });
    await criarPedido(1707, { mesa_codigo: 'BALCAO', para_viagem: false });
    await criarPedido(1708, { mesa_codigo: 'RETIRADA', para_viagem: false });
    await criarPedido(1709, { mesa_codigo: 'BALCÃO', para_viagem: false });

    expect((await linha(1705)).eh_mesa).toBe(true);
    for (const numero of [1706, 1707, 1708, 1709]) {
      expect((await linha(numero)).eh_mesa, `pedido ${numero}`).toBe(false);
    }
  });

  it.each([['anon', ANON], ['authenticated', AUTENTICADO]])(
    'CA11: %s recebe só as colunas mínimas, com apenas o primeiro nome',
    async (_papel, claims) => {
      const rows = await lerPainel(claims);
      expect(rows.length).toBeGreaterThan(0);
      expect(Object.keys(rows[0]).sort()).toEqual([...COLUNAS].sort());
      expect(rows.every(r => r.primeiro_nome === 'Maria')).toBe(true);
    }
  );

  it.each([
    ['INSERT', 'INSERT INTO public.v_painel_retirada (numero_pedido) VALUES (1)'],
    ['UPDATE', "UPDATE public.v_painel_retirada SET status = 'cancelado'"],
    ['DELETE', 'DELETE FROM public.v_painel_retirada']
  ])('CA11 / RNF02: %s é negado para anon e authenticated', async (_nome, sql) => {
    for (const claims of [ANON, AUTENTICADO]) {
      await expect(db.withJwtClaims(claims, tx => tx.query(sql))).rejects.toThrow(/permission denied/i);
    }
  });

  it('rollback volta às 4 colunas sem reabrir escrita, e a migration pode ser reaplicada', async () => {
    const ler = (arquivo) => fs.readFileSync(`supabase/${arquivo}`, 'utf8');
    const conferir = async (colunas) => {
      const rows = await lerPainel();
      expect(Object.keys(rows[0]).sort()).toEqual([...colunas].sort());
      await expect(db.withJwtClaims(ANON, tx => tx.query('DELETE FROM public.v_painel_retirada')))
        .rejects.toThrow(/permission denied/i);
    };

    await db.exec(ler('rollback/rollback_caf_000170.sql'));
    await conferir(COLUNAS.filter(c => c !== 'eh_mesa'));

    await db.exec(ler('migration_caf_000170_painel_retirada.sql'));
    await db.exec(ler('migration_caf_000170_painel_retirada.sql'));
    await conferir(COLUNAS);
  });
});
