/**
 * CAF-000145 — Sincronização PDV → display do cliente
 *
 * Cada mensagem carrega o estado completo da tela (nunca um "delta"), com número
 * de sequência: perder mensagens não deixa item fantasma. O mesmo envelope sai
 * por BroadcastChannel (segundo monitor) e por broadcast do Supabase Realtime
 * (tablet separado); quem recebe descarta a cópia repetida pela sequência.
 */

export const PREFIXO_CANAL = 'display-cliente:';

export const ROTULOS_FORMA = Object.freeze({
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  cartao_debito: 'Cartão de débito',
  cartao_credito: 'Cartão de crédito',
  conta_cliente: 'Conta do cliente',
  vale_presente: 'Vale-presente',
  outros: 'Outros'
});

const texto = (valor, limite = 80) => String(valor ?? '').trim().slice(0, limite);
const cents = (valor) => Math.max(0, Math.round(Number(valor) || 0));

export function primeiroNome(nome) {
  return texto(nome).split(/\s+/)[0] || '';
}

/** (51) 9****-1234 — o número completo nunca vai para a tela pública. */
export function mascararTelefone(telefone) {
  let d = String(telefone ?? '').replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d[2]}****-${d.slice(-4)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ****-${d.slice(-4)}`;
  return '';
}

/**
 * Monta o estado enviado ao display. Só copia campo por campo da lista abaixo:
 * o que não estiver aqui (telefone completo, e-mail, CPF, observações, dados de
 * outros pedidos) não tem como sair do PDV.
 */
export function montarEstado({
  fase = 'vazio', itens = [], subtotalCents = 0, descontos = [], taxaCents = 0, jaPagoCents = 0,
  totalCents = 0, trocoCents = 0, cliente = null, pix = null, final = null, convidarCadastro = false
} = {}) {
  return {
    fase,
    itens: itens.map((item) => ({
      nome: texto(item.nome),
      quantidade: Number(item.quantidade) || 0,
      detalhes: (item.detalhes || []).map((d) => texto(d, 120)).filter(Boolean),
      totalCents: cents(item.totalCents)
    })),
    subtotalCents: cents(subtotalCents),
    descontos: descontos
      .map((d) => ({ rotulo: texto(d.rotulo) || 'Desconto', valorCents: cents(d.valorCents) }))
      .filter((d) => d.valorCents > 0),
    taxaCents: cents(taxaCents),
    jaPagoCents: cents(jaPagoCents),
    totalCents: cents(totalCents),
    trocoCents: cents(trocoCents),
    cliente: cliente
      ? {
        primeiroNome: primeiroNome(cliente.nome),
        telefone: mascararTelefone(cliente.telefone),
        saldoCents: cliente.saldoCents === null || cliente.saldoCents === undefined ? null : cents(cliente.saldoCents),
        ganhaCents: cents(cliente.ganhaCents)
      }
      : null,
    pix: pix?.payload ? { payload: String(pix.payload), valorCents: cents(pix.valorCents) } : null,
    final: final
      ? {
        formas: (final.formas || []).map((f) => ROTULOS_FORMA[f] || 'Outros'),
        totalCents: cents(final.totalCents),
        trocoCents: cents(final.trocoCents)
      }
      : null,
    convidarCadastro: Boolean(convidarCadastro) && !cliente
  };
}

/** Lado do PDV: envelopa o estado. A época distingue um PDV recarregado. */
export function criarEmissor(origem, epoca = Date.now()) {
  let seq = 0;
  return (estado) => ({ t: 'estado', origem, epoca, seq: ++seq, estado });
}

/** Lado do display: só aceita estado mais novo que o que já está na tela. */
export function criarReceptor() {
  let origem = null;
  let epoca = 0;
  let seq = 0;
  return {
    aceitar(msg) {
      if (!msg || msg.t !== 'estado' || !msg.estado) return false;
      if (msg.origem === origem && (msg.epoca < epoca || (msg.epoca === epoca && msg.seq <= seq))) return false;
      ({ origem, epoca, seq } = msg);
      return true;
    },
    reiniciar() {
      origem = null;
      epoca = 0;
      seq = 0;
    }
  };
}

/**
 * Liga os dois transportes ao canal secreto do pareamento. Nunca lança: o PDV
 * continua vendendo mesmo que a sincronização falhe (RNF05).
 */
export function conectarCanal(canal, { supabase, aoReceber, aoConectar } = {}) {
  const topico = PREFIXO_CANAL + canal;
  let local = null;
  let remoto = null;
  let pronto = false;

  try {
    if (typeof BroadcastChannel === 'function') {
      local = new BroadcastChannel(topico);
      local.onmessage = (evento) => aoReceber?.(evento.data);
    }
  } catch (err) {
    console.warn('[Display] BroadcastChannel indisponível:', err);
  }

  try {
    if (typeof supabase?.channel === 'function') {
      remoto = supabase.channel(topico, { config: { broadcast: { self: false } } });
      remoto.on('broadcast', { event: 'msg' }, (evento) => aoReceber?.(evento?.payload));
      remoto.subscribe((status) => {
        pronto = status === 'SUBSCRIBED';
        if (pronto) queueMicrotask(() => aoConectar?.());
      });
    }
  } catch (err) {
    console.warn('[Display] Realtime indisponível:', err);
  }

  return {
    enviar(msg) {
      try {
        local?.postMessage(msg);
        if (pronto) {
          Promise.resolve(remoto.send?.({ type: 'broadcast', event: 'msg', payload: msg })).catch(() => {});
        }
      } catch (err) {
        console.warn('[Display] Falha ao enviar:', err);
      }
    },
    fechar() {
      pronto = false;
      try {
        local?.close();
        if (remoto) supabase.removeChannel?.(remoto);
      } catch (err) {
        console.warn('[Display] Falha ao fechar canal:', err);
      }
    }
  };
}
