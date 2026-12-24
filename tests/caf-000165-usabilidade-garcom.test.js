import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import { setupPedidosPage, getDefaultMockData } from './helpers/pedidos-page.js';
import { estadoPDV } from '../js/pdv/estado.js';

/**
 * CAF-000165 — Usabilidade da interface do garçom (PDV no celular)
 * Medidas em pixels dependem de navegador real; aqui o CSS é conferido por regra.
 */
const $ = (id) => document.getElementById(id);
const enviar = () => $('btn-enviar-pedido');
const banner = () => $('banner-adicionando-itens');
const [espresso, cappuccino, croissant] = getDefaultMockData().produtos;

const esperar = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const abrirMesaOcupada = (codigo) => {
  Array.from(document.querySelectorAll('#mesas-grid .mesa-card'))
    .find((c) => c.querySelector('.mesa-card__codigo').textContent === codigo)
    .click();
};
const tocarNaGrade = (codigo) =>
  document.querySelector(`#grid-selecao-mesas .mesa-btn-card[data-mesa="${codigo}"]`).click();
const cartao = (nome) =>
  Array.from(document.querySelectorAll('.product-card')).find((c) => c.textContent.includes(nome));

function pedido(id, mesa, status, extra = {}) {
  return {
    id,
    numero_pedido: `PED-${id}`,
    mesa_codigo: mesa,
    total: 20,
    status,
    status_pagamento: 'pendente',
    created_at: new Date().toISOString(),
    pedido_itens: [{ id: id * 10, nome_produto: 'Espresso', quantidade: 2, preco_unitario: 8, cancelado: false }],
    ...extra
  };
}

describe('CAF-000165 — usabilidade do PDV do garçom', () => {
  let page;

  beforeEach(async () => {
    page = await setupPedidosPage();
  });

  describe('RF01 — Mais opções', () => {
    it('CA01: itens ficam fora da seção recolhida e total e envio seguem no rodapé', () => {
      const opcoes = $('cart-opcoes');
      expect(opcoes.classList.contains('is-open')).toBe(false);
      ['pedido-cliente-nome', 'pedido-para-viagem', 'pedido-prioritario', 'check-pedido-intervalo',
        'pedido-obs', 'pedido-pagamento', 'pedido-pago'].forEach((id) => {
        expect(opcoes.contains($(id))).toBe(true);
      });
      ['cart-items', 'cart-total-value', 'btn-enviar-pedido'].forEach((id) => {
        expect(opcoes.contains($(id))).toBe(false);
      });

      $('btn-cart-opcoes').click();
      expect(opcoes.classList.contains('is-open')).toBe(true);
      expect($('btn-cart-opcoes').getAttribute('aria-expanded')).toBe('true');
    });

    it('CA02: o resumo indica viagem e observação com a seção recolhida', () => {
      $('btn-cart-opcoes').click();
      page.marcarParaViagem(true);
      page.definirObservacao('Sem açúcar');
      $('btn-cart-opcoes').click();

      const resumo = $('cart-opcoes-resumo').textContent;
      expect(resumo).toContain('Para viagem');
      expect(resumo).toContain('Com observação');
    });
  });

  describe('RF03 — mesa exibida é a mesa do envio', () => {
    it('CA04: escolher outra mesa tira o aviso antigo e o pedido vai para a nova', async () => {
      estadoPDV.fn.openModalSelecaoMesa();
      tocarNaGrade('02');
      expect(banner().classList.contains('hidden')).toBe(false);
      expect($('lbl-mesa-adicionando').textContent).toBe('02');

      estadoPDV.fn.openModalSelecaoMesa();
      tocarNaGrade('03');
      expect(banner().classList.contains('hidden')).toBe(true);
      expect($('cart-mesa-badge').textContent).toBe('03');

      page.adicionarItemAoCarrinho(espresso);
      await page.submeterPedido();
      expect(page.obterChamadasRpc('criar_pedido')[0].args.p_payload.mesa_codigo).toBe('03');
    });

    it('CA04: em "Adicionar Itens", tocar mesa livre na aba Mesas encerra o modo de adição', async () => {
      abrirMesaOcupada('02');
      $('btn-mesa-adicionar-itens').click();
      expect($('mesa-select').disabled).toBe(true);

      abrirMesaOcupada('03');
      expect(banner().classList.contains('hidden')).toBe(true);
      expect($('mesa-select').disabled).toBe(false);
      expect($('mesa-trigger-text').textContent).toContain('03');

      page.adicionarItemAoCarrinho(espresso);
      await page.submeterPedido();
      const payload = page.obterChamadasRpc('criar_pedido')[0].args.p_payload;
      expect(payload.mesa_codigo).toBe('03');
      expect(payload.pedido_origem_id).toBeNull();
    });

    it('depois do envio o seletor não continua mostrando a mesa anterior', async () => {
      page.adicionarItemAoCarrinho(espresso);
      page.selecionarMesa('03');
      await page.submeterPedido();
      expect($('mesa-select').value).toBe('');
      expect($('mesa-trigger-text').textContent).toContain('Selecione a Mesa');
      expect($('cart-mesa-badge').textContent).toBe('Sem Mesa');
    });

    it('CA05: tocar mesa livre com itens no carrinho preenche a mesa e habilita o envio', () => {
      page.adicionarItemAoCarrinho(espresso);
      $('nav-btn-mesas').click();
      abrirMesaOcupada('03');

      expect($('view-novo-pedido').classList.contains('hidden')).toBe(false);
      expect($('mesa-select').value).toBe('03');
      expect(enviar().disabled).toBe(false);
      expect(enviar().textContent).toBe('Enviar para Cozinha');
    });
  });

  describe('RF04 — envio bloqueado explica o motivo', () => {
    it('CA06: só nome do cliente mostra "Escolher mesa" e o toque abre o seletor', async () => {
      page.adicionarItemAoCarrinho(espresso);
      page.selecionarCliente('Ana');

      expect(enviar().disabled).toBe(false);
      expect(enviar().textContent).toBe('Escolher mesa');
      expect($('cart-bloqueio-motivo').textContent).toContain('mesa');

      enviar().click();
      await esperar();
      expect($('modal-selecionar-mesa').classList.contains('hidden')).toBe(false);
      expect(page.obterChamadasRpc('criar_pedido')).toHaveLength(0);
      expect(estadoPDV.cart).toHaveLength(1);
    });

    it('CA06: carrinho vazio continua desabilitado, mesmo com mesa', () => {
      page.selecionarMesa('03');
      expect(enviar().disabled).toBe(true);
      expect($('cart-bloqueio-motivo').classList.contains('hidden')).toBe(true);
    });

    it('CA06: conta do cliente sem cliente bloqueia e abre "Mais opções"', async () => {
      page.adicionarItemAoCarrinho(espresso);
      page.selecionarMesa('03');
      page.selecionarPagamento('conta_cliente');
      expect(enviar().textContent).toBe('Escolher cliente');

      enviar().click();
      await esperar();
      expect($('cart-opcoes').classList.contains('is-open')).toBe(true);
      expect(page.obterChamadasRpc('criar_pedido')).toHaveLength(0);
    });
  });

  describe('RF05 — cancelar adição com desfazer', () => {
    it('CA07: desfazer recupera os 2 itens, a mesa e o modo de adição', () => {
      abrirMesaOcupada('02');
      $('btn-mesa-adicionar-itens').click();
      page.adicionarItemAoCarrinho(espresso, 2);
      const origem = estadoPDV.pedidoOrigemIdAdicao;

      $('btn-cancelar-adicao').click();
      expect(estadoPDV.cart).toHaveLength(0);
      expect($('mesa-select').value).toBe('');

      const toast = page.toasts.find((t) => t.acaoTexto === 'Desfazer');
      expect(toast.message).toContain('02');
      toast.acaoCb();

      expect(estadoPDV.cart).toHaveLength(1);
      expect(estadoPDV.cart[0].quantidade).toBe(2);
      expect($('mesa-select').value).toBe('02');
      expect($('mesa-select').disabled).toBe(true);
      expect(banner().classList.contains('hidden')).toBe(false);
      expect(estadoPDV.pedidoOrigemIdAdicao).toBe(origem);
    });

    it('CA07: o rascunho anterior à adição é mantido', () => {
      page.adicionarItemAoCarrinho(espresso);
      abrirMesaOcupada('02');
      $('btn-mesa-adicionar-itens').click();
      page.adicionarItemAoCarrinho(espresso, 2);
      expect(estadoPDV.cart[0].quantidade).toBe(3);

      $('btn-cancelar-adicao').click();
      expect(estadoPDV.cart).toHaveLength(1);
      expect(estadoPDV.cart[0].quantidade).toBe(1);
    });
  });

  describe('RF06 — prontos no topo', () => {
    beforeEach(async () => {
      page = await setupPedidosPage({
        initialData: {
          pedidos: [pedido(201, '01', 'concluido'), pedido(202, '02', 'pronto'), pedido(203, '03', 'pendente')],
          pedido_itens: []
        }
      });
      $('nav-btn-mesas').click();
      await esperar();
    });

    it('CA08: a faixa vem antes da grade de mesas, com "Entregue"', () => {
      const topo = $('prontos-topo');
      expect(topo.classList.contains('hidden')).toBe(false);
      expect(topo.compareDocumentPosition($('mesas-grid')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(topo.querySelectorAll('[data-action="barista-marcar-entregue"]')).toHaveLength(2);
    });

    it('CA09: concluido e pronto entram no filtro e no contador', () => {
      expect($('badge-prontos').textContent).toBe('2 prontos');
      document.querySelector('.filter-chip[data-filter="concluido"]').click();
      const ids = Array.from(document.querySelectorAll('.pedido-card-barista')).map((c) => c.dataset.pedidoId);
      expect(ids.sort()).toEqual(['201', '202']);
    });

    it('CA08: "Entregue" da faixa retira o pedido do topo', async () => {
      $('prontos-topo').querySelector('[data-pedido-id="201"]').click();
      await esperar();
      expect($('prontos-topo').querySelector('[data-pronto-id="201"]')).toBeNull();
      expect($('badge-prontos').textContent).toBe('1 pronto');
    });
  });

  describe('RF07 — botões com estilo e alvo de toque', () => {
    const css = fs.readFileSync('css/pedidos.css', 'utf8');

    it('CA10: modal da mesa e fechamento têm uma ação primária', () => {
      expect($('modal-mesa').querySelectorAll('.btn--primary')).toHaveLength(1);
      const visiveis = Array.from($('modal-fechar-conta').querySelectorAll('.modal-footer .btn--primary'))
        .filter((b) => !b.classList.contains('hidden'));
      expect(visiveis).toHaveLength(1);
    });

    it('CA10: todo botão do HTML nesses fluxos tem regra de estilo própria', () => {
      const botoes = document.querySelectorAll('#modal-mesa button, #modal-fechar-conta button, #cart-panel button');
      const semEstilo = Array.from(botoes).filter((b) => {
        const seletores = [...b.classList].map((c) => `.${c}`);
        if (b.id) seletores.push(`#${b.id}`);
        return !seletores.some((s) => new RegExp(`${s.replace(/[.#-]/g, '\\$&')}(?![\\w-])[^{}]*\\{`).test(css));
      });
      expect(semEstilo.map((b) => b.outerHTML)).toEqual([]);
    });

    it('CA10: altura mínima de 44px declarada para os fluxos de atendimento', () => {
      expect(css).toMatch(/#cart-panel button,\s*#modal-mesa button,\s*#modal-fechar-conta button,[^{]*\{\s*min-height:\s*44px/);
    });
  });

  describe('RF02 e RF09 — CSS de largura', () => {
    const css = fs.readFileSync('css/pedidos.css', 'utf8');

    it('CA03: a grade de produtos usa colunas que podem encolher', () => {
      expect(css).not.toMatch(/\.products-grid\s*\{[^}]*repeat\(2,\s*1fr\)/);
      expect(css).toMatch(/\.product-card__bottom\s*\{\s*flex-wrap:\s*wrap/);
    });

    it('CA12: o código da mesa não quebra em duas linhas', () => {
      expect(css).toMatch(/\.mesa-btn-card__code\s*\{[^}]*white-space:\s*nowrap/);
    });

    it('CA12: transferir/juntar indica ocupação', async () => {
      abrirMesaOcupada('02');
      $('btn-mesa-transferir').click();
      await esperar();
      const textos = Array.from($('transferir-mesa-select').options).map((o) => o.textContent);
      expect(textos).toContain('01 — Livre');

      $('modal-transferir-cancel').click();
      abrirMesaOcupada('02');
      $('btn-mesa-juntar').click();
      await esperar();
      estadoPDV.fn.abrirModalTransferencia('juntar', '01');
      await esperar();
      const outras = Array.from($('transferir-mesa-select').options).map((o) => o.textContent);
      expect(outras).toContain('02 — Ocupada (1 ped.)');
    });
  });

  describe('RF08 — esgotado como ação explícita', () => {
    const rpcDisponivel = () => page.obterChamadasRpc('toggle_produto_disponivel');
    const segurar = async (nome) => {
      vi.useFakeTimers();
      const card = cartao(nome);
      card.dispatchEvent(new Event('pointerdown'));
      vi.advanceTimersByTime(900);
      vi.useRealTimers();
      card.dispatchEvent(new Event('pointerup'));
      card.onclick(new Event('click'));
      await esperar();
    };

    it('CA11: com permissão há botão visível para esgotar e reativar', async () => {
      $('btn-modo-esgotados').click();
      expect($('btn-modo-esgotados').classList.contains('hidden')).toBe(false);

      estadoPDV.fn.setCategory('');
      expect(cartao(croissant.nome).querySelector('.btn-disponibilidade').textContent).toBe('Reativar');
      cartao(espresso.nome).querySelector('.btn-disponibilidade').click();
      await esperar();

      expect(rpcDisponivel()[0].args).toEqual({ p_produto_id: 'p1', p_disponivel: false });
      expect(estadoPDV.cart).toHaveLength(0);
    });

    it('CA11: no modo de disponibilidade, tocar o card não adiciona ao carrinho', () => {
      $('btn-modo-esgotados').click();
      cartao(espresso.nome).onclick(new Event('click'));
      expect(estadoPDV.cart).toHaveLength(0);
    });

    it('CA11: toque longo com permissão pergunta e não adiciona o item', async () => {
      window.showConfirmBottomSheet = vi.fn().mockResolvedValue(false);
      await segurar(espresso.nome);
      expect(window.showConfirmBottomSheet).toHaveBeenCalledTimes(1);
      expect(estadoPDV.cart).toHaveLength(0);
    });

    it('CA11: sem permissão nada muda e não há botão', async () => {
      estadoPDV.currentUser = { id: 'u9', perfil: { role: 'garcom' }, permissoes: ['pdv.vender'], is_admin: false };
      estadoPDV.fn.renderProducts();
      window.showConfirmBottomSheet = vi.fn().mockResolvedValue(true);

      expect($('btn-modo-esgotados').classList.contains('hidden')).toBe(true);
      await segurar(espresso.nome);
      expect(window.showConfirmBottomSheet).not.toHaveBeenCalled();
      expect(rpcDisponivel()).toHaveLength(0);
      expect(estadoPDV.cart).toHaveLength(0);
    });
  });

  describe('RNF02 — fila offline', () => {
    it('CA13: com "Mais opções" recolhido o pedido entra na fila com todos os dados', async () => {
      page.adicionarItemAoCarrinho(espresso);
      page.marcarParaViagem(true);
      page.definirObservacao('Sem açúcar');
      page.marcarPrioritario(true, 'Refazer');
      page.selecionarCliente('Ana');
      page.selecionarPagamento('pix', true);
      expect($('cart-opcoes').classList.contains('is-open')).toBe(false);

      estadoPDV.isPdvOnline = false;
      estadoPDV.fn.checkFormValidity();
      expect(enviar().textContent).toBe('Salvar na Fila (Offline)');
      await page.submeterPedido();

      const fila = await window.baristaObterFilaOffline();
      expect(fila.at(-1).payload).toMatchObject({
        para_viagem: true,
        observacoes: 'Sem açúcar',
        prioridade: 1,
        prioridade_motivo: 'Refazer',
        cliente_nome: 'Ana',
        forma_pagamento: 'pix',
        status_pagamento: 'pago'
      });
      expect(page.obterChamadasRpc('criar_pedido')).toHaveLength(0);
    });
  });
});
