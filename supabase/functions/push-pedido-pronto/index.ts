import {
  extrairEventoPush,
  montarPayloadNotificacaoPush,
  isStatusAssinaturaInvalida,
  enviarWebPushVapidPadrao
} from '../_shared/web-push-sender.js';

const JSON_HEADERS = {
  'Content-Type': 'application/json'
};

export function createPushPedidoProntoHandler({
  envGet,
  supabaseClient,
  sendWebPush = enviarWebPushVapidPadrao
} = {}) {
  return async function handlePushPedidoPronto(req) {
    if (req.method !== 'POST') {
      return new Response(JSON.stringify({ sucesso: false, erro: 'Method not allowed' }), {
        status: 405,
        headers: JSON_HEADERS
      });
    }

    let parsedBody = {};
    try {
      const raw = await req.text();
      parsedBody = raw ? JSON.parse(raw) : {};
    } catch (_) {
      return new Response(JSON.stringify({ sucesso: false, erro: 'JSON inválido' }), {
        status: 400,
        headers: JSON_HEADERS
      });
    }

    const evento = extrairEventoPush(parsedBody);
    if (!evento.pedidoId || !evento.tipoEvento) {
      return new Response(
        JSON.stringify({ sucesso: true, ignorado: true, motivo: 'Evento não elegível para envio push.' }),
        { status: 200, headers: JSON_HEADERS }
      );
    }

    const vapidPublicKey = envGet?.('VAPID_PUBLIC_KEY') || '';
    const vapidPrivateKey = envGet?.('VAPID_PRIVATE_KEY') || '';
    const vapidSubject = envGet?.('VAPID_SUBJECT') || 'mailto:contato@cafeteriadoteatro.com.br';

    if (!vapidPublicKey || !vapidPrivateKey) {
      await registrarStatusEnvio(supabaseClient, evento.pedidoId, evento.tipoEvento, {
        status: 'erro',
        erro_detalhe: 'Chaves VAPID não configuradas nos secrets da Edge Function.'
      });
      return new Response(
        JSON.stringify({ sucesso: false, erro: 'Chaves VAPID não configuradas.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    // 1. Idempotência: se o evento já foi enviado para este pedido, não reenvia (CA05)
    const { data: envioExistente } = await supabaseClient
      .from('push_envios')
      .select('id, status, total_enviados')
      .eq('pedido_id', evento.pedidoId)
      .eq('tipo_evento', evento.tipoEvento)
      .maybeSingle();

    if (envioExistente && envioExistente.status === 'enviado') {
      return new Response(
        JSON.stringify({
          sucesso: true,
          idempotente: true,
          enviados: 0,
          removidos_410: 0
        }),
        { status: 200, headers: JSON_HEADERS }
      );
    }

    // 2. Carrega assinaturas ativas e não expiradas do pedido
    const agoraIso = new Date().toISOString();
    const { data: assinaturas, error: errAssinaturas } = await supabaseClient
      .from('push_assinaturas')
      .select('id, endpoint, p256dh, auth, expira_em, revogada_em')
      .eq('pedido_id', evento.pedidoId);

    if (errAssinaturas) {
      await registrarStatusEnvio(supabaseClient, evento.pedidoId, evento.tipoEvento, {
        status: 'erro',
        erro_detalhe: errAssinaturas.message || 'Erro ao buscar assinaturas'
      });
      return new Response(
        JSON.stringify({ sucesso: false, erro: errAssinaturas.message }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    const validas = (assinaturas || []).filter(a =>
      !a.revogada_em && (!a.expira_em || new Date(a.expira_em).getTime() > new Date(agoraIso).getTime())
    );

    if (validas.length === 0) {
      await registrarStatusEnvio(supabaseClient, evento.pedidoId, evento.tipoEvento, {
        status: 'sem_assinatura',
        total_enviados: 0,
        total_removidos_410: 0,
        erro_detalhe: null
      });
      return new Response(
        JSON.stringify({ sucesso: true, enviados: 0, removidos_410: 0, sem_assinatura: true }),
        { status: 200, headers: JSON_HEADERS }
      );
    }

    const payload = montarPayloadNotificacaoPush(evento);
    let enviados = 0;
    let removidos410 = 0;
    const erros = [];

    for (const sub of validas) {
      try {
        const resp = await sendWebPush(sub, payload, {
          publicKey: vapidPublicKey,
          privateKey: vapidPrivateKey,
          subject: vapidSubject
        });

        if (resp && resp.ok) {
          enviados += 1;
        } else {
          const statusCode = resp?.statusCode || 500;
          if (isStatusAssinaturaInvalida(statusCode)) {
            await supabaseClient
              .from('push_assinaturas')
              .delete()
              .eq('id', sub.id);
            removidos410 += 1;
          } else {
            erros.push(`sub ${sub.id}: HTTP ${statusCode} ${resp?.error || ''}`.trim());
          }
        }
      } catch (err) {
        const statusCode = err?.statusCode || 500;
        if (isStatusAssinaturaInvalida(statusCode)) {
          await supabaseClient
            .from('push_assinaturas')
            .delete()
            .eq('id', sub.id);
          removidos410 += 1;
        } else {
          erros.push(`sub ${sub.id}: ${err?.message || String(err)}`);
        }
      }
    }

    const sucessoFinal = enviados > 0 || (removidos410 > 0 && erros.length === 0);
    await registrarStatusEnvio(supabaseClient, evento.pedidoId, evento.tipoEvento, {
      status: sucessoFinal ? 'enviado' : 'erro',
      total_enviados: enviados,
      total_removidos_410: removidos410,
      erro_detalhe: erros.length > 0 ? erros.join(' | ') : null,
      enviado_em: sucessoFinal ? new Date().toISOString() : null
    });

    return new Response(
      JSON.stringify({
        sucesso: sucessoFinal,
        idempotente: false,
        tipo_evento: evento.tipoEvento,
        enviados,
        removidos_410: removidos410,
        erros
      }),
      { status: sucessoFinal ? 200 : 502, headers: JSON_HEADERS }
    );
  };
}

async function registrarStatusEnvio(supabaseClient, pedidoId, tipoEvento, dados) {
  try {
    await supabaseClient
      .from('push_envios')
      .upsert(
        [{
          pedido_id: pedidoId,
          tipo_evento: tipoEvento,
          status: dados.status,
          total_enviados: dados.total_enviados ?? 0,
          total_removidos_410: dados.total_removidos_410 ?? 0,
          erro_detalhe: dados.erro_detalhe ?? null,
          enviado_em: dados.enviado_em ?? null
        }],
        { onConflict: 'pedido_id,tipo_evento' }
      );
  } catch (_) {
    // Nunca propaga falha de log
  }
}

if (typeof globalThis.Deno !== 'undefined' && typeof globalThis.Deno.serve === 'function') {
  globalThis.Deno.serve(async (req) => {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    const supabaseUrl = globalThis.Deno.env.get('SUPABASE_URL') || '';
    const serviceRoleKey = globalThis.Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const supabaseClient = createClient(supabaseUrl, serviceRoleKey);
    const handler = createPushPedidoProntoHandler({
      envGet: (name) => globalThis.Deno.env.get(name),
      supabaseClient
    });
    return handler(req);
  });
}
