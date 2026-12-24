import { describe, it, expect, afterEach, vi } from 'vitest';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';

const SCRIPTS = ['js/db.js', 'js/cardapio-dynamic.js', 'js/cardapio-cliente-pedido.js'];
const esperar = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);

const combo = (id, nome, preco, extra = {}) => ({
  id, nome, preco, categoria_id: 'combos', ativo: true, disponivel: true, ordem: 1, tipo_montagem: 'combo', ...extra
});

describe('CAF-000171: botão "Pedir" nos cards de combo', () => {
  let harness = null;

  afterEach(() => {
    harness?.cleanup?.();
    harness = null;
    localStorage.clear();
    vi.restoreAllMocks();
  });

  async function abrirCardapio(rpcHandlers = {}) {
    window.happyDOM.setURL('http://localhost:3000/cardapio.html?mesa=M05&t=tok-m05');
    const mock = createSupabaseMock({
      categorias: [{ id: 'combos', nome: 'Combos', ativo: true, ordem: 1 }],
      produtos: [
        combo('combo-teatro', 'Combo do Teatro', 25),
        combo('combo-fim', 'Combo Esgotado', 30, { disponivel: false, ordem: 2 })
      ],
      mesas: [{ id: 'm5', codigo: 'M05', qr_token: 'tok-m05', ativo: true }]
    }, { rpcHandlers });
    harness = createPageHarness('cardapio.html', { supabase: mock });
    await harness.carregarScriptsDaPagina((src) => SCRIPTS.includes(src));
    await esperar(120);
    return mock;
  }

  const botao = (id) => document.querySelector(`.combo-card[data-produto-id="${id}"] .btn-pedir-item`);

  it('o card de combo ganha o botão junto do preço, desabilitado quando esgotado', async () => {
    await abrirCardapio();

    expect(botao('combo-teatro').textContent).toContain('Pedir');
    expect(botao('combo-teatro').closest('.combo-card__price-wrap')).toBeTruthy();
    expect(botao('combo-fim').disabled).toBe(true);
    expect(document.querySelectorAll('.combo-card .btn-pedir-item')).toHaveLength(2);
  });

  it('pedir um combo leva o id dele até o payload do pedido', async () => {
    const enviados = [];
    await abrirCardapio({
      criar_pedido_cliente: (args) => {
        enviados.push(args);
        return { sucesso: true, pedido_id: 1, pedido_token: 'tok-pedido', mesa_codigo: 'M05', status: 'aguardando_aprovacao', total: 25 };
      }
    });

    botao('combo-teatro').click();
    $('btn-cust-adicionar').click();
    await esperar();
    $('btn-abrir-carrinho').click();
    await esperar();
    harness.preencher('#input-cliente-nome', 'Lucas');
    $('btn-enviar-pedido-cliente').click();
    await esperar(150);

    expect(enviados).toHaveLength(1);
    expect(enviados[0].p_qr_token).toBe('tok-m05');
    expect(enviados[0].p_payload.itens).toEqual([
      { produto_id: 'combo-teatro', quantidade: 1, adicionais: [], sabores: [], observacoes: '' }
    ]);
  });
});
