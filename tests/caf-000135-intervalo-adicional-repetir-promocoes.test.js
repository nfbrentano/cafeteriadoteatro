// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import 'fake-indexeddb/auto';

import { createE2EDatabase } from '../scripts/e2e-db.mjs';
import { calcularChecksum } from '../scripts/db-migrate.mjs';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import { setupPedidosPage, getDefaultMockData } from './helpers/pedidos-page.js';
import { estadoPDV, resetarEstadoPDV } from '../js/pdv/estado.js';
import {
  isPedidoLiberadoParaKds,
  obterNumeroOrigemPedido
} from '../js/utils/kds-regras.js';

const BARISTA_ID = '00000000-0000-0000-0000-000000000135';
const BARISTA_CLAIMS = {
  sub: BARISTA_ID,
  role: 'authenticated',
  email: 'barista135@e2e.local',
  name: 'Barista 135'
};

function criarMockIframesCaptura(doc = document) {
  const origCreateElement = doc.createElement.bind(doc);
  const trabalhos = [];
  const spy = vi.spyOn(doc, 'createElement').mockImplementation((tag, ...args) => {
    if (String(tag).toLowerCase() === 'iframe') {
      const el = origCreateElement('div');
      const job = { html: '', printed: false };
      el.contentWindow = {
        document: {
          open: vi.fn(),
          write: vi.fn((html) => { job.html += html; }),
          close: vi.fn()
        },
        focus: vi.fn(),
        print: vi.fn(() => { job.printed = true; }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      };
      trabalhos.push(job);
      return el;
    }
    return origCreateElement(tag, ...args);
  });
  return { spy, trabalhos };
}

describe('CAF-000135 — Intervalo, Adicional, Repetir Rodada e Promoções', () => {
  // ============================================================================
  // BLOCO 1: BANCO REAL (PGlite) — CT01, CT03, CT04, CT09 (CA01, CA03, CA04, CA05, CA09)
  // ============================================================================
  describe('Banco de Dados (PGlite): criar_pedido, aplicar_promocoes_pedido e simular_promocoes', () => {
    let db;

    beforeAll(async () => {
      db = await createE2EDatabase();
      await db.client.query(`
        INSERT INTO auth.users (id, aud, role, email)
        VALUES ($1, 'authenticated', 'authenticated', 'barista135@e2e.local')
        ON CONFLICT (id) DO NOTHING
      `, [BARISTA_ID]);

      await db.client.query(`
        INSERT INTO public.perfis (id, nome, role, ativo)
        VALUES ($1, 'Barista 135', 'barista', true)
        ON CONFLICT (id) DO UPDATE SET role = 'barista', ativo = true
      `, [BARISTA_ID]);

      await db.client.query(`
        INSERT INTO public.mesas (codigo, descricao, ativo)
        VALUES
          ('M05', 'Mesa 05', true),
          ('5', 'Mesa 5', true),
          ('9', 'Mesa 9', true)
        ON CONFLICT (codigo) DO NOTHING
      `);

      await db.client.query(`
        INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
        VALUES ('cat-salg-135', 'Salgados 135', 'cozinha', true, 50)
        ON CONFLICT (id) DO NOTHING
      `);

      await db.client.query(`
        INSERT INTO public.produtos (id, nome, preco, categoria_id, tipo_montagem, ativo, disponivel)
        VALUES
          ('coxinha-135', 'Coxinha', 8.00, 'cat-salg-135', 'simples', true, true),
          ('empada-135', 'Empada', 10.00, 'cat-salg-135', 'simples', true, true),
          ('crepe-mm-135', 'Crepe Meio a Meio', 20.00, 'cat-salg-135', 'meio_a_meio', true, true),
          ('sabor-frango-135', 'Crepe Frango', 22.00, 'cat-salg-135', 'simples', true, true),
          ('sabor-nutella-135', 'Crepe Nutella', 26.00, 'cat-salg-135', 'simples', true, true)
        ON CONFLICT (id) DO UPDATE SET
          preco = EXCLUDED.preco,
          categoria_id = EXCLUDED.categoria_id,
          tipo_montagem = EXCLUDED.tipo_montagem,
          ativo = true,
          disponivel = true
      `);
    }, 60000);

    afterAll(async () => {
      if (db) await db.close();
    });

    it('manifesto registra migration 135 com checksum íntegro e rollback existente', () => {
      const manifestPath = path.resolve(process.cwd(), 'supabase/migrations.manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const entry = manifest.migrations.find(m => m.versao === '135');
      expect(entry).toBeDefined();
      expect(entry.arquivo).toBe('migration_caf_000135_intervalo_adicional_promocoes.sql');
      const sql = fs.readFileSync(path.resolve(process.cwd(), 'supabase', entry.arquivo), 'utf8');
      expect(calcularChecksum(sql)).toBe(entry.checksum);
      expect(fs.existsSync(path.resolve(process.cwd(), 'supabase/rollback', entry.rollback))).toBe(true);
    });

    it('CA01 / CT01: criar_pedido grava is_intervalo = true e retirada_em futuro no dia operacional SP', async () => {
      const res = await db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
        // Escolhe horário futuro garantido dentro do dia operacional atual em America/Sao_Paulo
        const { rows: [bounds] } = await client.query(`
          SELECT
            NOW() AS agora,
            public.fn_fim_dia_sp() AS fim_sp,
            LEAST(NOW() + INTERVAL '5 minutes', public.fn_fim_dia_sp() - INTERVAL '1 second') AS retirada_valida
        `);

        const retiradaIso = new Date(bounds.retirada_valida).toISOString();
        const { rows: [rpcRow] } = await client.query(
          `SELECT public.criar_pedido($1::jsonb) AS res`,
          [JSON.stringify({
            mesa_codigo: 'M05',
            is_intervalo: true,
            retirada_em: retiradaIso,
            itens: [{ produto_id: 'coxinha-135', quantidade: 1 }]
          })]
        );

        const pedidoId = rpcRow.res.id;
        const { rows: [pedido] } = await client.query(
          `SELECT id, is_intervalo, retirada_em, pedido_origem_id FROM public.pedidos WHERE id = $1`,
          [pedidoId]
        );
        return { pedido, retiradaIso };
      });

      expect(res.pedido.is_intervalo).toBe(true);
      expect(new Date(res.pedido.retirada_em).getTime()).toBe(new Date(res.retiradaIso).getTime());
      expect(res.pedido.pedido_origem_id).toBeNull();
    });

    it('CA01 (negativo): criar_pedido recusa retirada_em no passado ou fora do dia operacional', async () => {
      await expect(
        db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
          const passado = new Date(Date.now() - 10 * 60 * 1000).toISOString();
          await client.query(
            `SELECT public.criar_pedido($1::jsonb)`,
            [JSON.stringify({
              mesa_codigo: 'M05',
              is_intervalo: true,
              retirada_em: passado,
              itens: [{ produto_id: 'coxinha-135', quantidade: 1 }]
            })]
          );
        })
      ).rejects.toThrow(/futuro/i);

      await expect(
        db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
          const amanha = new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString();
          await client.query(
            `SELECT public.criar_pedido($1::jsonb)`,
            [JSON.stringify({
              mesa_codigo: 'M05',
              is_intervalo: true,
              retirada_em: amanha,
              itens: [{ produto_id: 'coxinha-135', quantidade: 1 }]
            })]
          );
        })
      ).rejects.toThrow(/dia operacional/i);
    });

    it('CA03 / CT01 / RNF01: payload antigo sem retirada_em, is_intervalo e pedido_origem_id funciona normalmente', async () => {
      const pedido = await db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
        const { rows: [rpcRow] } = await client.query(
          `SELECT public.criar_pedido($1::jsonb) AS res`,
          [JSON.stringify({
            mesa_codigo: 'M05',
            itens: [{ produto_id: 'coxinha-135', quantidade: 2 }]
          })]
        );
        const { rows: [row] } = await client.query(
          `SELECT is_intervalo, retirada_em, pedido_origem_id, total FROM public.pedidos WHERE id = $1`,
          [rpcRow.res.id]
        );
        return row;
      });

      expect(pedido.is_intervalo).toBe(false);
      expect(pedido.retirada_em).toBeNull();
      expect(pedido.pedido_origem_id).toBeNull();
      expect(Number(pedido.total)).toBe(16);
    });

    it('CA04 / CT03: criar_pedido grava pedido_origem_id quando origem existe, é da mesma mesa e não está cancelada', async () => {
      const pedidoAdicional = await db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
        await client.query(`
          INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total)
          VALUES (4567, 120, '5', 'pendente', 8.00)
          ON CONFLICT (id) DO UPDATE SET numero_pedido = 120, mesa_codigo = '5', status = 'pendente'
        `);

        const { rows: [rpcRow] } = await client.query(
          `SELECT public.criar_pedido($1::jsonb) AS res`,
          [JSON.stringify({
            mesa_codigo: '5',
            pedido_origem_id: 4567,
            itens: [{ produto_id: 'empada-135', quantidade: 1 }]
          })]
        );

        const { rows: [row] } = await client.query(
          `SELECT id, mesa_codigo, pedido_origem_id FROM public.pedidos WHERE id = $1`,
          [rpcRow.res.id]
        );
        return row;
      });

      expect(Number(pedidoAdicional.pedido_origem_id)).toBe(4567);
      expect(pedidoAdicional.mesa_codigo).toBe('5');
    });

    it('CA05 / CT04: criar_pedido recusa pedido_origem_id de outra mesa, inexistente ou cancelado', async () => {
      // Prepara pedido ativo na mesa 5 e pedido cancelado na mesa 5
      await db.client.query(`
        INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total)
        VALUES
          (4568, 121, '5', 'pendente', 8.00),
          (4569, 122, '5', 'cancelado', 8.00)
        ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, mesa_codigo = EXCLUDED.mesa_codigo
      `);

      // 1. Outra mesa
      await expect(
        db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
          await client.query(
            `SELECT public.criar_pedido($1::jsonb)`,
            [JSON.stringify({
              mesa_codigo: '9',
              pedido_origem_id: 4568,
              itens: [{ produto_id: 'coxinha-135', quantidade: 1 }]
            })]
          );
        })
      ).rejects.toThrow(/outra mesa/i);

      // 2. Inexistente
      await expect(
        db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
          await client.query(
            `SELECT public.criar_pedido($1::jsonb)`,
            [JSON.stringify({
              mesa_codigo: '5',
              pedido_origem_id: 987654321,
              itens: [{ produto_id: 'coxinha-135', quantidade: 1 }]
            })]
          );
        })
      ).rejects.toThrow(/não encontrado/i);

      // 3. Cancelado
      await expect(
        db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
          await client.query(
            `SELECT public.criar_pedido($1::jsonb)`,
            [JSON.stringify({
              mesa_codigo: '5',
              pedido_origem_id: 4569,
              itens: [{ produto_id: 'coxinha-135', quantidade: 1 }]
            })]
          );
        })
      ).rejects.toThrow(/cancelado/i);
    });

    it('CA07 (servidor): criar_pedido aceita meio a meio com 2 sabores e grava pedido_item_sabores', async () => {
      const resultado = await db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
        const { rows: [rpcRow] } = await client.query(
          `SELECT public.criar_pedido($1::jsonb) AS res`,
          [JSON.stringify({
            mesa_codigo: '5',
            itens: [{
              produto_id: 'crepe-mm-135',
              quantidade: 1,
              sabores: [
                { lado: 'salgado', produto_id: 'sabor-frango-135' },
                { lado: 'doce', produto_id: 'sabor-nutella-135' }
              ]
            }]
          })]
        );

        const { rows: sabores } = await client.query(`
          SELECT pis.lado, pis.produto_id, pis.nome, pis.preco
          FROM public.pedido_item_sabores pis
          JOIN public.pedido_itens pi ON pi.id = pis.pedido_item_id
          WHERE pi.pedido_id = $1
          ORDER BY pis.lado ASC
        `, [rpcRow.res.id]);

        return { total: Number(rpcRow.res.total), sabores };
      });

      // (22 * 0.5) + (26 * 0.5) = 11 + 13 = 24
      expect(resultado.total).toBe(24);
      expect(resultado.sabores).toHaveLength(2);
      expect(resultado.sabores.map(s => s.produto_id).sort()).toEqual(['sabor-frango-135', 'sabor-nutella-135']);
    });

    it('CA09 / CT09: simular_promocoes e criar_pedido calculam o mesmo desconto (2 coxinhas + 1 empada = R$ 0; 3 coxinhas = R$ 8)', async () => {
      // Configura promoção Leve 3 Pague 2 na categoria Salgados 135 ativa todos os dias (via superuser)
      await db.client.query(`
        INSERT INTO public.promocoes (id, nome, tipo, qtd_compra, qtd_leva, dias_semana, ativo, ordem)
        VALUES (88135, 'Leve 3 Pague 2 Salgados', 'compre_leve', 2, 3, ARRAY[0,1,2,3,4,5,6], true, 1)
        ON CONFLICT (id) DO UPDATE SET ativo = true, qtd_compra = 2, qtd_leva = 3, dias_semana = ARRAY[0,1,2,3,4,5,6]
      `);
      await db.client.query(`DELETE FROM public.promocao_itens WHERE promocao_id = 88135`);
      await db.client.query(`INSERT INTO public.promocao_itens (promocao_id, categoria_id) VALUES (88135, 'cat-salg-135')`);

      const resultado = await db.withJwtClaims(BARISTA_CLAIMS, async (client) => {
        // Caso A: 2 coxinhas (R$ 8) + 1 empada (R$ 10) -> subtotal R$ 26, desconto R$ 0
        const itensMistos = [
          { index: 0, produto_id: 'coxinha-135', quantidade: 2 },
          { index: 1, produto_id: 'empada-135', quantidade: 1 }
        ];
        const { rows: [simMisto] } = await client.query(
          `SELECT public.simular_promocoes($1::jsonb) AS res`,
          [JSON.stringify(itensMistos)]
        );
        const { rows: [pedMisto] } = await client.query(
          `SELECT public.criar_pedido($1::jsonb) AS res`,
          [JSON.stringify({ mesa_codigo: 'M05', itens: itensMistos })]
        );
        const { rows: [descMisto] } = await client.query(
          `SELECT COALESCE(SUM(desconto), 0) AS total_desc FROM public.pedido_itens WHERE pedido_id = $1`,
          [pedMisto.res.id]
        );

        // Caso B: 3 coxinhas (R$ 8) -> subtotal R$ 24, desconto R$ 8, total R$ 16
        const itens3Coxinhas = [
          { index: 0, produto_id: 'coxinha-135', quantidade: 3 }
        ];
        const { rows: [sim3] } = await client.query(
          `SELECT public.simular_promocoes($1::jsonb) AS res`,
          [JSON.stringify(itens3Coxinhas)]
        );
        const { rows: [ped3] } = await client.query(
          `SELECT public.criar_pedido($1::jsonb) AS res`,
          [JSON.stringify({ mesa_codigo: 'M05', itens: itens3Coxinhas })]
        );
        const { rows: [desc3] } = await client.query(
          `SELECT COALESCE(SUM(desconto), 0) AS total_desc FROM public.pedido_itens WHERE pedido_id = $1`,
          [ped3.res.id]
        );

        return {
          simMisto: simMisto.res,
          pedMistoTotal: Number(pedMisto.res.total),
          descMisto: Number(descMisto.total_desc),
          sim3: sim3.res,
          ped3Total: Number(ped3.res.total),
          desc3: Number(desc3.total_desc)
        };
      });

      // 2 coxinhas + 1 empada: 0 de desconto nos dois lados
      expect(Number(resultado.simMisto.total_desconto)).toBe(0);
      expect(resultado.descMisto).toBe(0);
      expect(resultado.pedMistoTotal).toBe(26);

      // 3 coxinhas: R$ 8,00 de desconto nos dois lados
      expect(Number(resultado.sim3.total_desconto)).toBe(8);
      expect(resultado.desc3).toBe(8);
      expect(resultado.ped3Total).toBe(16);
    });
  });

  // ============================================================================
  // BLOCO 2: RETENÇÃO NO KDS (CT02 — CA02)
  // ============================================================================
  describe('Retenção no KDS com relógio fixo (CA02 / CT02)', () => {
    it('pedido para intervalo às 21h30 com antecedência de 20 min fica oculto às 20h55 e aparece às 21h10', () => {
      const pedidoIntervalo = {
        id: 5001,
        status: 'pendente',
        is_intervalo: true,
        retirada_em: '2026-12-13T21:30:00-03:00'
      };

      const as20h55 = new Date('2026-12-13T20:55:00-03:00').getTime();
      const as21h09 = new Date('2026-12-13T21:09:59-03:00').getTime();
      const as21h10 = new Date('2026-12-13T21:10:00-03:00').getTime();

      expect(isPedidoLiberadoParaKds(pedidoIntervalo, { agora: as20h55, antecedenciaMin: 20 })).toBe(false);
      expect(isPedidoLiberadoParaKds(pedidoIntervalo, { agora: as21h09, antecedenciaMin: 20 })).toBe(false);
      expect(isPedidoLiberadoParaKds(pedidoIntervalo, { agora: as21h10, antecedenciaMin: 20 })).toBe(true);
    });

    it('pedido sem retirada_em é liberado imediatamente para o KDS', () => {
      expect(isPedidoLiberadoParaKds({ id: 5002, status: 'pendente', retirada_em: null })).toBe(true);
    });

    it('obterNumeroOrigemPedido prioriza numero_pedido do original sobre pedido_origem_id', () => {
      expect(obterNumeroOrigemPedido({ pedido_origem_id: 4567, pedido_origem: { id: 4567, numero_pedido: 120 } })).toBe(120);
      expect(obterNumeroOrigemPedido({ pedido_origem_id: 4567 }, [{ id: 4567, numero_pedido: 120 }])).toBe(120);
      expect(obterNumeroOrigemPedido({ pedido_origem_id: 4567 }, [])).toBe(4567);
    });
  });

  // ============================================================================
  // BLOCO 3: INTEGRAÇÃO PDV (CT05, CT07, CT08, CT09, CT10 — CA01, CA04, CA07-CA10)
  // ============================================================================
  describe('Integração PDV (mesas.js + carrinho.js + realtime.js)', () => {
    let env;

    afterEach(() => {
      vi.useRealTimers();
      if (env) {
        if (typeof env.cleanup === 'function') env.cleanup();
        else if (env.harness && typeof env.harness.cleanup === 'function') env.harness.cleanup();
        env = null;
      }
      resetarEstadoPDV();
    });

    it('CA04 / CT05 / RF03: "Adicionar itens" envia ultimoPedido.id (4567) como pedido_origem_id e não envia is_adicional', async () => {
      let capturedPayload = null;
      const mockData = getDefaultMockData({
        mesas: [{ id: 'm5', codigo: '5', status: 'ocupada', ativo: true }],
        pedidos: [{
          id: 4567,
          numero_pedido: 120,
          mesa_codigo: '5',
          status: 'pendente',
          status_pagamento: 'pendente',
          total: 8.0,
          created_at: new Date().toISOString(),
          pedido_itens: [{
            id: 901,
            produto_id: 'p1',
            nome_produto: 'Espresso',
            quantidade: 1,
            preco_unitario: 8.0,
            cancelado: false,
            pedido_item_adicionais: [],
            pedido_item_sabores: []
          }]
        }]
      });

      env = await setupPedidosPage({
        mockData,
        rpcHandlers: {
          criar_pedido: (args) => {
            capturedPayload = args.p_payload;
            return { data: { id: 4568, total: 8.0 }, error: null };
          },
          simular_promocoes: () => ({ data: { total_desconto: 0, descontos: [] }, error: null })
        }
      });

      const mesaSelect = document.getElementById('mesa-select');
      if (mesaSelect && !Array.from(mesaSelect.options).some(o => o.value === '5')) {
        const opt = document.createElement('option');
        opt.value = '5';
        opt.textContent = 'Mesa 5';
        mesaSelect.appendChild(opt);
      }

      estadoPDV.currentSelectedMesaParaConta = {
        mesaCodigo: '5',
        pedidosMesa: mockData.pedidos
      };

      const btnAdicionar = document.getElementById('btn-mesa-adicionar-itens');
      expect(btnAdicionar).toBeTruthy();
      btnAdicionar.click();

      expect(estadoPDV.pedidoOrigemIdAdicao).toBe(4567);

      // Adiciona 1 item e envia
      estadoPDV.cart.push({
        produto: mockData.produtos[0],
        quantidade: 1,
        observacoes: '',
        adicionaisSelecionados: [],
        sabores: null
      });
      estadoPDV.fn.renderCart();

      const btnEnviar = document.getElementById('btn-enviar-pedido');
      btnEnviar.disabled = false;
      btnEnviar.click();
      if (btnEnviar._promessaEnvio) await btnEnviar._promessaEnvio;

      expect(capturedPayload).not.toBeNull();
      expect(capturedPayload.pedido_origem_id).toBe(4567);
      expect(Object.prototype.hasOwnProperty.call(capturedPayload, 'is_adicional')).toBe(false);
    });

    it('CA01 (PDV): pedido marcado "Intervalo" às 20h50 envia is_intervalo=true e retirada_em=hoje 21h30 -03:00', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date('2026-12-13T20:50:00-03:00'));

      let capturedPayload = null;
      const mockData = getDefaultMockData();

      env = await setupPedidosPage({
        mockData,
        rpcHandlers: {
          criar_pedido: (args) => {
            capturedPayload = args.p_payload;
            return { data: { id: 4600, total: 8.0 }, error: null };
          },
          simular_promocoes: () => ({ data: { total_desconto: 0, descontos: [] }, error: null })
        }
      });

      window.espetaculoHojeConfig = { espetaculo_horario_intervalo: '21:30' };
      window.datasSP = { ...(window.datasSP || {}), hojeSP: () => '2026-12-13' };

      const checkIntervalo = document.getElementById('check-pedido-intervalo') || (() => {
        const el = document.createElement('input');
        el.type = 'checkbox';
        el.id = 'check-pedido-intervalo';
        document.body.appendChild(el);
        return el;
      })();
      checkIntervalo.checked = true;

      const mesaSelect = document.getElementById('mesa-select');
      mesaSelect.value = '01';
      estadoPDV.cart.push({
        produto: mockData.produtos[0],
        quantidade: 1,
        observacoes: '',
        adicionaisSelecionados: [],
        sabores: null
      });
      estadoPDV.fn.renderCart();

      const btnEnviar = document.getElementById('btn-enviar-pedido');
      btnEnviar.disabled = false;
      btnEnviar.click();
      if (btnEnviar._promessaEnvio) await btnEnviar._promessaEnvio;

      expect(capturedPayload).not.toBeNull();
      expect(capturedPayload.is_intervalo).toBe(true);
      expect(capturedPayload.retirada_em).toBe(new Date('2026-12-13T21:30:00-03:00').toISOString());
    });

    it('CA07 / CT07: Repetir rodada preserva sabores de produto meio a meio no carrinho e no payload enviado', async () => {
      let capturedPayload = null;
      const mockData = getDefaultMockData({
        produtos: [
          ...getDefaultMockData().produtos,
          { id: 'crepe-mm', nome: 'Crepe Meio a Meio', preco: 20.0, categoria_id: 'c2', tipo_montagem: 'meio_a_meio', ativo: true, disponivel: true },
          { id: 'sabor-1', nome: 'Frango', preco: 22.0, categoria_id: 'c2', tipo_montagem: 'simples', ativo: true, disponivel: true },
          { id: 'sabor-2', nome: 'Nutella', preco: 26.0, categoria_id: 'c2', tipo_montagem: 'simples', ativo: true, disponivel: true }
        ],
        pedidos: [{
          id: 7001,
          numero_pedido: 201,
          mesa_codigo: '01',
          status: 'entregue',
          status_pagamento: 'pendente',
          total: 24.0,
          created_at: new Date().toISOString(),
          pedido_itens: [{
            id: 7101,
            produto_id: 'crepe-mm',
            nome_produto: 'Crepe Meio a Meio',
            quantidade: 1,
            preco_unitario: 24.0,
            cancelado: false,
            cortesia_de_item_id: null,
            pedido_item_adicionais: [],
            pedido_item_sabores: [
              { lado: 'salgado', produto_id: 'sabor-1', nome: 'Frango', preco: 11.0 },
              { lado: 'doce', produto_id: 'sabor-2', nome: 'Nutella', preco: 13.0 }
            ]
          }]
        }]
      });

      env = await setupPedidosPage({
        mockData,
        rpcHandlers: {
          criar_pedido: (args) => {
            capturedPayload = args.p_payload;
            return { data: { id: 7002, total: 24.0 }, error: null };
          },
          simular_promocoes: () => ({ data: { total_desconto: 0, descontos: [] }, error: null })
        }
      });

      // Verifica que loadActivePedidos seleciona pedido_item_sabores (*)
      const selectCapturado = [];
      const origFrom = window.cafeteriaSupabase.from.bind(window.cafeteriaSupabase);
      const fromSpy = vi.spyOn(window.cafeteriaSupabase, 'from').mockImplementation((tbl) => {
        const qb = origFrom(tbl);
        const origSelect = qb.select.bind(qb);
        qb.select = (...args) => {
          selectCapturado.push(String(args[0] || ''));
          return origSelect(...args);
        };
        return qb;
      });
      await estadoPDV.fn.loadActivePedidos();
      fromSpy.mockRestore();
      expect(selectCapturado.some(s => s.includes('pedido_item_sabores'))).toBe(true);

      estadoPDV.currentSelectedMesaParaConta = {
        mesaCodigo: '01',
        pedidosMesa: mockData.pedidos
      };

      const btnRepetir = document.getElementById('btn-mesa-repetir-rodada');
      expect(btnRepetir).toBeTruthy();
      btnRepetir.click();

      expect(estadoPDV.cart).toHaveLength(1);
      expect(estadoPDV.cart[0].sabores).toEqual([
        { lado: 'salgado', produto_id: 'sabor-1', nome: 'Frango' },
        { lado: 'doce', produto_id: 'sabor-2', nome: 'Nutella' }
      ]);

      const btnEnviar = document.getElementById('btn-enviar-pedido');
      btnEnviar.disabled = false;
      btnEnviar.click();
      if (btnEnviar._promessaEnvio) await btnEnviar._promessaEnvio;

      expect(capturedPayload).not.toBeNull();
      expect(capturedPayload.itens[0].sabores).toHaveLength(2);
      expect(capturedPayload.itens[0].sabores.map(s => s.produto_id)).toEqual(['sabor-1', 'sabor-2']);
    });

    it('CA08 / CT08: Repetir rodada ignora itens com cortesia_de_item_id', async () => {
      const mockData = getDefaultMockData({
        pedidos: [{
          id: 7010,
          numero_pedido: 202,
          mesa_codigo: '01',
          status: 'entregue',
          status_pagamento: 'pendente',
          total: 8.0,
          created_at: new Date().toISOString(),
          pedido_itens: [
            {
              id: 7201,
              produto_id: 'p1',
              nome_produto: 'Espresso',
              quantidade: 1,
              preco_unitario: 8.0,
              cancelado: false,
              cortesia_de_item_id: null,
              pedido_item_adicionais: [],
              pedido_item_sabores: []
            },
            {
              id: 7202,
              produto_id: 'p1',
              nome_produto: 'Espresso',
              quantidade: 1,
              preco_unitario: 0.0,
              cancelado: false,
              cortesia_de_item_id: 7201,
              pedido_item_adicionais: [],
              pedido_item_sabores: []
            }
          ]
        }]
      });

      env = await setupPedidosPage({
        mockData,
        rpcHandlers: {
          simular_promocoes: () => ({ data: { total_desconto: 0, descontos: [] }, error: null })
        }
      });

      estadoPDV.currentSelectedMesaParaConta = {
        mesaCodigo: '01',
        pedidosMesa: mockData.pedidos
      };

      document.getElementById('btn-mesa-repetir-rodada').click();

      expect(estadoPDV.cart).toHaveLength(1);
      expect(estadoPDV.cart[0].produto.id).toBe('p1');
      expect(estadoPDV.cart[0].quantidade).toBe(1);
    });

    it('CA09 / CT09 (PDV): prévia de promoção "Leve 3 Pague 2" por categoria não soma produtos diferentes (2 coxinhas + 1 empada = R$ 0 desconto)', async () => {
      const coxinha = { id: 'coxinha', nome: 'Coxinha', preco: 8.0, categoria_id: 'salgados', ativo: true, disponivel: true };
      const empada = { id: 'empada', nome: 'Empada', preco: 10.0, categoria_id: 'salgados', ativo: true, disponivel: true };
      const promoLeve3Pague2 = {
        id: 1,
        nome: 'Leve 3 Pague 2 Salgados',
        tipo: 'compre_leve',
        qtd_compra: 2,
        qtd_leva: 3,
        produto_id: null,
        categoria_id: 'salgados'
      };

      const mockData = getDefaultMockData({
        categorias: [{ id: 'salgados', nome: 'Salgados', ativo: true, ordem: 1 }],
        produtos: [coxinha, empada]
      });

      env = await setupPedidosPage({
        mockData,
        rpcHandlers: {
          simular_promocoes: (args) => {
            // Simula comportamento real do servidor (agrupamento por produto)
            const porProd = new Map();
            (args.p_itens || []).forEach(it => {
              const prev = porProd.get(it.produto_id) || { qtd: 0, idx: it.index };
              prev.qtd += it.quantidade;
              porProd.set(it.produto_id, prev);
            });
            const descontos = [];
            let totalDesc = 0;
            porProd.forEach((g, pid) => {
              const preco = pid === 'coxinha' ? 8 : 10;
              const gratis = Math.floor(g.qtd / 3) * (3 - 2);
              const desc = gratis * preco;
              if (desc > 0) {
                totalDesc += desc;
                descontos.push({
                  item_index: g.idx,
                  produto_id: pid,
                  promocao_id: 1,
                  nome: 'Leve 3 Pague 2 Salgados',
                  tipo: 'compre_leve',
                  qtd_compra: 2,
                  qtd_leva: 3,
                  desconto: desc
                });
              }
            });
            return { data: { total_desconto: totalDesc, descontos }, error: null };
          }
        }
      });

      estadoPDV.activePromos = [promoLeve3Pague2];
      estadoPDV.cart = [
        { produto: coxinha, quantidade: 2, observacoes: '', adicionaisSelecionados: [], sabores: null },
        { produto: empada, quantidade: 1, observacoes: '', adicionaisSelecionados: [], sabores: null }
      ];

      // Cálculo síncrono já bate com o servidor (R$ 26,00)
      expect(estadoPDV.fn.calcularTotalCarrinho()).toBe(26);

      estadoPDV.fn.renderCart();
      if (estadoPDV.promessaSimulacaoPromocoes) await estadoPDV.promessaSimulacaoPromocoes;

      expect(estadoPDV.ultimoTotalCarrinhoCalculado).toBe(26);
      expect(document.getElementById('cart-total-value').textContent).toBe('R$ 26,00');
      expect(estadoPDV.refs.cartItemsContainer.textContent).not.toContain('Promo:');

      // Com 3 coxinhas, aplica R$ 8,00 de desconto -> R$ 16,00
      estadoPDV.cart = [
        { produto: coxinha, quantidade: 3, observacoes: '', adicionaisSelecionados: [], sabores: null }
      ];
      estadoPDV.fn.renderCart();
      if (estadoPDV.promessaSimulacaoPromocoes) await estadoPDV.promessaSimulacaoPromocoes;

      expect(estadoPDV.ultimoTotalCarrinhoCalculado).toBe(16);
      expect(document.getElementById('cart-total-value').textContent).toBe('R$ 16,00');
      expect(estadoPDV.refs.cartItemsContainer.textContent).toContain('- R$ 8,00');
    });

    it('CA10 / CT10 / RNF02: quando RPC simular_promocoes falha, não exibe valor de desconto e mostra "desconto calculado no envio"', async () => {
      const coxinha = { id: 'coxinha', nome: 'Coxinha', preco: 8.0, categoria_id: 'salgados', ativo: true, disponivel: true };
      const promoLeve3Pague2 = {
        id: 1,
        nome: 'Leve 3 Pague 2 Salgados',
        tipo: 'compre_leve',
        qtd_compra: 2,
        qtd_leva: 3,
        produto_id: null,
        categoria_id: 'salgados'
      };

      const mockData = getDefaultMockData({
        categorias: [{ id: 'salgados', nome: 'Salgados', ativo: true, ordem: 1 }],
        produtos: [coxinha]
      });

      env = await setupPedidosPage({
        mockData,
        rpcHandlers: {
          simular_promocoes: () => ({ data: null, error: { message: 'RPC indisponível' } })
        }
      });

      estadoPDV.activePromos = [promoLeve3Pague2];
      estadoPDV.cart = [
        { produto: coxinha, quantidade: 3, observacoes: '', adicionaisSelecionados: [], sabores: null }
      ];

      estadoPDV.fn.renderCart();
      if (estadoPDV.promessaSimulacaoPromocoes) await estadoPDV.promessaSimulacaoPromocoes;

      const containerText = estadoPDV.refs.cartItemsContainer.textContent;
      expect(containerText).toContain('desconto calculado no envio');
      expect(containerText).not.toContain('- R$');
      expect(document.getElementById('cart-total-value').textContent).toBe('R$ 24,00');
    });
  });

  // ============================================================================
  // BLOCO 4: SELO ADICIONAL NO KDS E NA COMANDA (CT06 — CA06, RF04)
  // ============================================================================
  describe('Selo ADICIONAL no KDS (cozinha.js) e na Comanda (pedido-print.js) — CA06 / CT06', () => {
    let harness;
    let iframeMock;

    afterEach(() => {
      if (iframeMock) {
        iframeMock.spy.mockRestore();
        iframeMock = null;
      }
      if (harness) {
        harness.cleanup();
        harness = null;
      }
    });

    it('KDS exibe "ADICIONAL — Mesa 5 (ref. #120)" e escapa HTML malicioso na mesa', async () => {
      const pedidoOriginal = {
        id: 4567,
        numero_pedido: 120,
        mesa_codigo: '5',
        status: 'em_preparo',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        pedido_itens: [{ id: 1, produto_id: 'p1', nome_produto: 'Espresso', quantidade: 1, cancelado: false, estacao: 'bar' }]
      };

      const pedidoAdicional = {
        id: 4568,
        numero_pedido: 125,
        mesa_codigo: '5',
        pedido_origem_id: 4567,
        pedido_origem: { id: 4567, numero_pedido: 120 },
        status: 'pendente',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        pedido_itens: [{ id: 2, produto_id: 'p1', nome_produto: 'Empada', quantidade: 1, cancelado: false, estacao: 'cozinha' }]
      };

      const pedidoAdicionalXss = {
        id: 4569,
        numero_pedido: 126,
        mesa_codigo: '5<img src=x onerror=alert(1)>',
        pedido_origem_id: 4567,
        pedido_origem: { id: 4567, numero_pedido: 120 },
        status: 'pendente',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        pedido_itens: [{ id: 3, produto_id: 'p1', nome_produto: 'Coxinha', quantidade: 1, cancelado: false, estacao: 'cozinha' }]
      };

      const mockSupabase = createSupabaseMock({
        perfis: [{ id: 'u-coz', nome: 'Cozinha', role: 'cozinha', ativo: true }],
        configuracoes_site: [],
        categorias: [{ id: 'c1', nome: 'Salgados', estacao: 'cozinha' }],
        produtos: [{ id: 'p1', nome: 'Empada', categoria_id: 'c1' }],
        pedidos: [pedidoOriginal, pedidoAdicional, pedidoAdicionalXss],
        pedido_impressoes: []
      }, {
        rpcHandlers: {
          get_server_time: () => ({ data: new Date().toISOString(), error: null }),
          travar_impressao_pedido: () => ({ data: false, error: null })
        }
      });
      mockSupabase.auth = {
        getSession: vi.fn(async () => ({ data: { session: { user: { id: 'u-coz', email: 'cozinha@e2e.local' } } }, error: null })),
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
        signOut: vi.fn(async () => ({ error: null }))
      };

      harness = createPageHarness('cozinha.html', { supabase: mockSupabase });

      window.KdsRegras = { isPedidoLiberadoParaKds, obterNumeroOrigemPedido };
      await harness.carregarScript('js/cozinha.js');
      await new Promise(r => setTimeout(r, 100));

      const cardNormal = document.getElementById('pedido-card-4568');
      expect(cardNormal).toBeTruthy();
      expect(cardNormal.querySelector('.pedido-mesa').textContent).toContain('ADICIONAL — Mesa 5 (ref. #120)');
      expect(cardNormal.querySelector('.pedido-mesa').textContent).not.toContain('4567');

      const cardXss = document.getElementById('pedido-card-4569');
      expect(cardXss).toBeTruthy();
      expect(cardXss.querySelector('.pedido-mesa img')).toBeNull();
      expect(cardXss.querySelector('.pedido-mesa').textContent).toContain('ADICIONAL — Mesa 5<img src=x onerror=alert(1)> (ref. #120)');
    });

    it('Comanda (pedido-print.js) exibe "ADICIONAL — Mesa 5 (ref. #120)" com mesa escapada', async () => {
      harness = createPageHarness('cozinha.html', { mockData: {} });
      await harness.carregarScript('js/pedido-print.js');
      window.cafeteriaPrint.configurePrintQueue({ printDelayMs: 5, afterPrintTimeoutMs: 20 });

      iframeMock = criarMockIframesCaptura(document);

      await window.cafeteriaPrint.printPedido(
        {
          id: 4568,
          numero_pedido: 125,
          mesa_codigo: '5',
          pedido_origem_id: 4567,
          pedido_origem: { id: 4567, numero_pedido: 120 },
          created_at: new Date().toISOString(),
          status_pagamento: 'pendente'
        },
        [{ nome_produto: 'Empada', quantidade: 1, preco_unitario: 10, cancelado: false }]
      );

      expect(iframeMock.trabalhos).toHaveLength(1);
      expect(iframeMock.trabalhos[0].html).toContain('ADICIONAL — Mesa 5 (ref. #120)');
      expect(iframeMock.trabalhos[0].html).not.toContain('ref. #4567');

      await window.cafeteriaPrint.printPedido(
        {
          id: 4569,
          numero_pedido: 126,
          mesa_codigo: '5<script>alert(1)</script>',
          pedido_origem_id: 4567,
          pedido_origem_numero: 120,
          created_at: new Date().toISOString(),
          status_pagamento: 'pendente'
        },
        [{ nome_produto: 'Coxinha', quantidade: 1, preco_unitario: 8, cancelado: false }]
      );

      expect(iframeMock.trabalhos).toHaveLength(2);
      expect(iframeMock.trabalhos[1].html).not.toContain('<script>alert(1)</script>');
      expect(iframeMock.trabalhos[1].html).toContain('ADICIONAL — Mesa 5&lt;script&gt;alert(1)&lt;/script&gt; (ref. #120)');
    });
  });
});
