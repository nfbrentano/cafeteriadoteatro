/**
 * CAF-000147 — Helper compartilhado de formatação de payload e envio Web Push (VAPID)
 * Compatível com Deno (Supabase Edge Functions) e Node/Vitest (testes automatizados).
 */

export function extrairEventoPush(body = {}) {
  const isWebhook = body && typeof body === 'object' && body.record && typeof body.record === 'object';
  const rec = isWebhook ? body.record : body;
  const oldRec = isWebhook ? (body.old_record || {}) : (body.old_record || {});

  const pedidoId = Number(rec.pedido_id ?? rec.id ?? 0);
  const numeroPedido = rec.numero_pedido || pedidoId;
  const pedidoToken = rec.pedido_token ? String(rec.pedido_token) : '';
  const mesaCodigo = rec.mesa_codigo ? String(rec.mesa_codigo) : '';
  const origem = rec.origem ? String(rec.origem) : '';
  const paraViagem = Boolean(rec.para_viagem);
  const status = rec.status ? String(rec.status) : '';
  const oldStatus = oldRec.status ? String(oldRec.status) : '';
  const motivoCancelamento = rec.motivo_cancelamento ? String(rec.motivo_cancelamento).trim() : '';

  let tipoEvento = rec.tipo_evento ? String(rec.tipo_evento) : null;
  if (!tipoEvento) {
    if (status === 'concluido' && oldStatus !== 'concluido') {
      tipoEvento = 'pedido_pronto';
    } else if (status === 'cancelado' && oldStatus === 'aguardando_aprovacao') {
      tipoEvento = 'pedido_recusado';
    }
  }

  return {
    pedidoId: Number.isFinite(pedidoId) && pedidoId > 0 ? pedidoId : null,
    numeroPedido,
    pedidoToken,
    mesaCodigo,
    origem,
    paraViagem,
    status,
    motivoCancelamento,
    tipoEvento
  };
}

export function montarPayloadNotificacaoPush(evento) {
  const url = evento.pedidoToken
    ? `/cardapio.html?pedido=${encodeURIComponent(evento.pedidoToken)}`
    : '/cardapio.html';

  if (evento.tipoEvento === 'pedido_recusado') {
    const corpo = evento.motivoCancelamento
      ? `Motivo: ${evento.motivoCancelamento}`
      : 'Por favor, consulte o atendente no balcão.';
    return {
      title: 'Seu pedido não pôde ser aceito',
      body: corpo,
      url,
      tag: `pedido-recusado-${evento.pedidoId}`,
      icon: '/assets/icons/icon-192.png',
      badge: '/assets/icons/favicon.png',
      pedido_id: evento.pedidoId,
      pedido_token: evento.pedidoToken,
      tipo_evento: 'pedido_recusado'
    };
  }

  const isRetirada = evento.origem === 'online'
    || evento.origem === 'totem'
    || evento.paraViagem
    || evento.mesaCodigo === 'RETIRADA'
    || evento.mesaCodigo === 'BALCAO'
    || !evento.mesaCodigo;

  const localRetirada = isRetirada
    ? 'Retire no balcão da Cafeteria do Teatro.'
    : `Mesa ${evento.mesaCodigo} — em instantes levaremos até você.`;

  return {
    title: `Seu pedido #${evento.numeroPedido} está pronto`,
    body: localRetirada,
    url,
    tag: `pedido-pronto-${evento.pedidoId}`,
    icon: '/assets/icons/icon-192.png',
    badge: '/assets/icons/favicon.png',
    pedido_id: evento.pedidoId,
    pedido_token: evento.pedidoToken,
    tipo_evento: 'pedido_pronto'
  };
}

export function isStatusAssinaturaInvalida(statusCode) {
  const code = Number(statusCode);
  return code === 404 || code === 410;
}

/**
 * Envio padrão em runtime Deno usando npm:web-push.
 * Em testes, o handler recebe um sendWebPush injetado (DI).
 */
export async function enviarWebPushVapidPadrao(subscription, payload, vapidConfig, webpushLib = null) {
  let webpush = webpushLib;
  if (!webpush) {
    const pkg = ['npm:', 'web-push@3.6.7'].join('');
    const mod = await import(/* @vite-ignore */ pkg);
    webpush = mod.default || mod;
  }
  webpush.setVapidDetails(
    vapidConfig.subject || 'mailto:contato@cafeteriadoteatro.com.br',
    vapidConfig.publicKey,
    vapidConfig.privateKey
  );
  try {
    const resp = await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.p256dh,
          auth: subscription.auth
        }
      },
      JSON.stringify(payload),
      { TTL: 3600 }
    );
    return { ok: true, statusCode: resp?.statusCode || 201 };
  } catch (err) {
    return {
      ok: false,
      statusCode: err?.statusCode || 500,
      error: err?.message || String(err)
    };
  }
}
