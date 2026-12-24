// @vitest-environment happy-dom
import fs from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import { formatIntervalBadge } from '../js/utils/theater-mode.js';

/**
 * CAF-000166 — Usabilidade da Cozinha/KDS
 */

const CHAVE_RETIDAS = 'cafeteria_kds_conclusoes_retidas';
let harness = null;

const item = (id, nome, extra = {}) => ({
  id,
  nome_produto: nome,
  quantidade: 1,
  estacao: 'cozinha',
  cancelado: false,
  pronto_em: null,
  pronto_por: null,
  iniciado_em: null,
  pedido_item_adicionais: [],
  pedido_item_sabores: [],
  ...extra
});

const pedido = (id, status, itens, extra = {}) => ({
  id,
  numero_pedido: id,
  mesa_codigo: `Mesa ${id}`,
  status,
  prioridade: 0,
  created_at: new Date().toISOString(),
  pedido_itens: itens.map(i => ({ ...i, pedido_id: id })),
  ...extra
});

/**
 * Mock em que a tela recebe cópias: mutações locais não alteram o "servidor".
 * Registra as gravações e permite simular falha de rede.
 */
function criarServidor(pedidos, { falhar = false } = {}) {
  const estado = { falhar, escritas: [] };
  const erro = { message: 'TypeError: Failed to fetch' };
  const rpc = () => (estado.falhar ? { data: null, error: erro } : { data: true, error: null });
  const mock = createSupabaseMock(
    { perfis: [{ id: 'u1', nome: 'Chef', role: 'cozinha' }], pedidos },
    {
      rpcHandlers: {
        iniciar_estacao: rpc,
        concluir_estacao: rpc,
        desfazer_estacao: rpc,
        travar_impressao_pedido: () => ({ data: true, error: null }),
        confirmar_impressao_pedido: () => ({ data: true, error: null })
      }
    }
  );
  mock.auth = {
    getSession: () => Promise.resolve({ data: { session: { user: { id: 'u1' } } } }),
    signOut: () => Promise.resolve({ error: null })
  };
  const from = mock.from;
  mock.from = (tabela) => {
    const b = from(tabela);
    const { update, then } = b;
    let gravacao = false;
    b.update = (valores) => {
      gravacao = true;
      const registro = { tabela, valores, ids: null };
      estado.escritas.push(registro);
      const { eq, in: emLista } = b;
      b.eq = (col, val) => { if (col === 'id') registro.ids = [val]; return eq(col, val); };
      b.in = (col, vals) => { registro.ids = vals; return emLista(col, vals); };
      return estado.falhar ? b : update(valores);
    };
    b.then = (resolve) => {
      if (gravacao && estado.falhar) return resolve({ data: null, error: erro });
      return then(r => resolve(structuredClone(r)));
    };
    return b;
  };
  return { mock, estado };
}

async function abrirKds(pedidos, opcoes = {}) {
  const servidor = criarServidor(pedidos, opcoes);
  harness = createPageHarness('cozinha.html', { supabase: servidor.mock });
  const audio = document.getElementById('audio-alert');
  const som = vi.fn(() => Promise.resolve());
  audio.play = som;
  await harness.carregarScript('js/supabase-client.js');
  await harness.carregarScript('js/cozinha.js');
  await passar(50);
  som.mockClear();
  const chamadas = (nome) => harness.rpcCalls.filter(c => c.fnName === nome);
  const canal = servidor.mock.getChannel('pedidos-cozinha-realtime');
  const evento = async (tabela, payload) => {
    canal.listeners.find(l => l.filter.table === tabela).cb(payload);
    await passar(400);
  };
  return { ...servidor, som, chamadas, evento };
}

const passar = (ms) => vi.advanceTimersByTimeAsync(ms);
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const clicar = async (sel) => {
  const el = typeof sel === 'string' ? $(sel) : sel;
  expect(el, String(sel)).not.toBeNull();
  el.click();
  await passar(20);
};
const tecla = async (key, alvo = window) => {
  alvo.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  await passar(20);
};
const cardEm = (lista, id) => $(`#${lista} #pedido-card-${id}`);
const estaPronto = (itemId) => $(`.item-row[data-item-id="${itemId}"]`)?.classList.contains('is-pronto');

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

describe('RF01: janelas como sobreposição', () => {
  const janelas = [
    ['btn-config-tela', 'modal-config-tela', 'modal-config-tela-close'],
    ['btn-ajuda-atalhos', 'modal-atalhos-teclado', 'btn-close-atalhos-modal'],
    ['btn-historico-kds', 'modal-historico-kds', 'btn-fechar-historico']
  ];

  it('CA01/CA02: o KDS define a sobreposição fixa e a rolagem interna que antes não carregava', () => {
    const css = fs.readFileSync('css/cozinha.css', 'utf8');
    expect(css).toMatch(/\.modal-overlay\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0/);
    expect(css).toMatch(/\.modal-overlay \.modal-body\s*\{[^}]*overflow-y:\s*auto/);
  });

  it('CA01/CA02: fecha o menu Ferramentas, abre e fecha por X, toque fora e Esc', async () => {
    await abrirKds([]);
    for (const [abrir, modal, fechar] of janelas) {
      const janela = document.getElementById(modal);
      for (const modo of ['x', 'fora', 'esc']) {
        await clicar('#btn-kds-ferramentas');
        await clicar(`#${abrir}`);
        expect($('#sheet-kds-ferramentas').classList.contains('hidden')).toBe(true);
        expect(janela.classList.contains('hidden')).toBe(false);
        if (modo === 'x') await clicar(`#${fechar}`);
        if (modo === 'fora') await clicar(janela);
        if (modo === 'esc') await tecla('Escape');
        expect(janela.classList.contains('hidden'), `${modal} por ${modo}`).toBe(true);
      }
    }
  });

  it('CA02: Esc fecha a configuração mesmo com o foco num campo', async () => {
    await abrirKds([]);
    await clicar('#btn-config-tela');
    await tecla('Escape', $('#cfg-device-name'));
    expect($('#modal-config-tela').classList.contains('hidden')).toBe(true);
  });
});

describe('RF02: tudo alcançável no celular', () => {
  it('CA03: o Histórico fica fora do cabeçalho de coluna escondido no celular', async () => {
    await abrirKds([]);
    const botao = $('#btn-historico-kds');
    expect(botao.closest('.column-header')).toBeNull();
    expect(botao.closest('#kds-subtopbar')).not.toBeNull();
  });

  it('CA04: reimprime pedido já entregue a partir do Histórico', async () => {
    window.cafeteriaPrint = { printPedido: vi.fn(() => Promise.resolve()) };
    await abrirKds([pedido(7, 'entregue', [item(70, 'Café')])]);
    await clicar('#btn-historico-kds');
    await clicar('.btn-recall-reimprimir');
    expect(window.cafeteriaPrint.printPedido).toHaveBeenCalledTimes(1);
    expect($('#historico-status').textContent).toContain('#7');
  });

  it('CA04: sem impressora disponível, mostra erro em vez de ficar sem resposta', async () => {
    await abrirKds([pedido(7, 'entregue', [item(70, 'Café')])]);
    await clicar('#btn-historico-kds');
    await clicar('.btn-recall-reimprimir');
    expect($('.kds-erro').textContent).toContain('reimprimir');
    expect($('#historico-status').classList.contains('is-erro')).toBe(true);
  });

  it.each([860, 861, 880, 899, 900])('CA05: a %ipx a coluna de pendentes já aparece ao carregar', async (largura) => {
    window.innerWidth = largura;
    await abrirKds([pedido(1, 'pendente', [item(10, 'Café')])]);
    expect($('#col-pendentes').classList.contains('active-col')).toBe(true);
    expect($('#pedidos-board').classList.contains('hidden')).toBe(false);
    expect(cardEm('list-pendentes', 1)).not.toBeNull();
  });

  it('CA05: alargar e estreitar a janela nunca deixa o board sem coluna ativa', async () => {
    await abrirKds([]);
    await clicar('#btn-view-producao');
    window.innerWidth = 880;
    window.dispatchEvent(new Event('resize'));
    window.innerWidth = 1000;
    window.dispatchEvent(new Event('resize'));
    expect($$('.column.active-col')).toHaveLength(1);
  });

  it('CA06: os botões de visão da sub-barra só aparecem onde têm efeito', () => {
    const css = fs.readFileSync('css/cozinha.css', 'utf8');
    expect(css).toMatch(/\.btn-view-desktop\s*\{\s*display:\s*none;\s*\}/);
    expect(css).toMatch(/@media \(min-width: 900px\)\s*\{\s*\.btn-view-desktop\s*\{\s*display:\s*inline-flex/);
  });
});

describe('RF03: contraste dos selos, botões e card prioritário', () => {
  const luminancia = (hex) => {
    const [r, g, b] = hex.match(/\w\w/g).map(v => {
      const c = parseInt(v, 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contraste = (a, b) => {
    const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  };
  const css = fs.readFileSync('css/cozinha.css', 'utf8');
  const regra = (seletor) => css.match(new RegExp(`(?:^|\\n)${seletor.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`))[1];
  const cor = (corpo, prop) => corpo.match(new RegExp(`(?:^|[;{\\s])${prop}:\\s*#([0-9A-Fa-f]{6})`))[1];

  it.each(['.badge-impressao--ok', '.badge-impressao--pendente', '.badge-retirada-kds', '.btn-card--prioridade', '.btn-card--reimprimir-alerta'])(
    'CA08: %s tem contraste de pelo menos 4,5:1',
    (seletor) => {
      const corpo = regra(seletor);
      expect(contraste(cor(corpo, 'color'), cor(corpo, 'background'))).toBeGreaterThanOrEqual(4.5);
    }
  );

  it('CA07: o card prioritário tem fundo claro para o texto escuro dos itens', () => {
    const fundo = regra('.pedido-card.pedido-card--prioritario').match(/linear-gradient\([^,]+,\s*#(\w{6}) 0%,\s*#(\w{6})/);
    expect(contraste('1C1008', fundo[1])).toBeGreaterThanOrEqual(4.5);
    expect(contraste('1C1008', fundo[2])).toBeGreaterThanOrEqual(4.5);
  });
});

describe('RF04: a lista não se mexe sozinha', () => {
  it('CA10: sem teclado não há contorno nem rolagem; a seta liga os dois', async () => {
    await abrirKds([
      pedido(1, 'pendente', [item(10, 'Café')]),
      pedido(2, 'pendente', [item(20, 'Chá')])
    ]);
    await passar(31000);
    expect($$('.is-keyboard-focused')).toHaveLength(0);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();

    await tecla('ArrowDown');
    expect($$('.is-keyboard-focused')).toHaveLength(1);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();

    Element.prototype.scrollIntoView.mockClear();
    await passar(31000);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('CA09: a atualização mantém na mesma posição o card que estava visível', async () => {
    const antigo = new Date(Date.now() - 60000).toISOString();
    const { mock, evento } = await abrirKds(
      [1, 2, 3, 4].map(id => pedido(id, 'pendente', [item(id * 10, 'Café')], { created_at: antigo }))
    );
    const lista = $('#list-pendentes');
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      if (this === lista) return { top: 0, bottom: 200 };
      const topo = Array.from(lista.children).indexOf(this) * 100 - lista.scrollTop;
      return { top: topo, bottom: topo + 100 };
    };
    try {
      lista.scrollTop = 150;
      const antes = document.getElementById('pedido-card-2').getBoundingClientRect().top;
      mock._tables.pedidos.push(pedido(9, 'pendente', [item(90, 'Bolo')], { prioridade: 1 }));
      await evento('pedidos', { eventType: 'INSERT', new: { id: 9, status: 'pendente' } });
      expect(lista.children[0].id).toBe('pedido-card-9');
      expect(document.getElementById('pedido-card-2').getBoundingClientRect().top).toBe(antes);
    } finally {
      Element.prototype.getBoundingClientRect = original;
    }
  });
});

describe('RF05: desfazer e gravação retida (D02)', () => {
  const parcial = () => [pedido(1, 'em_preparo', [item(10, 'Café', { pronto_em: new Date().toISOString(), pronto_por: 'u1' }), item(11, 'Chá'), item(12, 'Bolo')])];

  it('CA11: concluir não grava antes da janela e Desfazer restaura exatamente o que havia', async () => {
    const { chamadas, estado } = await abrirKds(parcial());
    await clicar('[data-action="kds-concluir-preparo"]');
    expect(cardEm('list-concluidos', 1)).not.toBeNull();
    expect(cardEm('list-concluidos', 1).querySelector('.btn-card--chamar').disabled).toBe(true);
    await passar(7000);
    expect(chamadas('concluir_estacao')).toHaveLength(0);

    await clicar('.btn-desfazer-acao');
    expect(cardEm('list-preparo', 1)).not.toBeNull();
    expect([10, 11, 12].map(estaPronto)).toEqual([true, false, false]);
    await passar(10000);
    expect(chamadas('concluir_estacao')).toHaveLength(0);
    expect(estado.escritas).toHaveLength(0);
    expect(localStorage.getItem(CHAVE_RETIDAS)).toBe('[]');
  });

  it('CA11: passada a janela, grava a conclusão e libera o Chamar', async () => {
    const { chamadas } = await abrirKds(parcial());
    await clicar('[data-action="kds-concluir-preparo"]');
    await passar(8100);
    expect(chamadas('concluir_estacao')).toEqual([expect.objectContaining({ args: { p_pedido_id: 1, p_estacao: null } })]);
    expect($('.btn-desfazer-acao')).toBeNull();
    expect(localStorage.getItem(CHAVE_RETIDAS)).toBe('[]');
  });

  it('CA11: o botão Desfazer do card em Prontos também restaura só o que a ação marcou', async () => {
    const { chamadas } = await abrirKds(parcial());
    await clicar('[data-action="kds-concluir-preparo"]');
    await clicar('[data-action="kds-desfazer-preparo"]');
    expect([10, 11, 12].map(estaPronto)).toEqual([true, false, false]);
    expect(chamadas('desfazer_estacao')).toHaveLength(0);
  });

  it('atualização do servidor durante a janela não devolve o card', async () => {
    const { evento } = await abrirKds(parcial());
    await clicar('[data-action="kds-concluir-preparo"]');
    await evento('pedidos', { eventType: 'UPDATE', new: { id: 1, status: 'em_preparo' }, old: { id: 1 } });
    expect(cardEm('list-concluidos', 1)).not.toBeNull();
  });

  it('D02: fechar a tela durante a janela grava na hora', async () => {
    const { chamadas } = await abrirKds(parcial());
    await clicar('[data-action="kds-concluir-preparo"]');
    window.dispatchEvent(new Event('pagehide'));
    await passar(20);
    expect(chamadas('concluir_estacao')).toHaveLength(1);
  });

  it('D02: se a gravação não chegou antes de recarregar, é feita na próxima abertura', async () => {
    localStorage.setItem(CHAVE_RETIDAS, JSON.stringify([{
      id: 'x', via: 'estacao', pedidoIds: [1], itemIds: [11, 12], estacao: null,
      em: new Date().toISOString(), por: 'u1', criadoMs: Date.now(), rotulo: 'Pedido #1 pronto'
    }]));
    const { chamadas } = await abrirKds(parcial());
    expect(chamadas('concluir_estacao')).toHaveLength(1);
    expect(localStorage.getItem(CHAVE_RETIDAS)).toBe('[]');
  });

  it('D02: sem conexão na próxima abertura, a conclusão continua guardada', async () => {
    localStorage.setItem(CHAVE_RETIDAS, JSON.stringify([{
      id: 'x', via: 'estacao', pedidoIds: [1], itemIds: [11, 12], estacao: null,
      em: new Date().toISOString(), por: 'u1', criadoMs: Date.now(), rotulo: 'Pedido #1 pronto'
    }]));
    await abrirKds(parcial(), { falhar: true });
    expect(JSON.parse(localStorage.getItem(CHAVE_RETIDAS))).toHaveLength(1);
    expect($('.kds-erro')).not.toBeNull();
  });

  it('CA12: desfazer um item regrava só aquele item e devolve o pedido a Pendentes', async () => {
    const { estado } = await abrirKds([pedido(1, 'pendente', [item(10, 'Café'), item(11, 'Chá')])]);
    await clicar('.item-row[data-item-id="10"]');
    expect(cardEm('list-preparo', 1)).not.toBeNull();
    await clicar('.btn-desfazer-acao');
    expect(cardEm('list-pendentes', 1)).not.toBeNull();
    expect(estaPronto(10)).toBe(false);
    const itens = estado.escritas.filter(e => e.tabela === 'pedido_itens');
    expect(itens.map(e => [e.ids, e.valores.pronto_em === null])).toEqual([[[10], false], [[10], true]]);
    expect(estado.escritas.find(e => e.tabela === 'pedidos').valores.status).toBe('pendente');
  });

  it('CA12: desfazer o lote afeta só os itens marcados por ele', async () => {
    const { estado } = await abrirKds([
      pedido(1, 'em_preparo', [item(10, 'Café', { produto_id: 5 }), item(11, 'Chá', { produto_id: 6 })]),
      pedido(2, 'em_preparo', [item(20, 'Café', { produto_id: 5 })])
    ]);
    await clicar('#btn-view-producao');
    await clicar($$('.btn-marcar-grupo').find(b => b.textContent.includes('2')));
    await clicar('.btn-desfazer-acao');
    await passar(10000);
    expect([10, 11, 20].map(estaPronto)).toEqual([false, false, false]);
    expect(cardEm('list-preparo', 2)).not.toBeNull();
    expect(estado.escritas).toHaveLength(0);
  });

  it.each([
    ['kds-iniciar-preparo', 'pendente', 'list-pendentes'],
    ['kds-concluir-preparo', 'em_preparo', 'list-preparo']
  ])('CA13: sem rede, %s devolve o card e o erro fica até ser fechado', async (acao, status, lista) => {
    await abrirKds([pedido(1, status, [item(10, 'Café')])], { falhar: true });
    await clicar(`[data-action="${acao}"]`);
    await passar(60000);
    expect(cardEm(lista, 1)).not.toBeNull();
    expect(cardEm('list-concluidos', 1)).toBeNull();
    expect($('.kds-erro').textContent).toContain('ERRO');
    await clicar('.btn-fechar-erro');
    expect($('.kds-erro')).toBeNull();
  });

  it('CA25: Backspace continua desfazendo a última conclusão', async () => {
    const { chamadas } = await abrirKds([pedido(1, 'pendente', [item(10, 'Café')])]);
    await tecla('Enter');
    expect(cardEm('list-preparo', 1)).not.toBeNull();
    await tecla('Enter');
    expect(cardEm('list-concluidos', 1)).not.toBeNull();
    await tecla('Backspace');
    expect(cardEm('list-preparo', 1)).not.toBeNull();
    await passar(10000);
    expect(chamadas('concluir_estacao')).toHaveLength(0);
  });
});

describe('RF06: cancelamentos ficam até "Ciente"', () => {
  it('CA14: item cancelado com payload.old só com id gera aviso que outros avisos não apagam', async () => {
    const { evento, mock } = await abrirKds([
      pedido(3, 'em_preparo', [item(30, 'Pão de Queijo', { quantidade: 2 }), item(31, 'Café')]),
      pedido(4, 'em_preparo', [item(40, 'Chá')])
    ]);
    mock._tables.pedidos[0].pedido_itens[0].cancelado = true;
    await evento('pedido_itens', { eventType: 'UPDATE', new: { id: 30, pedido_id: 3, cancelado: true }, old: { id: 30 } });
    await evento('pedido_itens', { eventType: 'INSERT', new: { id: 41, pedido_id: 4, lancado_depois: true, nome_produto: 'Bolo' } });
    await passar(60000);

    expect($$('.kds-aviso')).toHaveLength(1);
    const aviso = $('.kds-aviso').textContent;
    expect(aviso).toContain('Mesa 3');
    expect(aviso).toContain('#3');
    expect(aviso).toContain('2x Pão de Queijo');

    await clicar('.btn-ciente');
    expect($('.kds-aviso')).toBeNull();
  });

  it('CA15: pedido inteiro cancelado avisa número e mesa fora da área dos cards', async () => {
    const { evento, mock } = await abrirKds([pedido(5, 'pendente', [item(50, 'Café')])]);
    mock._tables.pedidos[0].status = 'cancelado';
    await evento('pedidos', { eventType: 'UPDATE', new: { id: 5, status: 'cancelado' }, old: { id: 5 } });
    expect($$('.kds-aviso')).toHaveLength(1);
    expect($('.kds-aviso').textContent).toContain('Mesa 5');
    expect($('.kds-aviso').textContent).toContain('#5');
    expect($('.kds-aviso').closest('#kds-dock')).not.toBeNull();
    expect($('#kds-dock').previousElementSibling.id).toBe('view-producao');
    expect(cardEm('list-pendentes', 5)).toBeNull();
  });

  it('CA14: o cancelamento é percebido também pela verificação de consistência', async () => {
    const { mock } = await abrirKds([pedido(5, 'pendente', [item(50, 'Café')])]);
    mock._tables.pedidos[0].status = 'cancelado';
    const from = mock.from;
    mock.from = (tabela) => {
      const b = from(tabela);
      const select = b.select;
      b.select = (campos) => {
        if (campos === 'id, updated_at, status') b.or = () => b.neq('status', 'cancelado');
        return select(campos);
      };
      return b;
    };
    window.cafeteriaSupabase = mock;
    await window.cozinhaVerificarConsistencia(true);
    await passar(20);
    expect($('.kds-aviso').textContent).toContain('Mesa 5');
  });
});

describe('RF07: pedido novo da estação desta tela', () => {
  const chegar = async (ctx, novo) => {
    ctx.mock._tables.pedidos.push(novo);
    await ctx.evento('pedidos', { eventType: 'INSERT', new: { id: novo.id, status: novo.status } });
  };

  it('CA16: tela do Bar não alerta pedido só de cozinha', async () => {
    localStorage.setItem('kds_estacao', 'bar');
    const ctx = await abrirKds([]);
    await chegar(ctx, pedido(1, 'pendente', [item(10, 'Coxinha')]));
    expect(ctx.som).not.toHaveBeenCalled();
    expect($$('.pedido-card--novo, .tem-novo')).toHaveLength(0);
  });

  it('CA17: destaca a aba e o card até o toque', async () => {
    window.innerWidth = 360;
    const ctx = await abrirKds([]);
    await clicar('.kds-tab-btn[data-col="preparo"]');
    await chegar(ctx, pedido(1, 'pendente', [item(10, 'Coxinha')]));
    expect(ctx.som).toHaveBeenCalledTimes(1);
    expect($('.kds-tab-btn[data-col="pendentes"]').classList.contains('tem-novo')).toBe(true);
    expect($('#pedido-card-1').classList.contains('pedido-card--novo')).toBe(true);
    await passar(31000);
    expect($('#pedido-card-1').classList.contains('pedido-card--novo')).toBe(true);

    await clicar('.kds-tab-btn[data-col="pendentes"]');
    await clicar('#pedido-card-1');
    expect($$('.pedido-card--novo, .tem-novo, .badge-pedido-novo')).toHaveLength(0);
  });

  it('CA18: agendado só alerta quando entra na janela, uma única vez', async () => {
    const ctx = await abrirKds([]);
    const retirada = new Date(Date.now() + 60 * 60000).toISOString();
    await chegar(ctx, pedido(1, 'pendente', [item(10, 'Café')], { retirada_em: retirada }));
    expect(ctx.som).not.toHaveBeenCalled();
    await passar(42 * 60000);
    expect(cardEm('list-pendentes', 1)).not.toBeNull();
    expect(ctx.som.mock.calls.length).toBeGreaterThanOrEqual(1);
    // o bipe de atraso usa AudioContext; o alarme de chegada toca uma vez
    expect(ctx.som).toHaveBeenCalledTimes(1);
  });

  it('CA19: "Mudo" aparece na barra superior e reativa o som ao toque', async () => {
    await abrirKds([]);
    const indicador = $('#kds-indicador-mudo');
    expect(indicador.classList.contains('hidden')).toBe(true);
    await clicar('#btn-toggle-som');
    expect(indicador.classList.contains('hidden')).toBe(false);
    expect(indicador.closest('.topbar')).not.toBeNull();
    await clicar(indicador);
    expect(indicador.classList.contains('hidden')).toBe(true);
  });
});

describe('RF08: leitura à distância', () => {
  it('CA20: número, item e complementos usam os tamanhos mínimos', async () => {
    await abrirKds([pedido(12, 'pendente', [item(10, 'Café', { pedido_item_adicionais: [{ nome_adicional: 'Leite' }] })])]);
    expect($('#pedido-card-12 .pedido-numero').textContent).toBe('(#12)');
    expect($('#pedido-card-12 .item-adicional').getAttribute('style')).toBeNull();
    const css = fs.readFileSync('css/cozinha.css', 'utf8');
    expect(css).toMatch(/\.pedido-numero\s*\{\s*font-size:\s*24px/);
    expect(css).toMatch(/\.item-name\s*\{[^}]*font-size:\s*20px/);
    expect(css).toMatch(/\.item-adicional,\s*\.item-sabores,\s*\.item-alergia-badge\s*\{[^}]*font-size:\s*16px/);
  });

  it('CA21: o selo do intervalo mostra o horário de retirada_em, sem inventar', () => {
    expect(formatIntervalBadge({ is_intervalo: true, retirada_em: '2026-12-24T23:40:00Z' })).toContain('INTERVALO 20:40');
    const semHorario = formatIntervalBadge({ is_intervalo: true });
    expect(semHorario).toContain('INTERVALO</span>');
    expect(semHorario).not.toContain('21:00');
  });
});

describe('RF09: Produção coerente e filtro explicado', () => {
  it('CA23: agendado não liberado não entra nos totais nem no lote', async () => {
    const retirada = new Date(Date.now() + 3 * 3600000).toISOString();
    await abrirKds([
      pedido(1, 'pendente', [item(10, 'Café', { produto_id: 5 })]),
      pedido(2, 'pendente', [item(20, 'Café', { produto_id: 5, quantidade: 6 })], { retirada_em: retirada })
    ]);
    await clicar('#btn-view-producao');
    expect($('#producao-total-itens-badge').textContent).toBe('1 item a fazer');
    await clicar('.btn-marcar-grupo');
    expect(JSON.parse(localStorage.getItem(CHAVE_RETIDAS))[0].itemIds).toEqual([10]);
  });

  it('CA24: coluna vazia pelo filtro informa quantos estão ocultos e permite limpar', async () => {
    await abrirKds([1, 2, 3, 4].map(id => pedido(id, 'pendente', [item(id * 10, 'Café')])));
    await clicar('#btn-filtro-intervalo');
    expect($('#list-pendentes').textContent).toContain('4 pedidos ocultos');
    await clicar('#list-pendentes .btn-limpar-filtro');
    expect($$('#list-pendentes .pedido-card')).toHaveLength(4);
    expect($('#btn-filtro-intervalo').classList.contains('active')).toBe(false);
  });
});
