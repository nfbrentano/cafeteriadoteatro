/* =========================================================
   SW.JS — Service Worker Otimizado | Cafeteria do Teatro
   Performance · Estratégia Híbrida de Cache · Suporte Offline
   ========================================================= */

const CACHE_VERSION = 'v16';
const STATIC_CACHE = `cafeteria-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `cafeteria-runtime-${CACHE_VERSION}`;
const MAX_RUNTIME_ITEMS = 60;

// CAF-000140: só o que o site público usa. No build as três listas são geradas a partir do dist/.
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/cardapio.html',
  '/404.html',
  '/manifest.json',
  '/css/main.css',
  '/css/cardapio-bundle.css',
  '/css/404-bundle.css',
  '/css/base.css',
  '/css/components.css',
  '/css/home.css',
  '/css/cardapio.css',
  '/css/promocoes.css',
  '/css/curtain.css',
  '/js/supabase-client.js',
  '/js/db.js',
  '/js/home-dynamic.js',
  '/js/curtain.js',
  '/js/main.js',
  '/js/cardapio-dynamic.js',
  '/js/cardapio.js',
  '/assets/icons/favicon.png',
  '/assets/icons/icon-192.png',
  '/assets/images/logo-cafeteria-do-teatro.webp',
  '/assets/images/logo-cafeteria-do-teatro-escura.webp'
];

// Pacote de operação: baixado só em quem abre admin, PDV, KDS, totem ou retirada
const OPERATION_ASSETS = [
  '/pedidos.html',
  '/cozinha.html',
  '/minha-escala.html',
  '/css/minha-escala.css',
  '/js/minha-escala.js',
  '/css/pedidos.css',
  '/css/cozinha.css',
  '/css/cozinha-itens-prontos.css',
  '/js/pedidos.js',
  '/js/cozinha.js',
  '/js/pedido-print.js',
  '/assets/audio/ding.wav'
];
const OPERATION_EXTERNAL_ASSETS = [];

// Não leva a versão no prefixo de propósito: a existência do cache marca o aparelho como de operação
const OPERATION_CACHE_PREFIX = 'cafeteria-operacao-';
const OPERATION_CACHE = `${OPERATION_CACHE_PREFIX}${CACHE_VERSION}`;
const OPERATION_PATH = /\/(admin|pedidos|cozinha|totem|retirada|minha-escala|display)(\.html)?$/;

async function cacheOperationAssets() {
  const cache = await caches.open(OPERATION_CACHE);
  await Promise.all([...OPERATION_ASSETS, ...OPERATION_EXTERNAL_ASSETS].map(async (url) => {
    try {
      if (!(await cache.match(url))) await cache.add(url);
    } catch (err) {
      console.warn('[SW] Aviso ao pré-cachear ativo de operação:', url, err);
    }
  }));
}

// Aparelho que já usou uma tela de operação recebe o pacote já na instalação da versão nova
async function isOperationDevice() {
  const keys = await caches.keys();
  if (keys.some((key) => key.startsWith(OPERATION_CACHE_PREFIX))) return true;

  const ehOperacao = (item) => OPERATION_PATH.test(new URL(item.url).pathname);
  for (const key of keys.filter((k) => k.startsWith('cafeteria-runtime-'))) {
    const cache = await caches.open(key);
    if ((await cache.keys()).some(ehOperacao)) return true;
  }

  if (!self.clients || typeof self.clients.matchAll !== 'function') return false;
  const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return janelas.some(ehOperacao);
}

/**
 * Limita o número de itens armazenados em um cache
 */
async function trimCache(cacheName, maxItems) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxItems) {
      await cache.delete(keys[0]);
      trimCache(cacheName, maxItems);
    }
  } catch (e) {
    // Falha silenciosa para não interromper fluxo
  }
}

// Instalação: Pré-cache dos ativos estáticos principais
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('[SW] Aviso ao pré-cachear alguns ativos:', err);
      });
    }).then(async () => {
      if (await isOperationDevice()) await cacheOperationAssets();
    })
  );
});

// Ativação: Limpeza de caches antigos e claim imediato
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== STATIC_CACHE && key !== RUNTIME_CACHE && key !== OPERATION_CACHE) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Comunicação com a aplicação
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'CACHE_OPERATION') {
    event.waitUntil(cacheOperationAssets());
  }
});

// Fetch: Gerenciamento inteligente de requisições
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Apenas requisições GET
  if (request.method !== 'GET') return;

  // Ignorar protocolos não suportados (ex: chrome-extension)
  if (!url.protocol.startsWith('http')) return;

  // CAF-000118 / RNF01 / CA08: Chamadas ao Supabase (REST, RPC, Auth, Storage, Realtime) NUNCA passam pelo cache
  const isSupabaseRequest =
    url.hostname.includes('supabase.co') ||
    url.pathname.startsWith('/rest/v1') ||
    url.pathname.startsWith('/auth/v1') ||
    url.pathname.startsWith('/storage/v1') ||
    url.pathname.startsWith('/realtime/v1');

  if (isSupabaseRequest) {
    return; // Deixa o navegador ir 100% direto para a rede
  }

  // version.json sempre busca versão mais recente da rede com fallback para cache
  if (url.pathname.endsWith('/version.json')) {
    event.respondWith(
      fetch(request).catch(() => caches.match(request))
    );
    return;
  }

  // 1. Navegação de páginas HTML -> Network First com fallback para cache/offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.status === 200) {
            const copy = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => {
              cache.put(request, copy);
              trimCache(RUNTIME_CACHE, MAX_RUNTIME_ITEMS);
            });
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request, { ignoreSearch: true });
          if (cached) return cached;
          const cachedPath = await caches.match(url.pathname);
          if (cachedPath) return cachedPath;
          return caches.match('/index.html');
        })
    );
    return;
  }

  // 2. Fontes do Google e CDNs estáticos -> Cache First com revalidação
  const ALLOWED_CDN_HOSTS = [
    'fonts.googleapis.com',
    'fonts.gstatic.com',
    'cdn.jsdelivr.net'
  ];

  if (ALLOWED_CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) return cachedResponse;

        return fetch(request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(RUNTIME_CACHE).then((cache) => {
              cache.put(request, copy);
              trimCache(RUNTIME_CACHE, MAX_RUNTIME_ITEMS);
            });
          }
          return networkResponse;
        }).catch(() => null);
      })
    );
    return;
  }

  // 3. Ativos estáticos locais (CSS, JS, Imagens locais) -> Stale-While-Revalidate
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(RUNTIME_CACHE).then((cache) => {
              cache.put(request, copy);
              trimCache(RUNTIME_CACHE, MAX_RUNTIME_ITEMS);
            });
          }
          return networkResponse;
        })
        .catch(() => null);

      return cachedResponse || fetchPromise;
    })
  );
});

// =========================================================
// CAF-000147 — Web Push: Aviso de Pedido Pronto / Recusado
// =========================================================

function handlePushEvent(event) {
  let data = {};
  if (event && event.data) {
    try {
      data = typeof event.data.json === 'function' ? event.data.json() : {};
    } catch (_) {
      try {
        const txt = typeof event.data.text === 'function' ? event.data.text() : '';
        data = txt ? { body: txt } : {};
      } catch (__) {
        data = {};
      }
    }
  }

  const title = data.title || 'Seu pedido está pronto';
  const body = data.body || 'Retire seu pedido no balcão da Cafeteria do Teatro.';
  const url = data.url || '/cardapio.html';
  const options = {
    body,
    icon: data.icon || '/assets/icons/icon-192.png',
    badge: data.badge || '/assets/icons/favicon.png',
    tag: data.tag || 'cafeteria-pedido-push',
    renotify: true,
    data: {
      url,
      pedido_id: data.pedido_id || null,
      pedido_token: data.pedido_token || null,
      tipo_evento: data.tipo_evento || 'pedido_pronto'
    }
  };

  if (event && typeof event.waitUntil === 'function' && self.registration && typeof self.registration.showNotification === 'function') {
    event.waitUntil(self.registration.showNotification(title, options));
  }
}

function handleNotificationClickEvent(event) {
  if (event && event.notification && typeof event.notification.close === 'function') {
    event.notification.close();
  }

  const rawUrl = (event && event.notification && event.notification.data && event.notification.data.url)
    ? String(event.notification.data.url)
    : '/cardapio.html';

  // Permite apenas caminhos relativos seguros ou mesma origem
  const targetUrl = rawUrl.startsWith('/') ? rawUrl : '/cardapio.html';

  if (event && typeof event.waitUntil === 'function' && self.clients) {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        for (const client of (clientList || [])) {
          if (client.url && client.url.includes(targetUrl) && typeof client.focus === 'function') {
            return client.focus();
          }
        }
        if (typeof self.clients.openWindow === 'function') {
          return self.clients.openWindow(targetUrl);
        }
        return null;
      })
    );
  }
}

self.addEventListener('push', handlePushEvent);
self.addEventListener('notificationclick', handleNotificationClickEvent);
self.__swPushHandlers = { handlePushEvent, handleNotificationClickEvent };
