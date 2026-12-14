/**
 * CAF-000088 / CAF-000028 / CAF-000134: Trava de Impressão Automática por Pedido e Estação
 */

export class ImpressaoTrava {
  constructor() {
    this.impressos = new Set();
  }

  chave(pedidoId, estacao = 'geral') {
    return `${pedidoId}:${estacao}`;
  }

  deveImprimirAutomatico(pedidoId, estacao = 'geral', forceManual = false) {
    if (forceManual) return true;
    const k = this.chave(pedidoId, estacao);
    if (this.impressos.has(k)) {
      return false; // Já impresso automaticamente
    }
    this.impressos.add(k);
    return true;
  }

  limpar(pedidoId = null, estacao = null) {
    if (pedidoId && estacao) {
      this.impressos.delete(this.chave(pedidoId, estacao));
    } else if (pedidoId) {
      for (const k of Array.from(this.impressos)) {
        if (k.startsWith(`${pedidoId}:`)) this.impressos.delete(k);
      }
    } else {
      this.impressos.clear();
    }
  }

  estaImpresso(pedidoId, estacao = 'geral') {
    return this.impressos.has(this.chave(pedidoId, estacao));
  }
}

export function isEstacaoComandaConfirmada(logs = [], estacao = 'todas') {
  if (!Array.isArray(logs) || logs.length === 0) return false;
  return logs.some(l =>
    l &&
    Boolean(l.confirmado_em) &&
    (l.tipo === 'comanda' || l.tipo === 'reimpressao') &&
    (l.estacao === estacao || l.estacao === 'todas')
  );
}

export function getEstacoesPendentesImpressao(pedido, logs = [], estacaoTela = 'todas', getItemEstacaoFn = null) {
  if (!pedido) return [];
  const resolveEstacao = typeof getItemEstacaoFn === 'function'
    ? getItemEstacaoFn
    : (it) => String(it?.estacao || 'cozinha').toLowerCase();

  const itensAtivos = (pedido.pedido_itens || pedido.itens || []).filter(it => it && !it.cancelado);
  const estacoesPresentes = new Set(itensAtivos.map(resolveEstacao));

  const estacoesAlvo = estacaoTela === 'todas'
    ? ['cozinha', 'bar'].filter(est => estacoesPresentes.has(est))
    : (estacoesPresentes.has(estacaoTela) ? [estacaoTela] : []);

  return estacoesAlvo.filter(est => !isEstacaoComandaConfirmada(logs, est));
}

export function resumirStatusImpressaoPedido(pedido, logs = [], estacaoTela = 'todas', getItemEstacaoFn = null) {
  const safeLogs = Array.isArray(logs) ? logs : [];
  const estacoesPendentes = getEstacoesPendentesImpressao(pedido, safeLogs, estacaoTela, getItemEstacaoFn);
  const logsDaTela = safeLogs.filter(l => {
    if (!l || (l.tipo !== 'comanda' && l.tipo !== 'reimpressao')) return false;
    if (estacaoTela === 'todas') return true;
    return l.estacao === estacaoTela || l.estacao === 'todas';
  });

  const logsConfirmados = logsDaTela
    .filter(l => Boolean(l.confirmado_em))
    .sort((a, b) => new Date(b.confirmado_em || b.impresso_em) - new Date(a.confirmado_em || a.impresso_em));

  const ultimoLogConfirmado = logsConfirmados[0] || null;
  const temTentativaNaoConfirmada = logsDaTela.some(l => !l.confirmado_em);

  let confirmada = false;
  if (estacaoTela === 'todas') {
    const itensAtivos = (pedido?.pedido_itens || pedido?.itens || []).filter(it => it && !it.cancelado);
    confirmada = itensAtivos.length > 0
      ? estacoesPendentes.length === 0 && logsConfirmados.length > 0
      : logsConfirmados.length > 0;
  } else {
    confirmada = isEstacaoComandaConfirmada(safeLogs, estacaoTela);
  }

  return {
    confirmada,
    estacoesPendentes,
    ultimoLogConfirmado,
    temTentativaNaoConfirmada
  };
}

export const impressaoTravaPadrao = new ImpressaoTrava();

if (typeof window !== 'undefined') {
  window.ImpressaoTravaUtils = {
    ImpressaoTrava,
    impressaoTravaPadrao,
    isEstacaoComandaConfirmada,
    getEstacoesPendentesImpressao,
    resumirStatusImpressaoPedido
  };
}

export default {
  ImpressaoTrava,
  impressaoTravaPadrao,
  isEstacaoComandaConfirmada,
  getEstacoesPendentesImpressao,
  resumirStatusImpressaoPedido
};
