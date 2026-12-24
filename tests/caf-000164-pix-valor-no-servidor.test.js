import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createE2EDatabase } from '../scripts/e2e-db.mjs';
import { criarClienteDoChamador } from '../supabase/functions/pix-criar-cobranca/index.ts';

const ADMIN_ID = '00000000-0000-0000-0000-000000000001';
const ADMIN = { sub: ADMIN_ID, role: 'authenticated' };
const ANON = { role: 'anon' };

describe('CAF-000164: o valor da cobrança Pix é decidido pelo servidor', () => {
  let db;
  let numero = 700;
  let mesa;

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
    const { rows } = await db.query('SELECT codigo FROM public.mesas ORDER BY 1 LIMIT 1');
    mesa = rows[0].codigo;
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  const criarPedido = async (total, { status = 'aguardando_pagamento', pagamento = 'pendente' } = {}) => {
    const { rows } = await db.query(
      `INSERT INTO public.pedidos (numero_pedido, mesa_codigo, status, status_pagamento, total, cliente_nome)
       VALUES ($1, $2, $3, $4, $5, 'Teste') RETURNING id`,
      [++numero, mesa, status, pagamento, total]
    );
    return rows[0].id;
  };

  const criarCobranca = async (claims, args) => {
    const nomes = Object.keys(args);
    const sql = `SELECT public.criar_cobranca_pix(${nomes.map((n, i) => `${n} := $${i + 1}`).join(', ')}) AS r`;
    const { rows } = await db.withJwtClaims(claims, tx => tx.query(sql, Object.values(args)));
    return rows[0].r;
  };

  const pagar = async (txid, valor) => {
    const { rows } = await db.withJwtClaims({ role: 'service_role' }, tx =>
      tx.query('SELECT public.processar_webhook_pix($1, $2, $3) AS r', [txid, `psp-${txid}`, valor])
    );
    return rows[0].r;
  };

  const pedido = async id => {
    const { rows } = await db.query('SELECT status, status_pagamento, mesa_codigo FROM public.pedidos WHERE id = $1', [id]);
    return rows[0];
  };

  it('CA01: visitante não cria cobrança com valor menor que o total', async () => {
    const id = await criarPedido(80);
    await expect(criarCobranca(ANON, { p_pedido_id: id, p_valor: 0.01 }))
      .rejects.toThrow(/diverge do total/i);
  });

  it('CA01: sem informar valor, a cobrança usa o total do pedido', async () => {
    const id = await criarPedido(80);
    const cobranca = await criarCobranca(ANON, { p_pedido_id: id });
    expect(Number(cobranca.valor)).toBe(80);
  });

  it('CA01: a equipe também não cobra valor diferente do total em cobrança de pedido', async () => {
    const id = await criarPedido(30);
    await expect(criarCobranca(ADMIN, { p_pedido_id: id, p_valor: 10 }))
      .rejects.toThrow(/diverge do total/i);
  });

  it.each([
    ['cancelado', { status: 'cancelado' }],
    ['já pago', { pagamento: 'pago' }]
  ])('CA01: pedido %s não gera cobrança', async (_nome, opcoes) => {
    const id = await criarPedido(20, opcoes);
    await expect(criarCobranca(ANON, { p_pedido_id: id })).rejects.toThrow(/não pode ser cobrado/i);
  });

  it.each([
    ['sem pedido', { p_valor: 5, p_canal: 'totem' }],
    ['de mesa', { p_mesa_codigo: 'M-01', p_valor: 5, p_canal: 'pdv' }]
  ])('CA02: visitante não cria cobrança %s', async (_nome, args) => {
    await expect(criarCobranca(ANON, args)).rejects.toThrow(/restrita à equipe|não encontrado/i);
  });

  it('CA02: visitante não usa canal pdv nem envia dados de fechamento', async () => {
    const id = await criarPedido(40);
    await expect(criarCobranca(ANON, { p_pedido_id: id, p_canal: 'pdv' }))
      .rejects.toThrow(/restrita à equipe/i);
    await expect(criarCobranca(ANON, { p_pedido_id: id, p_fechamento_payload: '{"desconto_manual": 39}' }))
      .rejects.toThrow(/restrita à equipe/i);
  });

  it('CA02: a mesa informada pelo visitante é ignorada em favor da mesa do pedido', async () => {
    const id = await criarPedido(12);
    const cobranca = await criarCobranca(ANON, { p_pedido_id: id, p_mesa_codigo: 'OUTRA' });
    expect(cobranca.mesa_codigo).toBe(mesa);
  });

  it('CA03: a equipe continua cobrando parte da conta de uma mesa', async () => {
    const cobranca = await criarCobranca(ADMIN, {
      p_mesa_codigo: mesa, p_valor: 15, p_canal: 'pdv', p_parte_nome: 'Parte 1'
    });
    expect(Number(cobranca.valor)).toBe(15);
  });

  it('CA04: pagamento menor que o total atual do pedido vai para conferência', async () => {
    const id = await criarPedido(25);
    const cobranca = await criarCobranca(ANON, { p_pedido_id: id });
    await db.query('UPDATE public.pedidos SET total = 60 WHERE id = $1', [id]);

    const resposta = await pagar(cobranca.txid, 25);

    expect(resposta).toMatchObject({ sucesso: false, status: 'divergente', motivo: 'VALOR_MENOR_QUE_PEDIDO' });
    expect((await pedido(id)).status_pagamento).toBe('pendente');
  });

  it('CA04: pagamento do total confirma o pedido', async () => {
    const id = await criarPedido(33);
    const cobranca = await criarCobranca(ANON, { p_pedido_id: id });

    expect(await pagar(cobranca.txid, 33)).toMatchObject({ sucesso: true, status: 'pago' });
    expect(await pedido(id)).toMatchObject({ status: 'pendente', status_pagamento: 'pago' });
  });
});

describe('CAF-000164: a edge function chama o banco como quem a invocou', () => {
  const env = nome => ({ SUPABASE_URL: 'https://projeto.test', SUPABASE_ANON_KEY: 'chave-anon' })[nome];
  const requisicao = headers => new Request('http://localhost/pix-criar-cobranca', { method: 'POST', headers });

  it('CA05: repassa o token do chamador e usa a chave anônima, nunca a service role', () => {
    const createClient = vi.fn(() => ({}));
    criarClienteDoChamador(createClient, env, requisicao({ Authorization: 'Bearer token-do-barista' }));

    expect(createClient).toHaveBeenCalledWith('https://projeto.test', 'chave-anon', {
      global: { headers: { Authorization: 'Bearer token-do-barista' } }
    });
  });

  it('CA05: sem cabeçalho, o chamador é tratado como anônimo', () => {
    const createClient = vi.fn(() => ({}));
    criarClienteDoChamador(createClient, env, requisicao({}));

    expect(createClient.mock.calls[0][2].global.headers.Authorization).toBe('Bearer chave-anon');
  });
});
