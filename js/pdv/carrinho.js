/* =========================================================
   PDV — CARRINHO, RASCUNHO, MONTAGEM, DRAWER & ENVIO OTIMISTA
   ========================================================= */

import { estadoPDV, escapeHtml, definirGlobalPDV } from './estado.js';
import { calcularPrecoItemCents } from '../utils/order-calculator.js';
import { percentualDeCents } from '../utils/conta-mesa.js';
import {
  conferirOpcoes, descreverOpcoes, gruposDoProduto, linhaOpcoesHtml, montarSeletor
} from '../utils/opcoes-produto.js';

// CAF-000057: Rascunho Persistente do Carrinho (LocalStorage)
const RASCUNHO_CARRINHO_KEY = 'cafeteria_pdv_carrinho_rascunho';
const RASCUNHO_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 horas

export function registrarCarrinhoPDV() {
  const {
    mesaSelect,
    pedidoClienteNome,
    pedidoClienteId,
    clienteBadge,
    clienteBadgeNome,
    clienteBadgeTel,
    clienteBadgeConta,
    pedidoParaViagem,
    pedidoPrioritario,
    boxMotivoPrioridade,
    pedidoPrioridadeMotivo,
    pedidoObs,
    pedidoPagamento,
    pedidoPago,
    cartItemsContainer,
    cartTotalValue,
    mobileCartBar,
    mobileCartCount,
    mobileCartTotal,
    btnOpenMobileCart,
    btnCloseCartDrawer,
    cartPanel,
    cartBackdrop,
    btnEnviarPedido,
    modalObs,
    modalObsTitle,
    modalObsInput,
    modalObsSave,
    modalObsClose,
    modalObsCancel,
    modalMontagem,
    modalMontagemTitle,
    modalMontagemList,
    modalMontagemObs,
    modalMontagemTotal,
    modalMontagemCancel,
    modalMontagemSave,
    modalMontagemClose,
    cartBloqueioMotivo,
    btnCartOpcoes,
    cartOpcoes,
    cartOpcoesResumo,
    checkPedidoIntervalo
  } = estadoPDV.refs;

  const showToast = (...args) => (window.showToast || estadoPDV.fn.showToast)?.(...args);

  // CAF-000143: seletor de opções dentro do modal de montagem
  let seletorOpcoes = null;
  let aoConfirmarMontagem = null;
  const rotuloSalvarMontagem = modalMontagemSave?.textContent || 'Adicionar ao Pedido';
  const gruposDe = (produto) => gruposDoProduto(estadoPDV.allGruposOpcoes, produto);

  function salvarRascunhoCarrinho() {
    if (estadoPDV.timers.saveDraft) clearTimeout(estadoPDV.timers.saveDraft);
    estadoPDV.timers.saveDraft = setTimeout(() => {
      try {
        if (!estadoPDV.cart || estadoPDV.cart.length === 0) {
          localStorage.removeItem(RASCUNHO_CARRINHO_KEY);
          return;
        }

        const rascunho = {
          timestamp: Date.now(),
          mesa: mesaSelect ? mesaSelect.value : '',
          clienteNome: pedidoClienteNome ? pedidoClienteNome.value : '',
          clienteId: pedidoClienteId ? pedidoClienteId.value : '',
          clienteTel: clienteBadgeTel ? clienteBadgeTel.textContent : '',
          paraViagem: pedidoParaViagem ? pedidoParaViagem.checked : false,
          prioridade: pedidoPrioritario ? (pedidoPrioritario.checked ? 1 : 0) : 0,
          prioridadeMotivo: pedidoPrioridadeMotivo ? pedidoPrioridadeMotivo.value : '',
          observacoesGerais: pedidoObs ? pedidoObs.value : '',
          pedidoEmEdicaoId: estadoPDV.pedidoEmEdicaoId || null,
          cart: estadoPDV.cart.map(item => ({
            produtoId: item.produto.id,
            quantidade: item.quantidade,
            observacoes: item.observacoes || '',
            adicionaisIds: (item.adicionaisSelecionados || []).map(a => a.id),
            opcoes: item.opcoes || [],
            saboresIds: (item.sabores || []).map(s => s.produto_id),
            cortesia_de_item_index: item.cortesia_de_item_index
          }))
        };

        localStorage.setItem(RASCUNHO_CARRINHO_KEY, JSON.stringify(rascunho));
      } catch (err) {
        console.warn('[PDV Rascunho] Erro ao salvar rascunho:', err);
      }
    }, 250);
  }

  function limparRascunhoCarrinho() {
    if (estadoPDV.timers.saveDraft) clearTimeout(estadoPDV.timers.saveDraft);
    try {
      localStorage.removeItem(RASCUNHO_CARRINHO_KEY);
    } catch (err) {
      console.warn('[PDV Rascunho] Erro ao limpar rascunho:', err);
    }
  }

  function restaurarRascunhoCarrinho() {
    try {
      const raw = localStorage.getItem(RASCUNHO_CARRINHO_KEY);
      if (!raw) return;

      const rascunho = JSON.parse(raw);
      if (!rascunho || !rascunho.cart || !Array.isArray(rascunho.cart) || rascunho.cart.length === 0) {
        localStorage.removeItem(RASCUNHO_CARRINHO_KEY);
        return;
      }

      // Descartar rascunhos com mais de 12 horas
      if (rascunho.timestamp && (Date.now() - rascunho.timestamp) > RASCUNHO_MAX_AGE_MS) {
        console.log('[PDV Rascunho] Rascunho expirado (>12h). Descartando.');
        localStorage.removeItem(RASCUNHO_CARRINHO_KEY);
        return;
      }

      const restoredCart = [];
      const semOpcao = [];
      rascunho.cart.forEach(rawItem => {
        const prod = estadoPDV.allProducts.find(p => p.id === rawItem.produtoId);
        if (!prod) return;

        // CAF-000143: opção esgotada ou removida não volta para o carrinho
        let opcoes = rawItem.opcoes || [];
        const grupos = gruposDe(prod);
        if (grupos.length > 0) {
          const conferida = conferirOpcoes(grupos, opcoes);
          if (!conferida.ok) {
            semOpcao.push(`${prod.nome}: ${conferida.problemas[0]}`);
            return;
          }
          opcoes = conferida.opcoes;
        }

        const adicionais = (rawItem.adicionaisIds || [])
          .map(id => estadoPDV.allAdicionais.find(a => a.id === id))
          .filter(Boolean);

        const sabores = (rawItem.saboresIds || []).map(pId => {
          const sProd = estadoPDV.allProducts.find(p => p.id === pId);
          return sProd ? { produto_id: sProd.id, nome: sProd.nome } : null;
        }).filter(Boolean);

        restoredCart.push({
          produto: prod,
          quantidade: rawItem.quantidade || 1,
          observacoes: rawItem.observacoes || '',
          adicionaisSelecionados: adicionais,
          sabores: sabores,
          ...(opcoes.length ? { opcoes } : {}),
          cortesia_de_item_index: rawItem.cortesia_de_item_index
        });
      });

      if (semOpcao.length > 0) showToast(`Monte de novo: ${semOpcao.join(' ')}`, 'warn');

      if (restoredCart.length === 0) {
        localStorage.removeItem(RASCUNHO_CARRINHO_KEY);
        return;
      }

      estadoPDV.cart = restoredCart;

      if (rascunho.mesa && mesaSelect) {
        mesaSelect.value = rascunho.mesa;
      }
      if (rascunho.clienteNome && pedidoClienteNome) {
        pedidoClienteNome.value = rascunho.clienteNome;
      }
      if (rascunho.clienteId && pedidoClienteId) {
        pedidoClienteId.value = rascunho.clienteId;
        if (clienteBadge && clienteBadgeNome) {
          clienteBadgeNome.textContent = rascunho.clienteNome;
          if (clienteBadgeTel) clienteBadgeTel.textContent = rascunho.clienteTel || '';
          clienteBadge.style.display = 'flex';
          if (pedidoClienteNome) pedidoClienteNome.style.display = 'none';
        }
      }
      if (rascunho.paraViagem !== undefined && pedidoParaViagem) {
        pedidoParaViagem.checked = !!rascunho.paraViagem;
      }
      if (rascunho.prioridade !== undefined && pedidoPrioritario) {
        pedidoPrioritario.checked = rascunho.prioridade === 1;
        if (boxMotivoPrioridade) {
          boxMotivoPrioridade.style.display = pedidoPrioritario.checked ? 'block' : 'none';
        }
      }
      if (rascunho.prioridadeMotivo && pedidoPrioridadeMotivo) {
        pedidoPrioridadeMotivo.value = rascunho.prioridadeMotivo;
      }
      if (rascunho.observacoesGerais && pedidoObs) {
        pedidoObs.value = rascunho.observacoesGerais;
      }
      if (rascunho.pedidoEmEdicaoId) {
        estadoPDV.pedidoEmEdicaoId = rascunho.pedidoEmEdicaoId;
      }

      estadoPDV.fn.updateMesaTriggerUI?.();
      renderCart();

      const totalQtd = estadoPDV.cart.reduce((acc, i) => acc + i.quantidade, 0);
      showToast(`Rascunho recuperado (${totalQtd} ${totalQtd === 1 ? 'item' : 'itens'})`, {
        tipo: 'info',
        acaoTexto: 'Limpar',
        duracaoMs: 6000,
        acaoCallback: () => {
          estadoPDV.cart = [];
          if (pedidoClienteNome) {
            pedidoClienteNome.value = '';
            pedidoClienteNome.style.display = '';
          }
          if (pedidoClienteId) pedidoClienteId.value = '';
          if (clienteBadge) clienteBadge.style.display = 'none';
          if (pedidoObs) pedidoObs.value = '';
          if (pedidoParaViagem) pedidoParaViagem.checked = false;
          limparRascunhoCarrinho();
          renderCart();
        }
      });
    } catch (err) {
      console.warn('[PDV Rascunho] Erro ao restaurar rascunho:', err);
    }
  }

  function updateMontagemTotal() {
    if (!estadoPDV.activeMontagemItem) return;
    const { produto } = estadoPDV.activeMontagemItem;

    let sabores = null;
    if (produto.tipo_montagem === 'meio_a_meio') {
      const selects = ['modal-montagem-sabor-doce', 'modal-montagem-sabor-salgado'].map(id => document.getElementById(id));
      const escolhidos = selects.map(sel => sel?.options[sel.selectedIndex]).filter(Boolean);
      sabores = escolhidos.map(opt => ({ preco: parseFloat(opt.dataset.preco) }));
    }

    const chks = modalMontagemList?.querySelectorAll('.chk-adicional:checked') || [];
    const adicionais = Array.from(chks).map(chk => ({ preco: parseFloat(chk.dataset.preco) }));
    const escolha = seletorOpcoes?.estado();
    const { unitarioCents } = calcularPrecoItemCents({ produto, sabores, adicionais, opcoes: escolha?.opcoes });
    if (modalMontagemSave) {
      modalMontagemSave.disabled = Boolean(escolha?.pendente);
      modalMontagemSave.textContent = escolha?.pendente ? `Escolha: ${escolha.pendente}` : rotuloSalvarMontagem;
    }
    if (modalMontagemTotal) {
      modalMontagemTotal.textContent = `Total: R$ ${(unitarioCents / 100).toFixed(2).replace('.', ',')}`;
    }
  }

  function montarOpcoesDaMontagem(grupos, selecao = null) {
    const container = document.getElementById('montagem-opcoes');
    seletorOpcoes = null;
    if (!container) return;
    if (grupos.length === 0) {
      container.innerHTML = '';
      return;
    }
    seletorOpcoes = montarSeletor(container, {
      grupos, selecao, escapeFn: escapeHtml, onChange: updateMontagemTotal
    });
  }

  // Disponibilidade conferida no servidor quando o modal abre (CA13)
  async function atualizarGruposDaMontagem(produto, grupos) {
    const antes = JSON.stringify(grupos);
    await estadoPDV.fn.loadGruposOpcoes?.(produto.id);
    if (estadoPDV.activeMontagemItem?.produto !== produto) return;
    const atuais = gruposDe(produto);
    if (JSON.stringify(atuais) === antes) return;
    const escolhidas = (seletorOpcoes?.estado().opcoes || []).map(o => o.id);
    montarOpcoesDaMontagem(atuais, conferirOpcoes(atuais, escolhidas).ids);
    updateMontagemTotal();
  }

  function openMontagemModal(produto, { aoConfirmar = null } = {}) {
    aoConfirmarMontagem = aoConfirmar;
    estadoPDV.activeMontagemItem = {
      produto: produto,
      adicionaisSelecionados: [],
      sabores: null,
      observacoes: ''
    };

    if (modalMontagemTitle) modalMontagemTitle.textContent = produto.nome;
    if (modalMontagemObs) modalMontagemObs.value = '';

    const saboresContainer = document.getElementById('montagem-sabores-container');
    const selectDoce = document.getElementById('modal-montagem-sabor-doce');
    const selectSalgado = document.getElementById('modal-montagem-sabor-salgado');

    if (produto.tipo_montagem === 'meio_a_meio') {
      saboresContainer?.classList.remove('hidden');

      const doces = estadoPDV.allProducts.filter(p => p.categoria_id === 'crepes-doces' && p.tipo_montagem !== 'meio_a_meio');
      const salgados = estadoPDV.allProducts.filter(p => p.categoria_id === 'crepes-salgados' && p.tipo_montagem !== 'meio_a_meio');

      if (selectDoce) {
        selectDoce.innerHTML = doces.map(p => `<option value="${p.id}" data-preco="${p.preco}">${p.nome} (R$ ${Number(p.preco).toFixed(2).replace('.', ',')})</option>`).join('');
        selectDoce.onchange = updateMontagemTotal;
      }
      if (selectSalgado) {
        selectSalgado.innerHTML = salgados.map(p => `<option value="${p.id}" data-preco="${p.preco}">${p.nome} (R$ ${Number(p.preco).toFixed(2).replace('.', ',')})</option>`).join('');
        selectSalgado.onchange = updateMontagemTotal;
      }
    } else {
      saboresContainer?.classList.add('hidden');
      if (selectDoce) selectDoce.innerHTML = '';
      if (selectSalgado) selectSalgado.innerHTML = '';
    }

    const adsDoProduto = estadoPDV.allVinculosProduto
      .filter(v => v.produto_id === produto.id)
      .map(v => ({ id: v.adicional_id, nome: v.nome, preco: v.preco, ordem: v.ordem }))
      .sort((a, b) => a.ordem - b.ordem);

    const grupos = gruposDe(produto);
    montarOpcoesDaMontagem(grupos);

    if (modalMontagemList) {
      if (!produto.permite_adicionais) {
        modalMontagemList.innerHTML = grupos.length > 0 ? '' : '<p style="color:#888; font-size:14px;">Este produto não permite adicionais.</p>';
      } else if (adsDoProduto.length === 0) {
        modalMontagemList.innerHTML = '<p style="color:#888; font-size:14px;">Nenhum adicional vinculado.</p>';
      } else {
        modalMontagemList.innerHTML = adsDoProduto.map(ad => `
          <label class="adicional-checkbox">
            <input type="checkbox" value="${window.escapeHtml(ad.id)}" data-preco="${ad.preco}" data-nome="${window.escapeHtml(ad.nome)}" class="chk-adicional">
            <span class="adicional-checkbox__label">${window.escapeHtml(ad.nome)} (+ R$ ${Number(ad.preco).toFixed(2).replace('.', ',')})</span>
          </label>
        `).join('');

        const chks = modalMontagemList.querySelectorAll('.chk-adicional');
        chks.forEach(chk => {
          chk.addEventListener('change', updateMontagemTotal);
        });
      }
    }

    updateMontagemTotal();
    modalMontagem?.classList.remove('hidden');
    if (grupos.length > 0) atualizarGruposDaMontagem(produto, grupos);
  }

  function closeMontagemModal() {
    modalMontagem?.classList.add('hidden');
    estadoPDV.activeMontagemItem = null;
    seletorOpcoes = null;
    aoConfirmarMontagem = null;
  }

  if (modalMontagemClose) modalMontagemClose.addEventListener('click', closeMontagemModal);
  if (modalMontagemCancel) modalMontagemCancel.addEventListener('click', closeMontagemModal);
  if (modalMontagemSave) {
    modalMontagemSave.addEventListener('click', () => {
      if (!estadoPDV.activeMontagemItem) return;
      const escolha = seletorOpcoes?.estado();
      if (escolha?.pendente) return;
      estadoPDV.activeMontagemItem.opcoes = escolha?.opcoes || [];

      const chks = modalMontagemList?.querySelectorAll('.chk-adicional:checked') || [];
      estadoPDV.activeMontagemItem.adicionaisSelecionados = Array.from(chks).map(chk => ({
        id: chk.value,
        nome: chk.dataset.nome,
        preco: parseFloat(chk.dataset.preco)
      }));

      if (estadoPDV.activeMontagemItem.produto.tipo_montagem === 'meio_a_meio') {
        const selectDoce = document.getElementById('modal-montagem-sabor-doce');
        const selectSalgado = document.getElementById('modal-montagem-sabor-salgado');
        estadoPDV.activeMontagemItem.sabores = [
          { lado: 'doce', produto_id: selectDoce.value },
          { lado: 'salgado', produto_id: selectSalgado.value }
        ];
      }

      estadoPDV.activeMontagemItem.observacoes = (modalMontagemObs?.value || '').trim();

      (aoConfirmarMontagem || addToCartFromMontagem)(estadoPDV.activeMontagemItem);
      closeMontagemModal();
    });
  }

  function addToCartFromMontagem(item) {
    const hasAdicionais = item.adicionaisSelecionados.length > 0;
    const hasObs = item.observacoes.length > 0;

    let existingIndex = -1;

    if (!hasAdicionais && !hasObs && (!item.sabores || item.sabores.length === 0) && !item.opcoes?.length) {
      existingIndex = estadoPDV.cart.findIndex(c => c.produto.id === item.produto.id && c.adicionaisSelecionados.length === 0 && !c.observacoes && (!c.sabores || c.sabores.length === 0) && !c.opcoes?.length);
    }

    if (existingIndex > -1) {
      estadoPDV.cart[existingIndex].quantidade += 1;
    } else {
      estadoPDV.cart.push({
        produto: item.produto,
        quantidade: 1,
        observacoes: item.observacoes,
        adicionaisSelecionados: item.adicionaisSelecionados,
        sabores: item.sabores,
        ...(item.opcoes?.length ? { opcoes: item.opcoes } : {}),
        cortesia_de_item_index: item.cortesia_de_item_index
      });
    }
    renderCart();

    if (navigator.vibrate) navigator.vibrate(10);
    const badge = document.getElementById('mobile-cart-count');
    if (badge) {
      badge.classList.remove('animate-pop');
      void badge.offsetWidth;
      badge.classList.add('animate-pop');
    }
  }

  function updateQuantity(index, delta) {
    if (!estadoPDV.cart[index]) return;

    if (delta === -999) {
      const removedItem = estadoPDV.cart.splice(index, 1)[0];
      renderCart();
      const nomeItem = removedItem.produto?.nome || 'Item';
      showToast(`"${nomeItem}" removido do carrinho`, {
        tipo: 'info',
        acaoTexto: 'Desfazer',
        duracaoMs: 5000,
        acaoCallback: () => {
          estadoPDV.cart.splice(index, 0, removedItem);
          renderCart();
        }
      });
      return;
    }

    estadoPDV.cart[index].quantidade += delta;
    if (estadoPDV.cart[index].quantidade <= 0) {
      const removedItem = estadoPDV.cart.splice(index, 1)[0];
      renderCart();
      const nomeItem = removedItem.produto?.nome || 'Item';
      showToast(`"${nomeItem}" removido do carrinho`, {
        tipo: 'info',
        acaoTexto: 'Desfazer',
        duracaoMs: 5000,
        acaoCallback: () => {
          removedItem.quantidade = 1;
          estadoPDV.cart.splice(index, 0, removedItem);
          renderCart();
        }
      });
      return;
    }
    renderCart();
  }

  function openItemObsModal(index) {
    estadoPDV.activeObsCartIndex = index;
    const item = estadoPDV.cart[index];
    if (!item) return;

    if (modalObsTitle) modalObsTitle.textContent = `Observação: ${item.produto.nome}`;
    if (modalObsInput) modalObsInput.value = item.observacoes || '';
    modalObs?.classList.remove('hidden');
    modalObsInput?.focus();
  }

  function closeItemObsModal() {
    modalObs?.classList.add('hidden');
    estadoPDV.activeObsCartIndex = null;
  }

  if (modalObsSave) {
    modalObsSave.addEventListener('click', () => {
      if (estadoPDV.activeObsCartIndex !== null && estadoPDV.cart[estadoPDV.activeObsCartIndex]) {
        estadoPDV.cart[estadoPDV.activeObsCartIndex].observacoes = (modalObsInput?.value || '').trim();
        renderCart();
      }
      closeItemObsModal();
    });
  }

  [modalObsClose, modalObsCancel].filter(Boolean).forEach(b => b.addEventListener('click', closeItemObsModal));

  function openCartDrawer() {
    if (cartPanel) cartPanel.classList.add('open-mobile');
    if (cartBackdrop) cartBackdrop.classList.remove('hidden');
    history.pushState({ cartOpen: true }, '', '#cart');
  }

  function closeCartDrawer() {
    if (history.state && history.state.cartOpen) {
      history.back();
    } else {
      if (cartPanel) cartPanel.classList.remove('open-mobile');
      if (cartBackdrop) cartBackdrop.classList.add('hidden');
    }
  }

  window.addEventListener('popstate', (e) => {
    if (!e.state || !e.state.cartOpen) {
      if (cartPanel) cartPanel.classList.remove('open-mobile');
      if (cartBackdrop) cartBackdrop.classList.add('hidden');
    } else {
      if (cartPanel) cartPanel.classList.add('open-mobile');
      if (cartBackdrop) cartBackdrop.classList.remove('hidden');
    }
  });

  if (cartPanel) {
    cartPanel.addEventListener('touchstart', e => {
      const itemsContainer = e.target.closest('.cart-items, .cart-opcoes');
      if (itemsContainer && itemsContainer.scrollTop > 0) return;
      estadoPDV.touchStartY = e.changedTouches[0].screenY;
    }, { passive: true });

    cartPanel.addEventListener('touchmove', e => {
      if (!estadoPDV.touchStartY) return;
      const currentY = e.changedTouches[0].screenY;
      const diff = currentY - estadoPDV.touchStartY;
      if (diff > 50) {
        closeCartDrawer();
        estadoPDV.touchStartY = 0;
      }
    }, { passive: true });

    cartPanel.addEventListener('touchend', () => {
      estadoPDV.touchStartY = 0;
    });
  }

  if (btnOpenMobileCart) btnOpenMobileCart.addEventListener('click', openCartDrawer);
  if (btnCloseCartDrawer) btnCloseCartDrawer.addEventListener('click', closeCartDrawer);
  if (cartBackdrop) cartBackdrop.addEventListener('click', closeCartDrawer);

  async function atualizarPreviewPixCarrinho(totalForcado) {
    const box = document.getElementById('pix-cart-preview');
    if (!box) return;
    const total = totalForcado !== undefined ? totalForcado : estadoPDV.ultimoTotalCarrinhoCalculado;

    if (!pedidoPagamento || pedidoPagamento.value !== 'pix' || estadoPDV.cart.length === 0 || total <= 0) {
      box.classList.add('hidden');
      estadoPDV.ultimoPayloadPixCarrinho = '';
      return;
    }

    box.classList.remove('hidden');
    const lblVal = document.getElementById('pix-cart-valor-lbl');
    const qrContainer = document.getElementById('pix-cart-qr-svg');
    const avisoSemChave = document.getElementById('pix-cart-aviso-sem-chave');
    if (lblVal) lblVal.textContent = `R$ ${total.toFixed(2).replace('.', ',')}`;

    if (!window.cafeteriaPix) return;
    const cfg = await window.cafeteriaPix.obterConfigPix();
    const res = window.cafeteriaPix.gerarPayloadPix({
      chave: cfg.chave,
      tipo: cfg.tipoChave,
      recebedor: cfg.recebedor,
      cidade: cfg.cidade,
      valor: total,
      txid: 'CAFBALCAO'
    });

    if (!res.ok) {
      estadoPDV.ultimoPayloadPixCarrinho = '';
      if (qrContainer) qrContainer.style.display = 'none';
      if (avisoSemChave) avisoSemChave.classList.remove('hidden');
    } else {
      estadoPDV.ultimoPayloadPixCarrinho = res.payload;
      if (avisoSemChave) avisoSemChave.classList.add('hidden');
      if (qrContainer) {
        qrContainer.style.display = 'flex';
        qrContainer.innerHTML = window.cafeteriaPix.gerarQrSvg(res.payload, 3, 1);
      }
    }
    estadoPDV.ultimoValorPixCarrinho = total;
    estadoPDV.fn.publicarDisplay?.();
  }

  // CAF-000165: uma única regra decide o rótulo do botão e valida o envio
  function obterBloqueioEnvio() {
    if (!estadoPDV.cart || estadoPDV.cart.length === 0) {
      return { tipo: 'vazio', mensagem: 'Adicione ao menos um item ao carrinho.' };
    }

    const temMesa = Boolean(mesaSelect && mesaSelect.value);
    const paraViagem = Boolean(pedidoParaViagem && pedidoParaViagem.checked);
    if (!temMesa && !paraViagem) {
      return {
        tipo: 'mesa',
        rotulo: 'Escolher mesa',
        motivo: 'Falta escolher a mesa ou marcar para viagem.',
        mensagem: 'Por favor, selecione uma mesa para o pedido.'
      };
    }

    if (pedidoPagamento && pedidoPagamento.value === 'conta_cliente') {
      if (!pedidoClienteId || !pedidoClienteId.value) {
        return {
          tipo: 'cliente',
          rotulo: 'Escolher cliente',
          motivo: 'Conta do cliente exige um cliente cadastrado.',
          mensagem: 'Selecione um cliente cadastrado para lançar na conta corrente.'
        };
      }
      if (estadoPDV.selectedClienteObj && estadoPDV.selectedClienteObj.conta_habilitada === false) {
        return {
          tipo: 'pagamento',
          rotulo: 'Trocar pagamento',
          motivo: 'A conta deste cliente não está habilitada.',
          mensagem: 'A conta corrente deste cliente não está habilitada para fiado/créditos.'
        };
      }
      if (!navigator.onLine || !estadoPDV.isPdvOnline) {
        return {
          tipo: 'pagamento',
          rotulo: 'Trocar pagamento',
          motivo: 'Conta do cliente exige internet.',
          mensagem: 'Pagamento na conta corrente requer conexão ativa com a internet.'
        };
      }
    }

    return null;
  }

  function atualizarBotaoEnvio() {
    if (!btnEnviarPedido) return;
    const temItens = estadoPDV.cart.length > 0;
    const bloqueio = temItens ? obterBloqueioEnvio() : null;

    btnEnviarPedido.disabled = !temItens;
    if (bloqueio) {
      btnEnviarPedido.dataset.bloqueio = bloqueio.tipo;
      btnEnviarPedido.textContent = bloqueio.rotulo;
    } else {
      delete btnEnviarPedido.dataset.bloqueio;
      btnEnviarPedido.textContent = estadoPDV.isPdvOnline ? 'Enviar para Cozinha' : 'Salvar na Fila (Offline)';
    }
    btnEnviarPedido.classList.toggle('is-bloqueado', Boolean(bloqueio));

    if (cartBloqueioMotivo) {
      cartBloqueioMotivo.textContent = bloqueio ? bloqueio.motivo : '';
      cartBloqueioMotivo.classList.toggle('hidden', !bloqueio);
    }
  }

  function definirOpcoesAbertas(abrir) {
    if (!cartOpcoes || !btnCartOpcoes) return;
    cartOpcoes.classList.toggle('is-open', abrir);
    cartPanel?.classList.toggle('opcoes-abertas', abrir);
    btnCartOpcoes.setAttribute('aria-expanded', abrir ? 'true' : 'false');
  }

  function atualizarResumoOpcoes() {
    if (!cartOpcoesResumo) return;
    const partes = [];

    const nomeCliente = pedidoClienteId && pedidoClienteId.value
      ? (clienteBadgeNome?.textContent || '').trim()
      : (pedidoClienteNome?.value || '').trim();
    if (nomeCliente) partes.push(`Cliente: ${nomeCliente}`);
    if (pedidoParaViagem?.checked) partes.push('Para viagem');
    if (pedidoPrioritario?.checked) partes.push('Prioritário');
    if (checkPedidoIntervalo?.checked) partes.push('Intervalo');
    if (pedidoObs?.value.trim()) partes.push('Com observação');

    const rotulosPagamento = {
      pix: 'PIX',
      dinheiro: 'Dinheiro',
      cartao_debito: 'Débito',
      cartao_credito: 'Crédito',
      conta_cliente: 'Conta do cliente',
      outros: 'Outros'
    };
    if (pedidoPagamento?.value) partes.push(rotulosPagamento[pedidoPagamento.value] || pedidoPagamento.value);
    if (pedidoPago?.checked) partes.push('Já pago');

    cartOpcoesResumo.textContent = partes.length > 0 ? partes.join(' · ') : 'Cliente, viagem, observação, pagamento';
    btnCartOpcoes?.classList.toggle('has-opcoes', partes.length > 0);
  }

  function resolverBloqueioEnvio(bloqueio) {
    if (bloqueio.tipo === 'mesa') {
      estadoPDV.fn.openModalSelecaoMesa?.();
      return;
    }
    if (bloqueio.tipo === 'cliente') {
      definirOpcoesAbertas(true);
      pedidoClienteNome?.focus();
      return;
    }
    if (bloqueio.tipo === 'pagamento') {
      definirOpcoesAbertas(true);
      pedidoPagamento?.focus();
    }
  }

  function checkFormValidity() {
    atualizarResumoOpcoes();
    if (!btnEnviarPedido) return;
    atualizarBotaoEnvio();
    estadoPDV.fn.atualizarModoConexaoCarrinho?.();
    estadoPDV.fn.publicarDisplay?.();
  }

  btnCartOpcoes?.addEventListener('click', () => {
    definirOpcoesAbertas(!cartOpcoes?.classList.contains('is-open'));
  });
  [pedidoClienteNome, pedidoObs, pedidoPagamento, pedidoPago, pedidoPrioritario, checkPedidoIntervalo, pedidoParaViagem]
    .filter(Boolean)
    .forEach(campo => {
      campo.addEventListener('input', checkFormValidity);
      campo.addEventListener('change', checkFormValidity);
    });

  let promoSimulacaoSeq = 0;

  function formatarLabelPromocao(promo) {
    if (!promo) return '';
    if (promo.tipo === 'percentual') {
      return `Promo: ${promo.percentual}% off`;
    }
    if (promo.tipo === 'compre_leve') {
      return `Promo: Leve ${promo.qtd_leva} Pague ${promo.qtd_compra}`;
    }
    if (promo.tipo === 'segunda_unidade') {
      return `Promo: 2ª unid. ${promo.percentual}% off`;
    }
    return promo.nome ? `Promo: ${promo.nome}` : 'Promo';
  }

  function calcularDescontosPorProdutoLocal(cart = [], allProducts = [], activePromos = []) {
    const groupedProduct = {};

    (cart || []).forEach((item, idx) => {
      const pId = item.produto?.id;
      const cId = item.produto?.categoria_id ?? null;

      const { baseCents } = calcularPrecoItemCents(item, allProducts);

      if (pId) {
        if (!groupedProduct[pId]) {
          groupedProduct[pId] = { qtd: 0, baseCents, categoriaId: cId, indices: [] };
        }
        groupedProduct[pId].qtd += Number(item.quantidade || 0);
        groupedProduct[pId].indices.push(idx);
      }
    });

    const promoDiscounts = {};
    const promoLabels = {};

    Object.entries(groupedProduct).forEach(([pId, g]) => {
      let melhorDesc = 0;
      let melhorLabel = '';

      (activePromos || []).forEach(promo => {
        const aplicaAoProduto = (promo.produto_id && String(promo.produto_id) === String(pId))
          || (promo.categoria_id && g.categoriaId && String(promo.categoria_id) === String(g.categoriaId));
        if (!aplicaAoProduto) return;

        let descCents = 0;
        if (promo.tipo === 'percentual' && Number(promo.percentual) > 0) {
          descCents = percentualDeCents(g.qtd * g.baseCents, promo.percentual);
        } else if (
          promo.tipo === 'compre_leve'
          && Number(promo.qtd_leva) > 0
          && Number(promo.qtd_leva) > Number(promo.qtd_compra)
        ) {
          const gratis = Math.floor(g.qtd / Number(promo.qtd_leva)) * (Number(promo.qtd_leva) - Number(promo.qtd_compra));
          descCents = Math.round(gratis * g.baseCents);
        } else if (promo.tipo === 'segunda_unidade' && Number(promo.percentual) > 0) {
          descCents = percentualDeCents(Math.floor(g.qtd / 2) * g.baseCents, promo.percentual);
        }
        const desc = descCents / 100;

        if (desc > melhorDesc) {
          melhorDesc = desc;
          melhorLabel = formatarLabelPromocao(promo);
        }
      });

      if (melhorDesc > 0) {
        const targetIdx = g.indices[0];
        promoDiscounts[targetIdx] = melhorDesc;
        promoLabels[targetIdx] = melhorLabel;
      }
    });

    return { promoDiscounts, promoLabels };
  }

  function gerarAssinaturaCarrinhoPromocoes(cart = []) {
    return JSON.stringify((cart || []).map((item, idx) => ({
      i: idx,
      p: item.produto?.id || null,
      q: Number(item.quantidade || 0),
      s: Array.isArray(item.sabores) ? item.sabores.map(s => s.produto_id) : null
    })));
  }

  async function simularPromocoesCarrinho(cart = estadoPDV.cart, assinaturaOverride = null) {
    const assinatura = assinaturaOverride || gerarAssinaturaCarrinhoPromocoes(cart);
    if (!cart || cart.length === 0) {
      estadoPDV.promoSimulacao = null;
      estadoPDV.promoSimulacaoErro = false;
      estadoPDV.promoSimulacaoAssinatura = null;
      return null;
    }

    if (!window.cafeteriaSupabase || typeof window.cafeteriaSupabase.rpc !== 'function') {
      estadoPDV.promoSimulacao = null;
      estadoPDV.promoSimulacaoErro = true;
      estadoPDV.promoSimulacaoAssinatura = assinatura;
      renderCart({ skipSimulacao: true });
      return null;
    }

    const seqAtual = ++promoSimulacaoSeq;
    const pItens = cart.map((item, index) => ({
      index,
      produto_id: item.produto?.id,
      quantidade: Number(item.quantidade || 0),
      sabores: item.sabores || undefined
    }));

    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('simular_promocoes', {
        p_itens: pItens
      });

      if (seqAtual !== promoSimulacaoSeq) return null;
      if (gerarAssinaturaCarrinhoPromocoes(estadoPDV.cart) !== assinatura) return null;

      if (error) {
        estadoPDV.promoSimulacao = null;
        estadoPDV.promoSimulacaoErro = true;
        estadoPDV.promoSimulacaoAssinatura = assinatura;
        renderCart({ skipSimulacao: true });
        return null;
      }

      if (data && Array.isArray(data.descontos)) {
        estadoPDV.promoSimulacao = data;
        estadoPDV.promoSimulacaoErro = false;
        estadoPDV.promoSimulacaoAssinatura = assinatura;
        renderCart({ skipSimulacao: true });
        return data;
      }

      estadoPDV.promoSimulacao = null;
      estadoPDV.promoSimulacaoErro = false;
      estadoPDV.promoSimulacaoAssinatura = assinatura;
      return data;
    } catch (_) {
      if (seqAtual !== promoSimulacaoSeq) return null;
      if (gerarAssinaturaCarrinhoPromocoes(estadoPDV.cart) !== assinatura) return null;
      estadoPDV.promoSimulacao = null;
      estadoPDV.promoSimulacaoErro = true;
      estadoPDV.promoSimulacaoAssinatura = assinatura;
      renderCart({ skipSimulacao: true });
      return null;
    }
  }

  function calcularTotalCarrinho(cart = estadoPDV.cart, allProducts = estadoPDV.allProducts || [], activePromos = estadoPDV.activePromos || []) {
    if (!cart || cart.length === 0) return 0;
    let totalCents = 0;
    const { promoDiscounts } = calcularDescontosPorProdutoLocal(cart, allProducts, activePromos);

    cart.forEach((item, index) => {
      const { unitarioCents } = calcularPrecoItemCents({ ...item, adicionais: item.adicionaisSelecionados }, allProducts);
      totalCents += unitarioCents * item.quantidade;
      totalCents -= Math.round((promoDiscounts[index] || 0) * 100);
    });

    return Math.max(0, totalCents) / 100;
  }

  function renderCart(options = {}) {
    const { cart, allProducts, activePromos } = estadoPDV;
    if (!cartItemsContainer || !cartTotalValue) return;

    if (cart.length === 0) {
      estadoPDV.promoSimulacao = null;
      estadoPDV.promoSimulacaoErro = false;
      estadoPDV.promoSimulacaoAssinatura = null;
      document.body.classList.remove('has-cart-bar');
      cartItemsContainer.innerHTML = '<div class="cart-empty">Nenhum item adicionado.</div>';
      cartTotalValue.textContent = 'R$ 0,00';
      estadoPDV.ultimoTotalCarrinhoCalculado = 0;
      document.getElementById('pix-cart-preview')?.classList.add('hidden');
      document.getElementById('pdv-sugestoes-upsell')?.classList.add('hidden');
      if (mobileCartBar) mobileCartBar.classList.add('hidden');
      closeCartDrawer();
      checkFormValidity();
      estadoPDV.fn.syncProductCardsWithCart?.();
      return;
    }
    document.body.classList.add('has-cart-bar');

    cartItemsContainer.innerHTML = '';
    let totalCents = 0;

    const assinaturaAtual = gerarAssinaturaCarrinhoPromocoes(cart);
    let promoLabels = {};
    let promoDiscounts = {};
    let exibirAvisoFallbackPromo = false;

    if (estadoPDV.promoSimulacaoErro && estadoPDV.promoSimulacaoAssinatura === assinaturaAtual) {
      exibirAvisoFallbackPromo = true;
    } else if (estadoPDV.promoSimulacao && estadoPDV.promoSimulacaoAssinatura === assinaturaAtual) {
      (estadoPDV.promoSimulacao.descontos || []).forEach(d => {
        const idx = Number(d.item_index);
        const val = Number(d.desconto || 0);
        if (Number.isInteger(idx) && val > 0) {
          promoDiscounts[idx] = val;
          promoLabels[idx] = formatarLabelPromocao(d);
        }
      });
    } else {
      const localRes = calcularDescontosPorProdutoLocal(cart, allProducts, activePromos);
      promoDiscounts = localRes.promoDiscounts;
      promoLabels = localRes.promoLabels;
    }

    if (!options.skipSimulacao && estadoPDV.promoSimulacaoAssinatura !== assinaturaAtual) {
      estadoPDV.promessaSimulacaoPromocoes = simularPromocoesCarrinho(cart, assinaturaAtual);
    }

    estadoPDV.promosExibidas = { descontos: promoDiscounts, rotulos: promoLabels };

    cart.forEach((item, index) => {
      let adicHtml = '';
      if (item.adicionaisSelecionados && item.adicionaisSelecionados.length > 0) {
        item.adicionaisSelecionados.forEach(ad => {
          adicHtml += `<div style="font-size:12px; color:#666;">+ ${escapeHtml(ad.nome)} (R$ ${ad.preco.toFixed(2).replace('.', ',')})</div>`;
        });
      }

      let saboresHtml = '';
      if (item.produto.tipo_montagem === 'meio_a_meio' && item.sabores && item.sabores.length === 2) {
        const [nomeDoce, nomeSalgado] = item.sabores.map(s => allProducts.find(p => p.id === s.produto_id)?.nome || '');
        saboresHtml = `<div style="font-size:12px; color:#aaa;">½ ${escapeHtml(nomeDoce)} / ½ ${escapeHtml(nomeSalgado)}</div>`;
      }

      const { unitarioCents } = calcularPrecoItemCents({ ...item, adicionais: item.adicionaisSelecionados }, allProducts);
      const precoUnitario = unitarioCents / 100;
      totalCents += unitarioCents * item.quantidade;

      let promoHtml = '';
      if (promoDiscounts[index]) {
        totalCents -= Math.round(promoDiscounts[index] * 100);
        promoHtml = `<div style="font-size:12px; color:#e74c3c; margin-top: 4px;">↳ ${escapeHtml(promoLabels[index])} (- R$ ${promoDiscounts[index].toFixed(2).replace('.', ',')})</div>`;
      }

      const div = document.createElement('div');
      div.className = 'cart-item';
      div.innerHTML = `
        <div class="cart-item-row">
          <div class="cart-item-info">
            <div class="cart-item-name">${escapeHtml(item.produto.nome)}</div>
            ${saboresHtml}
            ${linhaOpcoesHtml(item.opcoes, escapeHtml)}
            <div class="cart-item-price">R$ ${precoUnitario.toFixed(2).replace('.', ',')}</div>
            ${adicHtml}
            <div class="cart-item-obs-box"></div>
            ${promoHtml}
          </div>
          <div class="cart-item-actions">
            <button class="cart-btn obs-btn" title="Adicionar/Editar Observação" data-action="barista-open-obs" data-index="${index}">
              ${item.observacoes ? 'Editar obs' : '+ Obs'}
            </button>
            <button class="cart-btn" data-action="barista-update-qty" data-index="${index}" data-delta="-1">-</button>
            <span class="cart-qty">${Number(item.quantidade)}</span>
            <button class="cart-btn" data-action="barista-update-qty" data-index="${index}" data-delta="1">+</button>
            <button class="cart-btn remove" data-action="barista-update-qty" data-index="${index}" data-delta="-999">🗑</button>
          </div>
        </div>
      `;

      if (item.observacoes) {
        const obsEl = document.createElement('div');
        obsEl.className = 'cart-item-obs';
        obsEl.textContent = `↳ Obs: ${item.observacoes}`;
        div.querySelector('.cart-item-obs-box')?.appendChild(obsEl);
      }

      cartItemsContainer.appendChild(div);
    });

    if (exibirAvisoFallbackPromo) {
      const notice = document.createElement('div');
      notice.className = 'cart-promo-fallback-notice';
      notice.style.cssText = 'font-size:12px; color:#b45309; background:#fef3c7; border:1px solid #fde68a; border-radius:6px; padding:6px 10px; margin-top:8px;';
      notice.textContent = 'desconto calculado no envio';
      cartItemsContainer.appendChild(notice);
    }

    const total = totalCents / 100;
    cartTotalValue.textContent = `R$ ${total.toFixed(2).replace('.', ',')}`;
    estadoPDV.ultimoTotalCarrinhoCalculado = total;
    atualizarPreviewPixCarrinho(total);

    const totalItens = cart.reduce((acc, item) => acc + item.quantidade, 0);
    if (mobileCartCount) mobileCartCount.textContent = `${totalItens} ${totalItens === 1 ? 'item' : 'itens'}`;
    if (mobileCartTotal) mobileCartTotal.textContent = `R$ ${total.toFixed(2).replace('.', ',')}`;
    if (mobileCartBar) mobileCartBar.classList.remove('hidden');

    checkFormValidity();
    salvarRascunhoCarrinho();
    estadoPDV.fn.syncProductCardsWithCart?.();
    atualizarSugestoesPDV();
  }

  function atualizarSugestoesPDV() {
    const container = document.getElementById('pdv-sugestoes-upsell');
    if (!container) return;

    if (!estadoPDV.cart || estadoPDV.cart.length === 0 || !window.SugestoesUtils) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    const res = window.SugestoesUtils.obterSugestoesCarrinho({
      carrinho: estadoPDV.cart,
      regras: estadoPDV.sugestoesRegras || [],
      produtos: estadoPDV.allProducts || [],
      canal: 'pdv',
      limite: 2
    });

    if (!res.itens || res.itens.length === 0) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    container.classList.remove('hidden');
    container.innerHTML = `
      <span class="pdv-sugestoes-upsell__label">💡 Sugestão:</span>
      ${res.itens.map(p => `
        <button type="button" class="pdv-sugestao-btn btn-add-sugestao-pdv" data-prod-id="${escapeHtml(p.id)}" data-regra-id="${escapeHtml(String(p._regraId || ''))}" title="Adicionar ${escapeHtml(p.nome)} ao pedido">
          + ${escapeHtml(p.nome)} (R$ ${Number(p.preco || 0).toFixed(2).replace('.', ',')})
        </button>
      `).join('')}
    `;

    container.querySelectorAll('.btn-add-sugestao-pdv').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const pId = btn.getAttribute('data-prod-id');
        const rId = btn.getAttribute('data-regra-id');
        const prod = (estadoPDV.allProducts || []).find(x => String(x.id) === String(pId));
        if (prod && gruposDe(prod).some(g => g.min_escolhas > 0)) {
          openMontagemModal(prod);
          window.SugestoesUtils?.registrarEventoAceite?.('pdv', prod.id, rId || null);
        } else if (prod) {
          estadoPDV.fn.addToCartFromMontagem?.({
            produto: prod,
            adicionaisSelecionados: [],
            sabores: null,
            observacoes: ''
          });
          window.SugestoesUtils?.registrarEventoAceite?.('pdv', prod.id, rId || null);
        }
      });
    });

    window.SugestoesUtils?.registrarEventoExibicao?.('pdv', res.itens, res.regraId);
  }

  document.getElementById('btn-pix-cart-copiar')?.addEventListener('click', function () {
    if (!estadoPDV.ultimoPayloadPixCarrinho) {
      showToast('Configure a chave Pix no Admin primeiro.', 'warn');
      return;
    }
    window.cafeteriaPix?.copiarCodigoPix(estadoPDV.ultimoPayloadPixCarrinho, this);
    showToast('Código Pix Copia e Cola copiado!', 'success');
  });

  document.getElementById('btn-pix-cart-fullscreen')?.addEventListener('click', () => {
    window.cafeteriaPix?.abrirModalClienteTelaCheia({
      valor: estadoPDV.ultimoTotalCarrinhoCalculado,
      txid: 'CAFBALCAO',
      subtitulo: mesaSelect?.value ? `Mesa ${mesaSelect.value}` : 'Pedido Balcão / Para Viagem'
    });
  });

  if (pedidoPagamento) {
    pedidoPagamento.addEventListener('change', () => {
      if (pedidoPagamento.value === 'pix') {
        atualizarPreviewPixCarrinho();
      } else {
        document.getElementById('pix-cart-preview')?.classList.add('hidden');
      }
    });
  }

  // ENVIO OTIMISTA & FILA OFFLINE - CAF-000059 / CAF-000060
  if (btnEnviarPedido) {
    btnEnviarPedido.addEventListener('click', () => {
      if (btnEnviarPedido.dataset.sending === 'true') return;

      btnEnviarPedido._promessaEnvio = (async () => {
        try {
          const mesaCodigo = mesaSelect.value;
          const obsGeral = pedidoObs.value.trim();
      const clienteNome = pedidoClienteNome.value.trim();
      const paraViagem = pedidoParaViagem.checked;
      const checkIntervalo = document.getElementById('check-pedido-intervalo');
      const isIntervalo = checkIntervalo ? checkIntervalo.checked : false;
      const finalObsGeral = isIntervalo ? ((obsGeral ? obsGeral + ' ' : '') + '[🎭 Intervalo]').trim() : obsGeral;
      const prioridade = (pedidoPrioritario && pedidoPrioritario.checked) || isIntervalo ? 1 : 0;
      const prioridadeMotivo = prioridade === 1 ? (isIntervalo ? 'Espetáculo (Intervalo)' : (pedidoPrioridadeMotivo ? pedidoPrioridadeMotivo.value : 'Espetáculo')) : null;
      const formaPag = pedidoPagamento.value || null;
      const statusPag = (formaPag === 'conta_cliente' || pedidoPago.checked) ? 'pago' : 'pendente';

      const bloqueio = obterBloqueioEnvio();
      if (bloqueio) {
        showToast(bloqueio.mensagem, 'error');
        resolverBloqueioEnvio(bloqueio);
        return;
      }

      const clienteId = pedidoClienteId && pedidoClienteId.value ? pedidoClienteId.value : null;

      const total = (estadoPDV.ultimoTotalCarrinhoCalculado !== undefined && estadoPDV.ultimoTotalCarrinhoCalculado !== null && estadoPDV.ultimoTotalCarrinhoCalculado > 0)
        ? estadoPDV.ultimoTotalCarrinhoCalculado
        : calcularTotalCarrinho();

      const clientId = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
          });

      const itensParaRpc = estadoPDV.cart.map(item => ({
        produto_id: item.produto.id,
        quantidade: item.quantidade,
        observacoes: item.observacoes || null,
        adicionais: (item.adicionaisSelecionados || []).map(ad => ad.id),
        sabores: item.sabores || undefined,
        ...(item.opcoes?.length ? { opcoes: item.opcoes.map(o => o.id) } : {}),
        cortesia_de_item_index: item.cortesia_de_item_index !== undefined ? item.cortesia_de_item_index : null
      }));

      let retiradaEm = null;
      if (isIntervalo) {
        const horaRaw = window.espetaculoHojeConfig?.espetaculo_horario_intervalo || '21:30';
        const horaInt = /^\d{2}:\d{2}/.test(String(horaRaw)) ? String(horaRaw).slice(0, 5) : '21:30';
        const hojeYmd = (window.datasSP && window.datasSP.hojeSP) ? window.datasSP.hojeSP() : new Date().toISOString().split('T')[0];
        const dtRetirada = new Date(`${hojeYmd}T${horaInt}:00-03:00`);
        if (!Number.isNaN(dtRetirada.getTime()) && dtRetirada.getTime() > Date.now()) {
          retiradaEm = dtRetirada.toISOString();
        }
      }

      const { pedidoOrigemIdAdicao } = estadoPDV;
      const payload = {
        client_id: clientId,
        mesa_codigo: mesaCodigo || (paraViagem ? 'BALCAO' : 'BALCAO'),
        observacoes: finalObsGeral,
        is_intervalo: isIntervalo,
        retirada_em: retiradaEm,
        cliente_nome: clienteNome,
        cliente_id: clienteId,
        para_viagem: paraViagem,
        prioridade: prioridade,
        prioridade_motivo: prioridadeMotivo,
        forma_pagamento: formaPag,
        status_pagamento: statusPag,
        pedido_origem_id: pedidoOrigemIdAdicao || null,
        itens: itensParaRpc
      };

      const itensResumo = estadoPDV.cart.map(item => {
        let desc = `${item.quantidade}x ${item.produto.nome}`;
        if (item.opcoes?.length) desc += ` [${descreverOpcoes(item.opcoes)}]`;
        if (item.adicionaisSelecionados && item.adicionaisSelecionados.length > 0) {
          desc += ` (+${item.adicionaisSelecionados.map(a => a.nome).join(', ')})`;
        }
        return desc;
      }).join(', ');

      const offlineOrderData = {
        client_id: clientId,
        mesa_codigo: mesaCodigo || (paraViagem ? 'BALCAO' : 'BALCAO'),
        cliente_nome: clienteNome,
        cliente_id: clienteId,
        para_viagem: paraViagem,
        prioridade: prioridade,
        prioridade_motivo: prioridadeMotivo,
        total_estimado: total,
        itens_resumo: itensResumo,
        payload: payload,
        status: 'aguardando_envio',
        created_at: new Date().toISOString(),
        tentativas: 0,
        ultimo_erro: null
      };

      const mesaIdentificador = mesaCodigo ? `Mesa ${mesaCodigo}` : (paraViagem ? 'Balcão / Viagem' : 'Balcão');
      const cartSnapshot = JSON.parse(JSON.stringify(estadoPDV.cart));
      const formSnapshot = {
        mesaCodigo,
        obsGeral,
        clienteNome,
        clienteId,
        clienteTel: clienteBadgeTel ? clienteBadgeTel.textContent : '',
        paraViagem,
        isIntervalo,
        prioridade,
        prioridadeMotivo,
        formaPag,
        statusPag,
        modoAdicao: estadoPDV.fn.obterModoAdicao?.() || null
      };

      // 1. GRAVAÇÃO PRÉVIA LOCAL OBRIGATÓRIA (CA01 / CA04)
      let salvoOffline = false;
      try {
        salvoOffline = await estadoPDV.fn.dbSalvarPedidoOffline?.(offlineOrderData);
      } catch (err) {
        console.error('[PDV finalizarPedido] Falha ao gravar localmente na fila:', err);
        salvoOffline = false;
      }

      if (!salvoOffline) {
        showToast('Erro crítico ao gravar pedido localmente. O pedido NÃO foi enviado nem descartado. Verifique o armazenamento do navegador.', 'error');
        return;
      }

      // 2. SÓ LIMPA E FECHA O CARRINHO APÓS SUCESSO NA GRAVAÇÃO LOCAL
      closeCartDrawer();

      estadoPDV.cart = [];
      limparRascunhoCarrinho();
      estadoPDV.selectedClienteObj = null;
      pedidoObs.value = '';
      pedidoClienteNome.value = '';
      pedidoClienteNome.style.display = '';
      if (pedidoClienteId) pedidoClienteId.value = '';
      if (clienteBadgeConta) clienteBadgeConta.innerHTML = '';
      if (clienteBadge) clienteBadge.style.display = 'none';
      pedidoParaViagem.checked = false;
      if (checkIntervalo) checkIntervalo.checked = false;
      if (pedidoPrioritario) pedidoPrioritario.checked = false;
      if (boxMotivoPrioridade) boxMotivoPrioridade.style.display = 'none';
      if (pedidoPrioridadeMotivo) pedidoPrioridadeMotivo.value = 'Espetáculo';
      pedidoPagamento.value = '';
      pedidoPago.checked = false;
      estadoPDV.fn.resetarModoAdicao?.();
      mesaSelect.value = '';
      estadoPDV.fn.updateMesaTriggerUI?.();
      definirOpcoesAbertas(false);
      renderCart();
      checkFormValidity();
      estadoPDV.fn.atualizarModoConexaoCarrinho?.();
      if (statusPag === 'pago') {
        estadoPDV.fn.concluirNoDisplay?.({ formas: formaPag ? [formaPag] : [], totalCents: Math.round(total * 100) });
      }

      if (navigator.vibrate) navigator.vibrate(20);
      showToast(`Enviando pedido da ${mesaIdentificador}...`, 'info');
      await estadoPDV.fn.atualizarContadorFilaOffline?.();

      // 3. ENVIO EM SEGUNDO PLANO COM ABORTCONTROLLER (10s) (CA02 / CA03 / CA05)
      if (!navigator.onLine || !estadoPDV.isPdvOnline) {
        showToast(`⚡ Pedido da ${mesaIdentificador} guardado na fila offline! Será enviado automaticamente.`, 'info');
        return;
      }

        let timeoutId = null;
        try {
          const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
          if (controller) {
            timeoutId = setTimeout(() => {
              try { controller.abort(); } catch (_) {}
            }, 10000);
          }

          const { error: pedidoError } = await window.cafeteriaSupabase.rpc('criar_pedido', {
            p_payload: payload
          }, controller ? { signal: controller.signal } : undefined);

          if (timeoutId) clearTimeout(timeoutId);

          if (pedidoError) {
            const msg = pedidoError.message || '';
            const isNetError = !navigator.onLine ||
              pedidoError.name === 'AbortError' ||
              msg.includes('AbortError') ||
              msg.includes('fetch') ||
              msg.includes('network') ||
              msg.includes('Failed') ||
              msg.includes('timeout') ||
              msg.includes('aborted');

            if (isNetError) {
              await estadoPDV.fn.atualizarStatusPedidoOffline?.(clientId, 'aguardando_envio', 'Timeout ou oscilação de rede');
              await estadoPDV.fn.atualizarContadorFilaOffline?.();
              showToast(`⚠️ Conexão oscilou. Pedido da ${mesaIdentificador} mantido na fila offline!`, 'warning');
              return;
            }

            // Erro de negócio do servidor (CA05): remove da fila offline e auto-restaura o carrinho
            await estadoPDV.fn.dbRemoverPedidoOffline?.(clientId);
            await estadoPDV.fn.atualizarContadorFilaOffline?.();

            estadoPDV.cart = cartSnapshot;
            mesaSelect.value = formSnapshot.mesaCodigo || '';
            pedidoObs.value = formSnapshot.obsGeral || '';
            pedidoClienteNome.value = formSnapshot.clienteNome || '';
            if (formSnapshot.clienteId && pedidoClienteId) {
              pedidoClienteId.value = formSnapshot.clienteId;
              if (clienteBadge && clienteBadgeNome) {
                clienteBadgeNome.textContent = formSnapshot.clienteNome;
                if (clienteBadgeTel) clienteBadgeTel.textContent = formSnapshot.clienteTel || '';
                clienteBadge.style.display = 'flex';
                pedidoClienteNome.style.display = 'none';
              }
            } else {
              if (pedidoClienteId) pedidoClienteId.value = '';
              if (clienteBadge) clienteBadge.style.display = 'none';
              pedidoClienteNome.style.display = '';
            }
            pedidoParaViagem.checked = !!formSnapshot.paraViagem;
            if (checkIntervalo) checkIntervalo.checked = !!formSnapshot.isIntervalo;
            if (pedidoPrioritario) pedidoPrioritario.checked = formSnapshot.prioridade === 1;
            if (boxMotivoPrioridade) boxMotivoPrioridade.style.display = formSnapshot.prioridade === 1 ? 'block' : 'none';
            if (pedidoPrioridadeMotivo) pedidoPrioridadeMotivo.value = formSnapshot.prioridadeMotivo || 'Espetáculo';
            pedidoPagamento.value = formSnapshot.formaPag || '';
            pedidoPago.checked = formSnapshot.statusPag === 'pago';
            if (formSnapshot.modoAdicao) {
              estadoPDV.fn.entrarModoAdicao?.(formSnapshot.mesaCodigo, formSnapshot.modoAdicao);
            } else {
              estadoPDV.fn.updateMesaTriggerUI?.();
            }
            renderCart();
            checkFormValidity();
            estadoPDV.fn.atualizarModoConexaoCarrinho?.();
            openCartDrawer();

            showToast(`Erro ao registrar pedido da ${mesaIdentificador}: ${pedidoError.message}`, 'error');
            return;
          }

          // Sucesso na criação do pedido no servidor (CA02): remove da fila offline
          await estadoPDV.fn.dbRemoverPedidoOffline?.(clientId);
          await estadoPDV.fn.atualizarContadorFilaOffline?.();

          if (navigator.vibrate) navigator.vibrate([20, 40, 20]);
          showToast(`✓ Pedido da ${mesaIdentificador} enviado à cozinha com sucesso!`, 'success');
          await Promise.all([
            estadoPDV.fn.loadActivePedidos?.(),
            estadoPDV.fn.loadMesas?.()
          ]);
        } catch (err) {
          if (timeoutId) clearTimeout(timeoutId);
          console.error('[PDV Enviar Otimista] Exceção:', err);
          const isAbort = err.name === 'AbortError' || (err.message && err.message.includes('abort'));
          await estadoPDV.fn.atualizarStatusPedidoOffline?.(clientId, 'aguardando_envio', isAbort ? 'Tempo limite (10s) esgotado' : err.message);
          await estadoPDV.fn.atualizarContadorFilaOffline?.();
          showToast(`⚠️ Falha de comunicação. Pedido da ${mesaIdentificador} guardado na fila offline!`, 'warning');
        }
      } catch (errGlobal) {
        console.error('[PDV finalizarPedido] Erro não tratado:', errGlobal);
      } finally {
        btnEnviarPedido._promessaEnvio = null;
      }
    })();
  });
}

  definirGlobalPDV('baristaUpdateQty', updateQuantity);
  definirGlobalPDV('baristaOpenObs', openItemObsModal);
  definirGlobalPDV('baristaLimparCarrinho', function () {
    estadoPDV.cart = [];
    limparRascunhoCarrinho();
    renderCart();
  });

  estadoPDV.fn.salvarRascunhoCarrinho = salvarRascunhoCarrinho;
  estadoPDV.fn.limparRascunhoCarrinho = limparRascunhoCarrinho;
  estadoPDV.fn.restaurarRascunhoCarrinho = restaurarRascunhoCarrinho;
  estadoPDV.fn.openMontagemModal = openMontagemModal;
  estadoPDV.fn.closeMontagemModal = closeMontagemModal;
  estadoPDV.fn.updateMontagemTotal = updateMontagemTotal;
  estadoPDV.fn.addToCartFromMontagem = addToCartFromMontagem;
  estadoPDV.fn.updateQuantity = updateQuantity;
  estadoPDV.fn.openItemObsModal = openItemObsModal;
  estadoPDV.fn.openCartDrawer = openCartDrawer;
  estadoPDV.fn.closeCartDrawer = closeCartDrawer;
  estadoPDV.fn.renderCart = renderCart;
  estadoPDV.fn.calcularTotalCarrinho = calcularTotalCarrinho;
  estadoPDV.fn.simularPromocoesCarrinho = simularPromocoesCarrinho;
  estadoPDV.fn.calcularDescontosPorProdutoLocal = calcularDescontosPorProdutoLocal;
  estadoPDV.fn.atualizarPreviewPixCarrinho = atualizarPreviewPixCarrinho;
  estadoPDV.fn.checkFormValidity = checkFormValidity;
  estadoPDV.fn.atualizarBotaoEnvio = atualizarBotaoEnvio;
  estadoPDV.fn.obterBloqueioEnvio = obterBloqueioEnvio;
  estadoPDV.fn.definirOpcoesAbertas = definirOpcoesAbertas;
}
