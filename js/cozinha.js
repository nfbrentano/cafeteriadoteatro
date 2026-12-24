/* =========================================================
   COZINHA.JS — Painel da Cozinha & Bar (KDS Realtime)
   ========================================================= */

// CAF-000137: regras de tempo, liberação, impressão e diff vêm só de js/utils/
import {
  isPedidoLiberadoParaKds as regraPedidoLiberado,
  obterNumeroOrigemPedido,
  calcularInicioSlaPedido,
  calcularEstadoTempoPedido as regraEstadoTempo
} from './utils/kds-regras.js';
import {
  getEstacoesPendentesImpressao,
  resumirStatusImpressaoPedido
} from './utils/impressao-trava.js';
import { calcularDiffKDS } from './utils/kds-patch.js';
import { linhaOpcoesHtml } from './utils/opcoes-produto.js';

(function () {
  'use strict';

  // Refs
  const app = document.getElementById('app');
  const loginScreen = document.getElementById('login-screen');
  const loginForm = document.getElementById('login-form');
  const loginError = document.getElementById('login-error');
  const btnLogout = document.getElementById('btn-logout');

  const listPendentes = document.getElementById('list-pendentes');
  const listPreparo = document.getElementById('list-preparo');
  const listConcluidos = document.getElementById('list-concluidos');
  const countPendentes = document.getElementById('count-pendentes');
  const countPreparo = document.getElementById('count-preparo');
  const countConcluidos = document.getElementById('count-concluidos');

  const colPendentes = document.getElementById('col-pendentes');
  const colPreparo = document.getElementById('col-preparo');
  const colConcluidos = document.getElementById('col-concluidos');
  const mcountPendentes = document.getElementById('mcount-pendentes');
  const mcountPreparo = document.getElementById('mcount-preparo');
  const mcountConcluidos = document.getElementById('mcount-concluidos');
  const mcountProducao = document.getElementById('mcount-producao');
  const btnTesteVoz = document.getElementById('btn-teste-voz');
  const kdsTabBtns = document.querySelectorAll('.kds-tab-btn');

  // CAF-000026: Elementos da Visão Consolidada de Produção
  const pedidosBoard = document.getElementById('pedidos-board');
  const viewProducao = document.getElementById('view-producao');
  const listProducao = document.getElementById('list-producao');
  const btnViewBoard = document.getElementById('btn-view-board');
  const btnViewProducao = document.getElementById('btn-view-producao');
  const topbarBadgeProducao = document.getElementById('topbar-badge-producao');
  const producaoEstacaoBadge = document.getElementById('producao-estacao-badge');
  const producaoTotalItensBadge = document.getElementById('producao-total-itens-badge');
  const btnFiltroIntervalo = document.getElementById('btn-filtro-intervalo');
  const topbarBadgeIntervalo = document.getElementById('topbar-badge-intervalo');
  let filtroIntervaloApenas = false;

  const audioAlert = document.getElementById('audio-alert');
  const audioBanner = document.getElementById('audio-banner');
  const btnAtivarAudio = document.getElementById('btn-ativar-audio');
  const btnToggleSom = document.getElementById('btn-toggle-som');
  const btnTesteImpressao = document.getElementById('btn-teste-impressao');

  // CAF-000028: Configuração de Impressão Desta Tela
  const btnConfigTela = document.getElementById('btn-config-tela');
  const modalConfigTela = document.getElementById('modal-config-tela');
  const modalConfigTelaClose = document.getElementById('modal-config-tela-close');
  const cfgAutoPrint = document.getElementById('cfg-auto-print');
  const cfgPrintEstacao = document.getElementById('cfg-print-estacao');
  const cfgDeviceName = document.getElementById('cfg-device-name');
  const cfgStatusSummary = document.getElementById('cfg-status-summary');
  const btnCfgTestarImpressao = document.getElementById('btn-cfg-testar-impressao');
  const btnCfgSalvar = document.getElementById('btn-cfg-salvar');
  const topbarPrinterStatus = document.getElementById('topbar-printer-status');

  const cancelToast = document.getElementById('cancel-toast');
  const cancelToastMsg = document.getElementById('cancel-toast-msg');
  const cancelToastClose = document.getElementById('cancel-toast-close');

  // CAF-000103: Bottom sheet de ferramentas do KDS no mobile (RF09, CA11, CA19)
  const btnKdsFerramentas = document.getElementById('btn-kds-ferramentas');
  const sheetKdsFerramentas = document.getElementById('sheet-kds-ferramentas');
  const btnCloseSheetKds = document.getElementById('btn-close-sheet-kds');

  function abrirFerramentasKds() {
    if (!sheetKdsFerramentas) return;
    btnKdsFerramentas?.setAttribute('aria-expanded', 'true');
    sheetKdsFerramentas.classList.remove('hidden');
    sheetKdsFerramentas.setAttribute('aria-hidden', 'false');
    const firstBtn = sheetKdsFerramentas.querySelector('button');
    firstBtn?.focus();
  }

  function fecharFerramentasKds() {
    if (!sheetKdsFerramentas) return;
    btnKdsFerramentas?.setAttribute('aria-expanded', 'false');
    sheetKdsFerramentas.classList.add('hidden');
    sheetKdsFerramentas.setAttribute('aria-hidden', 'true');
    btnKdsFerramentas?.focus();
  }

  btnKdsFerramentas?.addEventListener('click', () => {
    if (sheetKdsFerramentas?.classList.contains('hidden')) {
      abrirFerramentasKds();
    } else {
      fecharFerramentasKds();
    }
  });

  btnCloseSheetKds?.addEventListener('click', fecharFerramentasKds);

  sheetKdsFerramentas?.addEventListener('click', (e) => {
    if (e.target === sheetKdsFerramentas) fecharFerramentasKds();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sheetKdsFerramentas && !sheetKdsFerramentas.classList.contains('hidden')) {
      fecharFerramentasKds();
    }
  });

  // Estado
  let currentUser = null;
  let pedidos = []; // array de pedidos com itens
  let historicoPedidosRecentes = []; // CAF-000030: buffer de recall dos últimos 20 pedidos finalizados de hoje
  let mapaImpressoes = new Map(); // pedido_id -> array de logs de impressão
  let somHabilitado = true;
  let ultimoUpdatedAtConhecido = null;
  let realtimeJaConectouUmaVez = false;
  let realtimeSofreuQueda = false;
  let ultimaVerificacaoConsistenciaMs = 0;
  let verificandoConsistencia = false;

  function registrarUpdatedAtPedido(pedido) {
    if (!pedido) return;
    const ts = pedido.updated_at || pedido.created_at;
    if (!ts) return;
    const ms = new Date(ts).getTime();
    if (Number.isNaN(ms)) return;
    if (!ultimoUpdatedAtConhecido || ms > new Date(ultimoUpdatedAtConhecido).getTime()) {
      ultimoUpdatedAtConhecido = new Date(ms).toISOString();
    }
  }

  // Consulta de pedido completo compartilhada entre busca inicial e realtime
  const PEDIDO_SELECT_COMPLETO = `
    *,
    pedido_origem:pedido_origem_id (id, numero_pedido),
    pedido_itens (
      *,
      pedido_item_adicionais (*),
      pedido_item_opcoes (*),
      pedido_item_sabores (*)
    )
  `;

  // Cache de estacoes e tempos alvo (CAF-000025)
  let produtosCache = {}; // { produto_id: estacao }
  let produtosInfo = {}; // { produto_id: { estacao, tempo_alvo_min, categoria_id } }
  let categoriasInfo = {}; // { categoria_id: { estacao, tempo_alvo_min, nome } }
  let tempoAlvoPadraoMin = 15;
  let serverClockSkewMs = 0; // offset = serverTime - localTime
  const pedidosAvisadosAtraso = new Set();
  let audioCtx = null;

  async function syncServerClock() {
    try {
      const t0 = Date.now();
      if (window.cafeteriaSupabase && typeof window.cafeteriaSupabase.rpc === 'function') {
        const { data: serverTimeIso, error } = await window.cafeteriaSupabase.rpc('get_server_time');
        if (!error && serverTimeIso) {
          const serverDate = new Date(serverTimeIso).getTime();
          const roundTrip = Date.now() - t0;
          serverClockSkewMs = (serverDate + roundTrip / 2) - Date.now();
          console.log(`[KDS] Sincronização de relógio via RPC: skew = ${Math.round(serverClockSkewMs)}ms`);
          return;
        }
      }
      serverClockSkewMs = 0;
    } catch (e) {
      console.warn('[KDS] Falha na sincronização de relógio com servidor:', e);
      serverClockSkewMs = 0;
    }
  }

  window.syncServerClock = syncServerClock;
  window.getServerClockSkewMs = () => serverClockSkewMs;

  function getNowAdjusted() {
    return new Date(Date.now() + serverClockSkewMs);
  }

  function playAlertaAtrasoBeep() {
    if (!somHabilitado) return;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!audioCtx) audioCtx = new AudioContext();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }

      const now = audioCtx.currentTime;
      // Tom 1
      const osc1 = audioCtx.createOscillator();
      const gain1 = audioCtx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(880, now);
      gain1.gain.setValueAtTime(0.18, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc1.connect(gain1);
      gain1.connect(audioCtx.destination);
      osc1.start(now);
      osc1.stop(now + 0.15);

      // Tom 2 (agudo, indicando alerta)
      const osc2 = audioCtx.createOscillator();
      const gain2 = audioCtx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1174.66, now + 0.18);
      gain2.gain.setValueAtTime(0.18, now + 0.18);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc2.connect(gain2);
      gain2.connect(audioCtx.destination);
      osc2.start(now + 0.18);
      osc2.stop(now + 0.38);
    } catch (e) {
      console.warn('[KDS] Falha ao tocar beep sonoro de atraso:', e);
    }
  }

  // Desbloqueia AudioContext em qualquer clique na tela
  document.addEventListener('click', () => {
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
  }, { once: false, passive: true });

  let estacaoSelecionada = localStorage.getItem('kds_estacao') || 'todas';
  const filtroEstacao = document.getElementById('filtro-estacao');

  if (filtroEstacao) {
    filtroEstacao.value = estacaoSelecionada;
    filtroEstacao.addEventListener('change', (e) => {
      estacaoSelecionada = e.target.value;
      localStorage.setItem('kds_estacao', estacaoSelecionada);
      conhecerPedidosVisiveis(); // trocar de estação não é chegada de pedido
      renderPedidos();
    });
  }

  // -----------------------------------------------------
  // CAF-000028 & CAF-000043: CONFIGURAÇÃO DESTA TELA (IMPRESSORA & ETIQUETAS)
  // -----------------------------------------------------
  const CONFIG_STORAGE_KEY_AUTOPRINT = 'cafeteria_kds_auto_print';
  const CONFIG_STORAGE_KEY_ESTACAO = 'cafeteria_kds_print_estacao';
  const CONFIG_STORAGE_KEY_DEVICE = 'cafeteria_kds_device_name';
  const CONFIG_STORAGE_KEY_AUTO_ETIQUETA = 'cafeteria_kds_auto_etiqueta';
  const CONFIG_STORAGE_KEY_ETQ_TAMANHO = 'cafeteria_kds_etq_tamanho';
  const CONFIG_STORAGE_KEY_ETQ_GATILHO = 'cafeteria_kds_etq_gatilho';
  const CONFIG_STORAGE_KEY_ETQ_CATS_OFF = 'cafeteria_kds_etq_cats_off';

  const cfgAutoEtiqueta = document.getElementById('cfg-auto-etiqueta');
  const cfgEtiquetaTamanho = document.getElementById('cfg-etiqueta-tamanho');
  const cfgEtiquetaGatilho = document.getElementById('cfg-etiqueta-gatilho');
  const cfgEtiquetaCategoriasBox = document.getElementById('cfg-etiqueta-categorias-box');
  const btnCfgTestarEtiqueta = document.getElementById('btn-cfg-testar-etiqueta');

  function getTelaPrintConfig() {
    let catsOff = [];
    try {
      catsOff = JSON.parse(localStorage.getItem(CONFIG_STORAGE_KEY_ETQ_CATS_OFF) || '[]');
      if (!Array.isArray(catsOff)) catsOff = [];
    } catch (e) {
      catsOff = [];
    }
    return {
      autoPrint: localStorage.getItem(CONFIG_STORAGE_KEY_AUTOPRINT) === 'true',
      estacao: localStorage.getItem(CONFIG_STORAGE_KEY_ESTACAO) || 'todas',
      deviceName: localStorage.getItem(CONFIG_STORAGE_KEY_DEVICE) || ('KDS-' + Math.random().toString(36).substring(2, 6).toUpperCase()),
      autoEtiqueta: localStorage.getItem(CONFIG_STORAGE_KEY_AUTO_ETIQUETA) === 'true',
      etiquetaTamanho: localStorage.getItem(CONFIG_STORAGE_KEY_ETQ_TAMANHO) || '50x30',
      etiquetaGatilho: localStorage.getItem(CONFIG_STORAGE_KEY_ETQ_GATILHO) || 'iniciar',
      etiquetaCatsOff: catsOff
    };
  }

  function saveTelaPrintConfig(cfg) {
    localStorage.setItem(CONFIG_STORAGE_KEY_AUTOPRINT, cfg.autoPrint ? 'true' : 'false');
    localStorage.setItem(CONFIG_STORAGE_KEY_ESTACAO, cfg.estacao);
    localStorage.setItem(CONFIG_STORAGE_KEY_DEVICE, cfg.deviceName.trim());
    localStorage.setItem(CONFIG_STORAGE_KEY_AUTO_ETIQUETA, cfg.autoEtiqueta ? 'true' : 'false');
    localStorage.setItem(CONFIG_STORAGE_KEY_ETQ_TAMANHO, cfg.etiquetaTamanho || '50x30');
    localStorage.setItem(CONFIG_STORAGE_KEY_ETQ_GATILHO, cfg.etiquetaGatilho || 'iniciar');
    localStorage.setItem(CONFIG_STORAGE_KEY_ETQ_CATS_OFF, JSON.stringify(cfg.etiquetaCatsOff || []));
    updateTopbarPrinterStatusUI();
  }

  function updateTopbarPrinterStatusUI() {
    if (!topbarPrinterStatus) return;
    const cfg = getTelaPrintConfig();
    if (!cfg.autoPrint && !cfg.autoEtiqueta) {
      topbarPrinterStatus.textContent = 'Não imprime';
      topbarPrinterStatus.className = '';
      if (btnConfigTela) btnConfigTela.title = 'Esta tela não imprime automaticamente (Toque para configurar)';
    } else {
      const mapaEst = { 'todas': 'Todas', 'cozinha': 'Cozinha', 'bar': 'Bar' };
      const partes = [];
      if (cfg.autoPrint) partes.push(mapaEst[cfg.estacao] || 'Comanda');
      if (cfg.autoEtiqueta) partes.push('🏷️ Etiquetas');
      topbarPrinterStatus.textContent = partes.join(' + ');
      topbarPrinterStatus.className = 'ativo';
      if (btnConfigTela) btnConfigTela.title = `Esta tela imprime: ${partes.join(' + ')} [${cfg.deviceName}]`;
    }
  }

  function atualizarResumoConfigModal() {
    if (!cfgStatusSummary) return;
    const isAtivo = cfgAutoPrint?.checked;
    const isEtqAtivo = cfgAutoEtiqueta?.checked;
    const est = cfgPrintEstacao?.value || 'todas';
    const rawDev = cfgDeviceName?.value.trim() || 'Dispositivo sem nome';
    const safeEscape = window.escapeHtml || function (s) {
      if (s === null || s === undefined) return '';
      return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
    };
    const dev = safeEscape(rawDev);

    if (!isAtivo && !isEtqAtivo) {
      cfgStatusSummary.className = 'config-info-box inativo';
      cfgStatusSummary.innerHTML = `<strong>⚠️ Impressão automática desativada nesta tela.</strong><br>Este dispositivo só imprimirá quando alguém tocar nos botões "🖨 Comanda" ou "🏷️ Etiquetas" manualmente.`;
    } else {
      const mapaEst = { 'todas': 'Cozinha & Bar', 'cozinha': 'apenas Cozinha', 'bar': 'apenas Bar' };
      const descricoes = [];
      const estLabel = mapaEst[est] || safeEscape(est);
      const tamLabel = safeEscape(cfgEtiquetaTamanho?.value || '50x30');
      if (isAtivo) descricoes.push(`comandas de <strong>${estLabel}</strong>`);
      if (isEtqAtivo) descricoes.push(`etiquetas <strong>${tamLabel} mm</strong> (${cfgEtiquetaGatilho?.value === 'chegar' ? 'ao chegar' : 'ao iniciar preparo'})`);
      cfgStatusSummary.className = 'config-info-box';
      cfgStatusSummary.innerHTML = `<strong>✓ Impressora Ativa:</strong> Este dispositivo (<em>${dev}</em>) imprimirá automaticamente ${descricoes.join(' e ')} com trava anti-duplicação.`;
    }
  }

  function renderCategoriasEtiquetaModal(catsOff = []) {
    if (!cfgEtiquetaCategoriasBox) return;
    const entries = Object.entries(categoriasInfo || {});
    if (entries.length === 0) {
      cfgEtiquetaCategoriasBox.innerHTML = '<span style="font-size:12px; color:#aaa;">Todas as categorias ativas</span>';
      return;
    }
    const offSet = new Set(catsOff.map(String));
    cfgEtiquetaCategoriasBox.innerHTML = entries.map(([catId, info]) => {
      const checked = !offSet.has(String(catId)) ? 'checked' : '';
      const nome = window.escapeHtml ? window.escapeHtml(info.nome || catId) : (info.nome || catId);
      return `
        <label style="display:inline-flex; align-items:center; gap:5px; font-size:12px; background:rgba(255,255,255,0.08); padding:4px 8px; border-radius:4px; cursor:pointer;">
          <input type="checkbox" class="cfg-etq-cat-check" value="${catId}" ${checked} />
          <span>${nome}</span>
        </label>
      `;
    }).join('');
  }

  // CAF-000166 (RF01): a janela nunca abre por trás do menu "Ferramentas"
  function fecharFerramentasSeAbertas() {
    if (sheetKdsFerramentas && !sheetKdsFerramentas.classList.contains('hidden')) {
      fecharFerramentasKds();
    }
  }

  function abrirModalConfigTela() {
    if (!modalConfigTela) return;
    fecharFerramentasSeAbertas();
    const cfg = getTelaPrintConfig();
    if (cfgAutoPrint) cfgAutoPrint.checked = cfg.autoPrint;
    if (cfgPrintEstacao) cfgPrintEstacao.value = cfg.estacao;
    if (cfgDeviceName) cfgDeviceName.value = cfg.deviceName;
    if (cfgAutoEtiqueta) cfgAutoEtiqueta.checked = cfg.autoEtiqueta;
    if (cfgEtiquetaTamanho) cfgEtiquetaTamanho.value = cfg.etiquetaTamanho || '50x30';
    if (cfgEtiquetaGatilho) cfgEtiquetaGatilho.value = cfg.etiquetaGatilho || 'iniciar';
    renderCategoriasEtiquetaModal(cfg.etiquetaCatsOff || []);
    atualizarResumoConfigModal();
    modalConfigTela.classList.remove('hidden');
    modalConfigTelaClose?.focus();
  }

  function fecharModalConfigTela() {
    if (modalConfigTela) modalConfigTela.classList.add('hidden');
  }

  if (btnConfigTela) {
    btnConfigTela.addEventListener('click', abrirModalConfigTela);
  }
  if (modalConfigTelaClose) {
    modalConfigTelaClose.addEventListener('click', fecharModalConfigTela);
  }
  if (modalConfigTela) {
    modalConfigTela.addEventListener('click', (e) => {
      if (e.target === modalConfigTela) fecharModalConfigTela();
    });
  }

  if (cfgAutoPrint) cfgAutoPrint.addEventListener('change', atualizarResumoConfigModal);
  if (cfgPrintEstacao) cfgPrintEstacao.addEventListener('change', atualizarResumoConfigModal);
  if (cfgDeviceName) cfgDeviceName.addEventListener('input', atualizarResumoConfigModal);
  if (cfgAutoEtiqueta) cfgAutoEtiqueta.addEventListener('change', atualizarResumoConfigModal);
  if (cfgEtiquetaTamanho) cfgEtiquetaTamanho.addEventListener('change', atualizarResumoConfigModal);
  if (cfgEtiquetaGatilho) cfgEtiquetaGatilho.addEventListener('change', atualizarResumoConfigModal);

  if (btnCfgSalvar) {
    btnCfgSalvar.addEventListener('click', async () => {
      const catsOff = [];
      if (cfgEtiquetaCategoriasBox) {
        cfgEtiquetaCategoriasBox.querySelectorAll('.cfg-etq-cat-check').forEach((chk) => {
          if (!chk.checked) catsOff.push(chk.value);
        });
      }
      const novoCfg = {
        autoPrint: Boolean(cfgAutoPrint?.checked),
        estacao: cfgPrintEstacao?.value || 'todas',
        deviceName: cfgDeviceName?.value.trim() || 'KDS-TELA',
        autoEtiqueta: Boolean(cfgAutoEtiqueta?.checked),
        etiquetaTamanho: cfgEtiquetaTamanho?.value || '50x30',
        etiquetaGatilho: cfgEtiquetaGatilho?.value || 'iniciar',
        etiquetaCatsOff: catsOff
      };
      saveTelaPrintConfig(novoCfg);
      fecharModalConfigTela();

      if (novoCfg.autoPrint) {
        await verificarImpressaoPendentesAoConectar();
      }
    });
  }

  if (btnCfgTestarImpressao) {
    btnCfgTestarImpressao.addEventListener('click', () => {
      const est = cfgPrintEstacao ? cfgPrintEstacao.value : 'todas';
      const dev = cfgDeviceName ? cfgDeviceName.value.trim() : 'KDS';
      const fakePedido = {
        id: 999,
        numero_pedido: 999,
        mesa_codigo: 'TESTE M-01',
        created_at: new Date().toISOString(),
        total: 18.00,
        forma_pagamento: 'pix',
        status_pagamento: 'pago',
        criado_por_nome: dev,
        observacoes: `Configuração atual desta tela: ${est.toUpperCase()}`
      };
      const fakeItens = [
        { quantidade: 1, nome_produto: 'Café Especial (Bar)', preco_unitario: 8.00, observacoes: 'Estação Bar' },
        { quantidade: 1, nome_produto: 'Croissant Recheado (Cozinha)', preco_unitario: 10.00, observacoes: 'Estação Cozinha' }
      ];
      if (window.cafeteriaPrint) {
        Promise.resolve(window.cafeteriaPrint.printPedido(fakePedido, fakeItens, { estacao: est })).catch(() => {});
      }
    });
  }

  if (btnCfgTestarEtiqueta) {
    btnCfgTestarEtiqueta.addEventListener('click', () => {
      const tam = cfgEtiquetaTamanho ? cfgEtiquetaTamanho.value : '50x30';
      const fakePedido = {
        id: 45,
        numero_pedido: 45,
        mesa_codigo: 'BALCÃO',
        cliente_nome: 'Ana Silva',
        para_viagem: true
      };
      const fakeItens = [
        { id: 1, quantidade: 1, nome_produto: 'Cappuccino', pedido_item_adicionais: [], observacoes: '' },
        { id: 2, quantidade: 1, nome_produto: 'Cappuccino', pedido_item_adicionais: [{ nome: 'Leite vegetal' }], observacoes: 'Sem açúcar' }
      ];
      if (window.cafeteriaPrint && window.cafeteriaPrint.printEtiquetas) {
        Promise.resolve(window.cafeteriaPrint.printEtiquetas(fakePedido, fakeItens, { tamanho: tam })).catch(() => {});
      }
    });
  }

  updateTopbarPrinterStatusUI();

  // -----------------------------------------------------
  // CAF-000028, CAF-000043 & CAF-000134: TRAVA ATÔMICA, CONFIRMAÇÃO & IMPRESSÃO POR ESTAÇÃO
  // -----------------------------------------------------
  function mesclarLogImpressaoLocal(pedidoId, novoLog) {
    if (!pedidoId || !novoLog) return;
    const list = mapaImpressoes.get(pedidoId) || [];
    const ehAuto = novoLog.tipo !== 'reimpressao' && novoLog.tipo !== 'reimpressao_etiqueta';
    const idx = list.findIndex(x =>
      (novoLog.id && x.id && x.id === novoLog.id) ||
      (ehAuto && x.estacao === novoLog.estacao && x.tipo === novoLog.tipo)
    );
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...novoLog };
    } else {
      list.push(novoLog);
    }
    mapaImpressoes.set(pedidoId, list);
  }

  async function carregarLogsImpressoes(pedidoIds) {
    if (!pedidoIds || pedidoIds.length === 0) return;
    try {
      const { data, error } = await window.cafeteriaSupabase
        .from('pedido_impressoes')
        .select('id, pedido_id, estacao, tipo, impresso_em, confirmado_em, dispositivo')
        .in('pedido_id', pedidoIds);

      if (!error && data) {
        data.forEach(log => {
          mesclarLogImpressaoLocal(log.pedido_id, log);
        });
      }
    } catch (e) {
      console.warn('[KDS Impressão] Erro ao carregar logs:', e);
    }
  }

  async function requisitarTravaImpressao(pedidoId, estacao, tipo, dispositivo) {
    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('travar_impressao_pedido', {
        p_pedido_id: pedidoId,
        p_estacao: estacao,
        p_tipo: tipo,
        p_dispositivo: dispositivo
      });

      if (error) {
        console.warn('[KDS Impressão] RPC travar_impressao_pedido retornou erro:', error);
        return false;
      }
      return Boolean(data);
    } catch (e) {
      console.error('[KDS Impressão] Exceção ao requisitar trava:', e);
      return false;
    }
  }

  async function confirmarImpressao(pedidoId, estacao, tipo, dispositivo) {
    try {
      const { error } = await window.cafeteriaSupabase.rpc('confirmar_impressao_pedido', {
        p_pedido_id: pedidoId,
        p_estacao: estacao,
        p_tipo: tipo,
        p_dispositivo: dispositivo
      });
      if (error) {
        console.warn('[KDS Impressão] RPC confirmar_impressao_pedido retornou erro:', error);
        return false;
      }
    } catch (e) {
      console.error('[KDS Impressão] Exceção ao confirmar impressão:', e);
      return false;
    }

    const confirmadoEm = new Date().toISOString();
    const list = mapaImpressoes.get(pedidoId) || [];
    let atualizou = false;
    list.forEach(item => {
      if (item.estacao === estacao && item.tipo === tipo && !item.confirmado_em) {
        item.confirmado_em = confirmadoEm;
        atualizou = true;
      }
      if (tipo === 'reimpressao' && item.tipo === 'comanda' && !item.confirmado_em && (estacao === 'todas' || item.estacao === estacao)) {
        item.confirmado_em = confirmadoEm;
        atualizou = true;
      }
    });
    if (!atualizou) {
      list.push({
        estacao,
        tipo,
        impresso_em: confirmadoEm,
        confirmado_em: confirmadoEm,
        dispositivo
      });
    }
    mapaImpressoes.set(pedidoId, list);
    renderPedidos();
    return true;
  }

  function registrarImpressaoLocal(pedidoId, estacao, tipo, dispositivo, confirmadoEm = null) {
    mesclarLogImpressaoLocal(pedidoId, {
      estacao: estacao,
      tipo: tipo,
      impresso_em: new Date().toISOString(),
      confirmado_em: confirmadoEm,
      dispositivo: dispositivo
    });
    renderPedidos();
  }

  let antecedenciaKdsMin = 20;

  function isPedidoLiberadoParaKds(p) {
    return regraPedidoLiberado(p, {
      agora: getNowAdjusted().getTime(),
      antecedenciaMin: antecedenciaKdsMin
    });
  }

  function enriquecerPedidoOrigem(pedido) {
    if (!pedido || !pedido.pedido_origem_id) return pedido;
    return {
      ...pedido,
      pedido_origem_numero: obterNumeroOrigemPedido(pedido, pedidos)
    };
  }

  function filtrarItensParaEtiqueta(itens, cfg) {
    const offSet = new Set((cfg.etiquetaCatsOff || []).map(String));
    return (itens || []).filter(it => {
      if (it.cancelado) return false;
      const pInfo = produtosInfo[it.produto_id];
      const catId = pInfo ? String(pInfo.categoria_id || '') : '';
      if (catId && offSet.has(catId)) return false;
      if (catId && categoriasInfo[catId] && categoriasInfo[catId].imprimir_etiqueta === false) return false;
      return true;
    });
  }

  async function tentarTravarEImprimirEtiquetas(pedido, estacaoEspecifica = null) {
    if (!isPedidoLiberadoParaKds(pedido)) return;
    const cfg = getTelaPrintConfig();
    if (!cfg.autoEtiqueta || !window.cafeteriaPrint || !window.cafeteriaPrint.printEtiquetas) return;

    const itensValidos = filtrarItensParaEtiqueta(pedido.pedido_itens || [], cfg);
    if (itensValidos.length === 0) return;

    const itensCozinha = itensValidos.filter(it => getItemEstacao(it) === 'cozinha');
    const itensBar = itensValidos.filter(it => getItemEstacao(it) === 'bar');

    const podeCozinha = (cfg.estacao === 'todas' || cfg.estacao === 'cozinha') && (!estacaoEspecifica || estacaoEspecifica === 'cozinha') && itensCozinha.length > 0;
    const podeBar = (cfg.estacao === 'todas' || cfg.estacao === 'bar') && (!estacaoEspecifica || estacaoEspecifica === 'bar') && itensBar.length > 0;

    const trabalhos = [];

    if (podeCozinha) {
      const ok = await requisitarTravaImpressao(pedido.id, 'cozinha', 'etiqueta', cfg.deviceName);
      if (ok) {
        registrarImpressaoLocal(pedido.id, 'cozinha', 'etiqueta', cfg.deviceName, null);
        const p = Promise.resolve(window.cafeteriaPrint.printEtiquetas(pedido, itensCozinha, { tamanho: cfg.etiquetaTamanho }))
          .then(() => confirmarImpressao(pedido.id, 'cozinha', 'etiqueta', cfg.deviceName))
          .catch(err => {
            console.error('[KDS Impressão] Falha ao imprimir etiquetas cozinha:', err);
          });
        trabalhos.push(p);
      }
    }

    if (podeBar) {
      const ok = await requisitarTravaImpressao(pedido.id, 'bar', 'etiqueta', cfg.deviceName);
      if (ok) {
        registrarImpressaoLocal(pedido.id, 'bar', 'etiqueta', cfg.deviceName, null);
        const p = Promise.resolve(window.cafeteriaPrint.printEtiquetas(pedido, itensBar, { tamanho: cfg.etiquetaTamanho }))
          .then(() => confirmarImpressao(pedido.id, 'bar', 'etiqueta', cfg.deviceName))
          .catch(err => {
            console.error('[KDS Impressão] Falha ao imprimir etiquetas bar:', err);
          });
        trabalhos.push(p);
      }
    }

    if (trabalhos.length > 0) {
      await Promise.allSettled(trabalhos);
    }
  }

  async function tentarTravarEImprimir(pedido, tipo = 'comanda', itensCustom = null, estacoesFiltro = null) {
    if (!isPedidoLiberadoParaKds(pedido)) return;
    const cfg = getTelaPrintConfig();

    // Se etiquetas automáticas estiverem configuradas para "quando o pedido chega"
    if (tipo === 'comanda' && cfg.autoEtiqueta && cfg.etiquetaGatilho === 'chegar') {
      await tentarTravarEImprimirEtiquetas(pedido, null);
    }

    if (!cfg.autoPrint) return;

    const itensParaAvaliar = itensCustom || pedido.pedido_itens || [];
    if (!itensParaAvaliar || itensParaAvaliar.length === 0) return;

    const itensCozinha = itensParaAvaliar.filter(it => !it.cancelado && getItemEstacao(it) === 'cozinha');
    const itensBar = itensParaAvaliar.filter(it => !it.cancelado && getItemEstacao(it) === 'bar');

    const filtroSet = Array.isArray(estacoesFiltro) ? new Set(estacoesFiltro) : null;
    const deveImprimirCozinha = (cfg.estacao === 'todas' || cfg.estacao === 'cozinha') && (!filtroSet || filtroSet.has('cozinha')) && itensCozinha.length > 0;
    const deveImprimirBar = (cfg.estacao === 'todas' || cfg.estacao === 'bar') && (!filtroSet || filtroSet.has('bar')) && itensBar.length > 0;

    const trabalhos = [];

    if (deveImprimirCozinha) {
      const obteveTrava = await requisitarTravaImpressao(pedido.id, 'cozinha', tipo, cfg.deviceName);
      if (obteveTrava && window.cafeteriaPrint) {
        registrarImpressaoLocal(pedido.id, 'cozinha', tipo, cfg.deviceName, null);
        const p = Promise.resolve(window.cafeteriaPrint.printPedido(enriquecerPedidoOrigem(pedido), itensCozinha, {
          estacao: 'cozinha',
          isComplementar: tipo === 'adicional'
        }))
          .then(() => confirmarImpressao(pedido.id, 'cozinha', tipo, cfg.deviceName))
          .catch(err => {
            console.error('[KDS Impressão] Falha ao imprimir comanda cozinha:', err);
            renderPedidos();
          });
        trabalhos.push(p);
      }
    }

    if (deveImprimirBar) {
      const obteveTrava = await requisitarTravaImpressao(pedido.id, 'bar', tipo, cfg.deviceName);
      if (obteveTrava && window.cafeteriaPrint) {
        registrarImpressaoLocal(pedido.id, 'bar', tipo, cfg.deviceName, null);
        const p = Promise.resolve(window.cafeteriaPrint.printPedido(enriquecerPedidoOrigem(pedido), itensBar, {
          estacao: 'bar',
          isComplementar: tipo === 'adicional'
        }))
          .then(() => confirmarImpressao(pedido.id, 'bar', tipo, cfg.deviceName))
          .catch(err => {
            console.error('[KDS Impressão] Falha ao imprimir comanda bar:', err);
            renderPedidos();
          });
        trabalhos.push(p);
      }
    }

    if (trabalhos.length > 0) {
      await Promise.allSettled(trabalhos);
    }
  }

  async function verificarImpressaoPendentesAoConectar() {
    const cfg = getTelaPrintConfig();
    if (!cfg.autoPrint) return;

    const pedidosAtivos = pedidos.filter(p => (p.status === 'pendente' || p.status === 'em_preparo') && isPedidoLiberadoParaKds(p));
    for (const ped of pedidosAtivos) {
      const logs = mapaImpressoes.get(ped.id) || [];
      const estacoesPendentes = getEstacoesPendentesImpressao(ped, logs, cfg.estacao, getItemEstacao);
      if (estacoesPendentes.length > 0) {
        await tentarTravarEImprimir(ped, 'comanda', null, estacoesPendentes);
      }
    }
  }

  // Checa a cada 30s se algum pedido agendado atingiu a janela de entrada no KDS (CAF-000038)
  setInterval(() => {
    if (pedidos && pedidos.length > 0) {
      renderPedidos();
      verificarImpressaoPendentesAoConectar();
    }
  }, 30000);


  // -----------------------------------------------------
  // 1. AUTENTICAÇÃO
  // -----------------------------------------------------
  async function checkSession() {
    const { data } = await window.cafeteriaSupabase.auth.getSession();
    if (data && data.session) {
      await loadProfile(data.session.user);
    }
  }

  async function loadProfile(user) {
    const { data: perfil, error } = await window.cafeteriaSupabase
      .from('perfis')
      .select('nome, role')
      .eq('id', user.id)
      .maybeSingle();

    if (error) {
      console.error('Erro ao buscar perfil:', error);
      showKdsToast('Erro ao consultar perfil: ' + error.message, 'error');
      await window.cafeteriaSupabase.auth.signOut();
      return;
    }

    if (!perfil) {
      showKdsToast(`O usuário (${user.email || user.id}) está autenticado, mas não possui cadastro na tabela "perfis".`, 'error');
      await window.cafeteriaSupabase.auth.signOut();
      return;
    }

    if (perfil.role !== 'cozinha' && perfil.role !== 'admin') {
      showKdsToast('Acesso negado. Apenas equipe da cozinha e administradores podem usar esta tela.', 'error');
      await window.cafeteriaSupabase.auth.signOut();
      return;
    }

    currentUser = { ...user, perfil };
    document.getElementById('user-name').textContent = perfil.nome;

    loginScreen.classList.add('hidden');
    app.classList.remove('hidden');

    testAudioAutoplay();
    await syncServerClock();
    await loadProdutosECategorias();
    await fetchPedidosIniciais();
    await recuperarConclusoesRetidas();
    setupRealtime();
  }

  async function loadProdutosECategorias() {
    try {
      const [{ data: cats }, { data: prods }, { data: settings }] = await Promise.all([
        window.cafeteriaSupabase.from('categorias').select('id, estacao, tempo_alvo_min, nome'),
        window.cafeteriaSupabase.from('produtos').select('id, categoria_id, tempo_alvo_min'),
        window.cafeteriaSupabase.from('site_settings').select('key, value').eq('key', 'tempo_alvo_padrao_min').maybeSingle()
      ]);

      if (settings && settings.value) {
        const val = parseInt(settings.value, 10);
        if (!isNaN(val) && val > 0) tempoAlvoPadraoMin = val;
      }

      categoriasInfo = {};
      if (cats) {
        cats.forEach(c => {
          categoriasInfo[c.id] = {
            estacao: c.estacao || 'cozinha',
            tempo_alvo_min: (c.tempo_alvo_min !== null && c.tempo_alvo_min !== undefined) ? Number(c.tempo_alvo_min) : tempoAlvoPadraoMin,
            nome: c.nome
          };
        });
      }

      produtosCache = {};
      produtosInfo = {};
      if (prods) {
        prods.forEach(p => {
          const cat = categoriasInfo[p.categoria_id];
          const estacao = cat ? cat.estacao : 'cozinha';
          produtosCache[p.id] = estacao;
          produtosInfo[p.id] = {
            estacao: estacao,
            categoria_id: p.categoria_id,
            tempo_alvo_min: (p.tempo_alvo_min !== null && p.tempo_alvo_min !== undefined)
              ? Number(p.tempo_alvo_min)
              : (cat ? cat.tempo_alvo_min : tempoAlvoPadraoMin)
          };
        });
      }
    } catch (e) {
      console.warn('Erro ao carregar produtos/categorias para estacoes e tempos alvo:', e);
    }
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-pass').value;
    const btn = document.getElementById('login-btn');

    btn.disabled = true;
    btn.textContent = 'Autenticando...';
    loginError.textContent = '';

    const { data, error } = await window.cafeteriaSupabase.auth.signInWithPassword({ email, password });

    if (error) {
      loginError.textContent = 'Credenciais inválidas.';
      btn.disabled = false;
      btn.textContent = 'Entrar';
      return;
    }

    await loadProfile(data.user);
  });

  btnLogout.addEventListener('click', async () => {
    await gravarRetidasAgora();
    await window.cafeteriaSupabase.auth.signOut();
    window.location.reload();
  });

  // -----------------------------------------------------
  // 2. CONTROLE DE ÁUDIO (AUTOPLAY POLICY)
  // -----------------------------------------------------
  function testAudioAutoplay() {
    audioAlert.volume = 0.01;
    audioAlert.play().then(() => {
      audioAlert.pause();
      audioAlert.currentTime = 0;
      audioAlert.volume = 1.0;
      audioBanner.classList.add('hidden');
    }).catch(() => {
      // Bloqueado pelo navegador
      audioAlert.volume = 1.0;
      audioBanner.classList.remove('hidden');
    });
  }

  btnAtivarAudio.addEventListener('click', () => {
    audioAlert.currentTime = 0;
    audioAlert.play().then(() => {
      audioBanner.classList.add('hidden');
      if ('speechSynthesis' in window) {
        const unlock = new SpeechSynthesisUtterance('');
        window.speechSynthesis.speak(unlock);
      }
    }).catch(e => console.log('Erro ao tocar:', e));
  });

  btnToggleSom.addEventListener('click', () => {
    somHabilitado = !somHabilitado;
    if (somHabilitado) {
      btnToggleSom.innerHTML = '🔔 <span class="btn-label">Som Ativo</span>';
      btnToggleSom.setAttribute('aria-label', 'Som Ativo');
      btnToggleSom.style.color = '#EEE';
      playAlert();
    } else {
      btnToggleSom.innerHTML = '🔕 <span class="btn-label">Mudo</span>';
      btnToggleSom.setAttribute('aria-label', 'Som Mudo');
      btnToggleSom.style.color = '#FFA726';
    }
    indicadorMudo?.classList.toggle('hidden', somHabilitado);
  });

  // CAF-000166 (CA19): "Mudo" visível na barra superior
  const indicadorMudo = document.getElementById('kds-indicador-mudo');
  indicadorMudo?.addEventListener('click', () => btnToggleSom.click());

  function playAlert() {
    if (!somHabilitado) return;
    try {
      audioAlert.currentTime = 0;
      audioAlert.play().catch(e => console.warn('Autoplay impedido', e));
    } catch (e) { }
  }

  let filaVozKds = null;
  function getFilaVozKds() {
    if (filaVozKds) return filaVozKds;
    if (window.CafeteriaFilaVoz && typeof window.CafeteriaFilaVoz.criarFilaVoz === 'function') {
      filaVozKds = window.CafeteriaFilaVoz.criarFilaVoz({
        maxFila: 5,
        delayInicialMs: 300,
        isHabilitado: () => somHabilitado
      });
      return filaVozKds;
    }
    const fila = [];
    let falando = false;
    let timerInicio = null;
    let timerFallback = null;
    const processar = () => {
      if (falando || fila.length === 0) return;
      if (!somHabilitado || !('speechSynthesis' in window)) {
        fila.length = 0;
        return;
      }
      const msg = fila.shift();
      const utterance = new SpeechSynthesisUtterance(msg);
      utterance.lang = 'pt-BR';
      utterance.rate = 1.0;
      utterance.pitch = 1.05;
      const voices = typeof window.speechSynthesis.getVoices === 'function' ? window.speechSynthesis.getVoices() : [];
      const ptVoice = voices.find(v => v.lang && (v.lang === 'pt-BR' || v.lang.startsWith('pt')));
      if (ptVoice) utterance.voice = ptVoice;
      falando = true;
      let done = false;
      const concluir = () => {
        if (done) return;
        done = true;
        if (timerFallback) { clearTimeout(timerFallback); timerFallback = null; }
        falando = false;
        processar();
      };
      utterance.onend = concluir;
      utterance.onerror = concluir;
      timerFallback = setTimeout(concluir, 15000);
      try {
        window.speechSynthesis.speak(utterance);
      } catch (_) {
        concluir();
      }
    };
    filaVozKds = {
      enfileirar(texto) {
        const msg = String(texto || '').trim();
        if (!msg || !somHabilitado || !('speechSynthesis' in window)) return false;
        fila.push(msg);
        while (fila.length > 5) {
          const descartado = fila.shift();
          console.warn('[FilaVoz] Limite da fila atingido (5). Descartando anúncio mais antigo:', descartado);
        }
        if (!falando && !timerInicio) {
          timerInicio = setTimeout(() => {
            timerInicio = null;
            processar();
          }, 300);
        }
        return true;
      },
      limpar() {
        if (timerInicio) { clearTimeout(timerInicio); timerInicio = null; }
        if (timerFallback) { clearTimeout(timerFallback); timerFallback = null; }
        fila.length = 0;
        falando = false;
      },
      get tamanhoFila() { return fila.length; },
      get estaFalando() { return falando; }
    };
    return filaVozKds;
  }

  function chamarPedidoVoz(numeroPedido, mesaCodigo, clienteNome, paraViagem) {
    playAlert();
    if (!somHabilitado) return;
    if (!('speechSynthesis' in window)) return;

    try {
      let frase = '';
      if (typeof numeroPedido === 'object' && numeroPedido !== null) {
        frase = window.formatarChamadaVozPedido ? window.formatarChamadaVozPedido(numeroPedido) : '';
      } else if (window.formatarChamadaVozPedido) {
        frase = window.formatarChamadaVozPedido({
          numeroPedido,
          mesaCodigo,
          clienteNome,
          paraViagem
        });
      } else {
        frase = clienteNome
          ? `Atenção! Pedido da ${clienteNome}, está pronto para retirada!`
          : `Atenção! Pedido número ${numeroPedido}, da mesa ${mesaCodigo}, está pronto para retirada!`;
      }
      getFilaVozKds().enfileirar(frase);
    } catch (err) {
      console.warn('Erro ao sintetizar voz na cozinha:', err);
    }
  }

  window.cozinhaChamarPedido = function (numeroOuId, mesaCodigo, clienteNome, paraViagem) {
    if (typeof numeroOuId === 'number' && !mesaCodigo && !clienteNome) {
      const pedido = pedidos.find(p => p.id === numeroOuId);
      if (pedido) {
        return chamarPedidoVoz(pedido.numero_pedido || pedido.id, pedido.mesa_codigo, pedido.cliente_nome, pedido.para_viagem);
      }
    }
    chamarPedidoVoz(numeroOuId, mesaCodigo, clienteNome, paraViagem);
  };

  if (listConcluidos) {
    listConcluidos.addEventListener('click', (e) => {
      const btnChamar = e.target.closest('.btn-card--chamar');
      if (!btnChamar) return;
      const pedidoId = Number(btnChamar.dataset.pedidoId);
      const pedido = pedidos.find(p => p.id === pedidoId);
      if (pedido) {
        chamarPedidoVoz(pedido.numero_pedido || pedido.id, pedido.mesa_codigo, pedido.cliente_nome, pedido.para_viagem);
      }
    });
  }

  if (btnTesteVoz) {
    btnTesteVoz.addEventListener('click', () => {
      chamarPedidoVoz('10', 'Mesa 01');
    });
  }

  // -----------------------------------------------------
  // 2.1 NAVEGAÇÃO SEGMENTADA & VIEW SWITCHER (KDS) (CAF-000026)
  // -----------------------------------------------------
  let activeMobileCol = 'pendentes';
  let activeDesktopView = 'board';

  // CAF-000166 (RF02): único ponto de corte entre uma e três colunas, igual ao do CSS
  const LARGURA_TRES_COLUNAS = 900;
  const isUmaColuna = () => window.innerWidth < LARGURA_TRES_COLUNAS;

  function aplicarLayout() {
    const mostrarProducao = isUmaColuna()
      ? activeMobileCol === 'producao'
      : activeDesktopView === 'producao';
    if (pedidosBoard) pedidosBoard.classList.toggle('hidden', mostrarProducao);
    if (viewProducao) viewProducao.classList.toggle('hidden', !mostrarProducao);

    // A coluna ativa fica sempre marcada, para o board nunca ficar vazio ao mudar de largura
    const col = activeMobileCol === 'producao' ? 'pendentes' : activeMobileCol;
    if (colPendentes) colPendentes.classList.toggle('active-col', col === 'pendentes');
    if (colPreparo) colPreparo.classList.toggle('active-col', col === 'preparo');
    if (colConcluidos) colConcluidos.classList.toggle('active-col', col === 'concluidos');
  }

  function setDesktopView(viewName) {
    activeDesktopView = viewName;
    if (!isUmaColuna()) activeMobileCol = viewName === 'producao' ? 'producao' : 'pendentes';
    if (btnViewBoard) btnViewBoard.classList.toggle('active', viewName === 'board');
    if (btnViewProducao) btnViewProducao.classList.toggle('active', viewName === 'producao');
    aplicarLayout();
  }

  function setMobileCol(colName) {
    activeMobileCol = colName;
    activeDesktopView = colName === 'producao' ? 'producao' : 'board';
    kdsTabBtns.forEach(b => {
      b.classList.toggle('active', b.dataset.col === colName);
    });
    if (btnViewBoard) btnViewBoard.classList.toggle('active', activeDesktopView === 'board');
    if (btnViewProducao) btnViewProducao.classList.toggle('active', activeDesktopView === 'producao');
    aplicarLayout();
  }

  if (btnViewBoard) {
    btnViewBoard.addEventListener('click', () => setDesktopView('board'));
  }
  if (btnViewProducao) {
    btnViewProducao.addEventListener('click', () => setDesktopView('producao'));
  }
  if (btnFiltroIntervalo) {
    btnFiltroIntervalo.addEventListener('click', () => {
      filtroIntervaloApenas = !filtroIntervaloApenas;
      btnFiltroIntervalo.classList.toggle('active', filtroIntervaloApenas);
      renderPedidos();
    });
  }

  kdsTabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      setMobileCol(btn.dataset.col);
    });
  });

  window.addEventListener('resize', aplicarLayout);

  // Inicializar estado visual
  setMobileCol('pendentes');

  // -----------------------------------------------------
  // 2.2 AVISOS DO PAINEL (CAF-000166)
  // -----------------------------------------------------
  let toastTimer = null;
  cancelToastClose.addEventListener('click', () => {
    cancelToast.classList.add('hidden');
  });

  // Aviso transitório (item novo, confirmações). Cancelamentos e erros têm área própria.
  function showNovoItemToast(msg) {
    cancelToastMsg.textContent = msg;
    cancelToast.classList.add('toast--novo-item');
    cancelToast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      cancelToast.classList.add('hidden');
      cancelToast.classList.remove('toast--novo-item');
    }, 8000);
    mostrarStatusHistorico(msg, false);
  }

  function mostrarStatusHistorico(msg, ehErro) {
    const modal = document.getElementById('modal-historico-kds');
    const status = document.getElementById('historico-status');
    if (!status || !modal || modal.classList.contains('hidden')) return;
    status.textContent = msg;
    status.classList.toggle('is-erro', Boolean(ehErro));
    status.classList.remove('hidden');
  }

  // CA13: o erro permanece até ser fechado
  function mostrarErroPersistente(msg) {
    mostrarStatusHistorico(msg, true);
    const lista = document.getElementById('kds-erros');
    if (!lista) return;
    if (Array.from(lista.querySelectorAll('.kds-erro-texto')).some(el => el.dataset.msg === msg)) return;

    const linha = document.createElement('div');
    linha.className = 'kds-erro';
    const texto = document.createElement('span');
    texto.className = 'kds-erro-texto';
    texto.dataset.msg = msg;
    texto.textContent = `⛔ ERRO: ${msg}`;
    const fechar = document.createElement('button');
    fechar.type = 'button';
    fechar.className = 'btn-fechar-erro';
    fechar.textContent = 'Fechar';
    fechar.addEventListener('click', () => linha.remove());
    linha.append(texto, fechar);
    lista.prepend(linha);
  }

  // -----------------------------------------------------
  // 2.3 CANCELAMENTOS (CAF-000166 / RF06)
  // -----------------------------------------------------
  const CHAVE_AVISOS_CANCELAMENTO = 'cafeteria_kds_avisos_cancelamento';
  let avisosCancelamento = [];
  try {
    const guardados = JSON.parse(localStorage.getItem(CHAVE_AVISOS_CANCELAMENTO) || '[]');
    const inicioDoDiaMs = new Date(window.getInicioDoDiaSaoPaulo()).getTime();
    avisosCancelamento = guardados.filter(a => a && a.em >= inicioDoDiaMs);
  } catch (_) {
    avisosCancelamento = [];
  }

  function salvarAvisosCancelamento() {
    try {
      localStorage.setItem(CHAVE_AVISOS_CANCELAMENTO, JSON.stringify(avisosCancelamento));
    } catch (_) { /* armazenamento indisponível: o aviso segue na tela */ }
  }

  function renderAvisosCancelamento() {
    const lista = document.getElementById('kds-avisos-cancelamento');
    if (!lista) return;
    lista.innerHTML = avisosCancelamento.map(a => `
      <div class="kds-aviso" data-chave="${window.escapeHtml(a.chave)}">
        <span class="kds-aviso-texto">
          <strong>⚠️ ${a.tipo === 'pedido' ? 'PEDIDO CANCELADO' : 'ITEM CANCELADO'} · ${window.escapeHtml(a.mesa)} · #${window.escapeHtml(a.numero)}</strong>
          ${a.itens.map(i => `${window.escapeHtml(i.quantidade)}x ${window.escapeHtml(i.nome)}`).join(', ')}
        </span>
        <button type="button" class="btn-ciente" data-action="kds-ciente" data-chave="${window.escapeHtml(a.chave)}">Ciente</button>
      </div>
    `).join('');
  }

  function marcarCiente(chave) {
    avisosCancelamento = avisosCancelamento.filter(a => a.chave !== chave);
    salvarAvisosCancelamento();
    renderAvisosCancelamento();
  }

  function isItemDaTela(item) {
    return estacaoSelecionada === 'todas' || getItemEstacao(item) === estacaoSelecionada;
  }

  function estavaNaFilaDestaTela(pedido) {
    if (!pedido || pedido.status === 'entregue' || !isPedidoLiberadoParaKds(pedido)) return false;
    return estacaoSelecionada === 'todas' || (pedido.pedido_itens || []).some(isItemDaTela);
  }

  const resumirItem = item => ({ quantidade: item.quantidade || 1, nome: item.nome_produto || 'Item' });

  function avisarPedidoCancelado(anterior) {
    const chave = `pedido:${anterior?.id}`;
    if (!estavaNaFilaDestaTela(anterior) || avisosCancelamento.some(a => a.chave === chave)) return false;

    // Os avisos de item do mesmo pedido são absorvidos pelo aviso do pedido
    const doPedido = avisosCancelamento.filter(a => a.pedidoId === anterior.id);
    const daTela = (anterior.pedido_itens || []).filter(isItemDaTela);
    let itens = daTela.filter(i => !i.cancelado).map(resumirItem).concat(...doPedido.map(a => a.itens));
    if (itens.length === 0) itens = daTela.map(resumirItem);

    avisosCancelamento = avisosCancelamento.filter(a => a.pedidoId !== anterior.id);
    avisosCancelamento.push({
      chave,
      tipo: 'pedido',
      pedidoId: anterior.id,
      numero: anterior.numero_pedido || anterior.id,
      mesa: anterior.mesa_codigo || 'Sem mesa',
      itens,
      em: Date.now()
    });
    salvarAvisosCancelamento();
    renderAvisosCancelamento();
    return true;
  }

  function avisarItemCancelado(pedido, item) {
    if (!pedido || !item || !isPedidoLiberadoParaKds(pedido) || !isItemDaTela(item)) return false;
    const chave = `item:${item.id}`;
    if (avisosCancelamento.some(a => a.chave === chave || a.chave === `pedido:${pedido.id}`)) return false;
    avisosCancelamento.push({
      chave,
      tipo: 'item',
      pedidoId: pedido.id,
      numero: pedido.numero_pedido || pedido.id,
      mesa: pedido.mesa_codigo || 'Sem mesa',
      itens: [resumirItem(item)],
      em: Date.now()
    });
    salvarAvisosCancelamento();
    renderAvisosCancelamento();
    return true;
  }

  // Compara a cópia da tela com a do servidor: não depende de payload.old completo
  function compararCancelamentos(anterior, novo) {
    if (!anterior || !novo) return;
    let houve = false;
    if (novo.status === 'cancelado') {
      retirarPedidoDasRetidas(anterior.id);
      houve = avisarPedidoCancelado(anterior);
    } else {
      (novo.pedido_itens || []).forEach(item => {
        if (!item.cancelado) return;
        const antes = (anterior.pedido_itens || []).find(i => i.id === item.id);
        if (antes && !antes.cancelado && avisarItemCancelado(novo, antes)) houve = true;
      });
    }
    if (houve) playAlert();
  }

  async function conferirPedidosRemovidos(removidos) {
    if (!removidos || removidos.length === 0) return;
    const { data, error } = await window.cafeteriaSupabase
      .from('pedidos')
      .select(PEDIDO_SELECT_COMPLETO)
      .in('id', removidos.map(p => p.id));
    if (error || !Array.isArray(data)) return;
    data.forEach(novo => compararCancelamentos(removidos.find(p => p.id === novo.id), novo));
  }

  renderAvisosCancelamento();

  // -----------------------------------------------------
  // 2.4 PEDIDO NOVO AINDA NÃO VISTO (CAF-000166 / RF07)
  // -----------------------------------------------------
  const pedidosConhecidos = new Set();
  const pedidosNaoVistos = new Set();
  let cargaInicialConcluida = false;

  function isChegadaParaEstaTela(pedido) {
    if (pedido.status !== 'pendente' && pedido.status !== 'em_preparo') return false;
    if (!isPedidoLiberadoParaKds(pedido)) return false;
    return (pedido.pedido_itens || []).some(i => !i.cancelado && !i.pronto_em && isItemDaTela(i));
  }

  function conhecerPedidosVisiveis() {
    pedidos.filter(isChegadaParaEstaTela).forEach(p => pedidosConhecidos.add(p.id));
  }

  // Cobre pedido novo, aprovação/pagamento e agendado que entra na janela: alerta uma única vez
  function avaliarChegadas() {
    if (!cargaInicialConcluida) return;
    let novas = 0;
    pedidos.forEach(p => {
      if (pedidosConhecidos.has(p.id) || !isChegadaParaEstaTela(p)) return;
      pedidosConhecidos.add(p.id);
      pedidosNaoVistos.add(p.id);
      novas++;
    });
    pedidosNaoVistos.forEach(id => {
      const p = pedidos.find(x => x.id === id);
      if (!p || !isChegadaParaEstaTela(p)) pedidosNaoVistos.delete(id);
    });
    if (novas > 0) playAlert();
  }

  function atualizarDestaqueNovos() {
    const colunas = new Set();
    document.querySelectorAll('.pedido-card').forEach(card => {
      const novo = pedidosNaoVistos.has(Number(card.getAttribute('data-pedido-id')));
      card.classList.toggle('pedido-card--novo', novo);
      if (novo) colunas.add(card.getAttribute('data-tipo'));
      else card.querySelector('.badge-pedido-novo')?.remove();
    });
    [
      ['pendente', 'pendentes', colPendentes],
      ['em_preparo', 'preparo', colPreparo],
      ['concluido', 'concluidos', colConcluidos]
    ].forEach(([tipo, col, coluna]) => {
      document.querySelector(`.kds-tab-btn[data-col="${col}"]`)?.classList.toggle('tem-novo', colunas.has(tipo));
      coluna?.querySelector('.column-header')?.classList.toggle('tem-novo', colunas.has(tipo));
    });
  }

  function marcarVisto(pedidoId) {
    if (pedidosNaoVistos.delete(pedidoId)) atualizarDestaqueNovos();
  }

  // -----------------------------------------------------
  // 3. BUSCA DE PEDIDOS (Pendentes, Preparo e Concluídos do Dia)
  // -----------------------------------------------------
  function adicionarHistoricoRecente(pedido) {
    if (!pedido) return;
    const idx = historicoPedidosRecentes.findIndex(p => p.id === pedido.id);
    if (idx >= 0) {
      historicoPedidosRecentes[idx] = pedido;
    } else {
      historicoPedidosRecentes.unshift(pedido);
    }
    // Ordenar decrescente pelo horário de conclusão mais recente
    historicoPedidosRecentes.sort((a, b) => {
      const dataA = new Date(a.concluido_em || a.updated_at || a.created_at).getTime();
      const dataB = new Date(b.concluido_em || b.updated_at || b.created_at).getTime();
      return dataB - dataA;
    });
    if (historicoPedidosRecentes.length > 20) {
      historicoPedidosRecentes.length = 20;
    }
    const modalHist = document.getElementById('modal-historico-kds');
    if (modalHist && !modalHist.classList.contains('hidden')) {
      renderHistoricoModal();
    }
  }

  async function fetchPedidosIniciais() {
    // Buscar pedidos pendentes e em preparo, mais todos os pedidos concluídos e entregues do dia atual (fuso de SP)
    const inicioDoDia = window.getInicioDoDiaSaoPaulo();

    const { data: pedidosData, error } = await window.cafeteriaSupabase
      .from('pedidos')
      .select(PEDIDO_SELECT_COMPLETO)
      .or(`status.in.(pendente,em_preparo),and(status.in.(concluido,entregue),created_at.gte.${inicioDoDia})`)
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Erro ao buscar pedidos da cozinha:', error);
      return;
    }

    const todos = pedidosData || [];

    // CAF-000030: Buffer de histórico recente (últimos 20 finalizados/entregues de hoje para recall)
    historicoPedidosRecentes = todos
      .filter(p => (p.status === 'concluido' || p.status === 'entregue'))
      .sort((a, b) => {
        const dataA = new Date(a.concluido_em || a.updated_at || a.created_at).getTime();
        const dataB = new Date(b.concluido_em || b.updated_at || b.created_at).getTime();
        return dataB - dataA;
      })
      .slice(0, 20);

    // CAF-000166: cancelamentos ocorridos enquanto a tela não recebia eventos
    const anteriores = pedidos;
    anteriores.forEach(a => compararCancelamentos(a, todos.find(p => p.id === a.id)));
    const sumidos = calcularDiffKDS(anteriores, todos).removidos;

    // CAF-000030: Coluna "Prontos" enxuta: pedidos entregues saem do board ativo
    pedidos = todos.filter(p => p.status !== 'entregue');
    todos.forEach(registrarUpdatedAtPedido);
    if (!ultimoUpdatedAtConhecido) {
      ultimoUpdatedAtConhecido = getNowAdjusted().toISOString();
    }
    ultimaVerificacaoConsistenciaMs = Date.now();

    if (pedidos.length > 0) {
      await carregarLogsImpressoes(pedidos.map(p => p.id));
    }
    if (!cargaInicialConcluida) {
      conhecerPedidosVisiveis();
      cargaInicialConcluida = true;
    }
    renderPedidos();
    await conferirPedidosRemovidos(sumidos);
    await verificarImpressaoPendentesAoConectar();
  }

  // -----------------------------------------------------
  // 4. RENDERIZAÇÃO DAS 3 COLUNAS
  // -----------------------------------------------------

  function getItemEstacao(item) {
    return item.estacao || produtosCache[item.produto_id] || 'cozinha';
  }

  function getItemTempoAlvoMin(item) {
    const pInfo = produtosInfo[item.produto_id];
    if (pInfo && pInfo.tempo_alvo_min !== null && pInfo.tempo_alvo_min !== undefined) {
      return Number(pInfo.tempo_alvo_min);
    }
    const catId = pInfo?.categoria_id || item.categoria_id;
    if (catId && categoriasInfo[catId]?.tempo_alvo_min !== null && categoriasInfo[catId]?.tempo_alvo_min !== undefined) {
      return Number(categoriasInfo[catId].tempo_alvo_min);
    }
    return tempoAlvoPadraoMin;
  }

  function getPedidoTempoAlvoMin(pedido, estacaoFiltro) {
    const itens = (pedido.pedido_itens || []).filter(i => !i.cancelado);
    let itensEstacao = itens;
    if (estacaoFiltro && estacaoFiltro !== 'todas') {
      itensEstacao = itens.filter(i => getItemEstacao(i) === estacaoFiltro);
    }
    if (itensEstacao.length === 0) itensEstacao = itens;
    if (itensEstacao.length === 0) return tempoAlvoPadraoMin;

    let maxAlvo = 0;
    itensEstacao.forEach(i => {
      const alvo = getItemTempoAlvoMin(i);
      if (alvo > maxAlvo) maxAlvo = alvo;
    });
    return maxAlvo || tempoAlvoPadraoMin;
  }

  function calcularEstadoTempoPedido(pedido, agora = getNowAdjusted()) {
    return regraEstadoTempo(pedido, {
      agora,
      alvoMin: getPedidoTempoAlvoMin(pedido, estacaoSelecionada),
      antecedenciaMin: antecedenciaKdsMin
    });
  }

  function getPedidoEstacaoInfo(pedido) {
    const itens = (pedido.pedido_itens || []).filter(i => !i.cancelado);
    let barTotal = 0, barProntos = 0;
    let cozinhaTotal = 0, cozinhaProntos = 0;

    itens.forEach(item => {
      const est = getItemEstacao(item);
      if (est === 'bar') {
        barTotal++;
        if (item.pronto_em) barProntos++;
      } else {
        cozinhaTotal++;
        if (item.pronto_em) cozinhaProntos++;
      }
    });

    const temBar = barTotal > 0;
    const temCozinha = cozinhaTotal > 0;
    const barConcluido = temBar && (barProntos === barTotal);
    const cozinhaConcluido = temCozinha && (cozinhaProntos === cozinhaTotal);
    const pedidoMisto = temBar && temCozinha;

    return {
      barTotal,
      barProntos,
      temBar,
      barConcluido,
      cozinhaTotal,
      cozinhaProntos,
      temCozinha,
      cozinhaConcluido,
      pedidoMisto,
      totalItens: itens.length,
      totalProntos: barProntos + cozinhaProntos
    };
  }

  // CAF-000166 (RF04): mantém na mesma posição o card que a pessoa estava vendo
  function capturarAncora(container) {
    if (!container || container.scrollTop <= 0) return null;
    const topo = container.getBoundingClientRect().top;
    const visiveis = Array.from(container.querySelectorAll('.pedido-card'))
      .map(card => ({ id: card.id, rect: card.getBoundingClientRect() }))
      .filter(c => c.rect.bottom > topo)
      .map(c => ({ id: c.id, offset: c.rect.top - topo }));
    return { scrollTop: container.scrollTop, visiveis };
  }

  function restaurarAncora(container, ancora) {
    if (!ancora) return;
    for (const { id, offset } of ancora.visiveis) {
      const card = container.querySelector(`#${id}`);
      if (!card) continue;
      const delta = (card.getBoundingClientRect().top - container.getBoundingClientRect().top) - offset;
      if (delta) container.scrollTop += delta;
      return;
    }
    container.scrollTop = ancora.scrollTop;
  }

  function isPedidoDeIntervalo(p) {
    return p.is_intervalo === true || Boolean(p.observacoes && p.observacoes.toLowerCase().includes('intervalo'));
  }

  function renderPedidos() {
    aplicarConclusoesRetidas();
    avaliarChegadas();

    const ocultos = { pendente: 0, em_preparo: 0, concluido: 0 };
    let pendentes = [];
    let preparo = [];
    let concluidos = [];

    const countIntervalo = pedidos.filter(p => p.status !== 'cancelado' && isPedidoDeIntervalo(p)).length;
    if (topbarBadgeIntervalo) topbarBadgeIntervalo.textContent = countIntervalo;

    pedidos.forEach(p => {
      if (p.status === 'cancelado') return;
      if (!isPedidoLiberadoParaKds(p)) return;

      const info = getPedidoEstacaoInfo(p);
      let destino = null;

      if (estacaoSelecionada === 'todas') {
        if (p.status === 'pendente') destino = 'pendente';
        else if (p.status === 'em_preparo') destino = 'em_preparo';
        else if (p.status === 'concluido') destino = 'concluido';
      } else {
        const isBar = estacaoSelecionada === 'bar';
        const temMinhaEstacao = isBar ? info.temBar : info.temCozinha;
        const minhaEstacaoConcluida = isBar ? info.barConcluido : info.cozinhaConcluido;

        // Se o pedido não tem itens desta estação:
        if (!temMinhaEstacao) return;

        if (p.status === 'concluido') destino = 'concluido';
        else if (p.status === 'entregue') return; // Pedidos entregues vão apenas para o histórico/recall
        else if (minhaEstacaoConcluida) destino = 'concluido'; // Prontos com o selo "Aguardando outra estação"
        else if (p.status === 'pendente') destino = 'pendente';
        else destino = 'em_preparo';
      }
      if (!destino) return;

      if (filtroIntervaloApenas && !isPedidoDeIntervalo(p)) {
        ocultos[destino]++;
        return;
      }
      if (destino === 'pendente') pendentes.push(p);
      else if (destino === 'em_preparo') preparo.push(p);
      else concluidos.push(p);
    });

    const agora = getNowAdjusted();
    const sortFn = (a, b) => {
      // 1. Prioridade (CAF-000029): 1 vem antes de 0
      const pA = Number(a.prioridade || 0);
      const pB = Number(b.prioridade || 0);
      if (pA !== pB) return pB - pA; // prioritário no topo

      // 2. Semáforo / Tempo restante (CAF-000025 / CAF-000134)
      const tA = calcularEstadoTempoPedido(a, agora).restanteMs;
      const tB = calcularEstadoTempoPedido(b, agora).restanteMs;
      if (tA !== tB) return tA - tB; // quem estoura antes aparece primeiro
      return calcularInicioSlaPedido(a, antecedenciaKdsMin) - calcularInicioSlaPedido(b, antecedenciaKdsMin);
    };

    pendentes.sort(sortFn);
    preparo.sort(sortFn);

    concluidos.sort((a, b) => new Date(b.concluido_em || b.updated_at || b.created_at) - new Date(a.concluido_em || a.updated_at || a.created_at));

    // Limpa avisos de pedidos que já saíram do board
    const activeIds = new Set(pedidos.map(p => String(p.id)));
    for (const id of pedidosAvisadosAtraso) {
      if (!activeIds.has(id)) pedidosAvisadosAtraso.delete(id);
    }

    countPendentes.textContent = pendentes.length;
    countPreparo.textContent = preparo.length;
    countConcluidos.textContent = concluidos.length;

    if (mcountPendentes) mcountPendentes.textContent = pendentes.length;
    if (mcountPreparo) mcountPreparo.textContent = preparo.length;
    if (mcountConcluidos) mcountConcluidos.textContent = concluidos.length;

    const listas = [listPendentes, listPreparo, listConcluidos];
    const ancoras = listas.map(capturarAncora);

    renderList(pendentes, listPendentes, 'pendente', ocultos.pendente);
    renderList(preparo, listPreparo, 'em_preparo', ocultos.em_preparo);
    renderList(concluidos, listConcluidos, 'concluido', ocultos.concluido);

    listas.forEach((lista, i) => restaurarAncora(lista, ancoras[i]));

    // CAF-000026: Renderizar visão consolidada de produção (totais por produto)
    renderProducaoConsolidada();

    // CAF-000029: Atualizar destaque visual do foco por teclado / bump bar
    atualizarDestaqueFoco();
    atualizarDestaqueNovos();
  }

  function htmlColunaVazia(tipo, ocultos) {
    if (ocultos > 0) {
      return `<div class="empty-state empty-state--filtro">
        <p>${ocultos} pedido${ocultos === 1 ? ' oculto' : 's ocultos'} pelo filtro Intervalo.</p>
        <button type="button" class="btn-limpar-filtro" data-action="kds-limpar-filtro">Limpar filtro</button>
      </div>`;
    }
    const msgs = {
      'pendente': 'Nenhum pedido pendente.',
      'em_preparo': 'Nenhum pedido em preparo.',
      'concluido': 'Nenhum pedido pronto no momento.'
    };
    return `<div class="empty-state">${msgs[tipo]}</div>`;
  }

  function renderList(list, container, tipo, ocultos = 0) {
    if (list.length === 0) {
      container.innerHTML = htmlColunaVazia(tipo, ocultos);
      return;
    }

    // CAF-000030: Reconciliação incremental de nós do DOM sem container.innerHTML = ''
    const emptyStateEl = container.querySelector('.empty-state');
    if (emptyStateEl) emptyStateEl.remove();

    const agora = getNowAdjusted();
    const validIds = new Set(list.map(p => p.id));

    // Remover cards que não pertencem mais a esta lista
    Array.from(container.children).forEach(child => {
      if (child.classList.contains('pedido-card')) {
        const id = Number(child.getAttribute('data-pedido-id'));
        if (!validIds.has(id)) {
          child.remove();
        }
      }
    });

    let currentDomIndex = 0;

    list.forEach(pedido => {
      const estadoTempo = calcularEstadoTempoPedido(pedido, agora);
      const atrasadoClass = estadoTempo.isAtrasado ? 'atrasado' : '';
      let tempoStr = `⏱ ${estadoTempo.mm}:${estadoTempo.ss} / ${estadoTempo.alvoMin} min`;
      if (estadoTempo.isAtrasado) {
        tempoStr += ` <span class="badge-atrasado">ATRASADO</span>`;
      }

      // Filtrar itens pela estação selecionada (se não for "todas")
      let itensDaEstacao = [];
      let itensOutraEstacaoCount = 0;

      if (pedido.pedido_itens && pedido.pedido_itens.length > 0) {
        pedido.pedido_itens.forEach(item => {
          const itemEstacao = getItemEstacao(item);

          if (estacaoSelecionada === 'todas' || estacaoSelecionada === itemEstacao) {
            itensDaEstacao.push(item);
          } else {
            itensOutraEstacaoCount++;
          }
        });
      }

      if (estacaoSelecionada !== 'todas' && itensDaEstacao.length === 0 && tipo !== 'concluido') {
        return; // não mostra o pedido se ele não tem itens para esta estação
      }

      const info = getPedidoEstacaoInfo(pedido);
      const isBar = estacaoSelecionada === 'bar';
      const isCozinha = estacaoSelecionada === 'cozinha';
      const aguardandoOutraEstacao = (estacaoSelecionada !== 'todas') && (pedido.status !== 'concluido' && pedido.status !== 'entregue');

      // Contagem de progresso: da estação quando filtrado, ou global
      let totalItems = 0;
      let readyItems = 0;
      if (estacaoSelecionada === 'todas') {
        totalItems = info.totalItens;
        readyItems = info.totalProntos;
      } else if (isBar) {
        totalItems = info.barTotal;
        readyItems = info.barProntos;
      } else {
        totalItems = info.cozinhaTotal;
        readyItems = info.cozinhaProntos;
      }
      let progressHtml = totalItems > 0 && tipo !== 'concluido' ? `<div class="pedido-progress">${readyItems}/${totalItems} itens</div>` : '';

      // Indicador de status por estação
      let estacaoStatusHtml = '';
      if (info.pedidoMisto) {
        if (isBar) {
          if (info.barConcluido && !info.cozinhaConcluido) {
            estacaoStatusHtml = `<div class="estacao-status-tag tag--aguardando">Bar: pronto ✓ · aguardando Cozinha</div>`;
          } else if (!info.barConcluido && info.cozinhaConcluido) {
            estacaoStatusHtml = `<div class="estacao-status-tag tag--aviso">Cozinha: pronta ✓ · Bar em preparo</div>`;
          } else if (info.barConcluido && info.cozinhaConcluido) {
            estacaoStatusHtml = `<div class="estacao-status-tag tag--sucesso">Bar e Cozinha prontos ✓</div>`;
          } else {
            estacaoStatusHtml = `<div class="estacao-status-tag tag--misto">Bar e Cozinha em preparo</div>`;
          }
        } else if (isCozinha) {
          if (info.cozinhaConcluido && !info.barConcluido) {
            estacaoStatusHtml = `<div class="estacao-status-tag tag--aguardando">Cozinha: pronta ✓ · aguardando Bar</div>`;
          } else if (!info.cozinhaConcluido && info.barConcluido) {
            estacaoStatusHtml = `<div class="estacao-status-tag tag--aviso">Bar: pronto ✓ · Cozinha em preparo</div>`;
          } else if (info.cozinhaConcluido && info.barConcluido) {
            estacaoStatusHtml = `<div class="estacao-status-tag tag--sucesso">Bar e Cozinha prontos ✓</div>`;
          } else {
            estacaoStatusHtml = `<div class="estacao-status-tag tag--misto">Bar e Cozinha em preparo</div>`;
          }
        } else {
          // Filtro "Todas"
          const barStr = info.temBar ? (info.barConcluido ? 'Bar: pronto ✓' : `Bar: ${info.barProntos}/${info.barTotal}`) : '';
          const cozStr = info.temCozinha ? (info.cozinhaConcluido ? 'Cozinha: pronta ✓' : `Cozinha: ${info.cozinhaProntos}/${info.cozinhaTotal}`) : '';
          estacaoStatusHtml = `<div class="estacao-status-tag tag--info">${[barStr, cozStr].filter(Boolean).join(' · ')}</div>`;
        }
      }

      let itensHtml = '';
      let novosPendentesCount = 0;

      // CAF-000152: Alergias e Restrições Alimentares do Cliente
      const alergiasLista = Array.isArray(pedido.alergias_cliente) ? [...pedido.alergias_cliente] : [];
      if (alergiasLista.length === 0 && pedido.observacoes) {
        const match = pedido.observacoes.match(/alergia[:\s\/]+([^\n\r|]+)/i);
        if (match && match[1]) {
          alergiasLista.push(match[1].trim());
        }
      }
      const textoAlergias = (window.AlergenicosUtils && typeof window.AlergenicosUtils.formatarAlergiasTexto === 'function')
        ? window.AlergenicosUtils.formatarAlergiasTexto(alergiasLista)
        : alergiasLista.join(', ');
      const temAlergia = Boolean(textoAlergias);

      if (itensDaEstacao.length > 0) {
        itensDaEstacao.forEach(item => {
          const isCancelado = item.cancelado;
          const isCortesia = item.cortesia_de_item_id ? true : false;
          const isLancadoDepois = Boolean(item.lancado_depois);
          const isNovoNaoPronto = isLancadoDepois && !item.pronto_em && !isCancelado;

          if (isNovoNaoPronto) {
            novosPendentesCount++;
          }

          let cancelLabel = isCancelado ? '<span class="item-tag">CANCELADO</span>' : '';
          let cortesiaLabel = isCortesia && !isCancelado ? '<span class="item-tag">CORTESIA</span>' : '';
          let horaLancamentoStr = item.created_at ? new Date(item.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
          let novoLabel = isNovoNaoPronto ? `<span class="badge-item-novo" title="Item adicionado após o envio">NOVO${horaLancamentoStr ? ' ' + horaLancamentoStr : ''}</span>` : '';
          let prontoClass = item.pronto_em ? 'is-pronto' : '';
          let lancadoDepoisClass = isNovoNaoPronto ? 'is-lancado-depois' : '';
          let checkHtml = item.pronto_em ? '<span class="check-icon">✓</span>' : '';

          const isClickable = !isCancelado && (tipo !== 'concluido' || aguardandoOutraEstacao);
          let actionClass = isClickable ? 'is-clickable' : '';
          let dataActionAttr = isClickable ? `data-action="kds-toggle-item" data-pedido-id="${pedido.id}" data-item-id="${item.id}" data-pronto="${item.pronto_em ? 'true' : 'false'}"` : '';

          const obsItemHtml = item.observacoes
            ? `<div class="item-obs-badge">⚠️ Obs: ${window.escapeHtml(item.observacoes)}</div>`
            : '';

          let adicHtml = '';
          if (item.pedido_item_adicionais && item.pedido_item_adicionais.length > 0) {
            adicHtml = item.pedido_item_adicionais.map(ad =>
              `<div class="item-adicional">+ ${window.escapeHtml(ad.nome || ad.nome_adicional)}</div>`
            ).join('');
          }

          let saboresHtml = '';
          if (item.pedido_item_sabores && item.pedido_item_sabores.length === 2) {
            saboresHtml = `<div class="item-sabores">
              ½ ${window.escapeHtml(item.pedido_item_sabores[0].nome)} <br/>
              ½ ${window.escapeHtml(item.pedido_item_sabores[1].nome)}
            </div>`;
          }

          const btnEtiquetaItemHtml = !isCancelado
            ? `<button type="button" class="btn-item-etiqueta" data-action="kds-imprimir-etiqueta-item" data-pedido-id="${pedido.id}" data-item-id="${item.id}" title="Imprimir etiqueta deste item" aria-label="Imprimir etiqueta deste item">🏷</button>`
            : '';

          const alergiaItemHtml = temAlergia
            ? `<div class="item-alergia-badge">⚠️ ALERGIA: ${window.escapeHtml(textoAlergias.toUpperCase())}</div>`
            : '';

          itensHtml += `
            <div class="item-row ${actionClass} ${prontoClass} ${lancadoDepoisClass} ${isCancelado ? 'is-cancelado' : ''}" ${dataActionAttr}>
              <div class="item-main" style="display:flex; align-items:center; gap:6px; width:100%;">
                <span class="item-qty">${item.quantidade}x</span>
                <span class="item-name">${checkHtml}${window.escapeHtml(item.nome_produto)} ${cortesiaLabel} ${novoLabel} ${cancelLabel}</span>
                ${btnEtiquetaItemHtml}
              </div>
              ${saboresHtml}
              ${linhaOpcoesHtml(item.pedido_item_opcoes, window.escapeHtml, 'item-opcoes')}
              ${adicHtml}
              ${alergiaItemHtml}
              ${obsItemHtml}
            </div>
          `;
        });

        if (itensOutraEstacaoCount > 0) {
          itensHtml += `<div class="item-outra-estacao">+ ${itensOutraEstacaoCount} item(s) de outra estação</div>`;
        }
      } else {
        itensHtml = '<div class="item-nenhum">Nenhum item para esta estação...</div>';
      }

      const isPrioritario = pedido.prioridade === 1;
      const prioridadeBadgeHtml = isPrioritario
        ? `<span class="badge-prioridade-kds" data-action="kds-toggle-prioridade" data-pedido-id="${pedido.id}" title="Prioridade ativa! Motivo: ${window.escapeHtml(pedido.prioridade_motivo || 'Espetáculo')}. Clique para alterar.">⚡ PRIORIDADE${pedido.prioridade_motivo ? ': ' + window.escapeHtml(pedido.prioridade_motivo) : ''}</span>`
        : '';
      const btnPrioridadeHtml = `
        <button type="button" class="btn-card--prioridade btn--icon ${isPrioritario ? 'is-active' : ''}" data-action="kds-toggle-prioridade" data-pedido-id="${pedido.id}" title="${isPrioritario ? 'Remover prioridade' : 'Marcar como prioritário'}" aria-label="${isPrioritario ? 'Remover prioridade do pedido' : 'Marcar pedido como prioritário'}">
          ⚡ ${isPrioritario ? 'Prioritário' : 'Priorizar'}
        </button>
      `;

      const isCardFocado = modoTeclado && cardFocadoId === pedido.id;
      const isNaoVisto = pedidosNaoVistos.has(pedido.id);
      let card = document.getElementById(`pedido-card-${pedido.id}`);
      if (!card) {
        card = document.createElement('div');
        card.id = `pedido-card-${pedido.id}`;
        card.addEventListener('click', (e) => {
          marcarVisto(pedido.id);
          if (!e.target.closest('button') && !e.target.closest('input')) {
            definirCardFocado(tipo, pedido.id);
          }
        });
      }
      card.className = `pedido-card ${isNaoVisto ? 'pedido-card--novo' : ''} ${estadoTempo.semaforo} ${estadoTempo.isPulsing ? 'pulso-alerta' : ''} ${isPrioritario ? 'pedido-card--prioritario' : ''} ${temAlergia ? 'pedido-card--com-alergia' : ''} ${isCardFocado ? 'is-keyboard-focused' : ''}`;
      card.setAttribute('data-pedido-id', pedido.id);
      card.setAttribute('data-created-at', pedido.created_at);
      card.setAttribute('data-sla-inicio', estadoTempo.inicioSlaIso);
      card.setAttribute('data-alvo-min', estadoTempo.alvoMin);
      card.setAttribute('data-tipo', tipo);
      card.setAttribute('data-status', pedido.status);
      card.setAttribute('data-concluido-em', pedido.concluido_em || pedido.updated_at || '');
      card.tabIndex = 0;
      card.setAttribute('role', 'region');
      card.setAttribute('aria-label', `Pedido ${pedido.numero_pedido || pedido.id} da mesa ${pedido.mesa_codigo}`);

      // Badge de status de impressão por estação com confirmação (CAF-000028 / CAF-000134)
      const logsImpressao = mapaImpressoes.get(pedido.id) || [];
      const resumoImpressao = resumirStatusImpressaoPedido(pedido, logsImpressao, estacaoSelecionada, getItemEstacao);

      let badgeImpressaoHtml = '';
      if (resumoImpressao.confirmada && resumoImpressao.ultimoLogConfirmado) {
        const ultimoLog = resumoImpressao.ultimoLogConfirmado;
        const tsRef = ultimoLog.confirmado_em || ultimoLog.impresso_em;
        const horaStr = new Date(tsRef).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        const disp = ultimoLog.dispositivo ? ` por ${window.escapeHtml(ultimoLog.dispositivo)}` : '';
        const tipoLabel = ultimoLog.tipo === 'adicional' ? ' (adicional)' : (ultimoLog.tipo === 'reimpressao' ? ' (reimpr.)' : '');
        badgeImpressaoHtml = `<span class="badge-impressao badge-impressao--ok" data-status-impressao="impresso" title="Comanda emitida às ${horaStr}${disp}${tipoLabel}">🖨 ${horaStr}</span>`;
      } else if (tipo !== 'concluido') {
        badgeImpressaoHtml = `<span class="badge-impressao badge-impressao--pendente" data-status-impressao="nao-impresso" title="Comanda desta estação ainda não confirmada">⚠ Não impresso</span>`;
      }

      const mostrarBotaoReimprimirAlerta = !resumoImpressao.confirmada && tipo !== 'concluido';
      const btnComandaHtml = mostrarBotaoReimprimirAlerta
        ? `<button type="button" class="btn-card--print btn--icon btn-card--reimprimir-alerta" data-action="kds-reimprimir" data-pedido-id="${pedido.id}" title="Reimprimir Comanda" aria-label="Reimprimir Comanda">🖨 Reimprimir</button>`
        : `<button type="button" class="btn-card--print btn--icon" data-action="kds-reimprimir" data-pedido-id="${pedido.id}" title="${tipo === 'concluido' ? 'Reimprimir Comanda' : 'Imprimir Comanda'}" aria-label="${tipo === 'concluido' ? 'Reimprimir Comanda' : 'Imprimir Comanda'}">🖨 Comanda</button>`;

      let botoesHtml = '';
      if (tipo === 'pendente') {
        botoesHtml = `
          <div class="card-tools" style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            ${btnComandaHtml}
            <button type="button" class="btn-card--print btn--icon" data-action="kds-imprimir-etiquetas" data-pedido-id="${pedido.id}" title="Imprimir Etiquetas de Copo/Embalagem" aria-label="Imprimir Etiquetas de Copo/Embalagem">🏷 Etiquetas</button>
            ${btnPrioridadeHtml}
          </div>
          <div class="footer-actions">
            <button type="button" class="btn-card btn-card--preparo btn--primary btn--full" data-action="kds-iniciar-preparo" data-pedido-id="${pedido.id}" aria-label="Iniciar Preparo">
               Iniciar Preparo
            </button>
          </div>
        `;
      } else if (tipo === 'em_preparo') {
        const btnLabel = estacaoSelecionada === 'todas'
          ? 'Pronto! (Concluir)'
          : (isBar ? 'Pronto! (Bar)' : 'Pronto! (Cozinha)');
        botoesHtml = `
          <div class="card-tools" style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            ${btnComandaHtml}
            <button type="button" class="btn-card--print btn--icon" data-action="kds-imprimir-etiquetas" data-pedido-id="${pedido.id}" title="Imprimir Etiquetas de Copo/Embalagem" aria-label="Imprimir Etiquetas de Copo/Embalagem">🏷 Etiquetas</button>
            ${btnPrioridadeHtml}
          </div>
          <div class="footer-actions">
            <button type="button" class="btn-card btn-card--concluir btn--primary btn--full" data-action="kds-concluir-preparo" data-pedido-id="${pedido.id}" aria-label="${btnLabel}">
              ${btnLabel}
            </button>
          </div>
        `;
      } else {
        // Concluído (ou Concluído nesta estação)
        const gravando = temConclusaoRetida(pedido.id);
        const podeChamar = !gravando && (pedido.status === 'concluido' || pedido.status === 'entregue');
        const botaoChamar = podeChamar ? `
          <button type="button" class="btn-card btn-card--chamar btn--primary btn--full" data-pedido-id="${pedido.id}" title="Chamar pelo celular" aria-label="Chamar Pedido">
            📢 Chamar
          </button>
        ` : `
          <button type="button" class="btn-card btn-card--chamar btn-card--disabled btn--full" disabled title="${gravando ? 'A conclusão ainda pode ser desfeita' : 'Aguardando conclusão de todas as estações'}" aria-label="${gravando ? 'Aguardando gravação da conclusão' : 'Aguardando conclusão de outras estações'}">
            ⏳ ${gravando ? 'Gravando…' : 'Aguardando'}
          </button>
        `;

        botoesHtml = `
          <div class="card-tools" style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            ${btnComandaHtml}
            <button type="button" class="btn-card--print btn--icon" data-action="kds-imprimir-etiquetas" data-pedido-id="${pedido.id}" title="Reimprimir Etiquetas" aria-label="Reimprimir Etiquetas">🏷 Etiquetas</button>
            ${btnPrioridadeHtml}
          </div>
          <div class="footer-actions">
            ${botaoChamar}
            <button type="button" class="btn-card btn-card--desfazer btn--ghost" data-action="kds-desfazer-preparo" data-pedido-id="${pedido.id}" aria-label="Desfazer conclusão">
              ↩ Desfazer
            </button>
          </div>
        `;
      }

      const alertaAlergiaHtml = temAlergia
        ? `<div class="kds-alerta-alergia" role="alert" style="background:#d32f2f; color:#ffffff; font-size:16px; padding:6px 10px; border-radius:4px; font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">⚠️ ALERGIA: ${window.escapeHtml(textoAlergias.toUpperCase())}</div>`
        : '';

      const obsHtml = pedido.observacoes
        ? `<div class="pedido-obs">📝 Obs Geral: ${window.escapeHtml(pedido.observacoes)}</div>`
        : '';

      const operadorStr = pedido.criado_por_nome ? `Atendente: ${pedido.criado_por_nome}` : 'Atendimento';

      const badgeEntregue = pedido.status === 'entregue' ? '<span style="background:#ddd; color:#333; font-size:12px; padding:2px 6px; border-radius:4px; margin-left:8px; vertical-align:middle;">ENTREGUE NA MESA</span>' : '';

      const viagemTag = pedido.para_viagem ? `<span style="background:#fff3cd; color:#856404; padding:2px 6px; border-radius:4px; font-size:12px; margin-left:8px; font-weight:bold;">🥡 VIAGEM</span>` : '';
      const nomeClienteHtml = pedido.cliente_nome ? `<div style="font-size:18px; font-weight:bold; color:var(--marrom-escuro); margin-bottom: 6px; padding: 0 16px; overflow-wrap:anywhere;">${window.escapeHtml(pedido.cliente_nome)}</div>` : '';

      const seloAguardando = aguardandoOutraEstacao
        ? `<span class="badge-aguardando-estacao">⏳ Aguardando ${isBar ? 'Cozinha' : 'Bar'}</span>`
        : '';

      let retiradaBadgeHtml = '';
      if (pedido.retirada_em) {
        const dtRet = new Date(pedido.retirada_em);
        if (!Number.isNaN(dtRet.getTime())) {
          let retHora = '';
          try {
            retHora = dtRet.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
          } catch (_) {
            retHora = dtRet.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          }
          retiradaBadgeHtml = `<span class="badge-retirada-kds" title="Horário agendado de retirada">🕒 Retirada ${retHora}</span>`;
        }
      }

      const badgeNovos = novosPendentesCount > 0
        ? `<span class="badge-novos-kds">+${novosPendentesCount} itens novos</span>`
        : '';

      const isAdicional = Boolean(pedido.pedido_origem_id || pedido.is_adicional);
      const refOrigemNumero = obterNumeroOrigemPedido(pedido, pedidos);
      const mesaEscapada = window.escapeHtml(pedido.mesa_codigo);
      const mesaHeaderStr = isAdicional
        ? `➕ ADICIONAL — Mesa ${mesaEscapada} (ref. #${window.escapeHtml(refOrigemNumero)}) <span class="pedido-numero">#${window.escapeHtml(pedido.numero_pedido || pedido.id)}</span>`
        : `${mesaEscapada} <span class="pedido-numero">(#${window.escapeHtml(pedido.numero_pedido || pedido.id)})</span>`;

      card.innerHTML = `
        <div class="pedido-header">
          <div class="pedido-mesa">${mesaHeaderStr} ${isNaoVisto ? '<span class="badge-pedido-novo">NOVO PEDIDO</span>' : ''} ${viagemTag} ${badgeEntregue} ${seloAguardando} ${badgeNovos} ${prioridadeBadgeHtml} ${badgeImpressaoHtml} ${retiradaBadgeHtml} ${window.theaterMode ? window.theaterMode.formatIntervalBadge(pedido) : ''}</div>
          ${progressHtml}
          <div class="pedido-tempo ${estadoTempo.semaforo} ${atrasadoClass}">${tempoStr}</div>
        </div>
        ${estacaoStatusHtml}
        ${alertaAlergiaHtml}
        ${nomeClienteHtml}
        <div class="pedido-operador">${operadorStr}</div>
        <div class="pedido-itens" ${pedido.status === 'entregue' ? 'style="opacity: 0.6;"' : ''}>
          ${itensHtml}
        </div>
        ${obsHtml}
        <div class="pedido-footer">
          ${botoesHtml}
        </div>
      `;

      // CAF-000030: Posicionar card mantendo a ordem sem recriar nós nem resetar scroll
      const targetChild = container.children[currentDomIndex];
      if (targetChild !== card) {
        container.insertBefore(card, targetChild || null);
      }
      currentDomIndex++;
    });

    if (currentDomIndex === 0 && list.length > 0) {
      container.innerHTML = htmlColunaVazia(tipo, ocultos);
    }
  }

  // --- Cronômetro de Alta Performance (1s) e Semáforo (CAF-000025) ---
  function updateTimers() {
    if (typeof document === 'undefined') return;
    if (!currentUser) return;
    const agora = getNowAdjusted();
    const cards = document.querySelectorAll('.pedido-card[data-tipo="pendente"], .pedido-card[data-tipo="em_preparo"]');
    if (!cards || cards.length === 0) return;

    cards.forEach(card => {
      const inicioSlaStr = card.getAttribute('data-sla-inicio') || card.getAttribute('data-created-at');
      const alvoMin = parseFloat(card.getAttribute('data-alvo-min')) || tempoAlvoPadraoMin;
      const pedidoId = card.getAttribute('data-pedido-id');
      if (!inicioSlaStr) return;

      const { mm, ss, semaforo, isAtrasado, isPulsing } = regraEstadoTempo(
        { created_at: inicioSlaStr },
        { agora, alvoMin }
      );

      // Beep sonoro opcional apenas ao estourar o prazo
      if (isAtrasado && !pedidosAvisadosAtraso.has(pedidoId)) {
        pedidosAvisadosAtraso.add(pedidoId);
        playAlertaAtrasoBeep();
      }

      // Atualiza classes do card sem re-renderizar
      if (!card.classList.contains(semaforo)) {
        card.classList.remove('semaforo-verde', 'semaforo-amarelo', 'semaforo-vermelho');
        card.classList.add(semaforo);
      }
      if (isPulsing) {
        if (!card.classList.contains('pulso-alerta')) card.classList.add('pulso-alerta');
      } else {
        if (card.classList.contains('pulso-alerta')) card.classList.remove('pulso-alerta');
      }

      const elTempo = card.querySelector('.pedido-tempo');
      if (elTempo) {
        const atrasadoBadge = isAtrasado ? '<span class="badge-atrasado">ATRASADO</span>' : '';
        const novoTexto = `⏱ ${mm}:${ss} / ${alvoMin} min ${atrasadoBadge}`;
        if (elTempo.innerHTML !== novoTexto) {
          elTempo.className = `pedido-tempo ${semaforo} ${isAtrasado ? 'atrasado' : ''}`;
          elTempo.innerHTML = novoTexto;
        }
      }
    });
  }

  // 1. Atualizar contadores de tempo (mm:ss) a cada 1 segundo (ultra leve)
  setInterval(() => {
    if (currentUser) updateTimers();
  }, 1000);

  // 2. Re-ordenação periódica do board por tempo restante a cada 30 segundos
  setInterval(() => {
    if (currentUser) renderPedidos();
  }, 30000);

  // -----------------------------------------------------
  // 4.1 VISÃO CONSOLIDADA DE PRODUÇÃO (CAF-000026)
  // -----------------------------------------------------
  let gruposProducaoAtivos = new Map();

  function renderProducaoConsolidada() {
    if (!listProducao) return;

    gruposProducaoAtivos.clear();

    // 1. Filtrar pedidos em aberto (pendente e em_preparo)
    // CAF-000166 (CA23): mesma liberação (e mesmo filtro) do board
    const pedidosAbertos = pedidos.filter(p =>
      (p.status === 'pendente' || p.status === 'em_preparo') &&
      isPedidoLiberadoParaKds(p) &&
      (!filtroIntervaloApenas || isPedidoDeIntervalo(p))
    );

    let totalItensEmAberto = 0;

    pedidosAbertos.forEach(pedido => {
      const itens = (pedido.pedido_itens || []).filter(item => {
        if (item.cancelado) return false;
        if (item.pronto_em) return false;
        if (estacaoSelecionada !== 'todas') {
          const itemEstacao = getItemEstacao(item);
          if (itemEstacao !== estacaoSelecionada) return false;
        }
        return true;
      });

      itens.forEach(item => {
        const qty = Number(item.quantidade) || 1;
        totalItensEmAberto += qty;

        // Chave: produto_id + adicionais ordenados + sabores + observação
        const produtoId = String(item.produto_id || item.nome_produto || 'item');

        // Adicionais ordenados
        const adicList = (item.pedido_item_adicionais || [])
          .map(a => (a.nome || a.nome_adicional || a.adicional_id || '').trim())
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b));
        const adicKey = adicList.join('|');

        // CAF-000143: opções diferentes são preparos diferentes
        const opcaoKey = (item.pedido_item_opcoes || []).map(o => o.nome).sort((a, b) => a.localeCompare(b)).join('|');

        // Sabores ordenados (meio a meio)
        const saborList = (item.pedido_item_sabores || [])
          .map(s => (s.nome || s.produto_id || '').trim())
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b));
        const saborKey = saborList.join('|');

        // Observação limpa (segrega se houver obs específica)
        const obs = (item.observacoes || '').trim();
        const obsKey = obs.toLowerCase();

        const groupKey = `${produtoId}:::${adicKey}:::${saborKey}:::${obsKey}:::${opcaoKey}`;

        if (!gruposProducaoAtivos.has(groupKey)) {
          gruposProducaoAtivos.set(groupKey, {
            key: groupKey,
            produtoId: item.produto_id,
            nomeProduto: item.nome_produto || 'Produto',
            adicionais: item.pedido_item_adicionais || [],
            sabores: item.pedido_item_sabores || [],
            opcoes: item.pedido_item_opcoes || [],
            observacao: obs,
            quantidadeTotal: 0,
            itemIds: [],
            pedidosOrigemMap: new Map(),
            maisAntigoCreatedAt: new Date(pedido.created_at).getTime()
          });
        }

        const group = gruposProducaoAtivos.get(groupKey);
        group.quantidadeTotal += qty;
        group.itemIds.push(item.id);

        const pTime = new Date(pedido.created_at).getTime();
        if (pTime < group.maisAntigoCreatedAt) {
          group.maisAntigoCreatedAt = pTime;
        }

        if (!group.pedidosOrigemMap.has(pedido.id)) {
          group.pedidosOrigemMap.set(pedido.id, {
            pedidoId: pedido.id,
            mesaCodigo: pedido.mesa_codigo,
            clienteNome: pedido.cliente_nome,
            paraViagem: pedido.para_viagem,
            numeroPedido: pedido.numero_pedido || pedido.id,
            status: pedido.status,
            quantidade: 0
          });
        }
        const pOrigem = group.pedidosOrigemMap.get(pedido.id);
        pOrigem.quantidade += qty;
      });
    });

    // Atualizar badges de quantidade
    if (topbarBadgeProducao) topbarBadgeProducao.textContent = totalItensEmAberto;
    if (mcountProducao) mcountProducao.textContent = totalItensEmAberto;
    if (producaoTotalItensBadge) {
      producaoTotalItensBadge.textContent = `${totalItensEmAberto} item${totalItensEmAberto === 1 ? '' : 's'} a fazer`;
    }

    if (producaoEstacaoBadge) {
      const mapaEstacao = {
        'todas': 'Todas as Estações',
        'bar': 'Estação: Bar',
        'cozinha': 'Estação: Cozinha'
      };
      producaoEstacaoBadge.textContent = mapaEstacao[estacaoSelecionada] || 'Todas as Estações';
    }

    // Ordenar grupos pelo pedido mais antigo (FIFO)
    const gruposOrdenados = Array.from(gruposProducaoAtivos.values()).sort((a, b) => {
      return a.maisAntigoCreatedAt - b.maisAntigoCreatedAt;
    });

    if (gruposOrdenados.length === 0 && filtroIntervaloApenas) {
      const ocultosProducao = pedidos.filter(p =>
        (p.status === 'pendente' || p.status === 'em_preparo') && isPedidoLiberadoParaKds(p) && !isPedidoDeIntervalo(p)
      ).length;
      if (ocultosProducao > 0) {
        listProducao.innerHTML = htmlColunaVazia('pendente', ocultosProducao);
        return;
      }
    }

    if (gruposOrdenados.length === 0) {
      listProducao.innerHTML = `
        <div class="producao-empty">
          <span class="producao-empty-icon">🎉</span>
          <h3 class="producao-empty-title">Tudo pronto na produção!</h3>
          <p class="producao-empty-desc">Nenhum item pendente de preparo para a estação selecionada no momento.</p>
        </div>
      `;
      return;
    }

    const rolagemProducao = listProducao.scrollTop;
    listProducao.innerHTML = '';

    gruposOrdenados.forEach(group => {
      const card = document.createElement('div');
      card.className = 'producao-card';

      // Sabores (meio a meio)
      let saboresHtml = '';
      if (group.sabores && group.sabores.length === 2) {
        saboresHtml = `
          <div class="producao-sabores">
            ½ ${window.escapeHtml(group.sabores[0].nome)} · ½ ${window.escapeHtml(group.sabores[1].nome)}
          </div>
        `;
      }

      // Adicionais
      let adicionaisHtml = '';
      if (group.adicionais && group.adicionais.length > 0) {
        adicionaisHtml = `
          <div class="producao-adicionais">
            ${group.adicionais.map(ad => `<span class="producao-adicional-tag">+ ${window.escapeHtml(ad.nome || ad.nome_adicional || '')}</span>`).join('')}
          </div>
        `;
      }

      // Observação
      let obsHtml = '';
      if (group.observacao) {
        obsHtml = `
          <div class="producao-obs-box">
            ⚠️ <strong>Obs:</strong> ${window.escapeHtml(group.observacao)}
          </div>
        `;
      }

      // Chips de pedidos de origem
      const chipsHtml = Array.from(group.pedidosOrigemMap.values()).map(orig => {
        let desc = orig.paraViagem
          ? `🥡 ${orig.clienteNome ? window.escapeHtml(orig.clienteNome) + ' ' : ''}#${orig.numeroPedido}`
          : `${orig.mesaCodigo} #${orig.numeroPedido}`;
        if (orig.quantidade > 1) {
          desc += ` (${orig.quantidade}x)`;
        }
        return `<button type="button" class="origem-chip" data-action="kds-focar-pedido" data-pedido-id="${orig.pedidoId}" title="Ver pedido #${orig.numeroPedido}">${desc}</button>`;
      }).join('');

      card.innerHTML = `
        <div class="producao-qty-box" title="${group.quantidadeTotal} unidade(s) no total">
          ${group.quantidadeTotal}×
        </div>
        <div class="producao-details">
          <div class="producao-prod-nome">${window.escapeHtml(group.nomeProduto)}</div>
          ${saboresHtml}
          ${linhaOpcoesHtml(group.opcoes, window.escapeHtml, 'producao-opcoes')}
          ${adicionaisHtml}
          ${obsHtml}
          <div class="producao-origens-box">
            <span class="producao-origens-label">Pedidos de origem (${group.pedidosOrigemMap.size}):</span>
            <div class="producao-origens-chips">
              ${chipsHtml}
            </div>
          </div>
        </div>
        <div class="producao-action">
          <button type="button" class="btn-marcar-grupo" data-group-key="${window.escapeHtml(group.key)}" data-action="kds-marcar-grupo">
            ✓ Marcar ${group.quantidadeTotal} como pronto${group.quantidadeTotal > 1 ? 's' : ''}
          </button>
        </div>
      `;

      listProducao.appendChild(card);
    });
    listProducao.scrollTop = rolagemProducao;
  }

  window.focarPedidoDoChip = function (pedidoId) {
    const p = pedidos.find(item => item.id === pedidoId);
    if (!p) return;

    if (isUmaColuna()) {
      const colName = p.status === 'pendente' ? 'pendentes' : 'preparo';
      setMobileCol(colName);
    } else {
      setDesktopView('board');
    }

    setTimeout(() => {
      const card = document.getElementById(`pedido-card-${pedidoId}`) || document.querySelector(`.pedido-card[data-pedido-id="${pedidoId}"]`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('pedido-card--focus-highlight');
        setTimeout(() => {
          card.classList.remove('pedido-card--focus-highlight');
        }, 2500);
      }
    }, 60);
  };

  // -----------------------------------------------------
  // 4.2 AÇÕES DE PREPARO COM "DESFAZER" (CAF-000166 / RF05)
  // A conclusão de um pedido só é gravada depois da janela de desfazer (D02), para o
  // cliente não ser avisado antes. A gravação retida fica no localStorage até confirmar.
  // -----------------------------------------------------
  const JANELA_DESFAZER_MS = 8000;
  const CHAVE_CONCLUSOES_RETIDAS = 'cafeteria_kds_conclusoes_retidas';
  const VALIDADE_CONCLUSAO_MS = 12 * 60 * 60 * 1000;
  const retidas = new Map(); // id -> gravação retida ou em andamento
  const acoes = []; // pilha das ações desfazíveis desta sessão
  let sequenciaAcao = 0;
  let paginaSaindo = false;
  let recuperandoRetidas = false;

  function lerRetidasGuardadas() {
    try {
      const lista = JSON.parse(localStorage.getItem(CHAVE_CONCLUSOES_RETIDAS) || '[]');
      return Array.isArray(lista) ? lista : [];
    } catch (_) {
      return [];
    }
  }

  function escreverRetidas(lista) {
    try {
      localStorage.setItem(CHAVE_CONCLUSOES_RETIDAS, JSON.stringify(lista));
    } catch (e) {
      console.warn('[KDS] Não foi possível guardar a conclusão pendente:', e);
    }
  }

  function guardarRetida(op) {
    const { id, via, pedidoIds, itemIds, estacao, em, por, criadoMs, rotulo } = op;
    const lista = lerRetidasGuardadas().filter(x => x.id !== id);
    lista.push({ id, via, pedidoIds, itemIds, estacao, em, por, criadoMs, rotulo });
    escreverRetidas(lista);
  }

  function apagarRetida(id) {
    escreverRetidas(lerRetidasGuardadas().filter(x => x.id !== id));
  }

  function temConclusaoRetida(pedidoId) {
    return Array.from(retidas.values()).some(op => op.pedidoIds.includes(pedidoId));
  }

  function recalcularStatusLocal(pedido, agoraIso) {
    const info = getPedidoEstacaoInfo(pedido);
    if (info.totalItens > 0 && info.totalProntos === info.totalItens) {
      if (pedido.status !== 'concluido' && pedido.status !== 'entregue') {
        pedido.status = 'concluido';
        pedido.concluido_em = agoraIso;
      }
    } else if (pedido.status === 'concluido') {
      pedido.status = 'em_preparo';
      pedido.concluido_em = null;
    } else if (pedido.status === 'pendente' && info.totalProntos > 0) {
      pedido.status = 'em_preparo';
      if (!pedido.iniciado_em) pedido.iniciado_em = agoraIso;
    }
  }

  // Dados recém-buscados ainda não têm a conclusão retida: reaplica antes de desenhar
  function aplicarConclusoesRetidas() {
    retidas.forEach(op => {
      pedidos.forEach(p => {
        if (!op.pedidoIds.includes(p.id)) return;
        (p.pedido_itens || []).forEach(it => {
          if (op.itemIds.includes(it.id) && !it.cancelado && !it.pronto_em) {
            it.pronto_em = op.em;
            it.pronto_por = op.por;
          }
        });
        recalcularStatusLocal(p, op.em);
      });
    });
  }

  async function executarGravacao(op) {
    try {
      if (op.via === 'iniciar') {
        const { error } = await window.cafeteriaSupabase.rpc('iniciar_estacao', {
          p_pedido_id: op.pedidoIds[0],
          p_estacao: op.estacao
        });
        return error;
      }

      if (op.via === 'estacao') {
        const p = pedidos.find(x => x.id === op.pedidoIds[0]);
        // Item lançado durante a retenção não pode ser dado como pronto pela RPC
        const temItemForaDaAcao = p && (p.pedido_itens || []).some(i =>
          !i.cancelado && !i.pronto_em && !op.itemIds.includes(i.id) &&
          (!op.estacao || getItemEstacao(i) === op.estacao)
        );
        if (!temItemForaDaAcao) {
          const { error } = await window.cafeteriaSupabase.rpc('concluir_estacao', {
            p_pedido_id: op.pedidoIds[0],
            p_estacao: op.estacao
          });
          return error;
        }
      }

      const atualizacao = window.cafeteriaSupabase
        .from('pedido_itens')
        .update({ pronto_em: op.em, pronto_por: op.por });
      const { error } = await (op.itemIds.length === 1
        ? atualizacao.eq('id', op.itemIds[0])
        : atualizacao.in('id', op.itemIds));
      return error;
    } catch (e) {
      return e;
    }
  }

  // Grava agora; resolve true se o servidor aceitou
  function gravarOp(op) {
    if (op.gravando) return op.gravando;
    clearTimeout(op.timer);
    op.gravando = (async () => {
      const error = await executarGravacao(op);
      if (!error) {
        if (op.retida) {
          retidas.delete(op.id);
          apagarRetida(op.id);
          renderPedidos();
        }
        return true;
      }
      // Página fechando: a conclusão continua guardada e é gravada na próxima abertura
      if (op.retida && paginaSaindo) return false;
      if (op.retida) {
        retidas.delete(op.id);
        apagarRetida(op.id);
      }
      reverterAcaoComErro(op.acao, error);
      return false;
    })();
    return op.gravando;
  }

  function gravarRetidasAgora() {
    return Promise.all(Array.from(retidas.values()).map(gravarOp));
  }

  async function recuperarConclusoesRetidas() {
    if (recuperandoRetidas) return;
    recuperandoRetidas = true;
    try {
      const guardadas = lerRetidasGuardadas().filter(op => !retidas.has(op.id));
      const vencidas = guardadas.filter(op => Date.now() - op.criadoMs > VALIDADE_CONCLUSAO_MS);
      vencidas.forEach(op => {
        apagarRetida(op.id);
        mostrarErroPersistente(`Uma conclusão antiga não foi gravada e expirou: ${op.rotulo}. Confira o pedido.`);
      });
      const pendentes = guardadas.filter(op => !vencidas.includes(op));
      if (pendentes.length === 0) return;

      const { data, error } = await window.cafeteriaSupabase
        .from('pedidos')
        .select('id, status')
        .in('id', pendentes.flatMap(op => op.pedidoIds));
      if (error) {
        mostrarErroPersistente('Há conclusões ainda não gravadas. Nova tentativa quando a conexão voltar.');
        return;
      }

      for (const op of pendentes) {
        const aindaValem = op.pedidoIds.some(id => (data || []).some(p => p.id === id && p.status !== 'cancelado' && p.status !== 'entregue'));
        if (aindaValem) {
          const erroGravacao = await executarGravacao(op);
          if (erroGravacao) {
            mostrarErroPersistente(`Ainda não foi possível gravar: ${op.rotulo}. Nova tentativa quando a conexão voltar.`);
            continue;
          }
          op.pedidoIds.forEach(scheduleIncrementalFetch);
        }
        apagarRetida(op.id);
      }
    } finally {
      recuperandoRetidas = false;
    }
  }

  window.addEventListener('beforeunload', () => { paginaSaindo = true; });
  window.addEventListener('pageshow', () => { paginaSaindo = false; });
  window.addEventListener('pagehide', () => {
    paginaSaindo = true;
    gravarRetidasAgora();
  });

  function fotografarItem(pedido, item) {
    return {
      pedidoId: pedido.id,
      itemId: item.id,
      antes: {
        pronto_em: item.pronto_em || null,
        pronto_por: item.pronto_por || null,
        iniciado_em: item.iniciado_em || null
      }
    };
  }

  function fotografarPedido(pedido) {
    return {
      pedidoId: pedido.id,
      numero: pedido.numero_pedido || pedido.id,
      antes: {
        status: pedido.status,
        concluido_em: pedido.concluido_em || null,
        iniciado_em: pedido.iniciado_em || null
      }
    };
  }

  function novaAcao(tipo, rotulo) {
    sequenciaAcao += 1;
    return {
      id: `${Date.now()}-${sequenciaAcao}`,
      tipo,
      rotulo,
      estacaoTela: estacaoSelecionada,
      criadaMs: Date.now(),
      itens: [],
      pedidos: [],
      desfeita: false
    };
  }

  function removerBarraDesfazer(acao) {
    clearTimeout(acao.barraTimer);
    acao.barra?.remove();
    acao.barra = null;
  }

  function registrarAcao(acao) {
    acoes.push(acao);
    if (acoes.length > 50) acoes.shift();

    const lista = document.getElementById('kds-desfazer');
    if (!lista) return;
    const barra = document.createElement('div');
    barra.className = 'kds-desfazer';
    barra.dataset.acaoId = acao.id;
    const texto = document.createElement('span');
    texto.className = 'kds-desfazer-texto';
    texto.textContent = acao.rotulo;
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'btn-desfazer-acao';
    botao.textContent = '↩ Desfazer';
    botao.setAttribute('data-action', 'kds-desfazer-acao');
    botao.setAttribute('data-acao-id', acao.id);
    botao.setAttribute('aria-label', `Desfazer: ${acao.rotulo}`);
    barra.append(texto, botao);
    lista.prepend(barra);
    acao.barra = barra;
    acao.barraTimer = setTimeout(() => removerBarraDesfazer(acao), JANELA_DESFAZER_MS);
  }

  // alvos: [{ pedido, itens }] com os itens que ainda não estavam prontos
  function marcarItensProntos({ tipo, rotulo, via, estacao, alvos }) {
    const agoraIso = new Date().toISOString();
    const por = currentUser ? currentUser.id : null;
    const acao = novaAcao(tipo, rotulo);

    alvos.forEach(({ pedido, itens }) => {
      const foto = fotografarPedido(pedido);
      itens.forEach(item => {
        acao.itens.push(fotografarItem(pedido, item));
        item.pronto_em = agoraIso;
        item.pronto_por = por;
      });
      recalcularStatusLocal(pedido, agoraIso);

      const info = getPedidoEstacaoInfo(pedido);
      const estacaoFechada = estacaoSelecionada === 'bar'
        ? info.barConcluido
        : (estacaoSelecionada === 'cozinha' ? info.cozinhaConcluido : false);
      foto.concluiu = pedido.status === 'concluido' && foto.antes.status !== 'concluido';
      foto.fechou = foto.concluiu || estacaoFechada;
      acao.pedidos.push(foto);
      marcarVisto(pedido.id);
    });

    const op = {
      id: acao.id,
      via,
      viaOriginal: via,
      pedidoIds: alvos.map(a => a.pedido.id),
      itemIds: acao.itens.map(i => i.itemId),
      estacao,
      em: agoraIso,
      por,
      criadoMs: acao.criadaMs,
      rotulo,
      acao,
      // Sem rede não há o que segurar: grava já e devolve o card se falhar
      retida: navigator.onLine !== false && acao.pedidos.some(p => p.concluiu)
    };
    acao.op = op;
    registrarAcao(acao);

    if (op.retida) {
      retidas.set(op.id, op);
      guardarRetida(op);
      op.timer = setTimeout(() => gravarOp(op), JANELA_DESFAZER_MS);
      renderPedidos();
      return Promise.resolve();
    }

    renderPedidos();
    return gravarOp(op);
  }

  // Tira itens das gravações ainda retidas; o que não conclui mais nada é gravado na hora
  function retirarItensDasRetidas(itemIds) {
    retidas.forEach(op => {
      if (op.gravando) return;
      const restantes = op.itemIds.filter(id => !itemIds.includes(id));
      if (restantes.length === op.itemIds.length) return;
      op.itemIds = restantes;
      op.via = 'itens';

      const afetados = pedidos.filter(p => op.pedidoIds.includes(p.id) &&
        (p.pedido_itens || []).some(i => restantes.includes(i.id)));
      if (restantes.length === 0) {
        clearTimeout(op.timer);
        retidas.delete(op.id);
        apagarRetida(op.id);
        return;
      }
      if (afetados.length > 0) op.pedidoIds = afetados.map(p => p.id);
      guardarRetida(op);
      const aindaConclui = afetados.some(p => (p.pedido_itens || [])
        .every(i => i.cancelado || i.pronto_em || restantes.includes(i.id)));
      if (!aindaConclui) gravarOp(op);
    });
  }

  function retirarPedidoDasRetidas(pedidoId) {
    const p = pedidos.find(x => x.id === pedidoId);
    if (p) retirarItensDasRetidas((p.pedido_itens || []).map(i => i.id));
  }

  function acharPedidoLocal(pedidoId) {
    return pedidos.find(p => p.id === pedidoId) || historicoPedidosRecentes.find(p => p.id === pedidoId);
  }

  function restaurarEstadoLocal(itens, fotos) {
    itens.forEach(({ pedidoId, itemId, antes }) => {
      const item = (acharPedidoLocal(pedidoId)?.pedido_itens || []).find(i => i.id === itemId);
      if (item) Object.assign(item, antes);
    });

    fotos.forEach(({ pedidoId, antes }) => {
      const p = acharPedidoLocal(pedidoId);
      if (!p) return;
      const info = getPedidoEstacaoInfo(p);
      let status = antes.status;
      if (info.totalItens > 0 && info.totalProntos === info.totalItens) {
        status = 'concluido';
      } else if (status === 'concluido') {
        status = 'em_preparo';
      } else if (status === 'pendente' && (p.pedido_itens || []).some(i => !i.cancelado && (i.pronto_em || i.iniciado_em))) {
        status = 'em_preparo';
      }
      p.status = status;
      p.concluido_em = status === 'concluido' ? antes.concluido_em : null;
      if (status === 'pendente') p.iniciado_em = antes.iniciado_em;
      if (!pedidos.includes(p) && status !== 'concluido') pedidos.push(p);
    });
  }

  // Regrava o estado anterior somente dos itens e pedidos daquela ação
  async function gravarEstadoAnterior(acao, itens, fotos) {
    const db = window.cafeteriaSupabase;
    const gravacoes = [];
    if (acao.tipo !== 'iniciar') {
      const grupos = new Map();
      itens.forEach(({ itemId, antes }) => {
        const chave = JSON.stringify([antes.pronto_em, antes.pronto_por]);
        if (!grupos.has(chave)) grupos.set(chave, { antes, ids: [] });
        grupos.get(chave).ids.push(itemId);
      });
      grupos.forEach(({ antes, ids }) => {
        gravacoes.push(() => db.from('pedido_itens')
          .update({ pronto_em: antes.pronto_em, pronto_por: antes.pronto_por })
          .in('id', ids));
      });
    }
    if (acao.op.viaOriginal === 'iniciar' || acao.op.viaOriginal === 'estacao') {
      const semInicio = itens.filter(i => !i.antes.iniciado_em).map(i => i.itemId);
      if (semInicio.length > 0) {
        gravacoes.push(() => db.from('pedido_itens').update({ iniciado_em: null }).in('id', semInicio));
      }
    }
    fotos.forEach(({ pedidoId, antes }) => {
      if (antes.status !== 'pendente' || acharPedidoLocal(pedidoId)?.status !== 'pendente') return;
      gravacoes.push(() => db.from('pedidos')
        .update({ status: 'pendente', iniciado_em: antes.iniciado_em, updated_at: new Date().toISOString() })
        .eq('id', pedidoId)
        .eq('status', 'em_preparo'));
    });

    for (const gravar of gravacoes) {
      try {
        const { error } = await gravar();
        if (error) return error;
      } catch (e) {
        return e;
      }
    }
    return null;
  }

  async function desfazerAcao(acao, { pedidoId = null } = {}) {
    if (!acao || acao.desfeita) return false;
    const noEscopo = x => pedidoId === null || x.pedidoId === pedidoId;
    const itens = acao.itens.filter(noEscopo);
    const fotos = acao.pedidos.filter(noEscopo);
    const op = acao.op;
    const nadaFoiGravado = op.retida && !op.gravando;

    if (fotos.length === acao.pedidos.length) {
      acao.desfeita = true;
      removerBarraDesfazer(acao);
    } else {
      acao.itens = acao.itens.filter(x => !noEscopo(x));
      acao.pedidos = acao.pedidos.filter(x => !noEscopo(x));
    }

    if (nadaFoiGravado && acao.desfeita) {
      clearTimeout(op.timer);
      retidas.delete(op.id);
      apagarRetida(op.id);
    }
    restaurarEstadoLocal(itens, fotos);
    retirarItensDasRetidas(itens.map(i => i.itemId));
    renderPedidos();
    if (nadaFoiGravado) return true;

    // Se a gravação original falhou, a tela já foi devolvida e não há o que regravar
    if (op.gravando && !(await op.gravando)) return true;

    const erro = await gravarEstadoAnterior(acao, itens, fotos);
    fotos.forEach(f => scheduleIncrementalFetch(f.pedidoId));
    if (erro) {
      mostrarErroPersistente(`Não foi possível desfazer "${acao.rotulo}": ${erro.message || erro}`);
      return false;
    }
    return true;
  }

  function reverterAcaoComErro(acao, error) {
    if (!acao) return;
    acao.desfeita = true;
    removerBarraDesfazer(acao);
    restaurarEstadoLocal(acao.itens, acao.pedidos);
    renderPedidos();
    mostrarErroPersistente(`Não foi gravado: "${acao.rotulo}". O pedido voltou ao estado anterior; verifique a conexão e tente de novo. (${error.message || error})`);
    acao.pedidos.forEach(f => scheduleIncrementalFetch(f.pedidoId));
  }

  window.cozinhaGravarConclusoesRetidas = gravarRetidasAgora;
  window.cozinhaRecuperarConclusoesRetidas = recuperarConclusoesRetidas;

  window.marcarGrupoPronto = async function (encodedKey) {
    const groupKey = decodeURIComponent(encodedKey);
    const group = gruposProducaoAtivos.get(groupKey);
    if (!group || !group.itemIds || group.itemIds.length === 0) return;

    const alvos = [];
    pedidos.forEach(p => {
      const itens = (p.pedido_itens || []).filter(i => group.itemIds.includes(i.id) && !i.pronto_em && !i.cancelado);
      if (itens.length > 0) alvos.push({ pedido: p, itens });
    });
    if (alvos.length === 0) return;

    await marcarItensProntos({
      tipo: 'lote',
      rotulo: `${group.quantidadeTotal}x ${group.nomeProduto} marcados como prontos`,
      via: 'itens',
      estacao: null,
      alvos
    });
  };

  function showKdsToast(mensagem, tipo = 'info') {
    if (tipo === 'error') mostrarErroPersistente(mensagem);
    else showNovoItemToast(mensagem);
  }
  window.showKdsToast = showKdsToast;

  function showKdsPromptSheet(opts = {}) {
    return new Promise((resolve) => {
      let modal = document.getElementById('kds-modal-prompt');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'kds-modal-prompt';
        modal.className = 'modal-overlay hidden';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:9999;padding:1rem;';
        modal.innerHTML = `
          <div class="modal-card" style="background:#1e293b;color:#f8fafc;border-radius:14px;max-width:440px;width:100%;padding:1.25rem;border:1px solid #334155;">
            <h3 id="kds-prompt-title" style="margin:0 0 0.5rem;font-size:1.15rem;">Motivo da Prioridade</h3>
            <p id="kds-prompt-msg" style="margin:0 0 0.85rem;font-size:0.9rem;color:#94a3b8;"></p>
            <div id="kds-prompt-chips" style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.85rem;"></div>
            <input type="text" id="kds-prompt-input" style="width:100%;min-height:48px;padding:0.65rem 0.85rem;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#fff;margin-bottom:1rem;font-size:1rem;" />
            <div style="display:flex;gap:0.75rem;justify-content:flex-end;">
              <button type="button" id="kds-prompt-cancel" class="btn-secondary">Cancelar</button>
              <button type="button" id="kds-prompt-ok" class="btn-primary">Confirmar</button>
            </div>
          </div>
        `;
        document.body.appendChild(modal);
      }

      const titleEl = modal.querySelector('#kds-prompt-title');
      const msgEl = modal.querySelector('#kds-prompt-msg');
      const chipsEl = modal.querySelector('#kds-prompt-chips');
      const inputEl = modal.querySelector('#kds-prompt-input');
      const btnCancel = modal.querySelector('#kds-prompt-cancel');
      const btnOk = modal.querySelector('#kds-prompt-ok');

      titleEl.textContent = opts.titulo || 'Motivo da Prioridade';
      msgEl.textContent = opts.mensagem || '';
      inputEl.value = opts.valorPadrao || '';

      chipsEl.innerHTML = '';
      (opts.opcoesRapidas || ['Espetáculo', 'Refazer', 'Reclamação']).forEach((op) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'prompt-chip';
        chip.dataset.chipVal = op;
        chip.textContent = op;
        chip.style.cssText = 'min-height:48px;padding:0.4rem 0.85rem;border-radius:999px;border:1px solid #475569;background:#334155;color:#f8fafc;cursor:pointer;font-weight:600;';
        chip.onclick = () => {
          inputEl.value = op;
          inputEl.focus();
        };
        chipsEl.appendChild(chip);
      });

      const close = (val) => {
        modal.classList.add('hidden');
        modal.style.display = 'none';
        resolve(val);
      };

      btnCancel.onclick = () => close(null);
      btnOk.onclick = () => close(inputEl.value.trim() || opts.valorPadrao || 'Espetáculo');
      modal.onclick = (e) => {
        if (e.target === modal) close(null);
      };

      modal.classList.remove('hidden');
      modal.style.display = 'flex';
    });
  }
  window.showKdsPromptSheet = showKdsPromptSheet;

  // -----------------------------------------------------
  // 5. AÇÕES (Atualizar Status e Reimpressão)
  // -----------------------------------------------------

  window.toggleItemPronto = async function (pedidoId, itemId, isProntoAtualmente) {
    const pedido = pedidos.find(p => p.id === pedidoId);
    const item = (pedido?.pedido_itens || []).find(i => i.id === itemId);
    if (!item) return;
    const numero = pedido.numero_pedido || pedido.id;

    if (!isProntoAtualmente) {
      await marcarItensProntos({
        tipo: 'item',
        rotulo: `#${numero}: ${item.quantidade}x ${item.nome_produto} pronto`,
        via: 'itens',
        estacao: null,
        alvos: [{ pedido, itens: [item] }]
      });
      return;
    }

    retirarItensDasRetidas([itemId]);
    const acao = novaAcao('desmarcar', `#${numero}: ${item.quantidade}x ${item.nome_produto} desmarcado`);
    acao.pedidos.push(fotografarPedido(pedido));
    acao.itens.push(fotografarItem(pedido, item));
    item.pronto_em = null;
    item.pronto_por = null;
    recalcularStatusLocal(pedido, new Date().toISOString());
    acao.op = { id: acao.id, via: 'itens', pedidoIds: [pedidoId], itemIds: [itemId], em: null, por: null, acao };
    registrarAcao(acao);
    renderPedidos();
    await gravarOp(acao.op);
  };

  window.iniciarPreparoEstacao = async function (pedidoId) {
    const estacao = estacaoSelecionada === 'todas' ? null : estacaoSelecionada;
    const nowIso = new Date().toISOString();

    const p = pedidos.find(item => item.id === pedidoId);
    const acao = novaAcao('iniciar', `Preparo do pedido #${p?.numero_pedido || pedidoId} iniciado`);
    acao.op = { id: acao.id, via: 'iniciar', viaOriginal: 'iniciar', pedidoIds: [pedidoId], itemIds: [], estacao, acao };

    // Otimista
    if (p) {
      const foto = fotografarPedido(p);
      foto.numero = p.numero_pedido || p.id;
      acao.pedidos.push(foto);
      if (p.status === 'pendente') p.status = 'em_preparo';
      if (!p.iniciado_em) p.iniciado_em = nowIso;
      (p.pedido_itens || []).forEach(i => {
        if (!i.cancelado && !i.iniciado_em && (!estacao || getItemEstacao(i) === estacao)) {
          acao.itens.push(fotografarItem(p, i));
          i.iniciado_em = nowIso;
        }
      });
      marcarVisto(pedidoId);
      registrarAcao(acao);
      renderPedidos();
    }

    if (!(await gravarOp(acao.op))) return;

    // CAF-000043: Dispara etiquetas automaticamente ao iniciar preparo da estação (com trava de duplicidade)
    const cfg = getTelaPrintConfig();
    if (p && !acao.desfeita && cfg.autoEtiqueta && cfg.etiquetaGatilho === 'iniciar') {
      await tentarTravarEImprimirEtiquetas(p, estacao);
    }
  };

  window.concluirPreparoEstacao = async function (pedidoId) {
    const estacao = estacaoSelecionada === 'todas' ? null : estacaoSelecionada;

    const p = pedidos.find(item => item.id === pedidoId);
    if (!p) {
      const { error } = await window.cafeteriaSupabase.rpc('concluir_estacao', {
        p_pedido_id: pedidoId,
        p_estacao: estacao
      });
      if (error) showKdsToast('Erro ao concluir estação: ' + error.message, 'error');
      return;
    }

    const itens = (p.pedido_itens || []).filter(i =>
      !i.cancelado && !i.pronto_em && (!estacao || getItemEstacao(i) === estacao)
    );
    await marcarItensProntos({
      tipo: 'concluir',
      rotulo: `Pedido #${p.numero_pedido || p.id} pronto`,
      via: 'estacao',
      estacao,
      alvos: [{ pedido: p, itens }]
    });
  };

  // Ação desta sessão que levou o pedido para "Prontos" nesta tela
  function acaoQueFechou(pedidoId) {
    for (let i = acoes.length - 1; i >= 0; i--) {
      const acao = acoes[i];
      if (acao.desfeita || acao.estacaoTela !== estacaoSelecionada) continue;
      if (acao.pedidos.some(p => p.pedidoId === pedidoId && p.fechou)) return acao;
    }
    return null;
  }

  window.desfazerPreparo = async function (pedidoId) {
    const atual = acharPedidoLocal(pedidoId);
    if (atual && atual.status !== 'entregue') {
      const acao = acaoQueFechou(pedidoId);
      if (acao) return desfazerAcao(acao, { pedidoId });
    }

    const estacao = estacaoSelecionada === 'todas' ? null : estacaoSelecionada;
    retirarPedidoDasRetidas(pedidoId);

    // Otimista
    let p = pedidos.find(item => item.id === pedidoId);
    if (!p) {
      p = historicoPedidosRecentes.find(item => item.id === pedidoId);
      if (p && !pedidos.some(x => x.id === pedidoId)) {
        pedidos.push(p);
      }
    }
    if (p) {
      (p.pedido_itens || []).forEach(i => {
        if (!estacao || getItemEstacao(i) === estacao) {
          i.pronto_em = null;
        }
      });
      p.status = 'em_preparo';
      p.concluido_em = null;
      renderPedidos();
    }

    const { error } = await window.cafeteriaSupabase.rpc('desfazer_estacao', {
      p_pedido_id: pedidoId,
      p_estacao: estacao
    });

    if (error) {
      showKdsToast('Erro ao desfazer preparo: ' + error.message, 'error');
      await fetchPedidosIniciais();
      return false;
    }

    await fetchPedidoIncremental(pedidoId);
    return true;
  };

  window.updateStatus = async function (pedidoId, novoStatus) {
    if (novoStatus === 'em_preparo') {
      return window.iniciarPreparoEstacao(pedidoId);
    }
    if (novoStatus === 'concluido') {
      return window.concluirPreparoEstacao(pedidoId);
    }

    const payload = {
      status: novoStatus,
      updated_at: new Date().toISOString()
    };
    if (novoStatus === 'entregue') {
      payload.entregue_por = currentUser.id;
      payload.entregue_em = new Date().toISOString();
    }
    const { error } = await window.cafeteriaSupabase
      .from('pedidos')
      .update(payload)
      .eq('id', pedidoId);
    if (error) showKdsToast('Erro ao atualizar status: ' + error.message, 'error');
  };

  // -----------------------------------------------------
  // PRIORIDADE DE PEDIDO NO KDS (CAF-000029)
  // -----------------------------------------------------
  window.cozinhaTogglePrioridade = async function (pedidoId) {
    const pedido = pedidos.find(p => p.id === pedidoId);
    if (!pedido) return;

    const novaPrioridade = pedido.prioridade === 1 ? 0 : 1;
    let motivo = null;
    if (novaPrioridade === 1) {
      motivo = await showKdsPromptSheet({
        titulo: 'Priorizar Pedido no KDS',
        mensagem: 'Selecione ou informe o motivo da prioridade:',
        opcoesRapidas: ['Espetáculo', 'Refazer', 'Reclamação', 'Cliente c/ pressa'],
        valorPadrao: pedido.prioridade_motivo || 'Espetáculo'
      });
      if (motivo === null) return; // cancelou
      motivo = motivo.trim() || 'Espetáculo';
    }

    // Otimismo
    pedido.prioridade = novaPrioridade;
    pedido.prioridade_motivo = motivo;
    renderPedidos();

    try {
      const { error: errRpc } = await window.cafeteriaSupabase.rpc('alterar_prioridade_pedido', {
        p_pedido_id: pedidoId,
        p_prioridade: novaPrioridade,
        p_motivo: motivo
      });

      if (errRpc) {
        // Fallback update direto
        const { error: errUpd } = await window.cafeteriaSupabase
          .from('pedidos')
          .update({
            prioridade: novaPrioridade,
            prioridade_motivo: motivo,
            updated_at: new Date().toISOString()
          })
          .eq('id', pedidoId);

        if (errUpd) throw errUpd;
      }

      showNovoItemToast(novaPrioridade === 1 ? `⚡ Pedido #${pedido.numero_pedido || pedido.id} priorizado!` : `Prioridade de #${pedido.numero_pedido || pedido.id} removida.`);
    } catch (err) {
      console.error('[KDS] Erro ao alternar prioridade:', err);
      showKdsToast('Erro ao atualizar prioridade: ' + err.message, 'error');
      await fetchPedidosIniciais();
    }
  };

  // -----------------------------------------------------
  // OPERAÇÃO POR TECLADO / BUMP BAR (CAF-000029)
  // -----------------------------------------------------
  let colunaFocada = 'pendente'; // 'pendente' | 'em_preparo' | 'concluido'
  let cardFocadoId = null;
  let modoTeclado = false; // CAF-000166 (RF04): destaque e rolagem só para teclado/bump bar

  function getContainerDaColuna(coluna) {
    if (coluna === 'pendente') return listPendentes;
    if (coluna === 'em_preparo') return listPreparo;
    if (coluna === 'concluido') return listConcluidos;
    return listPendentes;
  }

  function getCardsDaColuna(coluna) {
    const container = getContainerDaColuna(coluna);
    if (!container) return [];
    return Array.from(container.querySelectorAll('.pedido-card'));
  }

  function definirCardFocado(coluna, pedidoId, rolar = false) {
    colunaFocada = coluna;
    cardFocadoId = pedidoId;
    atualizarDestaqueFoco(rolar);
  }

  function atualizarDestaqueFoco(rolar = false) {
    const todosCards = document.querySelectorAll('.pedido-card');
    todosCards.forEach(c => c.classList.remove('is-keyboard-focused'));
    if (!modoTeclado || !cardFocadoId) return;

    const cardEl = document.getElementById(`pedido-card-${cardFocadoId}`);
    if (cardEl) {
      cardEl.classList.add('is-keyboard-focused');
      if (rolar) cardEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function prepararFocoTeclado() {
    modoTeclado = true;
    if (!cardFocadoId || !document.getElementById(`pedido-card-${cardFocadoId}`)) {
      const primeiro = getCardsDaColuna(colunaFocada)[0];
      cardFocadoId = primeiro ? Number(primeiro.getAttribute('data-pedido-id')) : null;
    }
  }

  ['pointerdown', 'touchstart', 'wheel'].forEach(tipoEvento => {
    document.addEventListener(tipoEvento, () => {
      if (!modoTeclado) return;
      modoTeclado = false;
      atualizarDestaqueFoco();
    }, { passive: true });
  });

  function moverColuna(direcao) {
    const colunas = ['pendente', 'em_preparo', 'concluido'];
    let idx = colunas.indexOf(colunaFocada);
    if (idx === -1) idx = 0;
    idx = (idx + direcao + colunas.length) % colunas.length;
    colunaFocada = colunas[idx];

    // Sincronizar aba mobile se visível
    const colTabMap = { 'pendente': 'pendentes', 'em_preparo': 'preparo', 'concluido': 'concluidos' };
    const tabMobile = document.querySelector(`.kds-tab-btn[data-col="${colTabMap[colunaFocada]}"]`);
    if (tabMobile) tabMobile.click();

    const cards = getCardsDaColuna(colunaFocada);
    if (cards.length > 0) {
      cardFocadoId = Number(cards[0].getAttribute('data-pedido-id'));
    } else {
      cardFocadoId = null;
    }
    atualizarDestaqueFoco(true);
  }

  function moverCard(direcao) {
    const cards = getCardsDaColuna(colunaFocada);
    if (cards.length === 0) return;

    let idx = cards.findIndex(c => Number(c.getAttribute('data-pedido-id')) === cardFocadoId);
    if (idx === -1) {
      idx = direcao > 0 ? 0 : cards.length - 1;
    } else {
      idx = (idx + direcao + cards.length) % cards.length;
    }

    cardFocadoId = Number(cards[idx].getAttribute('data-pedido-id'));
    atualizarDestaqueFoco(true);
  }

  function selecionarCardPorIndice(indice1Based) {
    const cards = getCardsDaColuna(colunaFocada);
    const idx = indice1Based - 1;
    if (idx >= 0 && idx < cards.length) {
      cardFocadoId = Number(cards[idx].getAttribute('data-pedido-id'));
      atualizarDestaqueFoco(true);
    }
  }

  async function avancarCardFocado() {
    if (!cardFocadoId) return;
    const pedido = pedidos.find(p => p.id === cardFocadoId);
    if (!pedido) return;

    if (colunaFocada === 'pendente') {
      await window.iniciarPreparoEstacao(pedido.id);
      definirCardFocado('em_preparo', pedido.id, true);
    } else if (colunaFocada === 'em_preparo') {
      await window.concluirPreparoEstacao(pedido.id);
      definirCardFocado('concluido', pedido.id, true);
    }
  }

  async function desfazerUltimaAcaoTeclado() {
    const ultima = [...acoes].reverse().find(a =>
      !a.desfeita && a.pedidos.length > 0 && (a.tipo === 'iniciar' || a.pedidos.some(p => p.fechou))
    );
    if (!ultima) {
      showNovoItemToast('Nenhuma ação recente para desfazer.');
      return;
    }
    if (Date.now() - ultima.criadaMs > 30000) {
      acoes.splice(acoes.indexOf(ultima), 1);
      showNovoItemToast('A última ação expirou (>30s) e não pode ser desfeita por atalho.');
      return;
    }

    const { pedidoId, numero } = ultima.pedidos[0];
    if (!(await desfazerAcao(ultima))) return;

    if (ultima.tipo === 'iniciar') {
      showNovoItemToast(`↩ Pedido #${numero} retornado para Pendentes!`);
      definirCardFocado('pendente', pedidoId, true);
    } else {
      showNovoItemToast(`↩ Pedido #${numero} retornado para Em Preparo!`);
      definirCardFocado('em_preparo', pedidoId, true);
    }
  }

  // Modal de atalhos
  const modalAtalhos = document.getElementById('modal-atalhos-teclado');
  const btnAjudaAtalhos = document.getElementById('btn-ajuda-atalhos');
  const btnCloseAtalhosModal = document.getElementById('btn-close-atalhos-modal');
  const btnOkAtalhos = document.getElementById('btn-ok-atalhos');

  function abrirModalAtalhos() {
    if (!modalAtalhos) return;
    fecharFerramentasSeAbertas();
    modalAtalhos.classList.remove('hidden');
    btnCloseAtalhosModal?.focus();
  }
  function fecharModalAtalhos() {
    if (modalAtalhos) modalAtalhos.classList.add('hidden');
  }

  if (btnAjudaAtalhos) btnAjudaAtalhos.addEventListener('click', abrirModalAtalhos);
  if (btnCloseAtalhosModal) btnCloseAtalhosModal.addEventListener('click', fecharModalAtalhos);
  if (btnOkAtalhos) btnOkAtalhos.addEventListener('click', fecharModalAtalhos);
  if (modalAtalhos) {
    modalAtalhos.addEventListener('click', (e) => {
      if (e.target === modalAtalhos) fecharModalAtalhos();
    });
  }

  // CAF-000030: Modal de Histórico e Recall
  const modalHistoricoKds = document.getElementById('modal-historico-kds');
  const btnHistoricoKds = document.getElementById('btn-historico-kds');
  const btnFecharHistorico = document.getElementById('btn-fechar-historico');

  function abrirModalHistorico() {
    fecharFerramentasSeAbertas();
    document.getElementById('historico-status')?.classList.add('hidden');
    renderHistoricoModal();
    if (modalHistoricoKds) modalHistoricoKds.classList.remove('hidden');
    btnFecharHistorico?.focus();
  }

  function fecharModalHistorico() {
    if (modalHistoricoKds) modalHistoricoKds.classList.add('hidden');
  }

  function renderHistoricoModal() {
    const listaEl = document.getElementById('historico-pedidos-lista');
    if (!listaEl) return;

    if (!historicoPedidosRecentes || historicoPedidosRecentes.length === 0) {
      listaEl.innerHTML = '<div class="empty-state">Nenhum pedido finalizado recente encontrado hoje.</div>';
      return;
    }

    listaEl.innerHTML = historicoPedidosRecentes.map(p => {
      const horaConclusao = (p.concluido_em || p.updated_at)
        ? new Date(p.concluido_em || p.updated_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : '--:--';

      const itensResumo = (p.pedido_itens || [])
        .filter(i => !i.cancelado)
        .map(i => `${i.quantidade}x ${window.escapeHtml(i.nome_produto)}`)
        .join(', ');

      const statusClass = p.status === 'entregue' ? 'entregue' : 'concluido';
      const statusLabel = p.status === 'entregue' ? 'Entregue' : 'Pronto';
      const prioritarioClass = p.prioridade === 1 ? 'is-prioritario' : '';
      const prioridadeBadge = p.prioridade === 1 ? `<span style="color:#f59e0b; font-weight:bold; font-size:0.75rem;">⚡ Prioritário</span>` : '';

      return `
        <div class="historico-pedido-row ${prioritarioClass}">
          <div class="historico-info-main">
            <div class="historico-num-mesa">
              <span>#${p.numero_pedido || p.id} · ${window.escapeHtml(p.mesa_codigo)}</span>
              ${p.cliente_nome ? `<span style="font-size:0.85rem; font-weight:normal; color:#cbd5e1;">(${window.escapeHtml(p.cliente_nome)})</span>` : ''}
              <span class="historico-badge-status ${statusClass}">${statusLabel}</span>
              ${prioridadeBadge}
            </div>
            <div class="historico-detalhes-itens">${itensResumo || 'Sem itens ativos'}</div>
            <div class="historico-meta-tempo">
              <span>🕒 Concluído às ${horaConclusao}</span>
              ${p.criado_por_nome ? `<span>· Atendente: ${window.escapeHtml(p.criado_por_nome)}</span>` : ''}
            </div>
          </div>
          <div class="historico-acoes">
            <button class="btn-recall-reimprimir" data-action="kds-reimprimir" data-pedido-id="${p.id}" title="Reimprimir Comanda">
              🖨️ Reimprimir
            </button>
            <button class="btn-recall-desfazer" data-action="kds-desfazer-recall" data-pedido-id="${p.id}" title="Desfazer e retornar para Em Preparo">
              ↩️ Desfazer
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  // CAF-000117: Delegação de eventos centralizada para eliminar onclicks inline e atender CSP sem unsafe-inline
  document.addEventListener('click', (event) => {
    // 1. Botão etiqueta de item dentro da linha (evita toggle de pronto)
    const btnEtiqueta = event.target.closest('[data-action="kds-imprimir-etiqueta-item"]');
    if (btnEtiqueta) {
      event.stopPropagation();
      const pedidoId = Number(btnEtiqueta.getAttribute('data-pedido-id'));
      const itemId = Number(btnEtiqueta.getAttribute('data-item-id'));
      if (pedidoId && itemId && typeof window.cozinhaImprimirEtiquetaItem === 'function') {
        window.cozinhaImprimirEtiquetaItem(pedidoId, itemId);
      }
      return;
    }

    // 2. Elemento com data-action geral
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;

    const action = actionEl.getAttribute('data-action');
    switch (action) {
      case 'kds-toggle-item': {
        const pedidoId = Number(actionEl.getAttribute('data-pedido-id'));
        const itemId = Number(actionEl.getAttribute('data-item-id'));
        const pronto = actionEl.getAttribute('data-pronto') === 'true';
        if (pedidoId && itemId && typeof window.toggleItemPronto === 'function') {
          window.toggleItemPronto(pedidoId, itemId, pronto);
        }
        break;
      }
      case 'kds-toggle-prioridade': {
        const pedidoId = Number(actionEl.getAttribute('data-pedido-id'));
        if (pedidoId && typeof window.cozinhaTogglePrioridade === 'function') {
          window.cozinhaTogglePrioridade(pedidoId);
        }
        break;
      }
      case 'kds-reimprimir': {
        const pedidoId = Number(actionEl.getAttribute('data-pedido-id'));
        if (pedidoId && typeof window.cozinhaReimprimir === 'function') {
          window.cozinhaReimprimir(pedidoId);
        }
        break;
      }
      case 'kds-imprimir-etiquetas': {
        const pedidoId = Number(actionEl.getAttribute('data-pedido-id'));
        if (pedidoId && typeof window.cozinhaImprimirEtiquetas === 'function') {
          window.cozinhaImprimirEtiquetas(pedidoId);
        }
        break;
      }
      case 'kds-iniciar-preparo': {
        const pedidoId = Number(actionEl.getAttribute('data-pedido-id'));
        if (pedidoId && typeof window.iniciarPreparoEstacao === 'function') {
          window.iniciarPreparoEstacao(pedidoId);
        }
        break;
      }
      case 'kds-concluir-preparo': {
        const pedidoId = Number(actionEl.getAttribute('data-pedido-id'));
        if (pedidoId && typeof window.concluirPreparoEstacao === 'function') {
          window.concluirPreparoEstacao(pedidoId);
        }
        break;
      }
      case 'kds-desfazer-preparo': {
        const pedidoId = Number(actionEl.getAttribute('data-pedido-id'));
        if (pedidoId && typeof window.desfazerPreparo === 'function') {
          window.desfazerPreparo(pedidoId);
        }
        break;
      }
      case 'kds-focar-pedido': {
        const pedidoId = Number(actionEl.getAttribute('data-pedido-id'));
        if (pedidoId && typeof window.focarPedidoDoChip === 'function') {
          window.focarPedidoDoChip(pedidoId);
        }
        break;
      }
      case 'kds-marcar-grupo': {
        const groupKey = actionEl.getAttribute('data-group-key');
        if (groupKey && typeof window.marcarGrupoPronto === 'function') {
          window.marcarGrupoPronto(groupKey);
        }
        break;
      }
      case 'kds-desfazer-acao': {
        const acaoId = actionEl.getAttribute('data-acao-id');
        desfazerAcao(acoes.find(a => a.id === acaoId));
        break;
      }
      case 'kds-ciente': {
        marcarCiente(actionEl.getAttribute('data-chave'));
        break;
      }
      case 'kds-limpar-filtro': {
        filtroIntervaloApenas = false;
        btnFiltroIntervalo?.classList.remove('active');
        renderPedidos();
        break;
      }
      case 'kds-desfazer-recall': {
        const pedidoId = Number(actionEl.getAttribute('data-pedido-id'));
        if (pedidoId && typeof window.desfazerRecallPreparo === 'function') {
          window.desfazerRecallPreparo(pedidoId);
        }
        break;
      }
    }
  });

  window.desfazerRecallPreparo = async function (pedidoId) {
    const numero = acharPedidoLocal(pedidoId)?.numero_pedido || pedidoId;
    if (!(await window.desfazerPreparo(pedidoId))) return;
    showNovoItemToast(`↩️ Pedido #${numero} retornado para a coluna Em Preparo!`);
    fecharModalHistorico();
  };

  if (btnHistoricoKds) btnHistoricoKds.addEventListener('click', abrirModalHistorico);
  if (btnFecharHistorico) btnFecharHistorico.addEventListener('click', fecharModalHistorico);
  if (modalHistoricoKds) {
    modalHistoricoKds.addEventListener('click', (e) => {
      if (e.target === modalHistoricoKds) fecharModalHistorico();
    });
  }

  // Listener global de teclado e Bump Bar
  window.addEventListener('keydown', (e) => {
    // 1. Escape fecha modais, mesmo com o foco num campo da janela
    if (e.key === 'Escape') {
      fecharModalAtalhos();
      fecharModalHistorico();
      fecharModalConfigTela();
      return;
    }

    // 2. Ignorar se o foco estiver em campo de texto
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) {
      return;
    }

    // 3. Se algum modal estiver visível, não processar ações da fila
    const algumModalAberto = (modalAtalhos && !modalAtalhos.classList.contains('hidden')) ||
      (modalHistoricoKds && !modalHistoricoKds.classList.contains('hidden')) ||
      (modalConfigTela && !modalConfigTela.classList.contains('hidden'));
    if (algumModalAberto) {
      return;
    }

    // 4. Tecla ? abre atalhos
    if (e.key === '?' || (e.shiftKey && e.key === '/')) {
      e.preventDefault();
      abrirModalAtalhos();
      return;
    }

    if (/^(Arrow(Left|Right|Up|Down)|[1-9]|Enter|Backspace|[pPcC])$/.test(e.key)) {
      prepararFocoTeclado();
      atualizarDestaqueFoco();
    }

    // 5. Navegação por Setas
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moverColuna(-1);
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      moverColuna(1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      moverCard(-1);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moverCard(1);
      return;
    }

    // 6. Teclas 1 a 9 (Seleção rápida)
    if (e.key >= '1' && e.key <= '9') {
      e.preventDefault();
      selecionarCardPorIndice(parseInt(e.key, 10));
      return;
    }

    // 7. Enter: avançar status
    if (e.key === 'Enter') {
      e.preventDefault();
      avancarCardFocado();
      return;
    }

    // 8. Backspace: desfazer última ação
    if (e.key === 'Backspace') {
      e.preventDefault();
      desfazerUltimaAcaoTeclado();
      return;
    }

    // 9. Tecla P: reimprimir comanda
    if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      if (cardFocadoId) {
        window.cozinhaReimprimir(cardFocadoId);
      }
      return;
    }

    // 10. Tecla C: chamar por voz
    if (e.key === 'c' || e.key === 'C') {
      e.preventDefault();
      if (cardFocadoId) {
        const ped = pedidos.find(p => p.id === cardFocadoId);
        if (ped && !temConclusaoRetida(ped.id) && (ped.status === 'concluido' || ped.status === 'entregue')) {
          chamarPedidoVoz(ped.numero_pedido || ped.id, ped.mesa_codigo, ped.cliente_nome, ped.para_viagem);
        }
      }
      return;
    }
  });

  function getItensDaEstacaoAtual(itens) {
    if (estacaoSelecionada === 'todas') return itens;
    return (itens || []).filter(item => {
      const itemEstacao = getItemEstacao(item);
      return itemEstacao === estacaoSelecionada;
    });
  }

  window.cozinhaReimprimir = async function (pedidoId) {
    const pedido = acharPedidoLocal(pedidoId);
    if (!pedido || !window.cafeteriaPrint) {
      showKdsToast('Não foi possível reimprimir: pedido ou impressora indisponível nesta tela.', 'error');
      return;
    }

    const itensFiltrados = getItensDaEstacaoAtual(pedido.pedido_itens || []);
    if (itensFiltrados.length === 0 && estacaoSelecionada !== 'todas') {
      showKdsToast("Não há itens desta estação neste pedido para imprimir.", 'warning');
      return;
    }

    const cfg = getTelaPrintConfig();
    const estacaoAlvo = estacaoSelecionada === 'todas' ? 'todas' : estacaoSelecionada;

    // Reserva log de reimpressão antes de enfileirar; só confirma após print concluir
    const obteve = await requisitarTravaImpressao(pedido.id, estacaoAlvo, 'reimpressao', cfg.deviceName);
    if (!obteve) {
      showKdsToast('Não foi possível iniciar a reimpressão da comanda.', 'error');
      return;
    }
    registrarImpressaoLocal(pedido.id, estacaoAlvo, 'reimpressao', cfg.deviceName, null);
    mostrarStatusHistorico(`Comanda do pedido #${pedido.numero_pedido || pedido.id} na fila de impressão.`, false);

    try {
      await window.cafeteriaPrint.printPedido(enriquecerPedidoOrigem(pedido), itensFiltrados, {
        estacao: estacaoAlvo
      });
      await confirmarImpressao(pedido.id, estacaoAlvo, 'reimpressao', cfg.deviceName);
    } catch (err) {
      console.error('[KDS Impressão] Falha ao reimprimir comanda:', err);
      showKdsToast('Falha ao reimprimir comanda. Tente novamente.', 'error');
      renderPedidos();
    }
  };

  window.cozinhaImprimirEtiquetas = async function (pedidoId) {
    const pedido = pedidos.find(p => p.id === pedidoId) || historicoPedidosRecentes.find(p => p.id === pedidoId);
    if (!pedido || !window.cafeteriaPrint || !window.cafeteriaPrint.printEtiquetas) return;

    const cfg = getTelaPrintConfig();
    const itensEstacao = getItensDaEstacaoAtual(pedido.pedido_itens || []);
    const itensFiltrados = filtrarItensParaEtiqueta(itensEstacao, cfg);

    if (itensFiltrados.length === 0) {
      showKdsToast('Não há itens elegíveis para etiqueta nesta estação (verifique o filtro de categorias na configuração desta tela).', 'warning');
      return;
    }

    const estacaoAlvo = estacaoSelecionada === 'todas' ? 'todas' : estacaoSelecionada;
    const obteve = await requisitarTravaImpressao(pedido.id, estacaoAlvo, 'reimpressao_etiqueta', cfg.deviceName);
    if (!obteve) return;

    try {
      await window.cafeteriaPrint.printEtiquetas(pedido, itensFiltrados, { tamanho: cfg.etiquetaTamanho });
      await confirmarImpressao(pedido.id, estacaoAlvo, 'reimpressao_etiqueta', cfg.deviceName);
    } catch (err) {
      console.error('[KDS Impressão] Falha ao imprimir etiquetas:', err);
      showKdsToast('Falha ao imprimir etiquetas.', 'error');
    }
  };

  window.cozinhaImprimirEtiquetaItem = async function (pedidoId, itemId) {
    const pedido = pedidos.find(p => p.id === pedidoId) || historicoPedidosRecentes.find(p => p.id === pedidoId);
    if (!pedido || !window.cafeteriaPrint || !window.cafeteriaPrint.printEtiquetas) return;

    const item = (pedido.pedido_itens || []).find(i => i.id === itemId);
    if (!item || item.cancelado) return;

    const cfg = getTelaPrintConfig();
    Promise.resolve(window.cafeteriaPrint.printEtiquetas(pedido, [item], { tamanho: cfg.etiquetaTamanho })).catch(err => {
      console.error('[KDS Impressão] Falha ao imprimir etiqueta de item:', err);
    });
  };

  // -----------------------------------------------------
  // 6. SUPABASE REALTIME & CONEXÃO (INCREMENTAL)
  // -----------------------------------------------------
  // CAF-000030: Debounce individual por pedido (300ms)
  const pendingPedidoFetches = new Map();

  function scheduleIncrementalFetch(pedidoId) {
    if (!pedidoId) return;
    if (pendingPedidoFetches.has(pedidoId)) {
      clearTimeout(pendingPedidoFetches.get(pedidoId));
    }
    const timerId = setTimeout(() => {
      pendingPedidoFetches.delete(pedidoId);
      fetchPedidoIncremental(pedidoId);
    }, 300);
    pendingPedidoFetches.set(pedidoId, timerId);
  }

  async function fetchPedidoIncremental(pedidoId) {
    if (!pedidoId) return;
    try {
      const { data: pedidoData, error } = await window.cafeteriaSupabase
        .from('pedidos')
        .select(PEDIDO_SELECT_COMPLETO)
        .eq('id', pedidoId)
        .maybeSingle();

      if (error) {
        console.error('[KDS Incremental] Erro ao buscar pedido:', pedidoId, error);
        return;
      }

      const inicioDoDia = window.getInicioDoDiaSaoPaulo();

      if (!pedidoData) {
        removerPedidoLocal(pedidoId);
        return;
      }

      compararCancelamentos(pedidos.find(p => p.id === pedidoId), pedidoData);

      if (pedidoData.status === 'cancelado' || pedidoData.status === 'aguardando_aprovacao' || pedidoData.status === 'aguardando_pagamento') {
        removerPedidoLocal(pedidoId);
        return;
      }

      // Adicionar ou atualizar no histórico recente de recall se finalizado hoje
      if ((pedidoData.status === 'concluido' || pedidoData.status === 'entregue') && pedidoData.created_at >= inicioDoDia) {
        adicionarHistoricoRecente(pedidoData);
      }

      // Pedido entregue não deve ficar no board ativo da cozinha (apenas recall)
      if (pedidoData.status === 'entregue') {
        removerPedidoLocal(pedidoId);
        return;
      }

      // Se concluído de outro dia, remove
      if (pedidoData.status === 'concluido' && pedidoData.created_at < inicioDoDia) {
        removerPedidoLocal(pedidoId);
        return;
      }

      // Atualizar ou inserir no array de pedidos ativos
      registrarUpdatedAtPedido(pedidoData);
      const idx = pedidos.findIndex(p => p.id === pedidoId);
      if (idx >= 0) {
        pedidos[idx] = pedidoData;
      } else {
        pedidos.push(pedidoData);
      }

      if (!mapaImpressoes.has(pedidoId)) {
        await carregarLogsImpressoes([pedidoId]);
      }

      renderPedidos();
    } catch (err) {
      console.error('[KDS Incremental] Exceção:', err);
    }
  }

  async function ressincronizarPedidosIncremental() {
    if (!ultimoUpdatedAtConhecido) {
      return fetchPedidosIniciais();
    }
    try {
      const inicioDoDia = window.getInicioDoDiaSaoPaulo();
      const { data: pedidosAlterados, error } = await window.cafeteriaSupabase
        .from('pedidos')
        .select(PEDIDO_SELECT_COMPLETO)
        .gte('updated_at', ultimoUpdatedAtConhecido)
        .order('updated_at', { ascending: true });

      if (error) {
        console.warn('[KDS Reconnect] Erro na ressincronização incremental:', error);
        return;
      }

      const lista = pedidosAlterados || [];
      if (lista.length === 0) return;

      const idsNovosOuAtualizados = [];
      lista.forEach(ped => {
        registrarUpdatedAtPedido(ped);
        compararCancelamentos(pedidos.find(p => p.id === ped.id), ped);
        const deveRemover =
          ped.status === 'cancelado' ||
          ped.status === 'aguardando_aprovacao' ||
          ped.status === 'aguardando_pagamento' ||
          ped.status === 'entregue' ||
          (ped.status === 'concluido' && ped.created_at < inicioDoDia);

        if ((ped.status === 'concluido' || ped.status === 'entregue') && ped.created_at >= inicioDoDia) {
          adicionarHistoricoRecente(ped);
        }

        if (deveRemover) {
          const idx = pedidos.findIndex(p => p.id === ped.id);
          if (idx >= 0) pedidos.splice(idx, 1);
          return;
        }

        const idx = pedidos.findIndex(p => p.id === ped.id);
        if (idx >= 0) {
          pedidos[idx] = ped;
        } else {
          pedidos.push(ped);
        }
        idsNovosOuAtualizados.push(ped.id);
      });

      if (idsNovosOuAtualizados.length > 0) {
        await carregarLogsImpressoes(idsNovosOuAtualizados);
      }
      renderPedidos();
      await verificarImpressaoPendentesAoConectar();
    } catch (e) {
      console.warn('[KDS Reconnect] Exceção na ressincronização incremental:', e);
    }
  }

  async function verificarConsistenciaKds(forcar = false) {
    if (!currentUser && !forcar) return;
    if (verificandoConsistencia) return;
    const agoraMs = Date.now();
    if (!forcar && (agoraMs - ultimaVerificacaoConsistenciaMs) < 44000) {
      return;
    }
    verificandoConsistencia = true;
    ultimaVerificacaoConsistenciaMs = agoraMs;

    try {
      const inicioDoDia = window.getInicioDoDiaSaoPaulo();
      const { data: resumoServidor, error } = await window.cafeteriaSupabase
        .from('pedidos')
        .select('id, updated_at, status')
        .or(`status.in.(pendente,em_preparo),and(status.eq.concluido,created_at.gte.${inicioDoDia})`);

      if (error || !Array.isArray(resumoServidor)) return;

      const mapaLocal = new Map(pedidos.map(p => [p.id, p]));
      const idsServidor = new Set();
      const idsParaBuscar = [];

      resumoServidor.forEach(row => {
        if (!row || !row.id) return;
        if (row.status === 'cancelado' || row.status === 'entregue' || row.status === 'aguardando_aprovacao' || row.status === 'aguardando_pagamento') {
          return;
        }
        idsServidor.add(row.id);
        const local = mapaLocal.get(row.id);
        if (!local || local.updated_at !== row.updated_at || local.status !== row.status) {
          idsParaBuscar.push(row.id);
        }
      });

      let houveMudanca = false;
      const { removidos } = calcularDiffKDS(pedidos, pedidos.filter(p => idsServidor.has(p.id)));
      removidos.forEach(removido => {
        pedidos.splice(pedidos.indexOf(removido), 1);
        houveMudanca = true;
      });

      if (idsParaBuscar.length > 0) {
        const { data: faltantes, error: errFalt } = await window.cafeteriaSupabase
          .from('pedidos')
          .select(PEDIDO_SELECT_COMPLETO)
          .in('id', idsParaBuscar);

        if (!errFalt && Array.isArray(faltantes)) {
          faltantes.forEach(ped => {
            registrarUpdatedAtPedido(ped);
            const idx = pedidos.findIndex(p => p.id === ped.id);
            compararCancelamentos(pedidos[idx], ped);
            if (idx >= 0) {
              pedidos[idx] = ped;
            } else {
              pedidos.push(ped);
            }
            houveMudanca = true;
          });
          await carregarLogsImpressoes(idsParaBuscar);
        }
      }

      await conferirPedidosRemovidos(removidos);

      if (houveMudanca) {
        renderPedidos();
        await verificarImpressaoPendentesAoConectar();
      }
    } catch (e) {
      console.warn('[KDS Consistência] Erro ao verificar consistência:', e);
    } finally {
      verificandoConsistencia = false;
    }
  }

  // Verificação leve de consistência a cada 45s (RF06 / RNF03 / CA07)
  setInterval(() => {
    if (currentUser) {
      verificarConsistenciaKds(false);
    }
  }, 45000);

  function removerPedidoLocal(pedidoId) {
    const idx = pedidos.findIndex(p => p.id === pedidoId);
    if (idx >= 0) {
      pedidos.splice(idx, 1);
    }
    renderPedidos();
  }

  const offlineBanner = document.getElementById('cozinha-offline-banner');
  let isCurrentlyConnected = true;

  function updateConnectionStatus(isConnected) {
    isCurrentlyConnected = isConnected;
    const indicator = document.getElementById('cozinha-status-indicator') || document.querySelector('.status-indicator');
    const pulseDot = document.getElementById('cozinha-pulse-dot') || indicator?.querySelector('.pulse-dot');
    const statusText = document.getElementById('cozinha-status-text');

    if (isConnected) {
      if (offlineBanner) offlineBanner.classList.add('hidden');
      if (pulseDot) pulseDot.style.background = '#4CAF50';
      if (statusText) statusText.textContent = 'Conectado (Tempo Real)';
      if (indicator) indicator.style.color = '#fff';
    } else {
      if (offlineBanner) offlineBanner.classList.remove('hidden');
      if (pulseDot) pulseDot.style.background = '#e74c3c';
      if (statusText) statusText.textContent = 'Sem Conexão';
      if (indicator) indicator.style.color = '#e74c3c';
    }
  }

  // Monitoramento periódico de conectividade (detecta queda em até 4 segundos)
  setInterval(() => {
    if (!navigator.onLine && isCurrentlyConnected) {
      updateConnectionStatus(false);
    }
  }, 4000);

  // Fila e debounce de ~1.5s para impressão de itens adicionais / complementares
  let debouncePrintAdicionaisTimer = null;
  const pendingAdicionaisPedidos = new Set();

  function agendarImpressaoComplementar(pedidoId) {
    if (!pedidoId || !window.cafeteriaPrint) return;
    pendingAdicionaisPedidos.add(pedidoId);

    if (debouncePrintAdicionaisTimer) {
      clearTimeout(debouncePrintAdicionaisTimer);
    }

    debouncePrintAdicionaisTimer = setTimeout(async () => {
      const pedidosParaProcessar = Array.from(pendingAdicionaisPedidos);
      pendingAdicionaisPedidos.clear();

      for (const pId of pedidosParaProcessar) {
        await processarImpressaoComplementar(pId);
      }
    }, 1500);
  }

  async function processarImpressaoComplementar(pedidoId) {
    try {
      // 1. Buscar pedido completo com itens
      const { data: pedidoData, error: errPed } = await window.cafeteriaSupabase
        .from('pedidos')
        .select(PEDIDO_SELECT_COMPLETO)
        .eq('id', pedidoId)
        .single();

      if (errPed || !pedidoData) return;

      const todosItens = pedidoData.pedido_itens || [];
      // Filtrar itens lançados depois que ainda não foram impressos e não estão cancelados
      const itensNovosNaoImpressos = todosItens.filter(i =>
        i.lancado_depois === true && !i.impresso_em && !i.cancelado
      );

      if (itensNovosNaoImpressos.length === 0) return;

      // 2. Filtrar pela estação ativa da tela
      let itensAlvo = itensNovosNaoImpressos;
      if (estacaoSelecionada !== 'todas') {
        itensAlvo = itensNovosNaoImpressos.filter(i => getItemEstacao(i) === estacaoSelecionada);
      }

      if (itensAlvo.length === 0) return;

      const itemIds = itensAlvo.map(i => i.id);

      // 3. Marcar atomicamente como impresso no banco para evitar duplicidade entre múltiplas telas
      const { data: markedIds, error: errRpc } = await window.cafeteriaSupabase.rpc('marcar_itens_impressos', {
        p_item_ids: itemIds
      });

      if (errRpc || !markedIds || markedIds.length === 0) {
        // Outra tela já imprimiu ou nenhum foi retornado
        return;
      }

      // 4. Imprimir comanda complementar contendo apenas os itens reservados para impressão
      const itensParaImprimir = itensAlvo.filter(i => markedIds.includes(i.id));
      if (itensParaImprimir.length > 0) {
        await tentarTravarEImprimir(pedidoData, 'adicional', itensParaImprimir);
      }
    } catch (err) {
      console.error('[KDS Print] Erro ao processar impressão complementar:', err);
    }
  }

  function setupRealtime() {
    window.cafeteriaSupabase.channel('pedidos-cozinha-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' }, async payload => {
        if (payload.eventType === 'INSERT') {
          if (payload.new && (payload.new.status === 'aguardando_aprovacao' || payload.new.status === 'aguardando_pagamento')) {
            // Pedido via cliente QR/online/totem ainda aguardando aprovação/pagamento: não notificar cozinha ainda
            return;
          }
          // CAF-000166 (RF07): o alerta sonoro e visual sai quando o pedido entra na fila desta tela
          scheduleIncrementalFetch(payload.new.id);

          // Buscar pedido completo com itens para auto-impressão
          const { data: newPedido } = await window.cafeteriaSupabase
            .from('pedidos')
            .select(PEDIDO_SELECT_COMPLETO)
            .eq('id', payload.new.id)
            .single();

          if (newPedido) {
            // Auto-impressão da comanda com trava atômica e filtro por estação da tela
            await tentarTravarEImprimir(newPedido, 'comanda');
          }
          if (payload.new && payload.new.updated_at) {
            registrarUpdatedAtPedido(payload.new);
          }
        } else if (payload.eventType === 'UPDATE') {
          if (payload.new && payload.new.updated_at) {
            registrarUpdatedAtPedido(payload.new);
          }
          // Se acabou de ser aprovado/pago vindo de aguardando_aprovacao ou aguardando_pagamento
          const recemAprovado = payload.old
            && (payload.old.status === 'aguardando_aprovacao' || payload.old.status === 'aguardando_pagamento')
            && payload.new && payload.new.status === 'pendente';
          if (recemAprovado) {
            const { data: approvedPedido } = await window.cafeteriaSupabase
              .from('pedidos')
              .select(PEDIDO_SELECT_COMPLETO)
              .eq('id', payload.new.id)
              .single();
            if (approvedPedido) {
              await tentarTravarEImprimir(approvedPedido, 'comanda');
            }
          } else if (payload.new && payload.new.status === 'cancelado') {
            const local = pedidos.find(p => p.id === payload.new.id);
            if (local) compararCancelamentos(local, { ...local, status: 'cancelado' });
          } else if (payload.new && payload.new.status === 'concluido' && (!payload.old || payload.old.status !== 'concluido')) {
            playAlert();
            chamarPedidoVoz(payload.new.numero_pedido || payload.new.id, payload.new.mesa_codigo, payload.new.cliente_nome, payload.new.para_viagem);
          }
          scheduleIncrementalFetch(payload.new.id);
        } else if (payload.eventType === 'DELETE') {
          if (payload.old && payload.old.id) {
            removerPedidoLocal(payload.old.id);
          }
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedido_itens' }, async payload => {
        if (payload.eventType === 'UPDATE' && payload.new && payload.new.cancelado === true) {
          const pedido = pedidos.find(p => p.id === payload.new.pedido_id);
          const item = (pedido?.pedido_itens || []).find(i => i.id === payload.new.id);
          if (item && !item.cancelado && avisarItemCancelado(pedido, item)) {
            item.cancelado = true;
            playAlert();
          }
        } else if (payload.eventType === 'INSERT' && payload.new) {
          const isCortesia = payload.new.cortesia_de_item_id ? true : false;
          const isLancadoDepois = Boolean(payload.new.lancado_depois);

          if ((isCortesia || isLancadoDepois) && isItemDaTela(payload.new)) {
            playAlert();
            const nomeProd = payload.new.nome_produto || 'Item';
            showNovoItemToast(`➕ Item adicionado: ${payload.new.quantidade || 1}x ${nomeProd}`);
          }

          if (isLancadoDepois && payload.new.pedido_id) {
            agendarImpressaoComplementar(payload.new.pedido_id);
          }
        }

        const pedidoId = (payload.new && payload.new.pedido_id) || (payload.old && payload.old.pedido_id);
        if (pedidoId) {
          scheduleIncrementalFetch(pedidoId);
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedido_impressoes' }, payload => {
        if (payload.new && payload.new.pedido_id) {
          mesclarLogImpressaoLocal(payload.new.pedido_id, payload.new);
          renderPedidos();
          scheduleIncrementalFetch(payload.new.pedido_id);
        }
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          updateConnectionStatus(true);
          if (realtimeJaConectouUmaVez || realtimeSofreuQueda) {
            realtimeSofreuQueda = false;
            realtimeJaConectouUmaVez = true;
            ressincronizarPedidosIncremental();
          } else {
            realtimeJaConectouUmaVez = true;
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          realtimeSofreuQueda = true;
          updateConnectionStatus(false);
        }
      });
  }

  // Lidar com conexão caindo ou voltando
  window.addEventListener('online', () => {
    updateConnectionStatus(true);
    fetchPedidosIniciais().then(recuperarConclusoesRetidas);
    verificarImpressaoPendentesAoConectar();
  });
  window.addEventListener('offline', () => {
    updateConnectionStatus(false);
  });

  // Lidar com repouso/troca de aba (CAF-000030: recarga completa apenas se ficou oculta > 60 segundos)
  let lastKdsHiddenTime = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      lastKdsHiddenTime = Date.now();
      // Em segundo plano os temporizadores podem congelar: grava o que estiver retido
      gravarRetidasAgora();
    } else if (document.visibilityState === 'visible') {
      const ocultaMs = lastKdsHiddenTime ? (Date.now() - lastKdsHiddenTime) : 0;
      if (ocultaMs > 60000) {
        fetchPedidosIniciais();
        verificarImpressaoPendentesAoConectar();
      } else {
        updateTimers();
      }
    }
  });

  // Teste de impressão
  btnTesteImpressao.addEventListener('click', () => {
    const fakePedido = {
      id: 999,
      numero_pedido: 999,
      mesa_codigo: 'TESTE M-01',
      created_at: new Date().toISOString(),
      total: 15.50,
      forma_pagamento: 'pix',
      status_pagamento: 'pago',
      criado_por_nome: currentUser ? currentUser.perfil.nome : 'Barista Teste',
      observacoes: 'Teste de impressão térmica com observação do item.'
    };
    const fakeItens = [
      { quantidade: 2, nome_produto: 'Espresso Duplo', preco_unitario: 6.00, observacoes: 'Bem quente' },
      { quantidade: 1, nome_produto: 'Pão de Queijo', preco_unitario: 3.50, observacoes: 'Aquecido' }
    ];
    if (window.cafeteriaPrint) {
      Promise.resolve(window.cafeteriaPrint.printPedido(fakePedido, fakeItens)).catch(() => {});
    }
  });

  // Hooks de diagnóstico / testes funcionais (CAF-000134)
  window.cozinhaVerificarPendentesImpressao = verificarImpressaoPendentesAoConectar;
  window.cozinhaVerificarConsistencia = verificarConsistenciaKds;
  window.cozinhaRessincronizarIncremental = ressincronizarPedidosIncremental;
  window.cozinhaCalcularEstadoTempoPedido = calcularEstadoTempoPedido;
  window.cozinhaTentarTravarEImprimir = tentarTravarEImprimir;
  window.cozinhaGetPedidos = () => pedidos;
  window.cozinhaGetFilaVoz = () => getFilaVozKds();

  // Init
  updateConnectionStatus(navigator.onLine);
  checkSession();

  // CAF-000064: Manter tela da cozinha sempre ligada
  if (window.WakeLockUtil) {
    window.WakeLockUtil.setupAutoWakeLock({ defaultActive: true });
  } else {
    window.addEventListener('load', () => {
      window.WakeLockUtil?.setupAutoWakeLock({ defaultActive: true });
    });
  }

})();
