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
import { FilaVoz, criarFilaVoz } from '../js/utils/fila-voz.js';
import {
  calcularInicioSlaPedido,
  calcularEstadoTempoPedido,
  calcularSemaforo,
  ordenarFilaKDS
} from '../js/utils/kds-regras.js';
import {
  ImpressaoTrava,
  isEstacaoComandaConfirmada,
  getEstacoesPendentesImpressao,
  resumirStatusImpressaoPedido
} from '../js/utils/impressao-trava.js';

const ADMIN_ID = '00000000-0000-0000-0000-000000000001';
const COZINHA_ID = '00000000-0000-0000-0000-000000000002';
const ANON_ID = '00000000-0000-0000-0000-000000000099';

const ADMIN_CLAIMS = { sub: ADMIN_ID, role: 'authenticated', email: 'admin@e2e.local' };
const COZINHA_CLAIMS = { sub: COZINHA_ID, role: 'authenticated', email: 'cozinha@e2e.local' };
const ANON_CLAIMS = { sub: ANON_ID, role: 'anon', email: 'anon@e2e.local' };

/**
 * Helper para interceptar criação de novos iframes em Happy DOM sem disparar NotSupportedError de about:blank.
 * Mantém um elemento DOM real (div) com contentWindow isolado por trabalho.
 */
function criarMockIframesPorTrabalho(doc = document, options = {}) {
  const origCreateElement = doc.createElement.bind(doc);
  const trabalhos = [];
  let seq = 0;

  const spy = vi.spyOn(doc, 'createElement').mockImplementation((tag, ...args) => {
    if (String(tag).toLowerCase() === 'iframe') {
      const idx = ++seq;
      const el = origCreateElement('div');
      const listeners = new Map();
      const job = {
        index: idx,
        element: el,
        html: '',
        printed: false,
        listeners
      };

      const dispatchAfterPrint = () => {
        const set = listeners.get('afterprint');
        if (!set) return;
        for (const fn of Array.from(set)) {
          set.delete(fn);
          fn(new Event('afterprint'));
        }
      };

      job.dispatchAfterPrint = dispatchAfterPrint;

      el.contentWindow = {
        document: {
          open: vi.fn(),
          write: vi.fn((html) => {
            job.html += html;
          }),
          close: vi.fn()
        },
        focus: vi.fn(),
        print: vi.fn(() => {
          job.printed = true;
          if (typeof options.onPrint === 'function') {
            options.onPrint(job);
          }
          if (options.autoAfterPrint !== false) {
            setTimeout(dispatchAfterPrint, options.afterPrintDelayMs ?? 0);
          }
        }),
        addEventListener: vi.fn((ev, cb) => {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev).add(cb);
        }),
        removeEventListener: vi.fn((ev, cb) => {
          listeners.get(ev)?.delete(cb);
        })
      };

      trabalhos.push(job);
      return el;
    }
    return origCreateElement(tag, ...args);
  });

  return {
    trabalhos,
    restore: () => spy.mockRestore()
  };
}

function criarMockSpeechSynthesis(options = {}) {
  const spoken = [];
  const cancel = vi.fn();
  const speak = vi.fn((utterance) => {
    spoken.push(utterance);
    if (options.autoEnd !== false) {
      setTimeout(() => {
        if (typeof utterance.onend === 'function') {
          utterance.onend();
        }
      }, options.endDelayMs ?? 15);
    }
  });
  const getVoices = vi.fn(() => [
    { lang: 'pt-BR', name: 'Luciana' }
  ]);

  class MockSpeechSynthesisUtterance {
    constructor(text) {
      this.text = text;
      this.lang = '';
      this.rate = 1;
      this.pitch = 1;
      this.voice = null;
      this.onend = null;
      this.onerror = null;
    }
  }

  return {
    spoken,
    synth: { speak, cancel, getVoices },
    UtteranceClass: MockSpeechSynthesisUtterance
  };
}

function criarSupabaseKdsMock(initialData = {}, rpcHandlers = {}) {
  const mock = createSupabaseMock({
    perfis: [
      { id: COZINHA_ID, nome: 'Chef Cozinha', role: 'cozinha', ativo: true }
    ],
    categorias: [
      { id: 'cat_bar', nome: 'Bebidas', estacao: 'bar', tempo_alvo_min: 5 },
      { id: 'cat_coz', nome: 'Salgados', estacao: 'cozinha', tempo_alvo_min: 15 }
    ],
    produtos: [
      { id: 'prod_cafe', categoria_id: 'cat_bar', tempo_alvo_min: 5 },
      { id: 'prod_croissant', categoria_id: 'cat_coz', tempo_alvo_min: 15 }
    ],
    site_settings: [
      { key: 'tempo_alvo_padrao_min', value: '15' }
    ],
    pedidos: [],
    pedido_impressoes: [],
    ...initialData
  }, {
    rpcHandlers: {
      get_server_time: () => ({ data: new Date().toISOString(), error: null }),
      travar_impressao_pedido: (args, tables) => {
        const list = tables.pedido_impressoes;
        const tipo = args.p_tipo || 'comanda';
        if (tipo === 'reimpressao' || tipo === 'reimpressao_etiqueta') {
          list.push({
            id: list.length + 1,
            pedido_id: args.p_pedido_id,
            estacao: args.p_estacao,
            tipo,
            dispositivo: args.p_dispositivo,
            impresso_em: new Date().toISOString(),
            confirmado_em: null
          });
          return { data: true, error: null };
        }
        const existente = list.find(
          l => l.pedido_id === args.p_pedido_id && l.estacao === args.p_estacao && l.tipo === tipo
        );
        if (!existente) {
          list.push({
            id: list.length + 1,
            pedido_id: args.p_pedido_id,
            estacao: args.p_estacao,
            tipo,
            dispositivo: args.p_dispositivo,
            impresso_em: new Date().toISOString(),
            confirmado_em: null
          });
          return { data: true, error: null };
        }
        if (!existente.confirmado_em && (Date.now() - new Date(existente.impresso_em).getTime()) >= 120000) {
          existente.impresso_em = new Date().toISOString();
          existente.dispositivo = args.p_dispositivo;
          return { data: true, error: null };
        }
        return { data: false, error: null };
      },
      confirmar_impressao_pedido: (args, tables) => {
        const nowIso = new Date().toISOString();
        const list = tables.pedido_impressoes;
        const tipo = args.p_tipo || 'comanda';
        let updated = false;
        list.forEach(l => {
          if (l.pedido_id === args.p_pedido_id && l.estacao === args.p_estacao && l.tipo === tipo && !l.confirmado_em) {
            l.confirmado_em = nowIso;
            updated = true;
          }
          if (tipo === 'reimpressao' && l.pedido_id === args.p_pedido_id && l.tipo === 'comanda' && !l.confirmado_em) {
            if (args.p_estacao === 'todas' || l.estacao === args.p_estacao) {
              l.confirmado_em = nowIso;
            }
          }
        });
        return { data: updated || tipo === 'reimpressao', error: null };
      },
      ...rpcHandlers
    }
  });

  mock.auth = {
    getSession: vi.fn().mockResolvedValue({
      data: {
        session: {
          user: { id: COZINHA_ID, email: 'cozinha@e2e.local' }
        }
      },
      error: null
    }),
    signOut: vi.fn().mockResolvedValue({ error: null })
  };

  return mock;
}

describe('CAF-000134 — KDS e Impressão: Fila Serializada, Trava por Estação, Reconnect, SLA e Voz', () => {
  let db;
  let activeHarnesses = [];

  beforeAll(async () => {
    db = await createE2EDatabase();
    await db.exec(`
      INSERT INTO auth.users (id, aud, role, email) VALUES
        ('${ADMIN_ID}', 'authenticated', 'authenticated', 'admin@e2e.local'),
        ('${COZINHA_ID}', 'authenticated', 'authenticated', 'cozinha@e2e.local')
      ON CONFLICT (id) DO NOTHING;

      DO $$
      DECLARE
        v_admin_cargo_id UUID;
        v_coz_cargo_id UUID;
      BEGIN
        SELECT id INTO v_admin_cargo_id FROM public.cargos WHERE nome = 'Administrador' LIMIT 1;
        SELECT id INTO v_coz_cargo_id FROM public.cargos WHERE nome = 'Cozinha' LIMIT 1;

        INSERT INTO public.perfis (id, nome, role, ativo, cargo_id) VALUES
          ('${ADMIN_ID}', 'Admin Geral', 'admin', true, v_admin_cargo_id),
          ('${COZINHA_ID}', 'Chef Cozinha', 'cozinha', true, v_coz_cargo_id)
        ON CONFLICT (id) DO UPDATE SET
          role = EXCLUDED.role,
          ativo = EXCLUDED.ativo,
          cargo_id = EXCLUDED.cargo_id;
      END $$;
    `);
  }, 60000);

  afterAll(async () => {
    if (db) await db.close();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    resetarEstadoPDV();
    window.cafeteriaPrint?.resetPrintQueue?.();
    activeHarnesses = [];
  });

  afterEach(() => {
    for (const h of activeHarnesses) {
      try {
        h.cleanup?.();
      } catch (_) {}
    }
    activeHarnesses = [];
    window.cafeteriaPrint?.resetPrintQueue?.();
    vi.clearAllTimers();
    vi.useRealTimers();
    resetarEstadoPDV();
    vi.restoreAllMocks();
  });

  // ---------------------------------------------------------------------------
  // CT01 / CA01 & CT02 / CA02: Fila serializada em pedido-print.js
  // ---------------------------------------------------------------------------
  describe('RF01 / RNF01 (CA01, CA02): Fila serializada e novo iframe por trabalho', () => {
    it('CT01 / CA01: pedido misto (bar + cozinha) em tela "todas" imprime 2 comandas distintas e serializadas', async () => {
      localStorage.setItem('cafeteria_kds_auto_print', 'true');
      localStorage.setItem('cafeteria_kds_print_estacao', 'todas');
      localStorage.setItem('cafeteria_kds_device_name', 'KDS-PRINCIPAL');

      const pedidoMisto = {
        id: 1001,
        numero_pedido: 101,
        mesa_codigo: 'M05',
        status: 'pendente',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        total: 25,
        pedido_itens: [
          { id: 1, produto_id: 'prod_cafe', nome_produto: 'Café Espresso', quantidade: 1, preco_unitario: 8, estacao: 'bar', cancelado: false },
          { id: 2, produto_id: 'prod_croissant', nome_produto: 'Croissant de Queijo', quantidade: 1, preco_unitario: 17, estacao: 'cozinha', cancelado: false }
        ]
      };

      const mockSupabase = criarSupabaseKdsMock({ pedidos: [] });
      const harness = createPageHarness('cozinha.html', { supabase: mockSupabase });
      activeHarnesses.push(harness);

      const { trabalhos, restore } = criarMockIframesPorTrabalho(harness.document, { autoAfterPrint: false });
      await harness.carregarScript('js/pedido-print.js');
      harness.window.cafeteriaPrint.configurePrintQueue({ printDelayMs: 20, afterPrintTimeoutMs: 5000 });
      await harness.carregarScript('js/cozinha.js');

      await vi.waitFor(() => expect(typeof harness.window.cozinhaTentarTravarEImprimir).toBe('function'));

      const printPromise = harness.window.cozinhaTentarTravarEImprimir(pedidoMisto, 'comanda');

      // Aguarda primeiro trabalho chamar print()
      await vi.waitFor(() => expect(trabalhos.length).toBe(1));
      await vi.waitFor(() => expect(trabalhos[0].printed).toBe(true));

      // Enquanto o 1o não conclui afterprint, o 2o trabalho NÃO pode ter criado iframe nem chamado print()
      expect(trabalhos[0].html).toContain('COMANDA — COZINHA');
      expect(trabalhos[0].html).toContain('Croissant de Queijo');
      expect(trabalhos[0].html).not.toContain('Café Espresso');
      expect(harness.window.cafeteriaPrint.getPrintQueueLength()).toBe(1);
      expect(harness.window.cafeteriaPrint.isPrinting()).toBe(true);

      // Dispara afterprint do 1o trabalho -> libera o 2o
      trabalhos[0].dispatchAfterPrint();

      await vi.waitFor(() => expect(trabalhos.length).toBe(2));
      await vi.waitFor(() => expect(trabalhos[1].printed).toBe(true));
      expect(trabalhos[1].element).not.toBe(trabalhos[0].element);
      expect(trabalhos[1].html).toContain('COMANDA — BAR');
      expect(trabalhos[1].html).toContain('Café Espresso');
      expect(trabalhos[1].html).not.toContain('Croissant de Queijo');

      trabalhos[1].dispatchAfterPrint();
      await printPromise;

      // Confirma que ambas as estações receberam confirmado_em no mock
      const logs = mockSupabase._tables.pedido_impressoes;
      expect(logs).toHaveLength(2);
      expect(logs.every(l => Boolean(l.confirmado_em))).toBe(true);

      restore();
    });

    it('CT02 / CA02 & RNF01: dois pedidos chegando com 100ms de diferença mantêm ordem e conteúdo sem sobrescrever; timeout 5s libera fila sem afterprint', async () => {
      vi.useFakeTimers();
      const harness = createPageHarness('cozinha.html');
      activeHarnesses.push(harness);

      const { trabalhos, restore } = criarMockIframesPorTrabalho(harness.document, { autoAfterPrint: false });
      await harness.carregarScript('js/pedido-print.js');
      harness.window.cafeteriaPrint.resetPrintQueue();

      const p1 = { id: 2001, numero_pedido: 201, mesa_codigo: 'M01', total: 10, created_at: new Date().toISOString() };
      const p2 = { id: 2002, numero_pedido: 202, mesa_codigo: 'M02', total: 15, created_at: new Date().toISOString() };

      const job1Promise = harness.window.cafeteriaPrint.printPedido(p1, [
        { nome_produto: 'Pedido Primeiro Item', quantidade: 1, preco_unitario: 10 }
      ], { estacao: 'cozinha' });

      // 100ms depois chega o segundo pedido (antes do delay de 400ms do 1o!)
      await vi.advanceTimersByTimeAsync(100);
      const job2Promise = harness.window.cafeteriaPrint.printPedido(p2, [
        { nome_produto: 'Pedido Segundo Item', quantidade: 1, preco_unitario: 15 }
      ], { estacao: 'cozinha' });

      // Aos 400ms (RNF01: < 3s com fila vazia) o 1o inicia impressão
      await vi.advanceTimersByTimeAsync(300);
      expect(trabalhos).toHaveLength(1);
      expect(trabalhos[0].printed).toBe(true);
      expect(trabalhos[0].html).toContain('Pedido Primeiro Item');
      expect(trabalhos[0].html).not.toContain('Pedido Segundo Item');

      // Mesmo sem evento afterprint, após 5000ms de timeout o 2o inicia
      await vi.advanceTimersByTimeAsync(5000);
      await job1Promise;

      // Avança os 400ms do 2o trabalho
      await vi.advanceTimersByTimeAsync(400);
      expect(trabalhos).toHaveLength(2);
      expect(trabalhos[1].printed).toBe(true);
      expect(trabalhos[1].html).toContain('Pedido Segundo Item');
      expect(trabalhos[1].html).not.toContain('Pedido Primeiro Item');

      trabalhos[1].dispatchAfterPrint();
      await job2Promise;
      restore();
    });
  });

  // ---------------------------------------------------------------------------
  // CT03 / CA03 & CT05 / CA04: Falha de print(), selo "Não impresso" e "Reimprimir"
  // ---------------------------------------------------------------------------
  describe('RF02 / RF03 (CA03, CA04): Confirmação, selo "Não impresso" e reimpressão no KDS', () => {
    it('CT03 & CT05 (CA03, CA04): erro em print() mantém confirmado_em nulo, exibe selo "Não impresso", e clique em Reimprimir confirma e remove selo', async () => {
      localStorage.setItem('cafeteria_kds_auto_print', 'true');
      localStorage.setItem('cafeteria_kds_print_estacao', 'bar');
      localStorage.setItem('cafeteria_kds_device_name', 'TABLET-BAR');
      localStorage.setItem('kds_estacao', 'bar');

      const pedidoBar = {
        id: 3001,
        numero_pedido: 301,
        mesa_codigo: 'M07',
        status: 'pendente',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        total: 12,
        pedido_itens: [
          { id: 31, produto_id: 'prod_cafe', nome_produto: 'Cappuccino', quantidade: 1, preco_unitario: 12, estacao: 'bar', cancelado: false }
        ]
      };

      const mockSupabase = criarSupabaseKdsMock({ pedidos: [pedidoBar] });
      const harness = createPageHarness('cozinha.html', { supabase: mockSupabase });
      activeHarnesses.push(harness);

      let deveFalharPrint = true;
      const { trabalhos, restore } = criarMockIframesPorTrabalho(harness.document, {
        autoAfterPrint: true,
        afterPrintDelayMs: 5,
        onPrint: () => {
          if (deveFalharPrint) {
            throw new Error('Impressora desconectada');
          }
        }
      });

      await harness.carregarScript('js/pedido-print.js');
      harness.window.cafeteriaPrint.configurePrintQueue({ printDelayMs: 10, afterPrintTimeoutMs: 500 });
      await harness.carregarScript('js/cozinha.js');

      // Aguarda tentativa inicial automática falhar
      await vi.waitFor(() => expect(trabalhos.length).toBeGreaterThanOrEqual(1));
      await vi.waitFor(() => {
        const card = harness.document.getElementById('pedido-card-3001');
        expect(card).not.toBeNull();
        const selo = card.querySelector('[data-status-impressao="nao-impresso"]');
        expect(selo).not.toBeNull();
        expect(selo.textContent).toContain('Não impresso');
      });

      // Registro no banco permanece sem confirmado_em e RPC confirmar_impressao_pedido não foi chamada
      const logsAntes = mockSupabase._tables.pedido_impressoes;
      expect(logsAntes).toHaveLength(1);
      expect(logsAntes[0].confirmado_em).toBeNull();
      const confirmarCallsAntes = harness.rpcCalls.filter(c => c.fnName === 'confirmar_impressao_pedido');
      expect(confirmarCallsAntes).toHaveLength(0);

      // Botão Reimprimir deve estar presente
      const card = harness.document.getElementById('pedido-card-3001');
      const btnReimprimir = card.querySelector('[data-action="kds-reimprimir"]');
      expect(btnReimprimir).not.toBeNull();
      expect(btnReimprimir.textContent).toContain('Reimprimir');

      // CT05 / CA04: Agora a impressora volta e operador clica em "Reimprimir"
      deveFalharPrint = false;
      btnReimprimir.click();

      await vi.waitFor(() => {
        const confirmarCallsDepois = harness.rpcCalls.filter(c => c.fnName === 'confirmar_impressao_pedido');
        expect(confirmarCallsDepois.length).toBeGreaterThanOrEqual(1);
      });

      await vi.waitFor(() => {
        const cardAtualizado = harness.document.getElementById('pedido-card-3001');
        expect(cardAtualizado.querySelector('[data-status-impressao="nao-impresso"]')).toBeNull();
        expect(cardAtualizado.querySelector('[data-status-impressao="impresso"]')).not.toBeNull();
      });

      restore();
    });
  });

  // ---------------------------------------------------------------------------
  // CT04: Banco Real PostgreSQL (PGlite) — Trava com confirmação, retomada > 2min, trigger updated_at e manifesto
  // ---------------------------------------------------------------------------
  describe('CT04 (CA03, CA04): Trava e confirmação no PostgreSQL real (PGlite)', () => {
    it('CT04: reserva inicia sem confirmado_em, bloqueia antes de 2min, permite retomada após 2min e bloqueia após confirmar', async () => {
      const pedRes = await db.withJwtClaims(ADMIN_CLAIMS, async (tx) => {
        return await tx.query(`
          INSERT INTO public.pedidos (mesa_codigo, status, total)
          VALUES ('M-01', 'pendente', 30.00)
          RETURNING id, updated_at
        `);
      });
      const pedidoId = pedRes.rows[0].id;
      const updatedBefore = pedRes.rows[0].updated_at;

      // 1. Anon não pode chamar travar_impressao_pedido nem confirmar_impressao_pedido
      await expect(
        db.withJwtClaims(ANON_CLAIMS, async (tx) => {
          return await tx.query(`SELECT public.travar_impressao_pedido($1, 'bar', 'comanda', 'Anon')`, [pedidoId]);
        })
      ).rejects.toThrow();

      await expect(
        db.withJwtClaims(ANON_CLAIMS, async (tx) => {
          return await tx.query(`SELECT public.confirmar_impressao_pedido($1, 'bar', 'comanda', 'Anon')`, [pedidoId]);
        })
      ).rejects.toThrow();

      // 2. Reserva inicial por cozinha retorna true e deixa confirmado_em NULL
      const res1 = await db.withJwtClaims(COZINHA_CLAIMS, async (tx) => {
        return await tx.query(`SELECT public.travar_impressao_pedido($1, 'bar', 'comanda', 'Tablet Bar 1') AS ok`, [pedidoId]);
      });
      expect(res1.rows[0].ok).toBe(true);

      const checkRow1 = await db.query(
        `SELECT confirmado_em, dispositivo FROM public.pedido_impressoes WHERE pedido_id = $1 AND estacao = 'bar' AND tipo = 'comanda'`,
        [pedidoId]
      );
      expect(checkRow1.rows[0].confirmado_em).toBeNull();

      // 3. Segunda tentativa < 2 min retorna false
      const res2 = await db.withJwtClaims(COZINHA_CLAIMS, async (tx) => {
        return await tx.query(`SELECT public.travar_impressao_pedido($1, 'bar', 'comanda', 'Tablet Bar 2') AS ok`, [pedidoId]);
      });
      expect(res2.rows[0].ok).toBe(false);

      // 4. Avança impresso_em em 3 minutos sem confirmação -> retomada aceita (true)
      await db.query(
        `UPDATE public.pedido_impressoes SET impresso_em = timezone('utc'::text, now()) - INTERVAL '3 minutes' WHERE pedido_id = $1 AND estacao = 'bar' AND tipo = 'comanda'`,
        [pedidoId]
      );

      const res3 = await db.withJwtClaims(COZINHA_CLAIMS, async (tx) => {
        return await tx.query(`SELECT public.travar_impressao_pedido($1, 'bar', 'comanda', 'Tablet Bar 2') AS ok`, [pedidoId]);
      });
      expect(res3.rows[0].ok).toBe(true);

      // 5. Confirma impressão -> preenche confirmado_em e impede retomada futura
      const confRes = await db.withJwtClaims(COZINHA_CLAIMS, async (tx) => {
        return await tx.query(`SELECT public.confirmar_impressao_pedido($1, 'bar', 'comanda', 'Tablet Bar 2') AS ok`, [pedidoId]);
      });
      expect(confRes.rows[0].ok).toBe(true);

      const checkRow2 = await db.query(
        `SELECT confirmado_em FROM public.pedido_impressoes WHERE pedido_id = $1 AND estacao = 'bar' AND tipo = 'comanda'`,
        [pedidoId]
      );
      expect(checkRow2.rows[0].confirmado_em).not.toBeNull();

      await db.query(
        `UPDATE public.pedido_impressoes SET impresso_em = timezone('utc'::text, now()) - INTERVAL '10 minutes' WHERE pedido_id = $1 AND estacao = 'bar' AND tipo = 'comanda'`,
        [pedidoId]
      );

      const res4 = await db.withJwtClaims(COZINHA_CLAIMS, async (tx) => {
        return await tx.query(`SELECT public.travar_impressao_pedido($1, 'bar', 'comanda', 'Tablet Bar 3') AS ok`, [pedidoId]);
      });
      expect(res4.rows[0].ok).toBe(false);

      // 6. Trigger trg_pedidos_touch_updated_at atualiza updated_at ao alterar status do pedido
      await db.query(`UPDATE public.pedidos SET status = 'em_preparo' WHERE id = $1`, [pedidoId]);
      const pedAfter = await db.query(`SELECT updated_at FROM public.pedidos WHERE id = $1`, [pedidoId]);
      expect(new Date(pedAfter.rows[0].updated_at).getTime()).toBeGreaterThanOrEqual(new Date(updatedBefore).getTime());
    });

    it('migrations.manifest.json contém migração 134 com checksum SHA-256 exato', () => {
      const manifest = JSON.parse(fs.readFileSync(path.resolve('supabase/migrations.manifest.json'), 'utf8'));
      const entry = manifest.migrations.find(m => m.versao === '134');
      expect(entry).toBeDefined();
      expect(entry.arquivo).toBe('migration_caf_000134_kds_impressao_confirmacao.sql');
      expect(entry.rollback).toBe('rollback_caf_000134.sql');
      const sqlContent = fs.readFileSync(path.resolve('supabase', entry.arquivo), 'utf8');
      expect(entry.checksum).toBe(calcularChecksum(sqlContent));
    });
  });

  // ---------------------------------------------------------------------------
  // CT06 / CA05: Verificação de pendentes por estação (bar vs cozinha)
  // ---------------------------------------------------------------------------
  describe('RF04 (CA05): Verificação de pendentes filtra por estação da tela', () => {
    it('CT06 / CA05: tela do bar não considera comanda confirmada da cozinha e imprime a do bar', async () => {
      localStorage.setItem('cafeteria_kds_auto_print', 'true');
      localStorage.setItem('cafeteria_kds_print_estacao', 'bar');
      localStorage.setItem('cafeteria_kds_device_name', 'TABLET-BAR');
      localStorage.setItem('kds_estacao', 'bar');

      const pedidoMisto = {
        id: 4001,
        numero_pedido: 401,
        mesa_codigo: 'M12',
        status: 'pendente',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        total: 20,
        pedido_itens: [
          { id: 41, produto_id: 'prod_cafe', nome_produto: 'Latte', quantidade: 1, preco_unitario: 10, estacao: 'bar', cancelado: false },
          { id: 42, produto_id: 'prod_croissant', nome_produto: 'Pão de Queijo', quantidade: 1, preco_unitario: 10, estacao: 'cozinha', cancelado: false }
        ]
      };

      const logCozinhaConfirmado = {
        id: 901,
        pedido_id: 4001,
        estacao: 'cozinha',
        tipo: 'comanda',
        impresso_em: new Date().toISOString(),
        confirmado_em: new Date().toISOString(),
        dispositivo: 'TABLET-COZINHA'
      };

      const mockSupabase = criarSupabaseKdsMock({
        pedidos: [pedidoMisto],
        pedido_impressoes: [logCozinhaConfirmado]
      });
      const harness = createPageHarness('cozinha.html', { supabase: mockSupabase });
      activeHarnesses.push(harness);

      const { trabalhos, restore } = criarMockIframesPorTrabalho(harness.document, { autoAfterPrint: true, afterPrintDelayMs: 5 });
      await harness.carregarScript('js/pedido-print.js');
      harness.window.cafeteriaPrint.configurePrintQueue({ printDelayMs: 10, afterPrintTimeoutMs: 500 });
      await harness.carregarScript('js/cozinha.js');

      await vi.waitFor(() => expect(trabalhos.length).toBe(1));
      expect(trabalhos[0].html).toContain('COMANDA — BAR');
      expect(trabalhos[0].html).toContain('Latte');
      expect(trabalhos[0].html).not.toContain('Pão de Queijo');

      await vi.waitFor(() => {
        const logsBar = mockSupabase._tables.pedido_impressoes.filter(l => l.estacao === 'bar' && l.confirmado_em);
        expect(logsBar.length).toBe(1);
      });

      // Chamada subsequente de verificar pendentes NÃO deve imprimir novamente pois o bar já foi confirmado
      await harness.window.cozinhaVerificarPendentesImpressao();
      expect(trabalhos).toHaveLength(1);

      restore();
    });

    it('helpers de impressao-trava.js cobrem todas as combinações de estação e confirmação', () => {
      const trava = new ImpressaoTrava();
      expect(trava.deveImprimirAutomatico(1, 'bar')).toBe(true);
      expect(trava.deveImprimirAutomatico(1, 'bar')).toBe(false);
      expect(trava.estaImpresso(1, 'bar')).toBe(true);
      trava.limpar(1, 'bar');
      expect(trava.estaImpresso(1, 'bar')).toBe(false);
      trava.deveImprimirAutomatico(2, 'cozinha');
      trava.limpar(2);
      expect(trava.estaImpresso(2, 'cozinha')).toBe(false);
      trava.deveImprimirAutomatico(3, 'geral');
      trava.limpar();
      expect(trava.estaImpresso(3, 'geral')).toBe(false);

      const pedido = {
        id: 1,
        pedido_itens: [
          { estacao: 'bar', cancelado: false },
          { estacao: 'cozinha', cancelado: false }
        ]
      };
      const logsSoCozinha = [{ estacao: 'cozinha', tipo: 'comanda', confirmado_em: '2026-12-13T10:00:00Z' }];
      expect(isEstacaoComandaConfirmada(logsSoCozinha, 'cozinha')).toBe(true);
      expect(isEstacaoComandaConfirmada(logsSoCozinha, 'bar')).toBe(false);
      expect(getEstacoesPendentesImpressao(pedido, logsSoCozinha, 'bar')).toEqual(['bar']);
      expect(getEstacoesPendentesImpressao(pedido, logsSoCozinha, 'cozinha')).toEqual([]);
      expect(getEstacoesPendentesImpressao(pedido, logsSoCozinha, 'todas')).toEqual(['bar']);

      const resumoParcial = resumirStatusImpressaoPedido(pedido, logsSoCozinha, 'todas');
      expect(resumoParcial.confirmada).toBe(false);
      expect(resumoParcial.estacoesPendentes).toEqual(['bar']);

      const logsAmbos = [
        ...logsSoCozinha,
        { estacao: 'bar', tipo: 'reimpressao', confirmado_em: '2026-12-13T10:01:00Z' }
      ];
      const resumoCompleto = resumirStatusImpressaoPedido(pedido, logsAmbos, 'todas');
      expect(resumoCompleto.confirmada).toBe(true);
      expect(resumoCompleto.estacoesPendentes).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  // CT07 / CA06 & CT08 / CA07: Ressincronização no Reconnect e Consistência 45s (KDS + PDV)
  // ---------------------------------------------------------------------------
  describe('RF05 / RF06 / RNF02 / RNF03 (CA06, CA07): Reconnect incremental e consistência 45s no KDS e PDV', () => {
    it('CT07 / CA06 (KDS): CLOSED -> SUBSCRIBED sem evento online busca pedidos criados na queda via updated_at incremental', async () => {
      const t0 = '2026-12-13T20:00:00.000Z';
      const t1 = '2026-12-13T20:01:00.000Z';

      const pedidoInicial = {
        id: 5001,
        numero_pedido: 501,
        mesa_codigo: 'M01',
        status: 'pendente',
        created_at: t0,
        updated_at: t0,
        pedido_itens: [{ id: 51, produto_id: 'prod_croissant', nome_produto: 'Croissant', quantidade: 1, estacao: 'cozinha', cancelado: false }]
      };

      const mockSupabase = criarSupabaseKdsMock({ pedidos: [pedidoInicial] });
      let kdsSubscribeCb = null;
      const origChannel = mockSupabase.channel;
      mockSupabase.channel = vi.fn((name) => {
        const ch = origChannel(name);
        ch.subscribe = vi.fn((cb) => {
          kdsSubscribeCb = cb;
          if (cb) cb('SUBSCRIBED');
          return ch;
        });
        return ch;
      });

      const gteCalls = [];
      const origFrom = mockSupabase.from;
      mockSupabase.from = vi.fn((tbl) => {
        const b = origFrom(tbl);
        if (tbl === 'pedidos' && b.gte) {
          const origGte = b.gte;
          b.gte = vi.fn((col, val) => {
            gteCalls.push({ col, val });
            return origGte(col, val);
          });
        }
        return b;
      });

      const harness = createPageHarness('cozinha.html', { supabase: mockSupabase });
      activeHarnesses.push(harness);
      await harness.carregarScript('js/cozinha.js');

      await vi.waitFor(() => expect(harness.window.cozinhaGetPedidos()).toHaveLength(1));
      const fromCallsIniciais = harness.fromCalls.filter(c => c.tableName === 'pedidos').length;

      // Simula queda silenciosa (sem evento online do navegador)
      kdsSubscribeCb('CLOSED');

      // Enquanto desconectado, novo pedido chega ao banco
      const pedidoDuranteQueda = {
        id: 5002,
        numero_pedido: 502,
        mesa_codigo: 'M02',
        status: 'pendente',
        created_at: t1,
        updated_at: t1,
        pedido_itens: [{ id: 52, produto_id: 'prod_croissant', nome_produto: 'Empada', quantidade: 1, estacao: 'cozinha', cancelado: false }]
      };
      mockSupabase._tables.pedidos.push(pedidoDuranteQueda);

      // Reconnect -> SUBSCRIBED dispara carga incremental sem recarga completa
      kdsSubscribeCb('SUBSCRIBED');

      await vi.waitFor(() => {
        const ids = harness.window.cozinhaGetPedidos().map(p => p.id);
        expect(ids).toContain(5002);
      });

      expect(harness.document.getElementById('pedido-card-5002')).not.toBeNull();
      expect(harness.fromCalls.filter(c => c.tableName === 'pedidos').length).toBeGreaterThan(fromCallsIniciais);
      expect(gteCalls.some(g => g.col === 'updated_at')).toBe(true);
    });

    it('CT07 / CA06 (PDV): CLOSED -> SUBSCRIBED sem evento online ressincroniza pedidos via updated_at incremental', async () => {
      const t0 = '2026-12-13T20:00:00.000Z';
      const t1 = '2026-12-13T20:02:00.000Z';
      const defaultData = getDefaultMockData();
      defaultData.pedidos = [
        { ...defaultData.pedidos[0], id: 6001, created_at: t0, updated_at: t0 }
      ];

      const page = await setupPedidosPage({ initialData: defaultData });
      activeHarnesses.push(page.harness);

      const pdvChannel = page.mockSupabase.getChannel('pedidos-barista');
      expect(pdvChannel).toBeDefined();
      const subscribeCb = pdvChannel.subscribe.mock.calls[0][0];

      // Queda e volta silenciosa
      subscribeCb('CLOSED');

      page.mockSupabase._tables.pedidos.push({
        id: 6002,
        numero_pedido: 602,
        mesa_codigo: '03',
        status: 'pendente',
        status_pagamento: 'pendente',
        total: 18,
        created_at: t1,
        updated_at: t1,
        pedido_itens: []
      });

      subscribeCb('SUBSCRIBED');

      await vi.waitFor(() => {
        expect(estadoPDV.activePedidos.some(p => p.id === 6002)).toBe(true);
      });
    });

    it('CT08 / CA07 & RNF03: verificação de consistência a cada 45s detecta pedido faltante em KDS e PDV com no máximo 1 consulta por ciclo', async () => {
      vi.useFakeTimers();
      const t0 = new Date('2026-12-13T20:00:00.000Z').toISOString();
      const t1 = new Date('2026-12-13T20:00:30.000Z').toISOString();

      const mockSupabase = criarSupabaseKdsMock({
        pedidos: [
          {
            id: 7001,
            numero_pedido: 701,
            mesa_codigo: 'M01',
            status: 'pendente',
            created_at: t0,
            updated_at: t0,
            pedido_itens: [{ id: 71, produto_id: 'prod_croissant', nome_produto: 'Torta', quantidade: 1, estacao: 'cozinha', cancelado: false }]
          }
        ]
      });

      const harness = createPageHarness('cozinha.html', { supabase: mockSupabase });
      activeHarnesses.push(harness);
      await harness.carregarScript('js/cozinha.js');

      // Aguarda carga inicial completar com timers falsos
      await vi.advanceTimersByTimeAsync(100);
      expect(harness.window.cozinhaGetPedidos()).toHaveLength(1);

      // Pedido entra no banco sem evento realtime
      mockSupabase._tables.pedidos.push({
        id: 7002,
        numero_pedido: 702,
        mesa_codigo: 'M09',
        status: 'pendente',
        created_at: t1,
        updated_at: t1,
        pedido_itens: [{ id: 72, produto_id: 'prod_croissant', nome_produto: 'Bolo', quantidade: 1, estacao: 'cozinha', cancelado: false }]
      });

      const callsAntes = harness.fromCalls.filter(c => c.tableName === 'pedidos').length;

      // Avança 45s -> consistência leve + fetch do faltante
      await vi.advanceTimersByTimeAsync(45000);

      expect(harness.window.cozinhaGetPedidos().some(p => p.id === 7002)).toBe(true);
      expect(harness.document.getElementById('pedido-card-7002')).not.toBeNull();

      // No ciclo seguinte de 45s sem divergência: exatamente 1 consulta leve (RNF03)
      const callsAntesSemDivergencia = harness.fromCalls.filter(c => c.tableName === 'pedidos').length;
      await vi.advanceTimersByTimeAsync(45000);
      const callsDepoisSemDivergencia = harness.fromCalls.filter(c => c.tableName === 'pedidos').length;
      expect(callsDepoisSemDivergencia - callsAntesSemDivergencia).toBe(1);
      expect(callsAntes).toBeGreaterThan(0);

      // Verifica também no PDV
      vi.useRealTimers();
      const defaultData = getDefaultMockData();
      const page = await setupPedidosPage({ initialData: defaultData });
      activeHarnesses.push(page.harness);

      page.mockSupabase._tables.pedidos.push({
        id: 7003,
        numero_pedido: 703,
        mesa_codigo: '02',
        status: 'pendente',
        status_pagamento: 'pendente',
        total: 22,
        created_at: t1,
        updated_at: t1,
        pedido_itens: []
      });

      await estadoPDV.fn.verificarConsistenciaPdv(true);
      expect(estadoPDV.activePedidos.some(p => p.id === 7003)).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // CT09 / CA08 & CA09: SLA de encomendas agendadas e horário de retirada
  // ---------------------------------------------------------------------------
  describe('RF07 (CA08, CA09): SLA de encomendas a partir de max(created_at, retirada_em - antecedência)', () => {
    it('CT09 / CA08 & CA09 (utils): encomenda criada às 18h para 21h30 entra às 21h10 com 00:00 e verde; pedido sem retirada_em usa created_at', () => {
      const criado18h = '2026-12-13T18:00:00-03:00';
      const retirada21h30 = '2026-12-13T21:30:00-03:00';
      const agora21h10 = new Date('2026-12-13T21:10:00-03:00').getTime();

      const encomenda = {
        id: 1,
        created_at: criado18h,
        retirada_em: retirada21h30,
        status: 'pendente'
      };

      const estadoEncomenda = calcularEstadoTempoPedido(encomenda, {
        agora: agora21h10,
        alvoMin: 15,
        antecedenciaMin: 20
      });

      expect(estadoEncomenda.mm).toBe('00');
      expect(estadoEncomenda.ss).toBe('00');
      expect(estadoEncomenda.semaforo).toBe('semaforo-verde');
      expect(estadoEncomenda.isAtrasado).toBe(false);
      expect(calcularSemaforo(criado18h, 15, { agora: agora21h10, retirada_em: retirada21h30, antecedenciaMin: 20 }).cor).toBe('verde');

      // Caso de borda: encomenda criada às 21:20 para 21:30 -> início SLA = max(21:20, 21:10) = 21:20
      const encomendaTardia = {
        id: 2,
        created_at: '2026-12-13T21:20:00-03:00',
        retirada_em: retirada21h30,
        status: 'pendente'
      };
      expect(calcularInicioSlaPedido(encomendaTardia, 20).getTime()).toBe(new Date('2026-12-13T21:20:00-03:00').getTime());

      // CA09: Pedido sem retirada_em continua medido desde created_at
      const balcao20h54 = {
        id: 3,
        created_at: '2026-12-13T20:54:00-03:00',
        retirada_em: null,
        status: 'pendente'
      };
      const estadoBalcao = calcularEstadoTempoPedido(balcao20h54, {
        agora: agora21h10,
        alvoMin: 15,
        antecedenciaMin: 20
      });
      expect(estadoBalcao.mm).toBe('16');
      expect(estadoBalcao.semaforo).toBe('semaforo-vermelho');
      expect(estadoBalcao.isAtrasado).toBe(true);

      // Ordenação: pedido de balcão (restante -1 min) vem antes da encomenda recém-liberada (restante +15 min)
      const ordenados = ordenarFilaKDS([encomenda, balcao20h54], { antecedenciaMin: 20 });
      expect(ordenados.map(p => p.id)).toEqual([3, 1]);

      // Pedido concluído usa concluido_em como referência de fim e não marca atraso
      const concluido = {
        id: 4,
        created_at: '2026-12-13T18:00:00-03:00',
        concluido_em: '2026-12-13T18:05:00-03:00',
        status: 'concluido'
      };
      const estadoConcluido = calcularEstadoTempoPedido(concluido, { agora: agora21h10, alvoMin: 15 });
      expect(estadoConcluido.mm).toBe('05');
      expect(estadoConcluido.isAtrasado).toBe(false);
    });

    it('CT09 / CA08 (DOM do KDS): encomenda entrando às 21h10 exibe 00:00, semáforo verde, horário de retirada e não dispara beep', async () => {
      const agora21h10 = new Date('2026-12-13T21:10:00-03:00');
      vi.useFakeTimers();
      vi.setSystemTime(agora21h10);

      const audioCtxOscStart = vi.fn();
      window.AudioContext = class {
        constructor() {
          this.currentTime = 0;
          this.state = 'running';
          this.destination = {};
        }
        resume() {}
        createOscillator() {
          return { type: 'sine', frequency: { setValueAtTime: vi.fn() }, connect: vi.fn(), start: audioCtxOscStart, stop: vi.fn() };
        }
        createGain() {
          return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
        }
      };

      const encomenda = {
        id: 8001,
        numero_pedido: 801,
        mesa_codigo: 'ENCOMENDA',
        status: 'pendente',
        created_at: '2026-12-13T18:00:00-03:00',
        updated_at: '2026-12-13T18:00:00-03:00',
        retirada_em: '2026-12-13T21:30:00-03:00',
        pedido_itens: [{ id: 81, produto_id: 'prod_croissant', nome_produto: 'Bolo', quantidade: 1, estacao: 'cozinha', cancelado: false }]
      };

      const balcao = {
        id: 8002,
        numero_pedido: 802,
        mesa_codigo: 'M03',
        status: 'pendente',
        created_at: '2026-12-13T21:00:00-03:00',
        updated_at: '2026-12-13T21:00:00-03:00',
        retirada_em: null,
        pedido_itens: [{ id: 82, produto_id: 'prod_croissant', nome_produto: 'Sanduíche', quantidade: 1, estacao: 'cozinha', cancelado: false }]
      };

      const mockSupabase = criarSupabaseKdsMock({ pedidos: [encomenda, balcao] }, {
        get_server_time: () => ({ data: agora21h10.toISOString(), error: null })
      });

      const harness = createPageHarness('cozinha.html', { supabase: mockSupabase });
      activeHarnesses.push(harness);
      await harness.carregarScript('js/cozinha.js');

      await vi.advanceTimersByTimeAsync(50);

      const cardEncomenda = harness.document.getElementById('pedido-card-8001');
      expect(cardEncomenda).not.toBeNull();
      expect(cardEncomenda.classList.contains('semaforo-verde')).toBe(true);
      expect(cardEncomenda.querySelector('.pedido-tempo').textContent).toContain('00:00');
      expect(cardEncomenda.querySelector('.badge-retirada-kds')).not.toBeNull();
      expect(cardEncomenda.querySelector('.badge-retirada-kds').textContent).toContain('21:30');
      expect(audioCtxOscStart).not.toHaveBeenCalled();

      // Balcão (criado às 21h00, 10min decorridos) deve aparecer ANTES da encomenda (0min decorridos)
      const cardsPendentes = Array.from(harness.document.querySelectorAll('#list-pendentes .pedido-card'));
      expect(cardsPendentes.map(c => Number(c.getAttribute('data-pedido-id')))).toEqual([8002, 8001]);
    });
  });

  // ---------------------------------------------------------------------------
  // CT10 / CA10: Fila de voz sem cancel(), ordem preservada, limite 5 e modo mudo
  // ---------------------------------------------------------------------------
  describe('RF08 (CA10): Fila de voz serializada sem cancel() e limite de 5 anúncios', () => {
    it('CT10 / CA10 (FilaVoz): fala 3 anúncios em ordem sem cancel() e com 8 descarta os 3 mais antigos com log', async () => {
      vi.useFakeTimers();
      const { spoken, synth, UtteranceClass } = criarMockSpeechSynthesis({ endDelayMs: 50 });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const fila = criarFilaVoz({
        maxFila: 5,
        delayInicialMs: 20,
        getSpeechSynthesis: () => synth,
        createUtterance: (t) => new UtteranceClass(t),
        logger: console
      });

      // 3 anúncios em rajada
      fila.enfileirar('Pedido 1');
      fila.enfileirar('Pedido 2');
      fila.enfileirar('Pedido 3');

      await vi.advanceTimersByTimeAsync(300);
      expect(synth.cancel).not.toHaveBeenCalled();
      expect(spoken.map(u => u.text)).toEqual(['Pedido 1', 'Pedido 2', 'Pedido 3']);

      // 8 anúncios em rajada -> só os 5 mais recentes são falados
      spoken.length = 0;
      warnSpy.mockClear();

      for (let i = 1; i <= 8; i++) {
        fila.enfileirar(`Anúncio ${i}`);
      }
      expect(warnSpy).toHaveBeenCalledTimes(3);

      await vi.advanceTimersByTimeAsync(500);
      expect(synth.cancel).not.toHaveBeenCalled();
      expect(spoken.map(u => u.text)).toEqual([
        'Anúncio 4',
        'Anúncio 5',
        'Anúncio 6',
        'Anúncio 7',
        'Anúncio 8'
      ]);

      // Limpeza e fallback timeout se onend não disparar
      const { spoken: spokenTimeout, synth: synthTimeout, UtteranceClass: UttTimeout } = criarMockSpeechSynthesis({ autoEnd: false });
      const filaTimeout = criarFilaVoz({
        maxFila: 5,
        delayInicialMs: 0,
        timeoutFalaMs: 200,
        getSpeechSynthesis: () => synthTimeout,
        createUtterance: (t) => new UttTimeout(t)
      });
      filaTimeout.enfileirar('Fala A');
      filaTimeout.enfileirar('Fala B');
      expect(spokenTimeout.map(u => u.text)).toEqual(['Fala A']);
      await vi.advanceTimersByTimeAsync(200);
      expect(spokenTimeout.map(u => u.text)).toEqual(['Fala A', 'Fala B']);
      filaTimeout.limpar();

      // Casos negativos e limpeza de timerInicio / erro de speak / desabilitado
      let habilitado = true;
      const filaBorda = new FilaVoz({
        maxFila: 5,
        delayInicialMs: 100,
        isHabilitado: () => habilitado,
        getSpeechSynthesis: () => ({
          speak: () => { throw new Error('Falha TTS'); },
          getVoices: () => { throw new Error('Sem vozes'); }
        }),
        createUtterance: (t) => new UttTimeout(t),
        logger: { warn: warnSpy }
      });

      expect(filaBorda.enfileirar('')).toBe(false);
      expect(filaBorda.enfileirar('Anúncio pendente')).toBe(true);
      expect(filaBorda.tamanhoFila).toBe(1);
      expect(filaBorda.estaFalando).toBe(false);
      filaBorda.limpar();
      expect(filaBorda.tamanhoFila).toBe(0);

      // Desabilitado durante enfileirar e durante processamento
      habilitado = false;
      expect(filaBorda.enfileirar('Mudo')).toBe(false);
      habilitado = true;
      filaBorda.enfileirar('Vai silenciar');
      habilitado = false;
      await vi.advanceTimersByTimeAsync(120);
      expect(filaBorda.tamanhoFila).toBe(0);

      // Erro no speak + createUtterance nulo + synth indisponível
      habilitado = true;
      filaBorda.enfileirar('Erro speak');
      await vi.advanceTimersByTimeAsync(120);
      expect(filaBorda.estaFalando).toBe(false);

      const filaSemUtt = criarFilaVoz({
        delayInicialMs: 0,
        getSpeechSynthesis: () => synthTimeout,
        createUtterance: () => null
      });
      expect(filaSemUtt.enfileirar('Sem utterance')).toBe(true);
      expect(filaSemUtt.tamanhoFila).toBe(0);

      const filaSemSynth = criarFilaVoz({
        delayInicialMs: 0,
        getSpeechSynthesis: () => null
      });
      expect(filaSemSynth.enfileirar('Sem synth')).toBe(false);
    });

    it('CT10 / CA10 (KDS & PDV): chamarPedidoVoz enfileira no KDS e no PDV sem chamar speechSynthesis.cancel()', async () => {
      vi.useFakeTimers();
      const { spoken, synth, UtteranceClass } = criarMockSpeechSynthesis({ endDelayMs: 20 });

      const mockSupabase = criarSupabaseKdsMock();
      const harness = createPageHarness('cozinha.html', { supabase: mockSupabase });
      activeHarnesses.push(harness);

      harness.window.speechSynthesis = synth;
      harness.window.SpeechSynthesisUtterance = UttCompat(UtteranceClass);
      globalThis.SpeechSynthesisUtterance = harness.window.SpeechSynthesisUtterance;

      await harness.carregarScript('js/utils/fila-voz.js');
      await harness.carregarScript('js/cozinha.js');

      harness.window.cozinhaChamarPedido(10, 'M01', 'Ana', false);
      harness.window.cozinhaChamarPedido(11, 'M02', 'Beto', false);
      harness.window.cozinhaChamarPedido(12, 'M03', 'Carla', false);

      await vi.advanceTimersByTimeAsync(500);
      expect(synth.cancel).not.toHaveBeenCalled();
      expect(spoken).toHaveLength(3);
      expect(spoken[0].text).toContain('Ana');
      expect(spoken[1].text).toContain('Beto');
      expect(spoken[2].text).toContain('Carla');

      // PDV
      vi.useRealTimers();
      const { spoken: spokenPdv, synth: synthPdv, UtteranceClass: UttPdv } = criarMockSpeechSynthesis({ endDelayMs: 10 });
      const page = await setupPedidosPage();
      activeHarnesses.push(page.harness);
      page.harness.window.speechSynthesis = synthPdv;
      page.harness.window.SpeechSynthesisUtterance = UttPdv;
      globalThis.SpeechSynthesisUtterance = UttPdv;

      localStorage.setItem('cafeteria_pdv_som_ativo', 'true');
      page.harness.window.baristaChamarPedido(21, 'M04', 'Davi', false);
      page.harness.window.baristaChamarPedido(22, 'M05', 'Eva', false);
      page.harness.window.baristaChamarPedido(23, 'M06', 'Fábio', false);

      await vi.waitFor(() => expect(spokenPdv).toHaveLength(3));
      expect(synthPdv.cancel).not.toHaveBeenCalled();
      expect(spokenPdv[0].text).toContain('Davi');
      expect(spokenPdv[1].text).toContain('Eva');
      expect(spokenPdv[2].text).toContain('Fábio');
    });
  });
});

function UttCompat(Klass) {
  return Klass;
}
