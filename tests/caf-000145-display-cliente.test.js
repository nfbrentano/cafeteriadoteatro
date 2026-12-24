// @vitest-environment happy-dom
/**
 * tests/caf-000145-display-cliente.test.js
 * CAF-000145 — Testes funcionais do display do cliente no caixa:
 * sincronização, privacidade (sem PII), pareamento/revogação, repouso 30s,
 * Pix QR, cashback, cadastro com aceite desmarcado e Admin UI.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  montarEstado,
  mascararTelefone,
  primeiroNome,
  criarEmissor,
  criarReceptor
} from '../js/utils/display-sync.js';
import { calculateCashback } from '../js/utils/cashback.js';
import { iniciarDisplayCliente, CHAVE_TOKEN, TEMPOS } from '../js/display.js';
import { initConfigDisplay } from '../js/admin/settings-display.js';
import { estadoPDV, atualizarReferenciasDOM } from '../js/pdv/estado.js';
import { registrarDisplayPDV } from '../js/pdv/display.js';

function criarDomDisplay() {
  document.body.innerHTML = `
    <main id="display-app">
      <div id="aviso-conexao" hidden>Reconectando…</div>
      <section id="tela-pareamento" hidden>
        <form id="form-pareamento">
          <input id="codigo-pareamento" />
          <button type="submit">Parear</button>
        </form>
        <p id="pareamento-msg"></p>
      </section>
      <section id="tela-negado" hidden>
        <h1>Display não autorizado</h1>
        <button type="button" id="btn-parear-novamente">Parear de novo</button>
      </section>
      <section id="tela-repouso" hidden>
        <h1>Bem-vindo</h1>
        <ul id="destaques"></ul>
      </section>
      <section id="tela-pedido" hidden>
        <p id="pedido-vazio"></p>
        <ul id="itens"></ul>
        <div id="cliente-box" hidden>
          <p id="cliente-nome"></p>
          <p id="cliente-saldo"></p>
          <p id="cliente-ganha"></p>
        </div>
        <button type="button" id="btn-cadastro" hidden>Quero me cadastrar</button>
        <dl id="resumo"></dl>
        <strong id="total-valor">R$ 0,00</strong>
      </section>
      <section id="tela-pagamento" hidden>
        <strong id="pix-valor"></strong>
        <div id="pix-qr"></div>
        <p id="pix-total-conta"></p>
      </section>
      <section id="tela-final" hidden>
        <p id="final-forma"></p>
        <strong id="final-total"></strong>
        <p id="final-troco"></p>
      </section>
      <div id="cadastro" hidden>
        <form id="form-cadastro">
          <input id="cadastro-telefone" />
          <input id="cadastro-nome" />
          <input type="checkbox" id="cadastro-aceite" />
          <p id="cadastro-msg"></p>
          <button type="button" id="btn-cadastro-fechar">Agora não</button>
          <button type="submit" id="btn-cadastro-enviar">Confirmar</button>
        </form>
      </div>
    </main>
  `;
}

describe('CAF-000145 — display-sync.js (estado completo, sequência e privacidade)', () => {
  it('CA10: nunca inclui telefone completo, e-mail, CPF ou campos extras na mensagem', () => {
    expect(mascararTelefone('51998761234')).toBe('(51) 9****-1234');
    expect(mascararTelefone('+5551987654321')).toBe('(51) 9****-4321');
    expect(primeiroNome('Maria Silva')).toBe('Maria');

    const estado = montarEstado({
      fase: 'carrinho',
      itens: [
        { nome: 'Cappuccino', quantidade: 2, detalhes: ['Leite aveia'], totalCents: 2400 },
        { nome: 'Pão de queijo', quantidade: 1, totalCents: 800 }
      ],
      subtotalCents: 3200,
      totalCents: 3200,
      cliente: {
        nome: 'Maria Silva',
        telefone: '51998761234',
        email: 'maria@exemplo.com',
        cpf: '123.456.789-00',
        observacao: 'segredo',
        saldoCents: 800,
        ganhaCents: 160
      },
      outroCampo: 'nao-deve-sair'
    });

    const json = JSON.stringify(estado);
    expect(json).not.toContain('998761234');
    expect(json).not.toContain('maria@exemplo.com');
    expect(json).not.toContain('123.456.789-00');
    expect(json).not.toContain('segredo');
    expect(json).not.toContain('nao-deve-sair');
    expect(estado.cliente).toEqual({
      primeiroNome: 'Maria',
      telefone: '(51) 9****-1234',
      saldoCents: 800,
      ganhaCents: 160
    });
  });

  it('CA04: receptor descarta mensagens repetidas/antigas e aceita estado novo após reinício', () => {
    const emitir = criarEmissor('pdv-1', 100);
    const receptor = criarReceptor();

    const m1 = emitir(montarEstado({ fase: 'carrinho', totalCents: 1000 }));
    const m2 = emitir(montarEstado({ fase: 'carrinho', totalCents: 2000 }));

    expect(receptor.aceitar(m2)).toBe(true);
    expect(receptor.aceitar(m1)).toBe(false);
    expect(receptor.aceitar(m2)).toBe(false);

    receptor.reiniciar();
    expect(receptor.aceitar(m1)).toBe(true);
  });

  it('CA07: calculateCashback calcula R$ 2,00 para R$ 40,00 com 5%', () => {
    expect(
      calculateCashback({ ativo: true, percentual: 5, valor_minimo_pedido: 0 }, 40)
    ).toBe(2);
  });
});

describe('CAF-000145 — js/display.js (fluxo completo em DOM)', () => {
  let app = null;
  let broadcastHandler = null;
  let sentMessages = [];
  let rpcMock;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    criarDomDisplay();
    sentMessages = [];
    broadcastHandler = null;

    globalThis.BroadcastChannel = class FakeBC {
      constructor() {
        this.onmessage = null;
      }
      postMessage(msg) {
        sentMessages.push(msg);
      }
      close() {}
    };

    rpcMock = vi.fn(async (nome) => {
      if (nome === 'parear_display') {
        return { data: { sucesso: true, token: 'tok-abc' }, error: null };
      }
      if (nome === 'validar_sessao_display') {
        return {
          data: {
            valido: true,
            canal: 'canal-secreto-1',
            destaques: [{ nome: 'Cappuccino Especial', descricao: 'Cremoso', preco: 14.5 }]
          },
          error: null
        };
      }
      if (nome === 'registrar_cliente_display') {
        return { data: { sucesso: true }, error: null };
      }
      return { data: null, error: null };
    });

    window.cafeteriaPix = {
      gerarQrSvg: vi.fn((payload) => `<svg data-payload="${payload}"></svg>`)
    };

    window.getSupabase = () => ({
      rpc: rpcMock,
      channel: () => ({
        on(_type, _filter, cb) {
          broadcastHandler = cb;
          return this;
        },
        subscribe(cb) {
          cb('SUBSCRIBED');
          return this;
        },
        send(envelope) {
          sentMessages.push(envelope.payload);
        }
      }),
      removeChannel: vi.fn()
    });
  });

  afterEach(() => {
    app?.parar();
    app = null;
    vi.useRealTimers();
    delete globalThis.BroadcastChannel;
  });

  it('CA01: pareamento com código válido abre tela de repouso com destaques', async () => {
    app = iniciarDisplayCliente();
    expect(document.getElementById('tela-pareamento').hidden).toBe(false);

    document.getElementById('codigo-pareamento').value = '123456';
    document.getElementById('form-pareamento').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.runAllTicks();
    await Promise.resolve();
    await Promise.resolve();

    expect(localStorage.getItem(CHAVE_TOKEN)).toBe('tok-abc');
    expect(document.getElementById('tela-repouso').hidden).toBe(false);
    expect(document.getElementById('destaques').textContent).toContain('Cappuccino Especial');
  });

  it('CA02: sessão revogada exibe "Display não autorizado" e remove token', async () => {
    localStorage.setItem(CHAVE_TOKEN, 'tok-revogado');
    rpcMock.mockResolvedValueOnce({ data: { valido: false }, error: null });

    app = iniciarDisplayCliente();
    await Promise.resolve();
    await Promise.resolve();

    expect(document.getElementById('tela-negado').hidden).toBe(false);
    expect(document.getElementById('tela-negado').textContent).toContain('Display não autorizado');
    expect(localStorage.getItem(CHAVE_TOKEN)).toBeNull();
  });

  it('CA03, CA04, CA05, CA06, CA07: itens, cashback, Pix QR, queda de sinal e repouso em 30s', async () => {
    localStorage.setItem(CHAVE_TOKEN, 'tok-ok');
    app = iniciarDisplayCliente();
    await Promise.resolve();
    await Promise.resolve();

    const emitir = criarEmissor('pdv-1', 1);

    // CA03 + CA07: carrinho + cliente identificado com cashback
    broadcastHandler({
      payload: emitir(
        montarEstado({
          fase: 'carrinho',
          itens: [
            { nome: 'Cappuccino', quantidade: 2, totalCents: 3200 },
            { nome: 'Pão de queijo', quantidade: 1, totalCents: 800 }
          ],
          subtotalCents: 4000,
          totalCents: 4000,
          cliente: { nome: 'Ana Costa', telefone: '51999991234', saldoCents: 800, ganhaCents: 200 },
          convidarCadastro: false
        })
      )
    });

    expect(document.getElementById('tela-pedido').hidden).toBe(false);
    expect(document.getElementById('itens').textContent).toContain('2x Cappuccino');
    expect(document.getElementById('total-valor').textContent).toBe('R$ 40,00');
    expect(document.getElementById('cliente-ganha').textContent).toBe('Você ganha R$ 2,00 de cashback');
    expect(document.getElementById('cliente-saldo').textContent).toBe('Seu saldo: R$ 8,00');

    // CA05: pagamento Pix R$ 23,50
    broadcastHandler({
      payload: emitir(
        montarEstado({
          fase: 'pagamento',
          totalCents: 2350,
          pix: { payload: '000201PIX2350', valorCents: 2350 }
        })
      )
    });
    expect(document.getElementById('tela-pagamento').hidden).toBe(false);
    expect(document.getElementById('pix-valor').textContent).toBe('R$ 23,50');
    expect(document.getElementById('pix-qr').innerHTML).toContain('000201PIX2350');

    // CA04: sem sinal por > semSinalMs exibe Reconectando…, limpa tela antiga e pede estado
    vi.advanceTimersByTime(TEMPOS.semSinalMs + 1000);
    expect(document.getElementById('aviso-conexao').hidden).toBe(false);
    expect(document.getElementById('tela-repouso').hidden).toBe(false);
    expect(document.getElementById('itens').children.length).toBe(0);
    expect(sentMessages.some((m) => m?.t === 'pedir_estado')).toBe(true);

    // Ao voltar, novo estado sem o item removido entra limpo e oculta aviso
    broadcastHandler({
      payload: emitir(
        montarEstado({
          fase: 'vazio',
          totalCents: 0
        })
      )
    });
    expect(document.getElementById('aviso-conexao').hidden).toBe(true);

    // CA06: após 30 s sem carrinho, volta para repouso
    vi.advanceTimersByTime(TEMPOS.repousoMs);
    expect(document.getElementById('tela-repouso').hidden).toBe(false);
  });

  it('CA08 e CA09: cadastro pelo display envia aceita_contato false quando caixa não é marcada', async () => {
    localStorage.setItem(CHAVE_TOKEN, 'tok-ok');
    app = iniciarDisplayCliente();
    await Promise.resolve();
    await Promise.resolve();

    const emitir = criarEmissor('pdv-1', 1);
    broadcastHandler({
      payload: emitir(
        montarEstado({
          fase: 'carrinho',
          itens: [{ nome: 'Expresso', quantidade: 1, totalCents: 700 }],
          subtotalCents: 700,
          totalCents: 700,
          convidarCadastro: true
        })
      )
    });

    document.getElementById('btn-cadastro').click();
    expect(document.getElementById('cadastro').hidden).toBe(false);
    expect(document.getElementById('cadastro-aceite').checked).toBe(false);

    document.getElementById('cadastro-telefone').value = '(51) 98888-7766';
    document.getElementById('cadastro-nome').value = 'Lucas';
    document.getElementById('form-cadastro').dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();

    expect(rpcMock).toHaveBeenCalledWith('registrar_cliente_display', {
      p_token: 'tok-ok',
      p_telefone: '51988887766',
      p_nome: 'Lucas',
      p_aceita_contato: false
    });
    expect(sentMessages.some((m) => m?.t === 'cadastro')).toBe(true);
  });
});

describe('CAF-000145 — Admin UI (parear, revogar e destaques) e PDV sem display (CA11)', () => {
  it('Admin gera código de pareamento e revoga display', async () => {
    document.body.innerHTML = `
      <input id="display-novo-nome" value="Balcão Principal" />
      <button id="btn-gerar-pareamento-display">Gerar</button>
      <div id="display-codigo-gerado-box" style="display:none;"></div>
      <table><tbody id="displays-table-body"></tbody></table>
      <div id="display-destaques-selects"></div>
      <button id="btn-salvar-display-destaques">Salvar</button>
    `;

    const updateEq = vi.fn().mockResolvedValue({ error: null });
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    window.cafeteriaSupabase = {
      rpc: vi.fn().mockResolvedValue({ data: { codigo: '654321' }, error: null }),
      from: vi.fn((tabela) => {
        if (tabela === 'displays_cliente') {
          return {
            select: () => ({
              order: async () => ({
                data: [{ id: 'd1', nome: 'Balcão 1', ativo: true, pareado_em: '2026-12-24T10:00:00Z' }],
                error: null
              })
            }),
            update: () => ({ eq: updateEq }),
            delete: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) })
          };
        }
        if (tabela === 'configuracoes_sistema') {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: { valor: [1] }, error: null }) })
            }),
            upsert: upsertMock
          };
        }
        return {
          select: () => ({
            eq: () => ({ order: async () => ({ data: [{ id: 1, nome: 'Café' }], error: null }) })
          })
        };
      })
    };

    const admin = { toast: vi.fn() };
    initConfigDisplay(admin);
    await Promise.resolve();
    await Promise.resolve();

    document.getElementById('btn-gerar-pareamento-display').click();
    await Promise.resolve();
    await Promise.resolve();

    expect(window.cafeteriaSupabase.rpc).toHaveBeenCalledWith('gerar_codigo_display', {
      p_nome: 'Balcão Principal'
    });
    expect(document.getElementById('display-codigo-gerado-box').textContent).toContain('654321');

    document.querySelector('[data-action="revogar-display"]').click();
    await Promise.resolve();
    expect(updateEq).toHaveBeenCalledWith('id', 'd1');

    document.getElementById('btn-salvar-display-destaques').click();
    await Promise.resolve();
    expect(upsertMock).toHaveBeenCalled();
  });

  it('CA11: PDV funciona normalmente sem display pareado', async () => {
    document.body.innerHTML = `<button id="btn-display-cliente" class="hidden"></button>`;
    window.getSupabase = () => ({
      rpc: vi.fn().mockResolvedValue({ data: [], error: null })
    });
    estadoPDV.fn = { showToast: vi.fn() };
    atualizarReferenciasDOM();
    registrarDisplayPDV();

    await expect(estadoPDV.fn.iniciarDisplay()).resolves.toBeUndefined();
    expect(() => estadoPDV.fn.publicarDisplay()).not.toThrow();
    expect(document.getElementById('btn-display-cliente').classList.contains('hidden')).toBe(true);
  });
});
