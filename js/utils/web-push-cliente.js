/**
 * CAF-000147 — Utilitário cliente de Web Push para acompanhamento de pedido.
 * Regras:
 * - Nunca solicita permissão automaticamente ao carregar a página (CA02).
 * - Solicita Notification.requestPermission() apenas após ação explícita do usuário (CA01).
 * - Detecta iOS sem PWA instalada para instruir "Adicione à Tela de Início" (CA08).
 * - Armazena apenas a chave pública VAPID (nunca a chave privada) (CA11).
 */

const STORAGE_PREFIX = 'cafeteria_push_ativo_';

export function urlBase64ToUint8Array(base64String) {
  const clean = String(base64String || '').trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = globalThis.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isIosSemPwa(nav = globalThis.navigator, win = globalThis.window) {
  const ua = String(nav?.userAgent || '');
  const isIos = /iPhone|iPad|iPod/i.test(ua)
    || (nav?.platform === 'MacIntel' && Number(nav?.maxTouchPoints || 0) > 1);
  if (!isIos) return false;

  const isStandalone = Boolean(
    nav?.standalone === true
    || (typeof win?.matchMedia === 'function' && win.matchMedia('(display-mode: standalone)')?.matches)
  );
  return !isStandalone;
}

export function suportaWebPush(win = globalThis.window, nav = globalThis.navigator) {
  return Boolean(
    win
    && 'Notification' in win
    && nav
    && 'serviceWorker' in nav
    && 'PushManager' in win
  );
}

export function isAvisoPushAtivoLocal(pedidoToken, storage = globalThis.localStorage) {
  if (!pedidoToken || !storage) return false;
  try {
    return Boolean(storage.getItem(`${STORAGE_PREFIX}${pedidoToken}`));
  } catch (_) {
    return false;
  }
}

export async function obterVapidPublicKey({ supabaseClient, vapidPublicKey, win = globalThis.window } = {}) {
  const inlineKey = String(vapidPublicKey || win?.CAFETERIA_VAPID_PUBLIC_KEY || '').trim();
  if (inlineKey) return inlineKey;

  if (!supabaseClient) return '';
  try {
    const { data } = await supabaseClient
      .from('configuracoes_sistema')
      .select('valor')
      .eq('chave', 'push_vapid_public_key')
      .maybeSingle();
    if (data && data.valor !== null && data.valor !== undefined) {
      const val = typeof data.valor === 'string' ? data.valor : String(data.valor);
      return val.replace(/^"+|"+$/g, '').trim();
    }
  } catch (_) {
    // Silencioso: retornará vazio e UI informará indisponibilidade
  }
  return '';
}

function extrairAssinaturaJson(subscription) {
  if (!subscription) return null;
  if (typeof subscription.toJSON === 'function') {
    const json = subscription.toJSON();
    if (json && json.endpoint && json.keys?.p256dh && json.keys?.auth) {
      return {
        endpoint: json.endpoint,
        keys: {
          p256dh: json.keys.p256dh,
          auth: json.keys.auth
        }
      };
    }
  }
  if (subscription.endpoint && subscription.keys?.p256dh && subscription.keys?.auth) {
    return {
      endpoint: subscription.endpoint,
      keys: {
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth
      }
    };
  }
  return null;
}

export async function ativarAvisoPushPedido({
  pedidoToken,
  supabaseClient = globalThis.window?.cafeteriaSupabase,
  dbClientePedido = globalThis.window?.cafeteriaDB?.clientePedido,
  vapidPublicKey = '',
  win = globalThis.window,
  nav = globalThis.navigator,
  storage = globalThis.localStorage
} = {}) {
  if (!pedidoToken) {
    return { ok: false, motivo: 'token_ausente' };
  }
  if (isIosSemPwa(nav, win)) {
    return { ok: false, motivo: 'ios_sem_pwa' };
  }
  if (!suportaWebPush(win, nav)) {
    return { ok: false, motivo: 'nao_suportado' };
  }

  const permission = await win.Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, motivo: 'permissao_negada', permission };
  }

  let registration = null;
  if (typeof nav.serviceWorker.getRegistration === 'function') {
    registration = await nav.serviceWorker.getRegistration();
  }
  if (!registration && nav.serviceWorker.ready) {
    registration = await nav.serviceWorker.ready;
  }
  if (!registration || !registration.pushManager) {
    return { ok: false, motivo: 'sw_indisponivel' };
  }

  let subscription = typeof registration.pushManager.getSubscription === 'function'
    ? await registration.pushManager.getSubscription()
    : null;

  if (!subscription) {
    const publicKey = await obterVapidPublicKey({ supabaseClient, vapidPublicKey, win });
    if (!publicKey) {
      return { ok: false, motivo: 'vapid_nao_configurada' };
    }
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
  }

  const subJson = extrairAssinaturaJson(subscription);
  if (!subJson) {
    return { ok: false, motivo: 'assinatura_invalida' };
  }

  if (dbClientePedido && typeof dbClientePedido.registrarPush === 'function') {
    await dbClientePedido.registrarPush(pedidoToken, subJson);
  } else if (supabaseClient && typeof supabaseClient.rpc === 'function') {
    const { error } = await supabaseClient.rpc('registrar_push_pedido', {
      p_pedido_token: pedidoToken,
      p_assinatura: subJson
    });
    if (error) throw error;
  } else {
    throw new Error('Cliente Supabase indisponível para registrar aviso.');
  }

  try {
    storage?.setItem(`${STORAGE_PREFIX}${pedidoToken}`, subJson.endpoint);
  } catch (_) {}

  return { ok: true, endpoint: subJson.endpoint, assinatura: subJson };
}

export async function desativarAvisoPushPedido({
  pedidoToken,
  supabaseClient = globalThis.window?.cafeteriaSupabase,
  dbClientePedido = globalThis.window?.cafeteriaDB?.clientePedido,
  storage = globalThis.localStorage
} = {}) {
  if (!pedidoToken) return { ok: false, motivo: 'token_ausente' };

  let endpoint = null;
  try {
    endpoint = storage?.getItem(`${STORAGE_PREFIX}${pedidoToken}`) || null;
  } catch (_) {}

  if (dbClientePedido && typeof dbClientePedido.revogarPush === 'function') {
    await dbClientePedido.revogarPush(pedidoToken, endpoint);
  } else if (supabaseClient && typeof supabaseClient.rpc === 'function') {
    const { error } = await supabaseClient.rpc('revogar_push_pedido', {
      p_pedido_token: pedidoToken,
      p_endpoint: endpoint
    });
    if (error) throw error;
  }

  try {
    storage?.removeItem(`${STORAGE_PREFIX}${pedidoToken}`);
  } catch (_) {}

  return { ok: true };
}

const WebPushCliente = {
  urlBase64ToUint8Array,
  isIosSemPwa,
  suportaWebPush,
  isAvisoPushAtivoLocal,
  obterVapidPublicKey,
  ativarAvisoPushPedido,
  desativarAvisoPushPedido
};

if (typeof window !== 'undefined') {
  window.WebPushCliente = WebPushCliente;
}

export default WebPushCliente;
