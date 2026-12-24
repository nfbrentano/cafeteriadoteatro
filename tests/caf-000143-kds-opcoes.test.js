import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';

let harness = null;

const item = (id, opcoes) => ({
  id, nome_produto: 'Cappuccino', produto_id: 'cappu', quantidade: 1, estacao: 'cozinha', cancelado: false,
  pronto_em: null, pedido_item_adicionais: [], pedido_item_sabores: [], pedido_item_opcoes: opcoes, pedido_id: 1
});
const leite = (nome) => [{ nome: 'G', ordem: 1 }, { nome, ordem: 2, destaque: true }];

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  window.innerWidth = 1024;
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  harness?.cleanup();
  harness = null;
  delete window.cafeteriaPrint;
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('CAF-000143: KDS', () => {
  it('CA09: o card mostra as opções em destaque e a produção separa preparos diferentes', async () => {
    const mock = createSupabaseMock({
      perfis: [{ id: 'u1', nome: 'Chef', role: 'cozinha' }],
      pedidos: [{
        id: 1, numero_pedido: 1, mesa_codigo: 'M01', status: 'pendente', prioridade: 0,
        created_at: new Date().toISOString(),
        pedido_itens: [item(11, leite('Aveia')), item(12, leite('Integral'))]
      }]
    });
    mock.auth = {
      getSession: () => Promise.resolve({ data: { session: { user: { id: 'u1' } } } }),
      signOut: () => Promise.resolve({ error: null })
    };
    harness = createPageHarness('cozinha.html', { supabase: mock });
    document.getElementById('audio-alert').play = () => Promise.resolve();
    await harness.carregarScript('js/supabase-client.js');
    await harness.carregarScript('js/cozinha.js');
    await vi.advanceTimersByTimeAsync(50);

    const linha = document.querySelector('.item-row[data-item-id="11"] .item-opcoes');
    expect(linha.textContent).toBe('G · Aveia');
    expect(linha.querySelector('.opc-destaque').textContent).toBe('Aveia');

    const producao = Array.from(document.querySelectorAll('.producao-card .producao-opcoes')).map((e) => e.textContent);
    expect(producao).toEqual(['G · Aveia', 'G · Integral']);
  });
});
