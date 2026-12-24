import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import { setupPedidosPage } from './helpers/pedidos-page.js';
import { estadoPDV, resetarEstadoPDV } from '../js/pdv/estado.js';

// Terça-feira, 2026-12-22 12:00 em São Paulo
const AGORA = new Date('2026-12-22T15:00:00Z');

const opcao = (id, nome, preco = 0, extra = {}) => ({ id, nome, preco_delta: preco, ativo: true, disponivel: true, ordem: 1, ...extra });
const grupos = (produtoId, { aveia = {} } = {}) => [
  {
    id: 'g-tam', produto_id: produtoId, nome: 'Tamanho', ordem: 1, min_escolhas: 1, max_escolhas: 1,
    opcoes: [opcao('p', 'P', 0, { ordem: 1 }), opcao('g', 'G', 3, { ordem: 2 })]
  },
  {
    id: 'g-leite', produto_id: produtoId, nome: 'Leite', ordem: 2, min_escolhas: 1, max_escolhas: 1,
    opcoes: [opcao('int', 'Integral', 0, { ordem: 1 }), opcao('aveia', 'Aveia', 2, { ordem: 2, ...aveia })]
  }
];

const produto = (id, nome, preco, extra = {}) => ({
  id, nome, preco, categoria_id: 'cafes', ativo: true, disponivel: true, ordem: 1, tipo_montagem: 'padrao', ...extra
});

const $ = (sel) => document.querySelector(sel);
const esperar = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const tocar = (sel) => $(sel).click();

let harness = null;
let intervalos = [];
const setIntervalOriginal = globalThis.setInterval;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  intervalos = [];
  globalThis.setInterval = (...args) => {
    const id = setIntervalOriginal(...args);
    intervalos.push(id);
    return id;
  };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  intervalos.forEach((id) => clearInterval(id));
  globalThis.setInterval = setIntervalOriginal;
  harness?.cleanup();
  harness = null;
  delete window.cafeteriaModoPedido;
  delete window.OpcoesProduto;
  document.body.className = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('CAF-000143: cardápio do cliente', () => {
  const SCRIPTS = [
    'js/db.js', 'js/utils/faixas-horario.js', 'js/utils/datas-sp.js', 'js/utils/alergenicos.js',
    'js/utils/opcoes-produto.js', 'js/cardapio-dynamic.js', 'js/cardapio-cliente-pedido.js'
  ];

  async function abrirCardapio(gruposOpcoes = grupos('cappu')) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AGORA);
    window.happyDOM.setURL('http://localhost:3000/cardapio.html?mesa=M05&t=tok-m05');
    const mock = createSupabaseMock({
      categorias: [{ id: 'cafes', nome: 'Cafés', icone: '☕', ativo: true, ordem: 1 }],
      produtos: [produto('cappu', 'Cappuccino', 10), produto('bolo', 'Bolo', 12)],
      mesas: [{ id: 'm5', codigo: 'M05', qr_token: 'tok-m05', ativo: true }],
      business_hours: [{ id: 1, seg_qui_abre: '08:00', seg_qui_fecha: '22:00', sex_abre: '08:00', sex_fecha: '22:00', sab_dom_ativo: false }],
      configuracoes_sistema: [],
      produto_opcao_grupos: gruposOpcoes
    }, {
      rpcHandlers: { criar_pedido_cliente: () => ({ data: { sucesso: true, pedido_id: 1, numero_pedido: 1, pedido_token: 'tok' }, error: null }) }
    });
    harness = createPageHarness('cardapio.html', { supabase: mock });
    await harness.carregarScriptsDaPagina((src) => SCRIPTS.includes(src));
    await esperar(80);
  }

  const pedir = (id) => tocar(`[data-produto-id="${id}"] .btn-pedir-item`);
  const carrinho = () => JSON.parse(localStorage.getItem('cafeteria_carrinho_M05') || localStorage.getItem(
    Object.keys(localStorage).find((k) => k.startsWith('cafeteria_carrinho')) || 'vazio') || '[]');

  async function enviar() {
    tocar('#btn-abrir-carrinho');
    await esperar();
    harness.preencher('#input-cliente-nome', 'Lucas');
    tocar('#btn-enviar-pedido-cliente');
    await esperar(100);
    return harness.rpcCalls.find((c) => c.fnName === 'criar_pedido_cliente');
  }

  it('CA02/CA07: só adiciona com os grupos obrigatórios e envia os ids das opções', async () => {
    await abrirCardapio();
    pedir('cappu');
    const botao = $('#btn-cust-adicionar');
    expect(botao.disabled).toBe(true);
    expect(botao.textContent).toContain('Escolha: Tamanho');
    expect($('[data-opcao="g"]').textContent).toContain('+ R$ 3,00');

    tocar('[data-opcao="g"]');
    tocar('[data-opcao="aveia"]');
    expect(botao.disabled).toBe(false);
    expect(botao.textContent.trim()).toBe('Adicionar • R$ 15,00');
    botao.click();

    expect(carrinho()[0]).toMatchObject({ preco_unitario: 15, opcoes: [{ id: 'g' }, { id: 'aveia' }] });
    const chamada = await enviar();
    const payload = chamada.args.p_payload || chamada.args;
    expect(JSON.stringify(payload)).toContain('"opcoes":["g","aveia"]');
  });

  it('CA14: produto sem grupos segue sem seletor e sem o campo no pedido', async () => {
    await abrirCardapio();
    pedir('bolo');
    expect($('#cust-opcoes')).toBeNull();
    expect($('#btn-cust-favoritar')).toBeNull();
    tocar('#btn-cust-adicionar');
    expect(carrinho()[0]).not.toHaveProperty('opcoes');
    const chamada = await enviar();
    expect(JSON.stringify(chamada.args)).not.toContain('"opcoes"');
  });

  const favorita = {
    id: 'fav-1', produto_id: 'cappu', nome: 'Cappuccino (G, Aveia)', adicionais: [],
    opcoes: [{ id: 'g', nome: 'G', grupo_nome: 'Tamanho' }, { id: 'aveia', nome: 'Aveia', grupo_nome: 'Leite' }]
  };

  it('CA11: "Repetir" adiciona a favorita com as mesmas opções e o preço atual', async () => {
    localStorage.setItem('cafeteria_favoritas', JSON.stringify([favorita]));
    await abrirCardapio();
    tocar('#favoritas-cliente [data-repetir="fav-1"]');
    await esperar(100);
    expect(carrinho()).toHaveLength(1);
    expect(carrinho()[0]).toMatchObject({ produto_id: 'cappu', preco_unitario: 15, opcoes: [{ id: 'g' }, { id: 'aveia' }] });
  });

  it('CA12: opção esgotada não entra e o aviso diz o que trocar', async () => {
    localStorage.setItem('cafeteria_favoritas', JSON.stringify([favorita]));
    await abrirCardapio(grupos('cappu', { aveia: { disponivel: false } }));
    tocar('#favoritas-cliente [data-repetir="fav-1"]');
    await esperar(100);
    expect(carrinho()).toEqual([]);
    expect(document.body.textContent).toContain('Leite: Aveia está esgotada.');
  });
});

describe('CAF-000143: Totem', () => {
  async function abrirTotem() {
    localStorage.setItem('cafeteria_totem_token', 'token-teste');
    const mock = createSupabaseMock({
      categorias: [{ id: 'cafes', nome: 'Cafés', ativo: true, ordem: 1 }],
      produtos: [produto('cappu', 'Cappuccino', 10), produto('bolo', 'Bolo', 12)],
      adicionais: [], v_adicionais_produto: [], promocoes: [], sugestoes_regras: [], faixas_horario: [],
      produto_precos_faixa: [], configuracoes_sistema: [], produto_opcao_grupos: grupos('cappu')
    }, {
      rpcHandlers: {
        validar_sessao_totem: () => ({ data: { valido: true, nome: 'Totem' }, error: null }),
        simular_pedido_totem: () => ({ data: null, error: null })
      }
    });
    harness = createPageHarness('totem.html', { supabase: mock });
    await harness.carregarScript('js/utils/opcoes-produto.js');
    await harness.carregarScript('js/totem.js');
    await esperar(80);
  }

  it('CA08: "Adicionar" fica desabilitado com o grupo pendente indicado', async () => {
    await abrirTotem();
    tocar('.totem-product-card[data-prod-id="cappu"]');
    await esperar();
    const botao = $('#btn-confirm-item-modal');
    expect(botao.disabled).toBe(true);
    expect($('#totem-item-falta').textContent).toBe('Falta escolher: Tamanho');

    tocar('[data-opcao="g"]');
    await esperar();
    expect($('#totem-item-falta').textContent).toBe('Falta escolher: Leite');
    tocar('[data-opcao="aveia"]');
    await esperar();
    expect(botao.disabled).toBe(false);
    expect(botao.textContent).toContain('15,00');

    botao.click();
    await esperar();
    const simulacao = harness.rpcCalls.filter((c) => c.fnName === 'simular_pedido_totem').at(-1);
    expect(simulacao.args.p_payload.itens[0].opcoes).toEqual(['g', 'aveia']);
  });

  it('CA14: produto sem grupos entra direto, sem o campo de opções', async () => {
    await abrirTotem();
    tocar('.totem-product-card[data-prod-id="bolo"]');
    await esperar();
    expect($('#totem-item-opcoes')).toBeNull();
    tocar('#btn-confirm-item-modal');
    await esperar();
    const simulacao = harness.rpcCalls.filter((c) => c.fnName === 'simular_pedido_totem').at(-1);
    expect(simulacao.args.p_payload.itens[0]).not.toHaveProperty('opcoes');
  });
});

describe('CAF-000143: PDV', () => {
  beforeEach(() => resetarEstadoPDV());
  afterEach(() => resetarEstadoPDV());

  it('CA02/CA14: abre a montagem, soma o acréscimo e envia os ids das opções', async () => {
    const page = await setupPedidosPage({
      initialData: {
        produtos: [produto('cappu', 'Cappuccino', 10, { categoria_id: 'c1' }), produto('bolo', 'Bolo', 12, { categoria_id: 'c1' })],
        produto_opcao_grupos: grupos('cappu')
      }
    });
    harness = page.harness;
    await esperar(80);

    page.adicionarItemAoCarrinho({ nome: 'Bolo' });
    expect(estadoPDV.cart).toHaveLength(1);

    const cartao = Array.from(document.querySelectorAll('.product-card')).find((c) => c.textContent.includes('Cappuccino'));
    cartao.click();
    expect($('#modal-montagem').classList.contains('hidden')).toBe(false);
    expect($('#modal-montagem-save').disabled).toBe(true);
    tocar('#montagem-opcoes [data-opcao="g"]');
    tocar('#montagem-opcoes [data-opcao="aveia"]');
    expect($('#montagem-total').textContent).toBe('Total: R$ 15,00');
    tocar('#modal-montagem-save');

    expect(estadoPDV.cart).toHaveLength(2);
    expect($('#cart-total-value, #cart-total').textContent).toContain('27,00');

    page.selecionarMesa('01');
    await page.submeterPedido();
    const [envio] = page.obterChamadasRpc('criar_pedido');
    const itens = envio.args.p_payload.itens;
    expect(itens[0]).not.toHaveProperty('opcoes');
    expect(itens[1].opcoes).toEqual(['g', 'aveia']);
  });
});
