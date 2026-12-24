/**
 * js/utils/offline-queue.js
 * Gerenciador de persistência local da fila offline de pedidos do PDV.
 * Suporta IndexedDB com fallback transparente em localStorage (CAF-000018 / CAF-000093).
 */

export const IDB_NAME = 'CafeteriaPDV_DB';
export const IDB_VERSION = 1;
export const IDB_STORE = 'pedidos_offline';
export const FALLBACK_KEY = 'cafeteria_pedidos_offline_fallback';

/**
 * Abre conexão com o banco IndexedDB local
 * @param {IDBFactory} [customIndexedDB]
 * @returns {Promise<IDBDatabase|null>}
 */
export function openOfflineDB(customIndexedDB) {
  const idb = customIndexedDB || (typeof window !== 'undefined' ? window.indexedDB : null);
  return new Promise((resolve) => {
    if (!idb) {
      return resolve(null);
    }
    try {
      const request = idb.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          const store = db.createObjectStore(IDB_STORE, { keyPath: 'client_id' });
          store.createIndex('created_at', 'created_at', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = (e) => {
        console.error('[OfflineDB] Erro ao abrir IndexedDB:', e);
        resolve(null);
      };
    } catch (err) {
      console.error('[OfflineDB] Falha crítica no IndexedDB:', err);
      resolve(null);
    }
  });
}

/**
 * Salva ou atualiza um pedido na fila offline (IndexedDB com fallback para localStorage)
 * @param {Object} pedidoData
 * @param {Object} [options]
 * @returns {Promise<boolean>}
 */
export async function dbSalvarPedidoOffline(pedidoData, options = {}) {
  if (!pedidoData || !pedidoData.client_id) {
    return false;
  }
  const storage = options.localStorage || (typeof window !== 'undefined' ? window.localStorage : null);
  const db = options.db !== undefined ? options.db : await openOfflineDB(options.indexedDB);

  if (!db) {
    if (!storage) return false;
    try {
      const list = JSON.parse(storage.getItem(FALLBACK_KEY) || '[]');
      const idx = list.findIndex(p => p.client_id === pedidoData.client_id);
      if (idx >= 0) {
        list[idx] = pedidoData;
      } else {
        list.push(pedidoData);
      }
      storage.setItem(FALLBACK_KEY, JSON.stringify(list));
      return true;
    } catch (e) {
      console.error('[OfflineDB] Fallback localStorage falhou ao gravar:', e);
      return false;
    }
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(pedidoData);
      tx.oncomplete = () => resolve(true);
      tx.onerror = (e) => {
        console.error('[OfflineDB] Erro ao gravar pedido:', e);
        resolve(false);
      };
    } catch (err) {
      console.error('[OfflineDB] Exceção ao gravar pedido:', err);
      resolve(false);
    }
  });
}

/**
 * Obtém todos os pedidos pendentes na fila ordenados cronologicamente
 * @param {Object} [options]
 * @returns {Promise<Array>}
 */
export async function dbObterFilaOffline(options = {}) {
  const storage = options.localStorage || (typeof window !== 'undefined' ? window.localStorage : null);
  const db = options.db !== undefined ? options.db : await openOfflineDB(options.indexedDB);

  if (!db) {
    if (!storage) return [];
    try {
      const list = JSON.parse(storage.getItem(FALLBACK_KEY) || '[]');
      list.sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
      return list;
    } catch {
      return [];
    }
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = req.result || [];
        items.sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
        resolve(items);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/**
 * Remove um pedido sincronizado da fila offline
 * @param {string} clientId
 * @param {Object} [options]
 * @returns {Promise<boolean>}
 */
export async function dbRemoverPedidoOffline(clientId, options = {}) {
  if (!clientId) return false;
  const storage = options.localStorage || (typeof window !== 'undefined' ? window.localStorage : null);
  const db = options.db !== undefined ? options.db : await openOfflineDB(options.indexedDB);

  // O pedido pode ter caído no fallback enquanto o IndexedDB falhava: limpa os dois.
  let limpouFallback = false;
  if (storage) {
    try {
      const list = JSON.parse(storage.getItem(FALLBACK_KEY) || '[]');
      const restantes = list.filter(item => item.client_id !== clientId);
      if (restantes.length !== list.length) storage.setItem(FALLBACK_KEY, JSON.stringify(restantes));
      limpouFallback = true;
    } catch {
      limpouFallback = false;
    }
  }

  if (!db) return limpouFallback;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.delete(clientId);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export const MAX_TENTATIVAS = 5;

/** Espera antes da próxima tentativa automática: 30s, 60s, 2min e depois 5min. */
export function getBackoffMs(tentativas) {
  if (tentativas === 1) return 30 * 1000;
  if (tentativas === 2) return 60 * 1000;
  if (tentativas === 3) return 120 * 1000;
  return 300 * 1000;
}

function aplicarStatus(item, status, ultimoErro) {
  item.status = status;
  if (ultimoErro !== null) item.ultimo_erro = ultimoErro;
  if (status === 'falha') {
    item.tentativas = (item.tentativas || 0) + 1;
    if (item.tentativas >= MAX_TENTATIVAS) {
      item.status = 'falha_manual';
      item.proxima_tentativa_em = null;
    } else {
      item.proxima_tentativa_em = Date.now() + getBackoffMs(item.tentativas);
    }
  } else if (status === 'aguardando_envio') {
    item.proxima_tentativa_em = null;
  }
}

async function alterarPedidoOffline(clientId, alterar, options = {}) {
  if (!clientId) return false;
  const storage = options.localStorage || (typeof window !== 'undefined' ? window.localStorage : null);
  const db = options.db !== undefined ? options.db : await openOfflineDB(options.indexedDB);

  let alterouFallback = false;
  if (storage) {
    try {
      const list = JSON.parse(storage.getItem(FALLBACK_KEY) || '[]');
      const item = list.find(p => p.client_id === clientId);
      if (item) {
        alterar(item);
        storage.setItem(FALLBACK_KEY, JSON.stringify(list));
        alterouFallback = true;
      }
    } catch {
      alterouFallback = false;
    }
  }

  if (!db) return alterouFallback;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(clientId);
      req.onsuccess = () => {
        if (req.result) {
          const item = req.result;
          alterar(item);
          store.put(item);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } else {
          resolve(alterouFallback);
        }
      };
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Atualiza status e último erro de um pedido na fila offline.
 * O status 'falha' conta uma tentativa e agenda a próxima.
 * @param {string} clientId
 * @param {string} status
 * @param {string|null} [ultimoErro]
 * @param {Object} [options]
 * @returns {Promise<boolean>}
 */
export function dbAtualizarStatusPedidoOffline(clientId, status, ultimoErro = null, options = {}) {
  return alterarPedidoOffline(clientId, item => aplicarStatus(item, status, ultimoErro), options);
}

/** Reenvio manual: zera as tentativas e libera o pedido para envio imediato. */
export function dbReiniciarPedidoOffline(clientId, options = {}) {
  return alterarPedidoOffline(clientId, item => {
    item.status = 'aguardando_envio';
    item.tentativas = 0;
    item.proxima_tentativa_em = null;
  }, options);
}
