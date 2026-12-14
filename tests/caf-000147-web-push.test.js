// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { createE2EDatabase } from '../scripts/e2e-db.mjs';
import { calcularChecksum } from '../scripts/db-migrate.mjs';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import { createPushPedidoProntoHandler } from '../supabase/functions/push-pedido-pronto/index.ts';
import {
  isIosSemPwa,
  suportaWebPush,
  ativarAvisoPushPedido,
  desativarAvisoPushPedido
} from '../js/utils/web-push-cliente.js';

const ANON_CLAIMS = { sub: '', role: 'anon' };
const COZINHA_ID = '00000000-0000-0000-0000-000000000147';
const COZINHA_CLAIMS = { sub: COZINHA_ID, role: 'authenticated', email: 'cozinha147@e2e.local' };

describe('CAF-000147 — Web Push de Pedido Pronto (PWA)', () => {
  // ============================================================================
  // BLOCO 1: BANCO REAL (PGlite) — CA03, CA05 (resiliência), CA07, CA09
  // ============================================================================
  describe('Banco de Dados (PGlite): push_assinaturas, RLS, limites, limpeza e trigger', () => {
    let db;

    beforeAll(async () => {
      db = await createE2EDatabase();

      await db.client.query(`
        INSERT INTO auth.users (id, aud, role, email)
        VALUES ($1, 'authenticated', 'authenticated', 'cozinha147@e2e.local')
        ON CONFLICT (id) DO NOTHING
      `, [COZINHA_ID]);

      await db.client.query(`
        INSERT INTO public.perfis (id, nome, role, ativo)
        VALUES ($1, 'Cozinha 147', 'cozinha', true)
        ON CONFLICT (id) DO UPDATE SET role = 'cozinha', ativo = true
      `, [COZINHA_ID]);

      await db.client.query(`
        INSERT INTO public.mesas (codigo, descricao, ativo)
        VALUES ('M47', 'Mesa 47', true)
        ON CONFLICT (codigo) DO NOTHING
      `);

      await db.client.query(`
        INSERT INTO public.categorias (id, nome, estacao, ativo, ordem)
        VALUES ('cat-147', 'Cafés 147', 'bar', true, 77)
        ON CONFLICT (id) DO NOTHING
      `);

      await db.client.query(`
        INSERT INTO public.produtos (id, nome, preco, categoria_id, ativo, disponivel)
        VALUES ('prod-147', 'Espresso 147', 8.00, 'cat-147', true, true)
        ON CONFLICT (id) DO NOTHING
      `);
    }, 60000);

    afterAll(async () => {
      if (db) await db.close();
    });

    it('manifesto registra migration 147 com checksum íntegro e rollback existente', () => {
      const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations.manifest.json'), 'utf8'));
      const entry = manifest.migrations.find(m => m.versao === '147');
      expect(entry).toBeDefined();
      expect(entry.arquivo).toBe('migration_caf_000147_web_push_pedido_pronto.sql');
      const sql = fs.readFileSync(path.resolve(process.cwd(), 'supabase', entry.arquivo), 'utf8');
      expect(calcularChecksum(sql)).toBe(entry.checksum);
      expect(fs.existsSync(path.resolve(process.cwd(), 'supabase/rollback', entry.rollback))).toBe(true);
    });

    it('CA03 / CT02: usuário anônimo não consegue ler push_assinaturas nem push_envios diretamente', async () => {
      await db.client.query(`
        INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total, pedido_token)
        VALUES (991471, 471, 'M47', 'pendente', 8.00, '22222222-2222-4222-8222-222222222147')
        ON CONFLICT (id) DO NOTHING
      `);

      await db.withJwtClaims(ANON_CLAIMS, async (client) => {
        await client.query(`
          SELECT public.registrar_push_pedido(
            '22222222-2222-4222-8222-222222222147',
            $1::jsonb
          )
        `, [JSON.stringify({
          endpoint: 'https://fcm.googleapis.com/fcm/send/anon-ok',
          keys: { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa', auth: 'tBHItJI5svbpez7KI4CCXg' }
        })]);
      });

      await expect(
        db.withJwtClaims(ANON_CLAIMS, async (client) => {
          await client.query('SELECT * FROM public.push_assinaturas');
        })
      ).rejects.toThrow(/permission denied|row-level security/i);

      await expect(
        db.withJwtClaims(ANON_CLAIMS, async (client) => {
          await client.query('SELECT * FROM public.push_envios');
        })
      ).rejects.toThrow(/permission denied|row-level security/i);
    });

    it('CA09 / CT02 / RNF05: registrar_push_pedido aceita até 3 assinaturas por pedido e recusa 4ª, http:// e >1000 chars', async () => {
      const token = '33333333-3333-4333-8333-333333333147';
      await db.client.query(`
        INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total, pedido_token)
        VALUES (991472, 472, 'M47', 'pendente', 8.00, $1)
        ON CONFLICT (id) DO NOTHING
      `, [token]);

      const subBase = { keys: { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa', auth: 'tBHItJI5svbpez7KI4CCXg' } };

      await db.withJwtClaims(ANON_CLAIMS, async (client) => {
        for (const i of [1, 2, 3]) {
          const { rows: [r] } = await client.query(
            `SELECT public.registrar_push_pedido($1, $2::jsonb) AS res`,
            [token, JSON.stringify({ ...subBase, endpoint: `https://fcm.googleapis.com/fcm/send/lim-${i}` })]
          );
          expect(r.res.sucesso).toBe(true);
        }
      });

      // 4a assinatura deve ser recusada
      await expect(
        db.withJwtClaims(ANON_CLAIMS, async (client) => {
          await client.query(
            `SELECT public.registrar_push_pedido($1, $2::jsonb)`,
            [token, JSON.stringify({ ...subBase, endpoint: 'https://fcm.googleapis.com/fcm/send/lim-4' })]
          );
        })
      ).rejects.toThrow(/Limite máximo de 3 assinaturas/i);

      // Endpoint http:// deve ser recusado
      await expect(
        db.withJwtClaims(ANON_CLAIMS, async (client) => {
          await client.query(
            `SELECT public.registrar_push_pedido($1, $2::jsonb)`,
            [token, JSON.stringify({ ...subBase, endpoint: 'http://inseguro.example.com/push' })]
          );
        })
      ).rejects.toThrow(/https:\/\//i);

      // Endpoint > 1000 caracteres deve ser recusado
      const longEndpoint = `https://fcm.googleapis.com/fcm/send/${'a'.repeat(1000)}`;
      await expect(
        db.withJwtClaims(ANON_CLAIMS, async (client) => {
          await client.query(
            `SELECT public.registrar_push_pedido($1, $2::jsonb)`,
            [token, JSON.stringify({ ...subBase, endpoint: longEndpoint })]
          );
        })
      ).rejects.toThrow(/1000/i);
    });

    it('CA05 / CT04: falha no webhook (pg_net) não bloqueia concluir_estacao no KDS e registra erro em push_envios', async () => {
      const token = '44444444-4444-4444-8444-444444444147';
      await db.client.query(`
        INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total, pedido_token)
        VALUES (991473, 473, 'M47', 'pendente', 8.00, $1)
        ON CONFLICT (id) DO NOTHING
      `, [token]);

      await db.client.query(`
        INSERT INTO public.pedido_itens (id, pedido_id, produto_id, nome_produto, quantidade, preco_base, preco_unitario, estacao)
        VALUES (9914730, 991473, 'prod-147', 'Espresso 147', 1, 8.00, 8.00, 'bar')
        ON CONFLICT (id) DO NOTHING
      `);

      await db.withJwtClaims(ANON_CLAIMS, async (client) => {
        await client.query(
          `SELECT public.registrar_push_pedido($1, $2::jsonb)`,
          [token, JSON.stringify({
            endpoint: 'https://fcm.googleapis.com/fcm/send/kds-fail-ok',
            keys: { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa', auth: 'tBHItJI5svbpez7KI4CCXg' }
          })]
        );
      });

      // Simula pg_net instalado porém Edge Function fora do ar / lançando exceção
      await db.client.exec(`
        CREATE SCHEMA IF NOT EXISTS net;
        CREATE OR REPLACE FUNCTION net.http_post(url TEXT, body JSONB, headers JSONB DEFAULT '{}'::jsonb)
        RETURNS BIGINT
        LANGUAGE plpgsql
        AS $$
        BEGIN
          RAISE EXCEPTION 'Edge Function push-pedido-pronto indisponível (503)';
        END;
        $$;
        INSERT INTO public.configuracoes_sistema (chave, valor)
        VALUES ('push_edge_function_url', '"https://exemplo.supabase.co/functions/v1/push-pedido-pronto"'::jsonb)
        ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor;
      `);

      const statusFinal = await db.withJwtClaims(COZINHA_CLAIMS, async (client) => {
        await client.query(`SELECT public.concluir_estacao(991473, 'bar')`);
        const { rows: [ped] } = await client.query(`SELECT status FROM public.pedidos WHERE id = 991473`);
        return ped.status;
      });

      expect(statusFinal).toBe('concluido');

      const { rows: [envio] } = await db.client.query(
        `SELECT status, erro_detalhe FROM public.push_envios WHERE pedido_id = 991473 AND tipo_evento = 'pedido_pronto'`
      );
      expect(envio).toBeDefined();
      expect(envio.status).toBe('erro');
      expect(envio.erro_detalhe).toContain('503');
    });

    it('CA07 / CT06: entrega remove assinaturas imediatamente e limpar_push_assinaturas_expiradas remove > 24h', async () => {
      const tokenEntregue = '55555555-5555-4555-8555-555555555147';
      const tokenExpirado = '66666666-6666-4666-8666-666666666147';

      await db.client.query(`
        INSERT INTO public.pedidos (id, numero_pedido, mesa_codigo, status, total, pedido_token)
        VALUES
          (991474, 474, 'M47', 'concluido', 8.00, $1),
          (991475, 475, 'M47', 'pendente', 8.00, $2)
        ON CONFLICT (id) DO NOTHING
      `, [tokenEntregue, tokenExpirado]);

      await db.withJwtClaims(ANON_CLAIMS, async (client) => {
        await client.query(`SELECT public.registrar_push_pedido($1, $2::jsonb)`, [
          tokenEntregue,
          JSON.stringify({
            endpoint: 'https://fcm.googleapis.com/fcm/send/entregue-sub',
            keys: { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa', auth: 'tBHItJI5svbpez7KI4CCXg' }
          })
        ]);
        await client.query(`SELECT public.registrar_push_pedido($1, $2::jsonb)`, [
          tokenExpirado,
          JSON.stringify({
            endpoint: 'https://fcm.googleapis.com/fcm/send/expirado-sub',
            keys: { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa', auth: 'tBHItJI5svbpez7KI4CCXg' }
          })
        ]);
      });

      // Ao marcar entregue, trigger remove assinaturas do pedido imediatamente
      await db.client.query(`UPDATE public.pedidos SET status = 'entregue' WHERE id = 991474`);
      const { rows: restEntregue } = await db.client.query(
        `SELECT id FROM public.push_assinaturas WHERE pedido_id = 991474`
      );
      expect(restEntregue).toHaveLength(0);

      // Envelhece assinatura em > 24h e executa limpeza
      await db.client.query(
        `UPDATE public.push_assinaturas SET expira_em = now() - INTERVAL '25 hours' WHERE pedido_id = 991475`
      );
      const { rows: [cleanRow] } = await db.client.query(
        `SELECT public.limpar_push_assinaturas_expiradas() AS apagadas`
      );
      expect(cleanRow.apagadas).toBeGreaterThanOrEqual(1);

      const { rows: restExpirado } = await db.client.query(
        `SELECT id FROM public.push_assinaturas WHERE pedido_id = 991475`
      );
      expect(restExpirado).toHaveLength(0);
    });
  });

  // ============================================================================
  // BLOCO 2: EDGE FUNCTION push-pedido-pronto — CT03, CT06 (410), CT07 (recusa)
  // ============================================================================
  describe('Edge Function push-pedido-pronto (CA04, CA05, CA07, CA10)', () => {
    const envGet = (k) => ({
      VAPID_PUBLIC_KEY: 'BPublicVapidTestKey1234567890',
      VAPID_PRIVATE_KEY: 'PrivateVapidTestSecretOnlyInServer',
      VAPID_SUBJECT: 'mailto:contato@cafeteriadoteatro.com.br'
    }[k] || '');

    it('CA04 & CA05 / CT03: envia "Seu pedido #123 está pronto" no evento concluido e garante idempotência no reenvio', async () => {
      const mockSupabase = createSupabaseMock({
        push_assinaturas: [{
          id: 1,
          pedido_id: 123,
          pedido_token: 'tok-123',
          endpoint: 'https://fcm.googleapis.com/fcm/send/ok-1',
          p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa',
          auth: 'tBHItJI5svbpez7KI4CCXg',
          expira_em: new Date(Date.now() + 3600_000).toISOString(),
          revogada_em: null
        }],
        push_envios: []
      });

      const sendWebPush = vi.fn().mockResolvedValue({ ok: true, statusCode: 201 });
      const handler = createPushPedidoProntoHandler({ envGet, supabaseClient: mockSupabase, sendWebPush });

      const webhookBody = {
        type: 'UPDATE',
        table: 'pedidos',
        old_record: { id: 123, status: 'em_preparo' },
        record: {
          id: 123,
          numero_pedido: 123,
          pedido_token: 'tok-123',
          mesa_codigo: 'RETIRADA',
          origem: 'online',
          para_viagem: true,
          status: 'concluido'
        }
      };

      const resp1 = await handler(new Request('http://localhost/push-pedido-pronto', {
        method: 'POST',
        body: JSON.stringify(webhookBody)
      }));
      const json1 = await resp1.json();

      expect(resp1.status).toBe(200);
      expect(json1.enviados).toBe(1);
      expect(json1.idempotente).toBe(false);
      expect(sendWebPush).toHaveBeenCalledTimes(1);
      expect(sendWebPush.mock.calls[0][1].title).toBe('Seu pedido #123 está pronto');
      expect(sendWebPush.mock.calls[0][1].url).toBe('/cardapio.html?pedido=tok-123');

      // Segundo envio do mesmo evento deve ser idempotente (nenhuma nova chamada push)
      const resp2 = await handler(new Request('http://localhost/push-pedido-pronto', {
        method: 'POST',
        body: JSON.stringify(webhookBody)
      }));
      const json2 = await resp2.json();

      expect(resp2.status).toBe(200);
      expect(json2.idempotente).toBe(true);
      expect(sendWebPush).toHaveBeenCalledTimes(1);
    });

    it('CA07 / CT06: endpoint que responde 410 (Gone) ou 404 é removido de push_assinaturas', async () => {
      const mockSupabase = createSupabaseMock({
        push_assinaturas: [{
          id: 99,
          pedido_id: 200,
          pedido_token: 'tok-200',
          endpoint: 'https://fcm.googleapis.com/fcm/send/gone-410',
          p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa',
          auth: 'tBHItJI5svbpez7KI4CCXg',
          expira_em: new Date(Date.now() + 3600_000).toISOString(),
          revogada_em: null
        }],
        push_envios: []
      });

      const sendWebPush = vi.fn().mockResolvedValue({ ok: false, statusCode: 410, error: 'Gone' });
      const handler = createPushPedidoProntoHandler({ envGet, supabaseClient: mockSupabase, sendWebPush });

      const resp = await handler(new Request('http://localhost/push-pedido-pronto', {
        method: 'POST',
        body: JSON.stringify({
          old_record: { id: 200, status: 'em_preparo' },
          record: { id: 200, numero_pedido: 200, pedido_token: 'tok-200', status: 'concluido' }
        })
      }));
      const json = await resp.json();

      expect(resp.status).toBe(200);
      expect(json.removidos_410).toBe(1);
      expect(mockSupabase._tables.push_assinaturas).toHaveLength(0);
    });

    it('CA10 / CT07: pedido recusado envia "Seu pedido não pôde ser aceito" com o motivo', async () => {
      const mockSupabase = createSupabaseMock({
        push_assinaturas: [{
          id: 55,
          pedido_id: 300,
          pedido_token: 'tok-300',
          endpoint: 'https://fcm.googleapis.com/fcm/send/qr-recusa',
          p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa',
          auth: 'tBHItJI5svbpez7KI4CCXg',
          expira_em: new Date(Date.now() + 3600_000).toISOString(),
          revogada_em: null
        }],
        push_envios: []
      });

      const sendWebPush = vi.fn().mockResolvedValue({ ok: true, statusCode: 201 });
      const handler = createPushPedidoProntoHandler({ envGet, supabaseClient: mockSupabase, sendWebPush });

      const resp = await handler(new Request('http://localhost/push-pedido-pronto', {
        method: 'POST',
        body: JSON.stringify({
          old_record: { id: 300, status: 'aguardando_aprovacao' },
          record: {
            id: 300,
            numero_pedido: 300,
            pedido_token: 'tok-300',
            mesa_codigo: 'M05',
            status: 'cancelado',
            motivo_cancelamento: 'Item esgotado no estoque'
          }
        })
      }));
      const json = await resp.json();

      expect(resp.status).toBe(200);
      expect(json.tipo_evento).toBe('pedido_recusado');
      expect(json.enviados).toBe(1);
      expect(sendWebPush.mock.calls[0][1].title).toBe('Seu pedido não pôde ser aceito');
      expect(sendWebPush.mock.calls[0][1].body).toContain('Item esgotado no estoque');
    });
  });

  // ============================================================================
  // BLOCO 3: SERVICE WORKER (sw.js) — CT05 (CA04, CA06)
  // ============================================================================
  describe('Service Worker sw.js: handlers push e notificationclick (CA04, CA06)', () => {
    it('CA04 & CA06 / CT05: handler push exibe notificação e notificationclick abre/foca URL do pedido', async () => {
      const showNotification = vi.fn().mockResolvedValue(undefined);
      const openWindow = vi.fn().mockResolvedValue(null);
      const matchAll = vi.fn().mockResolvedValue([]);
      const listeners = new Map();

      const fakeSelf = {
        registration: { showNotification },
        clients: { openWindow, matchAll },
        addEventListener: (ev, fn) => listeners.set(ev, fn)
      };

      const swSource = fs.readFileSync(path.resolve(process.cwd(), 'sw.js'), 'utf8');
      vm.runInNewContext(swSource, {
        self: fakeSelf,
        URL,
        console,
        caches: { open: vi.fn(), keys: vi.fn().mockResolvedValue([]), match: vi.fn(), delete: vi.fn() },
        fetch: vi.fn()
      });

      const pushHandler = listeners.get('push');
      const clickHandler = listeners.get('notificationclick');
      expect(typeof pushHandler).toBe('function');
      expect(typeof clickHandler).toBe('function');

      const waitPromises = [];
      pushHandler({
        data: {
          json: () => ({
            title: 'Seu pedido #123 está pronto',
            body: 'Retire no balcão da Cafeteria do Teatro.',
            url: '/cardapio.html?pedido=tok-123'
          })
        },
        waitUntil: (p) => waitPromises.push(p)
      });
      await Promise.all(waitPromises);

      expect(showNotification).toHaveBeenCalledWith(
        'Seu pedido #123 está pronto',
        expect.objectContaining({
          body: 'Retire no balcão da Cafeteria do Teatro.',
          data: expect.objectContaining({ url: '/cardapio.html?pedido=tok-123' })
        })
      );

      const clickPromises = [];
      const closeMock = vi.fn();
      clickHandler({
        notification: {
          close: closeMock,
          data: { url: '/cardapio.html?pedido=tok-123' }
        },
        waitUntil: (p) => clickPromises.push(p)
      });
      await Promise.all(clickPromises);

      expect(closeMock).toHaveBeenCalledTimes(1);
      expect(openWindow).toHaveBeenCalledWith('/cardapio.html?pedido=tok-123');
    });
  });

  // ============================================================================
  // BLOCO 4: CLIENTE / UI NO CARDÁPIO — CT01 (CA01, CA02, CA08)
  // ============================================================================
  describe('UI de acompanhamento em cardapio.html (CA01, CA02, CA08)', () => {
    let harness;
    const origNotification = globalThis.Notification;
    const origMatchMedia = globalThis.matchMedia;

    afterEach(() => {
      if (harness) {
        harness.cleanup();
        harness = null;
      }
      globalThis.Notification = origNotification;
      globalThis.matchMedia = origMatchMedia;
      try { localStorage.clear(); } catch (_) {}
      window.history.replaceState({}, '', '/cardapio.html');
    });

    it('CA01 & CA02 / CT01: ao abrir acompanhamento no Android não pede permissão; ao tocar no botão registra e mostra "Aviso ativado"', async () => {
      const token = '77777777-7777-4777-8777-777777777147';
      window.history.replaceState({}, '', `/cardapio.html?pedido=${token}`);

      const requestPermission = vi.fn().mockResolvedValue('granted');
      const subscribe = vi.fn().mockResolvedValue({
        endpoint: 'https://fcm.googleapis.com/fcm/send/android-sub-1',
        toJSON: () => ({
          endpoint: 'https://fcm.googleapis.com/fcm/send/android-sub-1',
          keys: { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa', auth: 'tBHItJI5svbpez7KI4CCXg' }
        })
      });

      const mockSupabase = createSupabaseMock({
        configuracoes_sistema: [
          { chave: 'pedido_online_ativo', valor: true },
          { chave: 'push_vapid_public_key', valor: 'BEl62iUYgUivxIkv69yViEuiBIa-21x1-TestPublicVapidKey' }
        ],
        business_hours: [],
        categorias: [],
        produtos: [],
        adicionais: [],
        v_adicionais_produto: [],
        combos: [],
        sugestoes_regras: []
      }, {
        rpcHandlers: {
          consultar_status_pedido_cliente: () => ({
            data: {
              encontrado: true,
              id: 777,
              numero_pedido: 123,
              mesa_codigo: 'RETIRADA',
              origem: 'online',
              status: 'pendente',
              total: 12.0,
              itens: [{ nome: 'Espresso', quantidade: 1, preco_unitario: 12.0, cancelado: false }]
            },
            error: null
          }),
          registrar_push_pedido: () => ({
            data: { sucesso: true, id: 1, renovada: false },
            error: null
          }),
          revogar_push_pedido: () => ({
            data: { sucesso: true, removidas: 1 },
            error: null
          })
        }
      });

      harness = createPageHarness('cardapio.html', { supabase: mockSupabase });

      window.Notification = { permission: 'default', requestPermission };
      globalThis.Notification = window.Notification;
      Object.defineProperty(window.navigator, 'userAgent', {
        value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120.0 Mobile Safari/537.36',
        configurable: true
      });
      Object.defineProperty(window.navigator, 'serviceWorker', {
        value: {
          getRegistration: vi.fn().mockResolvedValue({
            pushManager: {
              getSubscription: vi.fn().mockResolvedValue(null),
              subscribe
            }
          }),
          ready: Promise.resolve({
            pushManager: {
              getSubscription: vi.fn().mockResolvedValue(null),
              subscribe
            }
          })
        },
        configurable: true
      });
      window.PushManager = function MockPushManager() {};

      await harness.carregarScriptsDaPagina((src) =>
        src.includes('db.js')
        || src.includes('web-push-cliente.js')
        || src.includes('cardapio-cliente-pedido.js')
      );
      await harness.aguardarRender(80);

      // CA02: carregar a tela NÃO pode chamar requestPermission
      expect(requestPermission).not.toHaveBeenCalled();

      const btnAtivar = document.getElementById('btn-ativar-push-pedido');
      expect(btnAtivar).toBeTruthy();
      expect(btnAtivar.textContent).toContain('Avisar quando ficar pronto');
      expect(document.getElementById('tracking-push-consent')?.textContent).toContain('sem marketing');

      // CA01: ao tocar, pede permissão e registra assinatura
      btnAtivar.click();
      await harness.aguardarRender(60);

      expect(requestPermission).toHaveBeenCalledTimes(1);
      expect(subscribe).toHaveBeenCalledTimes(1);
      expect(harness.rpcCalls.some(c => c.fnName === 'registrar_push_pedido')).toBe(true);
      expect(btnAtivar.textContent).toContain('Aviso ativado');

      // Cancelar aviso revoga a assinatura
      const btnCancelar = document.getElementById('btn-cancelar-push-pedido');
      expect(btnCancelar).toBeTruthy();
      btnCancelar.click();
      await harness.aguardarRender(40);
      expect(harness.rpcCalls.some(c => c.fnName === 'revogar_push_pedido')).toBe(true);
      expect(btnAtivar.textContent).toContain('Avisar quando ficar pronto');
    });

    it('CA08 / CT01: iPhone no Safari sem PWA instalada exibe instrução para Tela de Início e oculta botão de ativar', async () => {
      const token = '88888888-8888-4888-8888-888888888147';
      window.history.replaceState({}, '', `/cardapio.html?pedido=${token}`);

      const mockSupabase = createSupabaseMock({
        configuracoes_sistema: [{ chave: 'pedido_online_ativo', valor: true }],
        business_hours: [],
        categorias: [],
        produtos: [],
        adicionais: [],
        v_adicionais_produto: [],
        combos: [],
        sugestoes_regras: []
      }, {
        rpcHandlers: {
          consultar_status_pedido_cliente: () => ({
            data: {
              encontrado: true,
              id: 888,
              numero_pedido: 124,
              mesa_codigo: 'RETIRADA',
              origem: 'online',
              status: 'pendente',
              total: 12.0,
              itens: []
            },
            error: null
          })
        }
      });

      harness = createPageHarness('cardapio.html', { supabase: mockSupabase });

      Object.defineProperty(window.navigator, 'userAgent', {
        value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        configurable: true
      });
      Object.defineProperty(window.navigator, 'standalone', {
        value: false,
        configurable: true
      });
      window.matchMedia = vi.fn().mockReturnValue({ matches: false });

      expect(isIosSemPwa(window.navigator, window)).toBe(true);

      await harness.carregarScriptsDaPagina((src) =>
        src.includes('db.js')
        || src.includes('web-push-cliente.js')
        || src.includes('cardapio-cliente-pedido.js')
      );
      await harness.aguardarRender(80);

      const iosAviso = document.getElementById('tracking-push-ios-aviso');
      const controls = document.getElementById('tracking-push-controls');
      const btnAtivar = document.getElementById('btn-ativar-push-pedido');

      expect(iosAviso?.textContent).toContain('Adicione à Tela de Início para receber o aviso');
      expect(iosAviso?.style.display).toBe('block');
      expect(controls?.style.display).toBe('none');
      expect(btnAtivar?.hidden).toBe(true);

      // Helper direto também bloqueia ativação em iOS sem PWA
      const resDirect = await ativarAvisoPushPedido({
        pedidoToken: token,
        win: window,
        nav: window.navigator
      });
      expect(resDirect).toEqual({ ok: false, motivo: 'ios_sem_pwa' });
      expect(suportaWebPush(window, window.navigator)).toBe(Boolean('Notification' in window && 'serviceWorker' in window.navigator && 'PushManager' in window));
    });
  });

  // ============================================================================
  // BLOCO 5: SEGURANÇA DE SEGREDOS NO BUILD — CT08 (CA11, RNF01)
  // ============================================================================
  describe('Segurança de segredos VAPID no front e em dist/ (CA11 / CT08)', () => {
    it('CA11: nenhuma referência à chave privada VAPID aparece em js/ ou dist/', () => {
      const dirsToScan = [path.resolve(process.cwd(), 'js')];
      const distDir = path.resolve(process.cwd(), 'dist');
      if (fs.existsSync(distDir)) {
        dirsToScan.push(distDir);
      }

      const arquivos = [];
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (/\.(js|mjs|html|json)$/i.test(entry.name)) arquivos.push(full);
        }
      };
      dirsToScan.forEach(walk);

      expect(arquivos.length).toBeGreaterThan(0);
      for (const filePath of arquivos) {
        const content = fs.readFileSync(filePath, 'utf8');
        expect(content, `VAPID_PRIVATE_KEY encontrado em ${filePath}`).not.toContain('VAPID_PRIVATE_KEY');
        expect(content, `vapidPrivateKey encontrado em ${filePath}`).not.toContain('vapidPrivateKey');
      }
    });
  });
});
