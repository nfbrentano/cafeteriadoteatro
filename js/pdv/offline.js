/* =========================================================
   PDV — FILA OFFLINE (INDEXEDDB) & SINCRONIZAÇÃO
   ========================================================= */

import { estadoPDV, definirGlobalPDV } from './estado.js';
import {
  openOfflineDB,
  dbSalvarPedidoOffline as salvarNaFila,
  dbObterFilaOffline as obterFila,
  dbRemoverPedidoOffline as removerDaFila,
  dbAtualizarStatusPedidoOffline as atualizarNaFila,
  dbReiniciarPedidoOffline as reiniciarNaFila
} from '../utils/offline-queue.js';

export function registrarOfflinePDV() {
  const showToast = (...args) => (window.showToast || estadoPDV.fn.showToast)?.(...args);
  const confirmAction = (...args) => (window.showConfirm || estadoPDV.fn.showConfirm)?.(...args);

  // Conexão reaproveitada entre as operações da fila
  let cachedDb = null;

  async function opcoesFila() {
    if (!cachedDb) {
      cachedDb = await openOfflineDB();
      if (cachedDb) cachedDb.onclose = () => { cachedDb = null; };
    }
    return { db: cachedDb };
  }

  const dbSalvarPedidoOffline = async (pedido) => salvarNaFila(pedido, await opcoesFila());
  const dbObterFilaOffline = async () => obterFila(await opcoesFila());
  const dbRemoverPedidoOffline = async (clientId) => removerDaFila(clientId, await opcoesFila());
  const dbAtualizarStatusPedidoOffline = async (clientId, status, ultimoErro = null) =>
    atualizarNaFila(clientId, status, ultimoErro, await opcoesFila());

  function atualizarModoConexaoCarrinho() {
    const { cartTotalLabel, cartOfflineNote, btnEnviarPedido } = estadoPDV.refs;
    if (cartTotalLabel) {
      cartTotalLabel.textContent = estadoPDV.isPdvOnline ? 'Total:' : 'Total estimado:';
    }
    if (cartOfflineNote) {
      if (!estadoPDV.isPdvOnline) {
        cartOfflineNote.classList.remove('hidden');
      } else {
        cartOfflineNote.classList.add('hidden');
      }
    }
    // CAF-000165: o rótulo do botão depende do bloqueio do envio, calculado pelo carrinho
    if (btnEnviarPedido) estadoPDV.fn.atualizarBotaoEnvio?.();
  }

  async function atualizarContadorFilaOffline() {
    const offlineQueueCount = estadoPDV.refs.offlineQueueCount || document.getElementById('offline-queue-count');
    const btnOfflineQueue = estadoPDV.refs.btnOfflineQueue || document.getElementById('btn-offline-queue');
    const getFila = estadoPDV.fn.dbObterFilaOffline || dbObterFilaOffline;
    const fila = await getFila();
    const count = fila.length;
    const countFalhas = fila.filter(p => p.status === 'falha' || p.status === 'falha_manual').length;
    if (offlineQueueCount) offlineQueueCount.textContent = count;

    if (btnOfflineQueue) {
      if (count > 0) {
        if (countFalhas > 0) {
          const textoFalha = countFalhas === 1 ? '1 pedido com falha' : `${countFalhas} pedidos com falha`;
          btnOfflineQueue.textContent = `⚠️ ${textoFalha}`;
          btnOfflineQueue.title = `${textoFalha} na fila offline`;
        } else {
          btnOfflineQueue.textContent = `⏳ ${count} Pendente${count > 1 ? 's' : ''}`;
          btnOfflineQueue.title = `${count} pedido(s) pendentes na fila offline`;
        }
        btnOfflineQueue.classList.remove('hidden');
        btnOfflineQueue.classList.add('pulse-queue');
      } else {
        btnOfflineQueue.classList.add('hidden');
        btnOfflineQueue.classList.remove('pulse-queue');
      }
    }
    return fila;
  }

  async function processarFilaOffline() {
    const btnSyncOfflineNow = estadoPDV.refs.btnSyncOfflineNow || document.getElementById('btn-sync-offline-now');
    const btnOfflineQueue = estadoPDV.refs.btnOfflineQueue || document.getElementById('btn-offline-queue');
    const modalOfflineQueue = estadoPDV.refs.modalOfflineQueue || document.getElementById('modal-offline-queue');
    if (estadoPDV.isSyncingQueue) return;
    if (!navigator.onLine) {
      await atualizarContadorFilaOffline();
      return;
    }

    const getFila = estadoPDV.fn.dbObterFilaOffline || dbObterFilaOffline;
    const fila = await getFila();
    if (fila.length === 0) {
      await atualizarContadorFilaOffline();
      return;
    }

    estadoPDV.isSyncingQueue = true;
    if (btnSyncOfflineNow) {
      btnSyncOfflineNow.disabled = true;
      btnSyncOfflineNow.textContent = '🔄 Enviando...';
    }
    if (btnOfflineQueue) {
      btnOfflineQueue.textContent = `🔄 Enviando (${fila.length})...`;
    }

    let enviadosComSucesso = 0;

    for (const pedido of fila) {
      if (!navigator.onLine) break;

      // Se atingiu falha_manual (máx 5 tentativas) ou ainda está no intervalo de backoff, pula no loop automático (CA14)
      if (pedido.status === 'falha_manual') continue;
      if (pedido.proxima_tentativa_em && Date.now() < pedido.proxima_tentativa_em) continue;

      try {
        await dbAtualizarStatusPedidoOffline(pedido.client_id, 'enviando');

        const { error: pedidoError } = await window.cafeteriaSupabase.rpc('criar_pedido', {
          p_payload: pedido.payload
        });

        if (pedidoError) {
          console.error('[OfflineQueue] Erro ao sincronizar pedido:', pedido.client_id, pedidoError);
          const isNetError = !navigator.onLine || (pedidoError.message && (
            pedidoError.message.includes('fetch') ||
            pedidoError.message.includes('network') ||
            pedidoError.message.includes('Failed')
          ));
          if (isNetError) {
            await dbAtualizarStatusPedidoOffline(pedido.client_id, 'aguardando_envio', 'Erro de conexão');
            break;
          } else {
            await dbAtualizarStatusPedidoOffline(pedido.client_id, 'falha', pedidoError.message);
          }
        } else {
          await dbRemoverPedidoOffline(pedido.client_id);
          enviadosComSucesso++;
          const mesaStr = pedido.mesa_codigo ? (pedido.mesa_codigo === 'BALCAO' ? 'Balcão' : `Mesa ${pedido.mesa_codigo}`) : 'Balcão';
          showToast(`✅ Pedido (${mesaStr}) sincronizado com a cozinha!`, 'success');
        }
      } catch (err) {
        console.error('[OfflineQueue] Exceção durante envio:', err);
        await dbAtualizarStatusPedidoOffline(pedido.client_id, 'aguardando_envio', err.message);
        break;
      }
    }

    estadoPDV.isSyncingQueue = false;
    if (btnSyncOfflineNow) {
      btnSyncOfflineNow.disabled = false;
      btnSyncOfflineNow.textContent = '🔄 Sincronizar Fila Agora';
    }

    await atualizarContadorFilaOffline();

    if (enviadosComSucesso > 0) {
      await estadoPDV.fn.loadActivePedidos?.();
    }

    if (modalOfflineQueue && !modalOfflineQueue.classList.contains('hidden')) {
      renderOfflineQueueModal();
    }
  }

  async function renderOfflineQueueModal() {
    const offlineQueueCount = estadoPDV.refs.offlineQueueCount || document.getElementById('offline-queue-count');
    const offlineQueueList = estadoPDV.refs.offlineQueueList || document.getElementById('offline-queue-list');
    const getFila = estadoPDV.fn.dbObterFilaOffline || dbObterFilaOffline;
    const fila = await getFila();
    if (offlineQueueCount) offlineQueueCount.textContent = fila.length;
    if (!offlineQueueList) return;

    if (fila.length === 0) {
      offlineQueueList.innerHTML = '<div style="text-align:center; padding: 30px; color: #888;">Nenhum pedido pendente na fila. Tudo sincronizado! 🎉</div>';
      return;
    }

    offlineQueueList.innerHTML = '';
    fila.forEach((p) => {
      const card = document.createElement('div');
      card.className = 'offline-card';

      const horaStr = p.created_at ? new Date(p.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--';
      const mesaNome = p.mesa_codigo ? (p.mesa_codigo === 'BALCAO' ? '🥡 Balcão / Viagem' : `Mesa ${p.mesa_codigo}`) : 'Balcão';
      const safeClienteNome = p.cliente_nome ? window.escapeHtml(p.cliente_nome) : '';
      const safeClienteStr = safeClienteNome ? ` · Cliente: ${safeClienteNome}` : '';
      const totalStr = (p.total_estimado || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

      let statusHtml = '';
      if (p.status === 'enviando') {
        statusHtml = '<span style="color: #1976d2; font-size: 11px; font-weight: bold;">🔄 Enviando...</span>';
      } else if (p.status === 'falha_manual' || p.status === 'falha') {
        const prefixo = p.status === 'falha_manual' ? '❌ Falha permanente' : '⚠️ Falha';
        statusHtml = `<span style="color: #d32f2f; font-size: 11px; font-weight: bold;" title="${window.escapeHtml(p.ultimo_erro || '')}">${prefixo}: ${window.escapeHtml(p.ultimo_erro || '')}</span>`;
      } else {
        statusHtml = '<span style="color: #f57c00; font-size: 11px; font-weight: bold;">⏳ Aguardando conexão</span>';
      }

      const safeMesaNome = window.escapeHtml(mesaNome || '');
      const safeHoraStr = window.escapeHtml(horaStr || '--:--');
      const safeItensResumo = window.escapeHtml(p.itens_resumo || 'Itens do pedido');
      const safeTotalStr = window.escapeHtml(totalStr || '');
      const safeClientId = window.escapeHtml((p.client_id || '').toString());

      card.innerHTML = `
        <div class="offline-card__header">
          <div class="offline-card__title">${safeMesaNome}${safeClienteStr}</div>
          <div class="offline-card__time">${safeHoraStr}</div>
        </div>
        <div class="offline-card__items">
          ${safeItensResumo}
        </div>
        <div class="offline-card__footer">
          <div>
            <span class="offline-card__total">Estimado: ${safeTotalStr}</span>
            <div style="margin-top: 2px;">${statusHtml}</div>
          </div>
          <div class="offline-card__actions">
            <button class="btn-queue-action btn-queue-action--retry" data-action="barista-retry-offline" data-client-id="${safeClientId}">Reenviar</button>
            <button class="btn-queue-action btn-queue-action--discard" data-action="barista-discard-offline" data-client-id="${safeClientId}">Descartar</button>
          </div>
        </div>
      `;
      offlineQueueList.appendChild(card);
    });
  }

  async function baristaReenviarPedidoOffline(clientId) {
    if (!navigator.onLine) {
      showToast('Aparelho ainda sem internet. O envio ocorrerá automaticamente na reconexão.', 'warning');
      return;
    }
    if (clientId) await reiniciarNaFila(clientId, await opcoesFila());
    await processarFilaOffline();
  }

  async function baristaDescartarPedidoOffline(clientId) {
    const confirmed = await confirmAction('Descartar Pedido?', 'Deseja realmente descartar este pedido da fila offline? Ele NÃO será enviado à cozinha.');
    if (!confirmed) return;
    await dbRemoverPedidoOffline(clientId);
    showToast('Pedido descartado da fila.', 'info');
    await atualizarContadorFilaOffline();
    renderOfflineQueueModal();
  }

  const { btnOfflineQueue, modalOfflineQueue, modalOfflineClose, modalOfflineCloseBtn, btnSyncOfflineNow } = estadoPDV.refs;

  if (btnOfflineQueue) {
    btnOfflineQueue.addEventListener('click', () => {
      renderOfflineQueueModal();
      if (modalOfflineQueue) modalOfflineQueue.classList.remove('hidden');
    });
  }
  if (modalOfflineClose) {
    modalOfflineClose.addEventListener('click', () => {
      if (modalOfflineQueue) modalOfflineQueue.classList.add('hidden');
    });
  }
  if (modalOfflineCloseBtn) {
    modalOfflineCloseBtn.addEventListener('click', () => {
      if (modalOfflineQueue) modalOfflineQueue.classList.add('hidden');
    });
  }
  if (btnSyncOfflineNow) {
    btnSyncOfflineNow.addEventListener('click', () => {
      processarFilaOffline();
    });
  }

  // Monitor de verificação da fila periódica (a cada 15s)
  estadoPDV.timers.offlineSyncInterval = setInterval(() => {
    if (navigator.onLine && !estadoPDV.isSyncingQueue) {
      processarFilaOffline();
    }
  }, 15000);

  definirGlobalPDV('baristaSalvarPedidoOffline', dbSalvarPedidoOffline);
  definirGlobalPDV('baristaObterFilaOffline', dbObterFilaOffline);
  definirGlobalPDV('baristaRemoverPedidoOffline', dbRemoverPedidoOffline);
  definirGlobalPDV('baristaReenviarPedidoOffline', baristaReenviarPedidoOffline);
  definirGlobalPDV('baristaDescartarPedidoOffline', baristaDescartarPedidoOffline);

  estadoPDV.fn.dbSalvarPedidoOffline = dbSalvarPedidoOffline;
  estadoPDV.fn.dbObterFilaOffline = dbObterFilaOffline;
  estadoPDV.fn.dbRemoverPedidoOffline = dbRemoverPedidoOffline;
  estadoPDV.fn.atualizarStatusPedidoOffline = dbAtualizarStatusPedidoOffline;
  estadoPDV.fn.atualizarModoConexaoCarrinho = atualizarModoConexaoCarrinho;
  estadoPDV.fn.atualizarContadorFilaOffline = atualizarContadorFilaOffline;
  estadoPDV.fn.processarFilaOffline = processarFilaOffline;
  estadoPDV.fn.renderOfflineQueueModal = renderOfflineQueueModal;
}
