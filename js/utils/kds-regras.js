/**
 * CAF-000088 / CAF-000025 / CAF-000007 / CAF-000026 / CAF-000134: Regras de Negócio do KDS
 */

export function isPedidoLiberadoParaKds(pedido, options = {}) {
  if (!pedido || pedido.status === 'aguardando_aprovacao' || pedido.status === 'aguardando_pagamento') {
    return false;
  }
  if (!pedido.retirada_em) return true;
  const retMs = new Date(pedido.retirada_em).getTime();
  if (Number.isNaN(retMs)) return true;
  const {
    agora = Date.now(),
    antecedenciaMin = 20
  } = options;
  const agoraMs = agora instanceof Date ? agora.getTime() : Number(agora);
  const antMin = Number.isFinite(Number(antecedenciaMin)) ? Number(antecedenciaMin) : 20;
  return (retMs - agoraMs) <= (antMin * 60 * 1000);
}

export function obterNumeroOrigemPedido(pedido, listaPedidos = []) {
  if (!pedido) return 'origem';
  if (pedido.pedido_origem_numero !== undefined && pedido.pedido_origem_numero !== null && pedido.pedido_origem_numero !== '') {
    return pedido.pedido_origem_numero;
  }
  if (pedido.pedido_origem && pedido.pedido_origem.numero_pedido !== undefined && pedido.pedido_origem.numero_pedido !== null && pedido.pedido_origem.numero_pedido !== '') {
    return pedido.pedido_origem.numero_pedido;
  }
  if (pedido.pedido_origem_id !== undefined && pedido.pedido_origem_id !== null && Array.isArray(listaPedidos)) {
    const origem = listaPedidos.find(p => p && String(p.id) === String(pedido.pedido_origem_id));
    if (origem && origem.numero_pedido !== undefined && origem.numero_pedido !== null && origem.numero_pedido !== '') {
      return origem.numero_pedido;
    }
  }
  return pedido.pedido_origem_id || 'origem';
}

export function calcularInicioSlaPedido(pedido, antecedenciaMin = 20) {
  const createdRaw = pedido && pedido.created_at ? pedido.created_at : Date.now();
  const createdMs = new Date(createdRaw).getTime();
  const safeCreatedMs = Number.isNaN(createdMs) ? Date.now() : createdMs;

  if (pedido && pedido.retirada_em) {
    const retMs = new Date(pedido.retirada_em).getTime();
    if (!Number.isNaN(retMs)) {
      const antMin = Number.isFinite(Number(antecedenciaMin)) ? Number(antecedenciaMin) : 20;
      const liberacaoMs = retMs - (antMin * 60000);
      return new Date(Math.max(safeCreatedMs, liberacaoMs));
    }
  }

  return new Date(safeCreatedMs);
}

export function calcularEstadoTempoPedido(pedido, options = {}) {
  const {
    agora = Date.now(),
    alvoMin = 15,
    antecedenciaMin = 20,
    desvioRelogioMs = 0
  } = options;

  const alvo = Math.max(1, Number(alvoMin) || 15);
  const alvoMs = alvo * 60 * 1000;
  const inicioSla = calcularInicioSlaPedido(pedido, antecedenciaMin);
  const inicioMs = inicioSla.getTime() + desvioRelogioMs;
  const agoraMs = agora instanceof Date ? agora.getTime() : Number(agora);

  let decorridoMs = 0;
  if (pedido && (pedido.status === 'concluido' || pedido.status === 'entregue')) {
    const fimRaw = pedido.concluido_em || pedido.updated_at || inicioSla;
    const fimMs = new Date(fimRaw).getTime();
    decorridoMs = Math.max(0, (Number.isNaN(fimMs) ? agoraMs : fimMs) - inicioMs);
  } else {
    decorridoMs = Math.max(0, agoraMs - inicioMs);
  }

  const restanteMs = alvoMs - decorridoMs;
  const ratio = alvoMs > 0 ? (decorridoMs / alvoMs) : 0;

  const totalSegundos = Math.floor(decorridoMs / 1000);
  const minutos = Math.floor(totalSegundos / 60);
  const segundos = totalSegundos % 60;
  const mm = String(minutos).padStart(2, '0');
  const ss = String(segundos).padStart(2, '0');

  let semaforo = 'semaforo-verde';
  let isAtrasado = false;
  let isPulsing = false;

  if (!pedido || (pedido.status !== 'concluido' && pedido.status !== 'entregue')) {
    if (ratio >= 1.0) {
      semaforo = 'semaforo-vermelho';
      isAtrasado = true;
      const excessoMs = decorridoMs - alvoMs;
      if (excessoMs <= 120000) {
        isPulsing = true;
      }
    } else if (ratio >= 0.7) {
      semaforo = 'semaforo-amarelo';
    }
  }

  return {
    inicioSla,
    inicioSlaIso: inicioSla.toISOString(),
    alvoMin: alvo,
    decorridoMs,
    restanteMs,
    ratio,
    mm,
    ss,
    semaforo,
    isAtrasado,
    isPulsing
  };
}

export function calcularSemaforo(createdAt, tempoAlvoMin = 15, options = {}) {
  const {
    agora = Date.now(),
    desvioRelogioMs = 0,
    retiradaEm = null,
    retirada_em = null,
    antecedenciaMin = 20
  } = options;

  const inicio = calcularInicioSlaPedido(
    { created_at: createdAt, retirada_em: retiradaEm || retirada_em },
    antecedenciaMin
  );
  const createdTime = inicio.getTime() + desvioRelogioMs;
  const decorridoMin = Math.max(0, (agora - createdTime) / 60000);
  const alvo = Math.max(1, Number(tempoAlvoMin) || 15);

  if (decorridoMin < alvo * 0.7) {
    return { cor: 'verde', decorridoMin: Math.round(decorridoMin), alvo, atrasado: false };
  } else if (decorridoMin <= alvo) {
    return { cor: 'amarelo', decorridoMin: Math.round(decorridoMin), alvo, atrasado: false };
  } else {
    return { cor: 'vermelho', decorridoMin: Math.round(decorridoMin), alvo, atrasado: true };
  }
}

export function ordenarFilaKDS(pedidos = [], options = {}) {
  if (!Array.isArray(pedidos)) return [];
  const antecedenciaMin = options && Number.isFinite(Number(options.antecedenciaMin))
    ? Number(options.antecedenciaMin)
    : 20;

  return [...pedidos].sort((a, b) => {
    // 1. Prioridade alta primeiro
    const prioA = a.prioridade ? 1 : 0;
    const prioB = b.prioridade ? 1 : 0;
    if (prioB !== prioA) return prioB - prioA;

    // 2. Pedidos com itens adicionados depois (selo NOVO) vêm antes
    const novosA = a.novosPendentesCount || 0;
    const novosB = b.novosPendentesCount || 0;
    if (novosB !== novosA) return novosB - novosA;

    // 3. Mais antigos (considerando início do SLA para agendados) primeiro
    const tA = calcularInicioSlaPedido(a, antecedenciaMin).getTime();
    const tB = calcularInicioSlaPedido(b, antecedenciaMin).getTime();
    return tA - tB;
  });
}

export function agruparPorEstacao(itens = []) {
  const bar = [];
  const cozinha = [];

  for (const item of itens) {
    if (!item) continue;
    const estacao = String(item.estacao || (item.categoria && item.categoria.estacao) || '').toLowerCase();
    if (estacao === 'bar') {
      bar.push(item);
    } else {
      cozinha.push(item);
    }
  }

  return { bar, cozinha };
}

export function verificarConclusaoEstacoes(pedido = {}, estacoesNecessarias = []) {
  const concluidas = new Set(pedido.estacoes_concluidas || []);
  for (const est of estacoesNecessarias) {
    if (!concluidas.has(est)) return false;
  }
  return true;
}

export function consolidarProducao(pedidos = []) {
  const consolidado = new Map();

  for (const p of pedidos) {
    if (!p || p.status === 'cancelado' || p.status === 'concluido' || p.status === 'entregue') continue;
    const itens = p.itens || p.pedido_itens || [];
    for (const item of itens) {
      if (item.cancelado || item.pronto_em) continue;
      const chave = item.produto_nome || item.nome || `Item ${item.id}`;
      const qtd = Number(item.quantidade) || 1;
      const atual = consolidado.get(chave) || { nome: chave, quantidade: 0, pedidos: [] };
      atual.quantidade += qtd;
      if (p.id && !atual.pedidos.includes(p.id)) atual.pedidos.push(p.id);
      consolidado.set(chave, atual);
    }
  }

  return Array.from(consolidado.values()).sort((a, b) => b.quantidade - a.quantidade);
}

if (typeof window !== 'undefined') {
  window.KdsRegras = {
    isPedidoLiberadoParaKds,
    obterNumeroOrigemPedido,
    calcularInicioSlaPedido,
    calcularEstadoTempoPedido,
    calcularSemaforo,
    ordenarFilaKDS,
    agruparPorEstacao,
    verificarConclusaoEstacoes,
    consolidarProducao
  };
}

export default {
  isPedidoLiberadoParaKds,
  obterNumeroOrigemPedido,
  calcularInicioSlaPedido,
  calcularEstadoTempoPedido,
  calcularSemaforo,
  ordenarFilaKDS,
  agruparPorEstacao,
  verificarConclusaoEstacoes,
  consolidarProducao
};
