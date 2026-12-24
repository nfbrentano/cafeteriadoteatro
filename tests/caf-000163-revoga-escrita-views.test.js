import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createE2EDatabase } from '../scripts/e2e-db.mjs';

const ADMIN_ID = '00000000-0000-0000-0000-000000000001';
const ADMIN = { sub: ADMIN_ID, role: 'authenticated' };
const ANON = { role: 'anon' };

describe('CAF-000163: views do schema public são somente leitura para anon e authenticated', () => {
  let db;
  let pedidoId;

  beforeAll(async () => {
    db = await createE2EDatabase();

    await db.exec(`
      INSERT INTO auth.users (id, aud, role, email)
      VALUES ('${ADMIN_ID}', 'authenticated', 'authenticated', 'admin@e2e.local')
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO public.perfis (id, nome, role, ativo)
      VALUES ('${ADMIN_ID}', 'Admin', 'admin', true)
      ON CONFLICT (id) DO UPDATE SET role = 'admin', ativo = true;
    `);

    const { rows } = await db.query(`
      INSERT INTO public.pedidos (numero_pedido, mesa_codigo, status, total, cliente_nome)
      VALUES (901, (SELECT codigo FROM public.mesas ORDER BY 1 LIMIT 1), 'pendente', 50, 'Teste')
      RETURNING id
    `);
    pedidoId = rows[0].id;
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  const statusDoPedido = async () => {
    const { rows } = await db.query('SELECT status FROM public.pedidos WHERE id = $1', [pedidoId]);
    return rows[0]?.status;
  };

  it('CA01: nenhuma view permite INSERT, UPDATE, DELETE ou TRUNCATE', async () => {
    const { rows } = await db.query(`
      SELECT c.relname AS view, r.papel, p.privilegio
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(papel)
      CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS p(privilegio)
      WHERE n.nspname = 'public'
        AND c.relkind = 'v'
        AND has_table_privilege(r.papel, c.oid, p.privilegio)
      ORDER BY 1, 2, 3
    `);
    expect(rows).toEqual([]);
  });

  it.each([
    ['UPDATE no painel de retirada', "UPDATE public.v_painel_retirada SET status = 'cancelado'"],
    ['DELETE no painel de retirada', 'DELETE FROM public.v_painel_retirada'],
    ['UPDATE na revisão de alergênicos', "UPDATE public.v_produtos_revisao_alergenicos SET produto_nome = 'x'"],
    ['DELETE na revisão de alergênicos', 'DELETE FROM public.v_produtos_revisao_alergenicos'],
    ['DELETE em totem_sugestoes', 'DELETE FROM public.totem_sugestoes']
  ])('CA02: anônimo recebe permission denied em %s', async (_nome, sql) => {
    await expect(db.withJwtClaims(ANON, tx => tx.query(sql))).rejects.toThrow(/permission denied/i);
    expect(await statusDoPedido()).toBe('pendente');
  });

  it('CA03: anônimo continua lendo o painel de retirada', async () => {
    const { rows } = await db.withJwtClaims(ANON, tx =>
      tx.query('SELECT numero_pedido FROM public.v_painel_retirada WHERE numero_pedido = 901')
    );
    expect(rows).toHaveLength(1);
  });

  it('CA03: admin continua mantendo as regras de sugestão pela tabela', async () => {
    const { rows } = await db.withJwtClaims(ADMIN, tx => tx.query(`
      INSERT INTO public.sugestoes_regras (produto_sugerido_id, frase_destaque)
      SELECT id, 'Teste 163' FROM public.produtos ORDER BY id LIMIT 1
      RETURNING id
    `));
    expect(rows).toHaveLength(1);
  });
});
