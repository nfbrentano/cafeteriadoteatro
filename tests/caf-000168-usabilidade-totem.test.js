import { describe, it, expect, afterEach, vi } from 'vitest';
import axe from 'axe-core';
import fs from 'fs';
import path from 'path';
import { createPageHarness } from './helpers/page-harness.js';

const CATEGORIAS = [
  { id: 'cat-cafes', nome: 'Cafés', ativo: true, ordem: 1 },
  { id: 'cat-doces', nome: 'Doces', ativo: true, ordem: 2 }
];

const produto = (id, nome, preco, extra = {}) => ({
  id, nome, preco, categoria_id: 'cat-cafes', ativo: true, disponivel: true, esgotado: false, ordem: 1, ...extra
});

const PRODUTOS = [
  produto('p-cafe', 'Café Coado', 8),
  produto('p-meio', 'Torta Meio a Meio', 20, { categoria_id: 'cat-doces', tipo_montagem: 'meio_a_meio' }),
  produto('p-limao', 'Torta de Limão', 18, { categoria_id: 'cat-doces' }),
  produto('p-maca', 'Torta de Maçã', 22, { categoria_id: 'cat-doces' })
];

/** Simulação com "leve 2, pague 1" no café. */
function simular({ p_payload }) {
  const itens = [];
  const descontos = [];
  p_payload.itens.forEach((it, index) => {
    const p = PRODUTOS.find((x) => x.id === it.produto_id);
    const unit = Number(p.preco);
    itens.push({ index, produto_id: p.id, quantidade: it.quantidade, preco_unitario: unit, total: unit * it.quantidade });
    const gratis = p.id === 'p-cafe' ? Math.floor(it.quantidade / 2) : 0;
    if (gratis) descontos.push({ item_index: index, produto_id: p.id, nome: 'Leve 2 Pague 1', desconto: gratis * unit });
  });
  const bruto = itens.reduce((a, i) => a + i.total, 0);
  const desc = descontos.reduce((a, d) => a + d.desconto, 0);
  return {
    data: {
      itens, descontos, subtotal_bruto: bruto, desconto_promocoes: desc, subtotal: bruto - desc,
      cupom: null, desconto_cupom: 0, total: bruto - desc, promocoes_do_dia: []
    },
    error: null
  };
}

let harness = null;
let pixCallbacks = null;

const pausa = (ms = 10) => vi.advanceTimersByTimeAsync(ms);
const $ = (sel) => document.querySelector(sel);
const oculto = (sel) => $(sel).classList.contains('hidden');
const clicar = async (sel) => { harness.clicar(sel); await pausa(40); };
const chamadas = (nome) => harness.rpcCalls.filter((c) => c.fnName === nome);

async function abrirTotem({ rpc = {}, pix = {}, tabelas = {} } = {}) {
  vi.useFakeTimers();
  localStorage.setItem('cafeteria_totem_token', 'token-teste');
  harness = createPageHarness('totem.html', {
    rpcHandlers: {
      validar_sessao_totem: () => ({ data: { valido: true, nome: 'Totem Teste' }, error: null }),
      simular_pedido_totem: simular,
      criar_pedido_totem: () => ({ data: { pedido_id: 'ped-1', numero_pedido: 42, total: 8 }, error: null }),
      ...rpc
    },
    initialData: {
      categorias: CATEGORIAS, produtos: PRODUTOS, adicionais: [], v_adicionais_produto: [],
      promocoes: [], sugestoes_regras: [], faixas_horario: [], produto_precos_faixa: [], configuracoes_sistema: [],
      ...tabelas
    }
  });
  pixCallbacks = null;
  window.cafeteriaPix = {
    criarCobrancaDinamica: vi.fn(async () => ({
      ok: true, payload: '000201', modo: 'dinamico', txid: 't1',
      expiraEm: new Date(Date.now() + 600000).toISOString()
    })),
    gerarQrSvg: () => '<svg></svg>',
    monitorarCobrancaPix: (cfg) => { pixCallbacks = cfg; return { stop: vi.fn() }; },
    formatarContagemRegressiva: (s) => String(s),
    copiarCodigoPix: vi.fn(),
    ...pix
  };
  await harness.carregarScript('js/totem.js');
  await pausa(100);
}

async function adicionar(prodId, quantidade = 1) {
  await clicar(`.totem-product-card[data-prod-id="${prodId}"]`);
  for (let i = 1; i < quantidade; i++) await clicar('#totem-item-qty-plus');
  await clicar('#btn-confirm-item-modal');
}

async function abrirCategoria(id) {
  await clicar(`.totem-cat-btn[data-cat-id="${id}"]`);
}

async function irParaCheckout() {
  await clicar('#btn-totem-avancar');
  if (!oculto('#totem-modal-sugestoes')) await clicar('#btn-pular-sugestoes');
}

async function enviar(nome = 'Ana') {
  harness.preencher('#totem-input-nome', nome);
  await clicar('#btn-totem-enviar-pedido');
}

describe('CAF-000168: usabilidade do Totem', () => {
  afterEach(() => {
    harness?.cleanup();
    harness = null;
    localStorage.clear();
    delete window.cafeteriaPix;
    delete window.CONFIG_CUPOM_PEDIDOS_PUBLICOS_ATIVO;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('RF01/RF02: tela da senha e envio', () => {
    it('CA01/CA02: com Pix pendente a tela não fecha em 15 s e "Preciso de mais tempo" estende', async () => {
      await abrirTotem();
      await adicionar('p-cafe');
      await irParaCheckout();
      await enviar();

      await pausa(30 * 1000);
      expect(oculto('#totem-success-screen')).toBe(false);
      expect(oculto('#btn-totem-mais-tempo')).toBe(false);
      expect($('#totem-success-acao-lbl').textContent).toBe('Concluir');

      const antes = Number($('#totem-success-countdown').textContent);
      await clicar('#btn-totem-mais-tempo');
      expect(Number($('#totem-success-countdown').textContent)).toBeGreaterThan(antes + 50);

      await clicar('#btn-totem-novo-pedido');
      expect(oculto('#totem-success-screen')).toBe(true);
    });

    it('CA02: "Preciso de mais tempo" não passa da validade da cobrança', async () => {
      await abrirTotem({
        pix: {
          criarCobrancaDinamica: async () => ({
            ok: true, payload: '000201', modo: 'dinamico', txid: 't1',
            expiraEm: new Date(Date.now() + 100000).toISOString()
          })
        }
      });
      await adicionar('p-cafe');
      await irParaCheckout();
      await enviar();
      await clicar('#btn-totem-mais-tempo');

      expect(Number($('#totem-success-countdown').textContent)).toBeLessThanOrEqual(100);
      expect($('#btn-totem-mais-tempo').disabled).toBe(true);
    });

    it('CA02: sem toque por 90 s a tela do Pix fecha e o Totem volta ao descanso', async () => {
      await abrirTotem();
      await adicionar('p-cafe');
      await irParaCheckout();
      await enviar();

      await pausa(85 * 1000);
      expect(oculto('#totem-success-screen')).toBe(false);
      await pausa(8 * 1000);
      expect(oculto('#totem-success-screen')).toBe(true);
      expect(oculto('#totem-idle-screen')).toBe(false);
    });

    it('CA17: depois da tela da senha e depois da inatividade nada do cliente anterior aparece', async () => {
      window.CONFIG_CUPOM_PEDIDOS_PUBLICOS_ATIVO = true;
      await abrirTotem();
      const escolher = async () => {
        await adicionar('p-cafe');
        await irParaCheckout();
        harness.preencher('#totem-input-nome', 'Ana');
        harness.preencher('#totem-input-cupom', 'VELHO');
        await clicar('#btn-totem-para-viagem');
        await clicar('.totem-choice-btn[data-forma="dinheiro"]');
      };
      const limpo = () => {
        expect($('#totem-cart-count').textContent).toBe('0');
        expect($('#totem-input-nome').value).toBe('');
        expect($('#totem-input-cupom').value).toBe('');
        expect($('#totem-input-busca').value).toBe('');
        expect($('#btn-totem-comer-aqui').classList.contains('is-selected')).toBe(true);
        expect($('.totem-choice-btn[data-forma="pix"]').classList.contains('is-selected')).toBe(true);
        expect($('.totem-cat-btn.is-active').getAttribute('data-cat-id')).toBe('cat-cafes');
      };

      await escolher();
      await clicar('#btn-totem-enviar-pedido');
      await clicar('#btn-totem-novo-pedido');
      limpo();

      await escolher();
      await pausa(91 * 1000);
      expect(oculto('#totem-idle-screen')).toBe(false);
      limpo();
    });

    it('CA03: pagamento confirmado troca as instruções e encerra em 10 s', async () => {
      await abrirTotem();
      await adicionar('p-cafe');
      await irParaCheckout();
      await enviar();

      pixCallbacks.onPago();
      await pausa();
      const texto = $('#totem-success-screen').textContent;
      expect(texto).toContain('Pagamento confirmado');
      expect(texto).not.toContain('Total a pagar no caixa');
      expect($('#totem-success-instrucao').textContent).not.toContain('caixa');
      expect($('#totem-success-tv').textContent).not.toContain('Após pagar no caixa');

      await pausa(11 * 1000);
      expect(oculto('#totem-success-screen')).toBe(true);
    });

    it('CA04: dinheiro mostra "pagar no caixa", sem QR Code, e encerra em 15 s', async () => {
      await abrirTotem();
      await adicionar('p-cafe');
      await irParaCheckout();
      await clicar('.totem-choice-btn[data-forma="dinheiro"]');
      await enviar();

      expect(oculto('#totem-success-pix-box')).toBe(true);
      expect($('#totem-success-total').textContent).toContain('Total a pagar no caixa');
      expect(window.cafeteriaPix.criarCobrancaDinamica).not.toHaveBeenCalled();
      await pausa(16 * 1000);
      expect(oculto('#totem-success-screen')).toBe(true);
    });

    it('CA06/CA07: a senha aparece antes do QR Code e dois toques geram um só envio', async () => {
      await abrirTotem({ pix: { criarCobrancaDinamica: () => new Promise(() => {}) } });
      await adicionar('p-cafe');
      await irParaCheckout();
      harness.preencher('#totem-input-nome', 'Ana');
      harness.clicar('#btn-totem-enviar-pedido');
      harness.clicar('#btn-totem-enviar-pedido');
      await pausa(50);

      expect(chamadas('criar_pedido_totem')).toHaveLength(1);
      expect($('#totem-success-senha').textContent).toBe('#42');
      expect($('#totem-pix-status-texto').textContent).toContain('Gerando QR Code');
    });

    it('CA08: reenvio do mesmo carrinho usa a mesma chave; carrinho alterado usa outra', async () => {
      await abrirTotem({ rpc: { criar_pedido_totem: () => ({ data: null, error: { message: 'Failed to fetch' } }) } });
      await adicionar('p-cafe');
      await irParaCheckout();
      await enviar();
      await clicar('#totem-modal-erro-ok');
      await clicar('#btn-totem-enviar-pedido');
      await clicar('#totem-modal-erro-ok');
      await clicar('#btn-back-checkout-modal');
      await adicionar('p-cafe');
      await irParaCheckout();
      await clicar('#btn-totem-enviar-pedido');

      const chaves = chamadas('criar_pedido_totem').map((c) => c.args.p_idempotency_key);
      expect(chaves).toHaveLength(3);
      expect(chaves[0]).toBe(chaves[1]);
      expect(chaves[2]).not.toBe(chaves[0]);
    });
  });

  describe('RF03/RF07: preços e item', () => {
    it('CA09/CA10: rodapé, "Meu pedido" e checkout mostram o total do servidor com o desconto', async () => {
      await abrirTotem();
      await adicionar('p-cafe', 2);

      expect($('.totem-product-card[data-prod-id="p-cafe"]').textContent).toContain('R$ 8,00');
      expect($('#totem-cart-total').textContent).toBe('R$ 8,00');
      await clicar('#btn-totem-ver-sacola');
      expect($('#totem-pedido-descontos').textContent).toContain('Leve 2 Pague 1');
      expect($('#totem-pedido-total').textContent).toContain('R$ 8,00');
      await clicar('#btn-totem-pedido-finalizar');
      if (!oculto('#totem-modal-sugestoes')) await clicar('#btn-pular-sugestoes');
      expect($('#totem-checkout-total-lbl').textContent).toContain('R$ 8,00');
    });

    it('CA11: sem a simulação, mostra o total sem promoção e o aviso', async () => {
      await abrirTotem({ rpc: { simular_pedido_totem: () => ({ data: null, error: { message: 'x' } }) } });
      await adicionar('p-cafe', 2);
      await irParaCheckout();

      expect($('#totem-cart-total').textContent).toBe('R$ 16,00');
      expect($('#totem-checkout-descontos').textContent).toContain('Promoções são aplicadas ao confirmar');
      await enviar();
      expect(chamadas('criar_pedido_totem')).toHaveLength(1);
      expect(oculto('#totem-success-screen')).toBe(false);
    });

    it('CA09: o card mostra o preço cheio riscado e o promocional', async () => {
      await abrirTotem({
        rpc: {
          simular_pedido_totem: ({ p_payload }) => ({
            data: {
              itens: p_payload.itens.map((it, index) => ({ index, produto_id: it.produto_id, preco_unitario: 10, total: 10 })),
              descontos: [{ item_index: 0, desconto: 2 }],
              promocoes_do_dia: []
            },
            error: null
          })
        }
      });
      const card = $('.totem-product-card[data-prod-id="p-cafe"]');
      expect(card.querySelector('.totem-preco-de').textContent).toBe('R$ 10,00');
      expect(card.querySelector('.totem-preco-por').textContent).toBe('R$ 8,00');
    });

    it('CA23: o botão acompanha adicional e quantidade', async () => {
      await abrirTotem({
        tabelas: {
          produtos: [produto('p-pao', 'Pão', 10, { permite_adicionais: true })],
          adicionais: [{ id: 'a1', nome: 'Queijo', preco: 3, ativo: true }],
          v_adicionais_produto: [{ produto_id: 'p-pao', adicional_id: 'a1' }]
        },
        rpc: { simular_pedido_totem: () => ({ data: null, error: { message: 'x' } }) }
      });
      await clicar('.totem-product-card[data-prod-id="p-pao"]');
      await clicar('.totem-adic-toggle[data-adic-id="a1"]');
      await clicar('#totem-item-qty-plus');
      expect($('#btn-confirm-item-modal').textContent).toBe('Adicionar · R$ 26,00');
    });

    it('CA23/CA24: meio a meio só entra com os 2 sabores e o botão mostra o valor', async () => {
      await abrirTotem();
      await abrirCategoria('cat-doces');
      await clicar('.totem-product-card[data-prod-id="p-meio"]');

      const botao = $('#btn-confirm-item-modal');
      expect(botao.disabled).toBe(true);
      expect($('#totem-item-falta').textContent).toContain('1º sabor');
      expect($('#totem-sabor-1').value).toBe('');

      harness.preencher('#totem-sabor-1', 'p-limao');
      expect(botao.disabled).toBe(true);
      expect($('#totem-item-falta').textContent).toContain('2º sabor');
      harness.preencher('#totem-sabor-2', 'p-maca');
      await pausa();
      expect(botao.disabled).toBe(false);
      expect(botao.textContent).toBe('Adicionar · R$ 20,00');

      await clicar('#btn-confirm-item-modal');
      const ultima = chamadas('simular_pedido_totem').at(-1);
      expect(ultima.args.p_payload.itens[0].sabores).toEqual([
        { lado: '1', produto_id: 'p-limao' },
        { lado: '2', produto_id: 'p-maca' }
      ]);
    });

    it('CA25: sugestão com escolha de sabores abre o item e nada entra antes de confirmar', async () => {
      await abrirTotem();
      window.SugestoesUtils = {
        obterSugestoesCarrinho: () => ({ itens: [PRODUTOS[1]], frase: 'Que tal?' })
      };
      try {
        await adicionar('p-cafe');
        await clicar('#btn-totem-avancar');
        await clicar('.btn-add-sugestao-rapida');
        expect(oculto('#totem-modal-item')).toBe(false);
        expect($('#totem-cart-count').textContent).toBe('1');
        await clicar('#btn-cancel-item-modal');
        expect(oculto('#totem-modal-sugestoes')).toBe(false);
      } finally {
        delete window.SugestoesUtils;
      }
    });
  });

  describe('RF04: finalização', () => {
    it('CA12/CA13/CA14: não abre o teclado, não convida a WhatsApp e cobra o nome com mensagem', async () => {
      await abrirTotem();
      await adicionar('p-cafe');
      await irParaCheckout();
      await pausa(300);

      expect(document.activeElement.id).not.toBe('totem-input-nome');
      expect($('#totem-cashback-prompt').style.display).toBe('none');
      expect(oculto('#totem-nome-erro')).toBe(true);

      await clicar('#btn-totem-enviar-pedido');
      expect(oculto('#totem-nome-erro')).toBe(false);
      expect($('#totem-nome-erro').textContent).toBe('Digite seu primeiro nome');
      expect(document.activeElement.id).toBe('totem-input-nome');
      expect(chamadas('criar_pedido_totem')).toHaveLength(0);

      harness.preencher('#totem-input-nome', 'Ana');
      expect(oculto('#totem-nome-erro')).toBe(true);
    });
  });

  describe('RF05: inatividade e troca de cliente', () => {
    it('CA15: aos 60 s avisa; continuar preserva; sem resposta limpa aos 90 s', async () => {
      await abrirTotem();
      await adicionar('p-cafe');

      await pausa(60 * 1000);
      expect(oculto('#totem-modal-inatividade')).toBe(false);
      expect(oculto('#totem-idle-screen')).toBe(true);
      await clicar('#btn-totem-inatividade-continuar');
      expect($('#totem-cart-count').textContent).toBe('1');

      await pausa(91 * 1000);
      expect(oculto('#totem-modal-inatividade')).toBe(true);
      expect(oculto('#totem-idle-screen')).toBe(false);
      expect($('#totem-cart-count').textContent).toBe('0');
    });

    it('CA16: sem itens vai direto ao descanso', async () => {
      await abrirTotem();
      window.dispatchEvent(new Event('pointerdown'));
      await pausa(61 * 1000);
      expect(oculto('#totem-modal-inatividade')).toBe(true);
      expect(oculto('#totem-idle-screen')).toBe(false);
    });

    it('CA18/CA17: "Recomeçar" pede confirmação e não deixa dados para o próximo cliente', async () => {
      await abrirTotem();
      await adicionar('p-cafe');
      await irParaCheckout();
      harness.preencher('#totem-input-nome', 'Ana');
      await clicar('#btn-totem-para-viagem');
      await clicar('.totem-choice-btn[data-forma="dinheiro"]');
      await clicar('#btn-back-checkout-modal');

      await clicar('#btn-totem-limpar');
      expect(oculto('#totem-modal-recomecar')).toBe(false);
      await clicar('#btn-totem-recomecar-voltar');
      expect($('#totem-cart-count').textContent).toBe('1');

      await clicar('#btn-totem-limpar');
      await clicar('#btn-totem-recomecar-confirmar');
      expect($('#totem-cart-count').textContent).toBe('0');
      expect($('#totem-input-nome').value).toBe('');
      expect($('#btn-totem-comer-aqui').classList.contains('is-selected')).toBe(true);
      expect($('.totem-choice-btn[data-forma="pix"]').classList.contains('is-selected')).toBe(true);
    });
  });

  describe('RF06/RF08: Meu pedido e busca', () => {
    it('CA20/CA21/CA22: ajusta quantidade, remove, desfaz e avisa o que foi adicionado', async () => {
      await abrirTotem();
      await adicionar('p-cafe');
      expect($('#totem-toast').textContent).toBe('1x Café Coado adicionado');
      await pausa(3100);
      expect(oculto('#totem-toast')).toBe(true);

      await clicar('#btn-totem-ver-sacola');
      expect(oculto('#totem-modal-pedido')).toBe(false);
      expect($('#totem-pedido-items [data-acao="menos"]').disabled).toBe(true);
      await clicar('#totem-pedido-items [data-acao="mais"]');
      expect($('#totem-cart-count').textContent).toBe('2');

      for (let i = 0; i < 20; i++) await clicar('#totem-pedido-items [data-acao="mais"]');
      expect($('#totem-cart-count').textContent).toBe('20');
      expect($('#totem-pedido-items [data-acao="mais"]').disabled).toBe(true);
      for (let i = 0; i < 18; i++) await clicar('#totem-pedido-items [data-acao="menos"]');

      await clicar('#totem-pedido-items [data-acao="remover"]');
      expect($('#totem-cart-count').textContent).toBe('0');
      await clicar('#totem-modal-pedido .totem-btn-desfazer');
      expect($('#totem-cart-count').textContent).toBe('2');

      await clicar('#totem-pedido-items [data-acao="remover"]');
      await pausa(5100);
      expect($('#totem-modal-pedido .totem-btn-desfazer')).toBeNull();
    });

    it('CA26: tocar em categoria com busca ativa limpa a busca e mostra a categoria', async () => {
      await abrirTotem();
      harness.preencher('#totem-input-busca', 'coado');
      await pausa();
      expect(document.querySelectorAll('.totem-product-card')).toHaveLength(1);

      await abrirCategoria('cat-doces');
      expect($('#totem-input-busca').value).toBe('');
      expect(document.querySelectorAll('.totem-product-card')).toHaveLength(3);
    });

    it('CA27: busca sem resultado diz o termo e oferece limpar', async () => {
      await abrirTotem();
      harness.preencher('#totem-input-busca', 'zzz');
      await pausa();
      expect($('#totem-products-grid').textContent).toContain("Nada encontrado para 'zzz'");
      expect($('.totem-cat-btn.is-active')).toBeNull();

      await abrirCategoria('cat-doces');
      expect($('#totem-input-busca').value).toBe('');
      expect($('.totem-cat-btn.is-active').getAttribute('data-cat-id')).toBe('cat-doces');
      expect(document.querySelectorAll('.totem-product-card')).toHaveLength(3);
    });
  });

  describe('RF09: falhas em linguagem do cliente', () => {
    it('CA28: falha ao carregar mostra aviso e tenta de novo sozinho', async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      localStorage.setItem('cafeteria_totem_token', 'token-teste');
      harness = createPageHarness('totem.html', {
        rpcHandlers: { validar_sessao_totem: () => ({ data: { valido: true }, error: null }) },
        initialData: { categorias: CATEGORIAS, produtos: PRODUTOS }
      });
      const original = window.cafeteriaSupabase.from;
      let falhar = true;
      window.cafeteriaSupabase.from = (tabela) => {
        if (!falhar) return original(tabela);
        const q = {
          select: () => q, eq: () => q, order: () => q, in: () => q, like: () => q,
          then: (ok) => Promise.resolve({ data: null, error: new Error('rede') }).then(ok)
        };
        return q;
      };
      await harness.carregarScript('js/totem.js');
      await pausa(100);

      expect($('#totem-products-grid').textContent).toContain('Não conseguimos carregar o cardápio');
      expect($('#btn-totem-recarregar')).not.toBeNull();
      falhar = false;
      await pausa(11 * 1000);
      expect(document.querySelectorAll('.totem-product-card').length).toBeGreaterThan(0);
    });

    it('CA29: produto que acabou é citado pelo nome, sem id, e pode ser removido', async () => {
      await abrirTotem({
        rpc: { criar_pedido_totem: () => ({ data: null, error: { message: 'Produto indisponível no momento: p-cafe' } }) }
      });
      await adicionar('p-cafe');
      await abrirCategoria('cat-doces');
      await adicionar('p-limao');
      await irParaCheckout();
      await enviar();

      const msg = $('#totem-modal-erro-msg').textContent;
      expect(msg).toContain('Café Coado');
      expect(msg).not.toContain('p-cafe');
      await clicar('#totem-modal-erro-acao');
      expect($('#totem-cart-count').textContent).toBe('1');
      expect(oculto('#totem-modal-checkout')).toBe(false);
    });

    it('CA30: erro desconhecido não expõe texto técnico', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await abrirTotem({
        rpc: { criar_pedido_totem: () => ({ data: null, error: { message: 'violates check constraint "x_check"' } }) }
      });
      window.ErrorReporter = { reportError: vi.fn() };
      await adicionar('p-cafe');
      await irParaCheckout();
      await enviar();

      expect(window.ErrorReporter.reportError).toHaveBeenCalledTimes(1);
      delete window.ErrorReporter;
      expect($('#totem-modal-erro-msg').textContent).toBe('Não foi possível enviar. Tente de novo ou peça no caixa');
      expect($('#totem-cart-count').textContent).toBe('1');
    });
  });

  describe('CA34: acessibilidade dos diálogos novos', () => {
    it('sem violações graves no axe, com foco dentro do diálogo e fechamento por Esc', async () => {
      await abrirTotem();
      await adicionar('p-cafe');
      await clicar('#btn-totem-ver-sacola');
      const modal = $('#totem-modal-pedido');
      expect(modal.contains(document.activeElement)).toBe(true);
      modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await pausa(40);
      expect(oculto('#totem-modal-pedido')).toBe(true);
      expect(document.activeElement.id).toBe('btn-totem-ver-sacola');

      await clicar('#btn-totem-ver-sacola');
      await clicar('#btn-totem-pedido-voltar');
      await clicar('#btn-totem-limpar');
      expect($('#totem-modal-recomecar').contains(document.activeElement)).toBe(true);

      vi.useRealTimers();
      const { violations } = await axe.run(document.documentElement, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        rules: { 'color-contrast': { enabled: false } }
      });
      expect(violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    });
  });

  describe('RF10: quiosque', () => {
    it('CA31/CA32: privacidade abre dentro do Totem e tela cheia saiu do cabeçalho', async () => {
      await abrirTotem();
      const pagina = fs.readFileSync(path.resolve(process.cwd(), 'privacidade.html'), 'utf-8');
      globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => pagina }));
      expect($('.totem-header a[href]')).toBeNull();
      expect($('.totem-header #btn-totem-fullscreen')).toBeNull();
      expect($('#totem-pairing-screen #btn-totem-fullscreen')).not.toBeNull();

      await clicar('#btn-totem-privacidade');
      expect(oculto('#totem-modal-privacidade')).toBe(false);
      expect(globalThis.fetch).toHaveBeenCalledWith('/privacidade.html');
      expect(document.querySelectorAll('#totem-privacidade-texto .privacidade-section').length).toBeGreaterThan(3);
      expect($('#totem-modal-privacidade a')).toBeNull();
      await clicar('#btn-totem-privacidade-voltar');
      expect(oculto('#totem-modal-privacidade')).toBe(true);
    });

    it('CA33: imprimir não abre outra janela', async () => {
      await abrirTotem();
      window.print = vi.fn();
      const abrir = vi.spyOn(window, 'open').mockImplementation(() => null);
      await adicionar('p-cafe');
      await irParaCheckout();
      await enviar();
      await clicar('#btn-totem-print-senha');

      expect(window.print).toHaveBeenCalledTimes(1);
      expect(abrir).not.toHaveBeenCalled();
      expect($('#totem-print-area').textContent).toContain('#42');
    });
  });
});
