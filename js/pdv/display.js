/* =========================================================
   PDV — DISPLAY DO CLIENTE (CAF-000145)
   Inerte até existir um display pareado e este aparelho ser ligado a ele.
   Nada aqui espera resposta nem lança erro para o fluxo de venda.
   ========================================================= */

import { estadoPDV, escapeHtml } from './estado.js';
import { conectarCanal, criarEmissor, montarEstado } from '../utils/display-sync.js';
import { calcularPrecoItemCents } from '../utils/order-calculator.js';
import { parseCurrencyToCents as paraCents, somarPagamentosCents } from '../utils/conta-mesa.js';
import { descreverOpcoes } from '../utils/opcoes-produto.js';
import {
  FORMAS_PAGAMENTO_ELEGIVEIS, calculateCashback, isCashbackActive, loadCashbackConfig
} from '../utils/cashback.js';

const CHAVE_DISPOSITIVO = 'cafeteria_pdv_dispositivo_id';
const BATIMENTO_MS = 4000;
const RECARGA_MS = 20000;
const TELA_FINAL_MS = 30000;
const VALIDADE_CLIENTE_MS = 60000;

function idDoDispositivo() {
  let id = localStorage.getItem(CHAVE_DISPOSITIVO);
  if (!id) {
    id = window.crypto?.randomUUID?.() || `pdv-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    localStorage.setItem(CHAVE_DISPOSITIVO, id);
  }
  return id;
}

export function registrarDisplayPDV() {
  const byId = (id) => document.getElementById(id);
  const btnDisplay = byId('btn-display-cliente');
  const modal = byId('modal-display-cliente');
  const lista = byId('display-cliente-lista');
  const showToast = (...args) => (window.showToast || estadoPDV.fn.showToast)?.(...args);

  let displays = [];
  let vinculo = null;
  let emissor = null;
  let telaFinal = null;
  let pixAvulso = null;
  let cashback = null;
  const clientes = new Map();

  // ── Dados do cliente identificado (saldo e cashback) ────────────────
  async function carregarCliente(id) {
    const atual = clientes.get(id);
    if (atual && (atual.carregando || Date.now() - atual.em < VALIDADE_CLIENTE_MS)) return;
    clientes.set(id, { ...atual, carregando: true });
    const registro = { em: Date.now(), telefone: null, saldoCents: null, carregando: false };
    try {
      const sb = window.getSupabase();
      const [config, { data }] = await Promise.all([
        loadCashbackConfig(sb),
        sb.from('v_cliente_saldo').select('cliente_id, cliente_telefone, saldo').eq('cliente_id', id).maybeSingle()
      ]);
      cashback = config;
      if (data) {
        registro.telefone = data.cliente_telefone;
        registro.saldoCents = paraCents(data.saldo);
      }
    } catch (err) {
      console.warn('[Display] Saldo do cliente indisponível:', err);
    }
    clientes.set(id, registro);
    enviar();
  }

  function dadosDoCliente(id, nome, elegivelCents) {
    if (!id) return null;
    carregarCliente(id);
    const info = clientes.get(id);
    const ativo = isCashbackActive(cashback);
    const selecionado = estadoPDV.selectedClienteObj?.id === id ? estadoPDV.selectedClienteObj : null;
    return {
      nome: selecionado?.nome || nome,
      telefone: info?.telefone || selecionado?.telefone,
      // Saldo negativo é fiado: não aparece na tela pública
      saldoCents: ativo && info?.saldoCents !== null && info?.saldoCents !== undefined
        ? Math.max(0, info.saldoCents)
        : null,
      ganhaCents: ativo ? paraCents(calculateCashback(cashback, elegivelCents / 100)) : 0
    };
  }

  // ── Coleta do estado ────────────────────────────────────────────────
  function detalhesDoCarrinho(item) {
    const detalhes = [];
    if (item.produto.tipo_montagem === 'meio_a_meio' && item.sabores?.length === 2) {
      const nomes = item.sabores.map((s) => estadoPDV.allProducts.find((p) => p.id === s.produto_id)?.nome || '');
      detalhes.push(`½ ${nomes[0]} / ½ ${nomes[1]}`);
    }
    if (item.opcoes?.length) detalhes.push(descreverOpcoes(item.opcoes));
    (item.adicionaisSelecionados || []).forEach((a) => detalhes.push(`+ ${a.nome}`));
    return detalhes;
  }

  function coletarCarrinho() {
    const { cart, allProducts, promosExibidas, refs } = estadoPDV;
    const descontos = [];
    let subtotalCents = 0;
    let descontoCents = 0;

    const itens = cart.map((item, indice) => {
      const { unitarioCents } = calcularPrecoItemCents({ ...item, adicionais: item.adicionaisSelecionados }, allProducts);
      const linhaCents = unitarioCents * item.quantidade;
      subtotalCents += linhaCents;
      const desconto = paraCents(promosExibidas?.descontos?.[indice] || 0);
      if (desconto > 0) {
        descontoCents += desconto;
        descontos.push({ rotulo: promosExibidas.rotulos?.[indice], valorCents: desconto });
      }
      return {
        nome: item.produto.nome,
        quantidade: item.quantidade,
        detalhes: detalhesDoCarrinho(item),
        totalCents: linhaCents
      };
    });

    const totalCents = Math.max(0, subtotalCents - descontoCents);
    const forma = refs.pedidoPagamento?.value || '';
    const clienteId = refs.pedidoClienteId?.value || '';
    const elegivel = !forma || FORMAS_PAGAMENTO_ELEGIVEIS.has(forma) ? totalCents : 0;
    // O QR é gerado de forma assíncrona: só vale se for do valor que está na tela
    const temPix = forma === 'pix' && !refs.pedidoPago?.checked && estadoPDV.ultimoPayloadPixCarrinho
      && paraCents(estadoPDV.ultimoValorPixCarrinho) === totalCents;

    return montarEstado({
      fase: temPix ? 'pagamento' : 'carrinho',
      itens,
      subtotalCents,
      descontos,
      totalCents,
      cliente: dadosDoCliente(clienteId, refs.clienteBadgeNome?.textContent, elegivel),
      pix: temPix ? { payload: estadoPDV.ultimoPayloadPixCarrinho, valorCents: totalCents } : null,
      convidarCadastro: !clienteId && navigator.onLine !== false
    });
  }

  function itensDaConta(pedidos) {
    return pedidos
      .filter((p) => p.status_pagamento !== 'pago')
      .flatMap((p) => p.pedido_itens || [])
      .filter((it) => !it.cancelado)
      .map((it) => ({
        id: it.id,
        nome: it.nome_produto || 'Item',
        quantidade: it.quantidade,
        detalhes: [
          descreverOpcoes(it.pedido_item_opcoes || []),
          ...(it.pedido_item_adicionais || []).map((a) => `+ ${a.nome || a.nome_adicional}`)
        ],
        precoCents: paraCents(it.preco_unitario),
        totalCents: paraCents(it.preco_unitario) * (Number(it.quantidade) || 0)
      }));
  }

  function trocoDasPartes() {
    return estadoPDV.currentPartes.reduce((soma, parte) => {
      const emDinheiro = somarPagamentosCents((parte.pagamentos || []).filter((p) => p.forma === 'dinheiro'));
      const recebido = paraCents(parte.dinheiro_recebido || 0);
      return soma + (emDinheiro > 0 && recebido > emDinheiro ? recebido - emDinheiro : 0);
    }, 0);
  }

  function coletarConta() {
    const conta = estadoPDV.currentFechamento;
    const modo = byId('fechar-conta-modo')?.value || 'padrao';
    const totalCents = paraCents(conta.totalConta);
    const taxaCents = paraCents(conta.taxaServico);
    const descontos = [];
    let itens = itensDaConta(conta.pedidos);
    let subtotalCents = paraCents(conta.subtotal);
    let jaPagoCents = paraCents(conta.jaPago);

    if (modo === 'parcial_item') {
      const marcados = Array.from(document.querySelectorAll('#fechar-conta-lista-itens-parcial .chk-item-parcial:checked'));
      itens = marcados.map((chk) => {
        const id = chk.getAttribute('data-id');
        const item = itens.find((i) => String(i.id) === id);
        const qtd = Number(document.querySelector(`.input-qtd-parcial[data-id="${id}"]`)?.value) || 1;
        return item && { ...item, quantidade: qtd, totalCents: item.precoCents * qtd };
      }).filter(Boolean);
      subtotalCents = itens.reduce((s, i) => s + i.totalCents, 0);
      jaPagoCents = 0;
    } else if (modo === 'parcial_valor') {
      itens = [];
      subtotalCents = Math.max(0, totalCents - taxaCents);
      jaPagoCents = 0;
    } else {
      const somaItens = itens.reduce((s, i) => s + i.totalCents, 0);
      if (somaItens > subtotalCents && jaPagoCents === 0) {
        descontos.push({ rotulo: 'Promoções', valorCents: somaItens - subtotalCents });
        subtotalCents = somaItens;
      }
      descontos.push({ rotulo: 'Desconto', valorCents: paraCents(conta.descontoAplicado) });
    }

    const pedidoDoCliente = conta.pedidos.find((p) => p.cliente_id);
    const clienteId = pedidoDoCliente?.cliente_id || conta.clienteId || '';
    const naoElegivel = somarPagamentosCents(
      estadoPDV.currentPartes.flatMap((p) => p.pagamentos || []).filter((p) => !FORMAS_PAGAMENTO_ELEGIVEIS.has(p.forma))
    );

    const caixaPix = byId('div-pix-fechamento');
    const pixAtual = estadoPDV.ultimoPixFechamentoState;
    let pix = null;
    if (pixAvulso) {
      pix = pixAvulso;
    } else if (estadoPDV.currentFecharContaStep === 3 && byId('fechar-conta-forma')?.value === 'pix'
      && caixaPix && !caixaPix.classList.contains('hidden') && pixAtual.payload) {
      pix = { payload: pixAtual.payload, valorCents: paraCents(pixAtual.valor) };
    }

    return montarEstado({
      fase: pix ? 'pagamento' : 'carrinho',
      itens,
      subtotalCents,
      descontos,
      taxaCents,
      jaPagoCents,
      totalCents,
      trocoCents: estadoPDV.currentFecharContaStep === 3 ? trocoDasPartes() : 0,
      cliente: dadosDoCliente(clienteId, pedidoDoCliente?.cliente_nome, Math.max(0, totalCents - naoElegivel)),
      pix
    });
  }

  function coletar() {
    const fechamento = estadoPDV.refs.modalFecharConta;
    if (fechamento && !fechamento.classList.contains('hidden')) {
      telaFinal = null;
      return coletarConta();
    }
    if (estadoPDV.cart.length > 0) {
      telaFinal = null;
      return coletarCarrinho();
    }
    if (telaFinal && Date.now() < telaFinal.ate) {
      return montarEstado({ fase: 'concluido', final: telaFinal.dados });
    }
    return montarEstado({ fase: 'vazio' });
  }

  // ── Canal ───────────────────────────────────────────────────────────
  function enviar() {
    if (!vinculo) return;
    try {
      estadoPDV.displayLink?.enviar(emissor(coletar()));
    } catch (err) {
      console.warn('[Display] Falha ao publicar:', err);
    }
  }

  function publicar() {
    pixAvulso = null;
    enviar();
  }

  async function receberCadastro() {
    if (!vinculo) return;
    try {
      const { data } = await window.getSupabase().rpc('consultar_cadastro_display', {
        p_display_id: vinculo.id,
        p_dispositivo: idDoDispositivo()
      });
      // Só vale para a venda em andamento: sem carrinho, não sobra para o próximo cliente
      if (!data?.id || estadoPDV.cart.length === 0 || estadoPDV.refs.pedidoClienteId?.value) return;
      window.baristaSelecionarCliente?.(data);
      showToast(`Cliente ${data.nome} vinculado pelo display.`, 'success');
    } catch (err) {
      console.warn('[Display] Falha ao receber cadastro:', err);
    }
  }

  function aoReceber(msg) {
    if (msg?.t === 'pedir_estado') enviar();
    if (msg?.t === 'cadastro') receberCadastro();
  }

  function desligar() {
    clearInterval(estadoPDV.timers.displayBatimento);
    estadoPDV.timers.displayBatimento = null;
    estadoPDV.displayLink?.fechar();
    estadoPDV.displayLink = null;
    vinculo = null;
  }

  function ligar(display) {
    desligar();
    vinculo = { id: display.id, canal: display.canal };
    emissor = criarEmissor(idDoDispositivo());
    estadoPDV.displayLink = conectarCanal(display.canal, {
      supabase: window.getSupabase(),
      aoReceber,
      aoConectar: enviar
    });
    estadoPDV.timers.displayBatimento = setInterval(enviar, BATIMENTO_MS);
    enviar();
  }

  function atualizarBotao() {
    if (!btnDisplay) return;
    btnDisplay.classList.toggle('hidden', displays.length === 0);
    btnDisplay.classList.toggle('is-ligado', Boolean(vinculo));
    const rotulo = btnDisplay.querySelector('.display-cliente-label');
    if (rotulo) rotulo.textContent = vinculo ? 'Display ligado' : 'Display';
  }

  // Também é o que faz a revogação no Admin parar o envio
  async function recarregar() {
    try {
      const { data, error } = await window.getSupabase().rpc('listar_displays_pdv');
      if (error || !Array.isArray(data)) return;
      displays = data;
      const meu = data.length ? data.find((d) => d.pdv_dispositivo === idDoDispositivo()) : null;
      if (!meu) desligar();
      else if (vinculo?.canal !== meu.canal) ligar(meu);
      else if (estadoPDV.cart.length > 0 && !estadoPDV.refs.pedidoClienteId?.value) receberCadastro();
      atualizarBotao();
    } catch (err) {
      console.warn('[Display] Falha ao consultar displays:', err);
    }
  }

  async function escolher(displayId) {
    try {
      const { error } = await window.getSupabase().rpc('vincular_display_pdv', {
        p_display_id: displayId,
        p_dispositivo: idDoDispositivo()
      });
      if (error) throw error;
      if (!displayId) {
        // Desligar de propósito: a tela volta ao repouso antes de o canal fechar
        estadoPDV.displayLink?.enviar(emissor(montarEstado({ fase: 'vazio' })));
      }
      modal?.classList.add('hidden');
      await recarregar();
      showToast(displayId ? 'Display do cliente ligado a este PDV.' : 'Display do cliente desligado.', 'success');
    } catch (err) {
      console.warn('[Display] Falha ao vincular:', err);
      showToast('Não foi possível ligar o display. Tente de novo.', 'error');
    }
  }

  function abrirEscolha() {
    if (!modal || !lista) return;
    lista.innerHTML = displays.map((d) => {
      const meu = vinculo?.id === d.id;
      const situacao = meu ? 'ligado a este PDV' : (d.pdv_dispositivo ? 'ligado a outro PDV' : 'livre');
      return `<button type="button" class="btn btn--secondary btn--md display-cliente-opcao" data-display-id="${escapeHtml(d.id)}">${escapeHtml(d.nome)} <small>(${situacao})</small></button>`;
    }).join('');
    byId('btn-display-desligar')?.classList.toggle('hidden', !vinculo);
    modal.classList.remove('hidden');
  }

  btnDisplay?.addEventListener('click', abrirEscolha);
  byId('btn-display-fechar')?.addEventListener('click', () => modal?.classList.add('hidden'));
  byId('btn-display-desligar')?.addEventListener('click', () => escolher(null));
  lista?.addEventListener('click', (evento) => {
    const alvo = evento.target.closest('[data-display-id]');
    if (alvo) escolher(alvo.getAttribute('data-display-id'));
  });

  estadoPDV.fn.publicarDisplay = publicar;
  estadoPDV.fn.concluirNoDisplay = (dados) => {
    telaFinal = { dados, ate: Date.now() + TELA_FINAL_MS };
    clientes.clear();
    publicar();
  };
  // QR aberto pelo operador a partir de um pagamento já lançado
  estadoPDV.fn.mostrarPixNoDisplay = async (valor, txid) => {
    if (!vinculo || !window.cafeteriaPix) return;
    const cfg = await window.cafeteriaPix.obterConfigPix();
    const res = window.cafeteriaPix.gerarPayloadPix({
      chave: cfg.chave, tipo: cfg.tipoChave, recebedor: cfg.recebedor, cidade: cfg.cidade, valor, txid
    });
    if (!res.ok) return;
    pixAvulso = { payload: res.payload, valorCents: paraCents(valor) };
    enviar();
  };
  estadoPDV.fn.iniciarDisplay = () => {
    clearInterval(estadoPDV.timers.displayRecarga);
    estadoPDV.timers.displayRecarga = setInterval(recarregar, RECARGA_MS);
    return recarregar();
  };
}
