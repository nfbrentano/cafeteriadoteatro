/**
 * js/utils/rateio-gorjetas.js
 * CAF-000144 — Cálculos em centavos inteiros para gorjetas, retenção legal
 * (Lei 13.419/2017 / CLT art. 457 §3º), taxa proporcional de cartão, rateio
 * entre colaboradores e exportação segura de CSV para a folha de pagamento.
 */

import { escapeCSV } from './csv-export.js';

export const LIMITES_RETENCAO_REGIME = Object.freeze({
  simples: 20,
  demais: 33
});

export function formatarCentavosBRL(centavos) {
  const val = (Math.round(Number(centavos) || 0)) / 100;
  return val.toFixed(2).replace('.', ',');
}

export function obterLimiteRetencao(regimeTributario) {
  return regimeTributario === 'demais' ? LIMITES_RETENCAO_REGIME.demais : LIMITES_RETENCAO_REGIME.simples;
}

/**
 * Valida regime tributário e percentual de retenção conforme Lei 13.419/2017.
 * Quando `normaColetivaPreveRetencao` é false, a retenção efetiva é sempre 0%.
 */
export function validarRetencaoGorjeta({
  regimeTributario = 'simples',
  retencaoPercentual = 0,
  normaColetivaPreveRetencao = false
} = {}) {
  if (regimeTributario !== 'simples' && regimeTributario !== 'demais') {
    return {
      valido: false,
      erro: 'Regime tributário inválido. Use simples ou demais.',
      limite: LIMITES_RETENCAO_REGIME.simples,
      retencaoEfetiva: 0
    };
  }

  const pct = Number(retencaoPercentual);
  if (!Number.isFinite(pct) || pct < 0) {
    return {
      valido: false,
      erro: 'Percentual de retenção não pode ser negativo.',
      limite: obterLimiteRetencao(regimeTributario),
      retencaoEfetiva: 0
    };
  }

  const limite = obterLimiteRetencao(regimeTributario);
  if (pct > limite) {
    const labelRegime = regimeTributario === 'simples' ? 'Simples Nacional' : 'Demais regimes';
    return {
      valido: false,
      erro: `Para o regime ${labelRegime}, o limite legal de retenção é de ${limite}%.`,
      limite,
      retencaoEfetiva: 0
    };
  }

  return {
    valido: true,
    erro: null,
    limite,
    retencaoEfetiva: normaColetivaPreveRetencao ? pct : 0
  };
}

/**
 * Calcula a taxa proporcional de cartão (somente percentual) em centavos inteiros.
 * Ex.: 1000 centavos (R$ 10,00) a 3% → 30 centavos (R$ 0,30).
 */
export function calcularTaxaCartaoGorjetaCents(valorCentavos, taxaPercentual) {
  const val = Math.max(0, Math.round(Number(valorCentavos) || 0));
  const pct = Math.max(0, Number(taxaPercentual) || 0);
  if (val === 0 || pct === 0) return 0;
  return Math.round((val * Math.round(pct * 100)) / 10000);
}

/**
 * Aloca um total inteiro em centavos proporcionalmente aos pesos informados.
 * O centavo restante vai para o maior valor (desempate: maior peso, menor índice),
 * espelhando exatamente `public.fn_alocar_centavos` no PostgreSQL.
 */
export function alocarCentavosProporcional(totalCentavos, pesos = []) {
  const n = pesos.length;
  if (n === 0) return { cotas: [], residuo: 0, extras: [] };

  const total = Math.max(0, Math.round(Number(totalCentavos) || 0));
  const pesosNum = pesos.map((p) => Math.max(0, Number(p) || 0));
  const somaPesos = pesosNum.reduce((acc, p) => acc + p, 0);

  if (total === 0) {
    return { cotas: pesos.map(() => 0), residuo: 0, extras: pesos.map(() => false) };
  }
  if (somaPesos <= 0) {
    throw new Error('Soma dos pesos para alocação deve ser maior que zero.');
  }

  const cotas = pesosNum.map((p) => Math.floor((total * p) / somaPesos));
  const alocado = cotas.reduce((acc, c) => acc + c, 0);
  const residuo = total - alocado;
  const extras = pesos.map(() => false);

  if (residuo > 0) {
    const ordem = Array.from({ length: n }, (_, idx) => idx).sort((a, b) => {
      if (cotas[b] !== cotas[a]) return cotas[b] - cotas[a];
      if (pesosNum[b] !== pesosNum[a]) return pesosNum[b] - pesosNum[a];
      return a - b;
    });

    for (let i = 0; i < residuo; i++) {
      const idx = ordem[i % n];
      cotas[idx] += 1;
      extras[idx] = true;
    }
  }

  return { cotas, residuo, extras };
}

/**
 * Calcula o rateio completo de gorjetas em centavos inteiros.
 * Garante para cada item: valor_bruto = taxa_cartao + retencao + valor_liquido
 * e soma(itens) === totais exatos (diferença de R$ 0,00).
 */
export function calcularRateioGorjetas({
  lancamentos = [],
  participantes = [],
  config = {},
  horasPorColaborador = {}
} = {}) {
  const regimeTributario = config.regime_tributario || config.regimeTributario || 'simples';
  const normaColetiva = Boolean(
    config.norma_coletiva_preve_retencao ?? config.normaColetivaPreveRetencao ?? false
  );
  const retencaoConfig = Number(
    config.retencao_percentual ?? config.retencaoPercentual ?? 0
  );
  const criterio = config.criterio_rateio || config.criterioRateio || 'partes_iguais';
  const descontarTaxa = Boolean(config.descontar_taxa_cartao ?? config.descontarTaxaCartao ?? false);

  const validacao = validarRetencaoGorjeta({
    regimeTributario,
    retencaoPercentual: retencaoConfig,
    normaColetivaPreveRetencao: normaColetiva
  });
  if (!validacao.valido) {
    throw new Error(validacao.erro);
  }

  const ativosLanc = lancamentos.filter((l) => l && !l.estornado);
  let totalBrutoCents = 0;
  let totalTaxaCartaoCents = 0;

  for (const l of ativosLanc) {
    const val = l.valor_centavos !== undefined
      ? Math.round(Number(l.valor_centavos) || 0)
      : Math.round((Number(l.valor) || 0) * 100);
    if (val <= 0) continue;

    const taxa = l.taxa_cartao_centavos !== undefined
      ? Math.round(Number(l.taxa_cartao_centavos) || 0)
      : calcularTaxaCartaoGorjetaCents(val, l.taxa_cartao_percentual || 0);

    totalBrutoCents += val;
    totalTaxaCartaoCents += taxa;
  }

  const totalTaxaDescontadaCents = descontarTaxa ? totalTaxaCartaoCents : 0;
  const baseRetencaoCents = Math.max(0, totalBrutoCents - totalTaxaDescontadaCents);
  const totalRetencaoCents = Math.round(
    (baseRetencaoCents * Math.round(validacao.retencaoEfetiva * 100)) / 10000
  );
  const totalDistribuivelCents = Math.max(
    0,
    totalBrutoCents - totalTaxaDescontadaCents - totalRetencaoCents
  );

  const elegiveis = participantes
    .filter((p) => p && p.ativo !== false)
    .map((p) => {
      const id = p.colaborador_id || p.id;
      let peso = 1;
      if (criterio === 'pontos') {
        peso = Number(p.pontos) || 0;
      } else if (criterio === 'horas') {
        peso = Number(horasPorColaborador[id] ?? p.horas ?? 0);
      }
      return {
        colaborador_id: id,
        colaborador_nome: p.colaborador_nome || p.nome || '',
        cargo_nome: p.cargo_nome || p.role || '',
        criterio,
        peso
      };
    })
    .filter((p) => p.peso > 0)
    .sort((a, b) => {
      const cmp = a.colaborador_nome.localeCompare(b.colaborador_nome, 'pt-BR');
      if (cmp !== 0) return cmp;
      return String(a.colaborador_id).localeCompare(String(b.colaborador_id));
    });

  if (totalBrutoCents > 0 && elegiveis.length === 0) {
    throw new Error(`Nenhum participante elegível encontrado para o critério ${criterio}.`);
  }

  const pesos = elegiveis.map((e) => e.peso);
  const distRes = alocarCentavosProporcional(totalDistribuivelCents, pesos);
  const retRes = alocarCentavosProporcional(totalRetencaoCents, pesos);
  const taxaRes = alocarCentavosProporcional(totalTaxaDescontadaCents, pesos);

  const itens = elegiveis.map((e, i) => {
    const liq = distRes.cotas[i];
    const ret = retRes.cotas[i];
    const taxa = taxaRes.cotas[i];
    return {
      ...e,
      valor_bruto_centavos: liq + ret + taxa,
      taxa_cartao_centavos: taxa,
      retencao_centavos: ret,
      valor_liquido_centavos: liq,
      centavo_extra: distRes.extras[i]
    };
  });

  const idxResiduo = distRes.extras.indexOf(true);
  const residuoColaboradorId = idxResiduo >= 0 ? elegiveis[idxResiduo].colaborador_id : null;

  return {
    regime_tributario: regimeTributario,
    norma_coletiva_preve_retencao: normaColetiva,
    retencao_percentual_config: retencaoConfig,
    retencao_percentual_efetivo: validacao.retencaoEfetiva,
    descontar_taxa_cartao: descontarTaxa,
    criterio_rateio: criterio,
    total_bruto_centavos: totalBrutoCents,
    total_taxa_cartao_centavos: totalTaxaCartaoCents,
    total_taxa_descontada_centavos: totalTaxaDescontadaCents,
    total_retencao_centavos: totalRetencaoCents,
    total_distribuivel_centavos: totalDistribuivelCents,
    centavos_residuo: distRes.residuo,
    residuo_colaborador_id: residuoColaboradorId,
    itens
  };
}

/**
 * Gera CSV da folha de pagamento protegido contra CSV Injection (OWASP / CAF-000132).
 * Colunas: Colaborador, Cargo, Critério, Peso/Base, Período, Bruto, Taxa Cartão, Retenção, Líquido, Centavo Extra.
 */
export function gerarCsvFolhaGorjetas(rateio, { separator = ';', incluirBOM = true } = {}) {
  const periodo = `${rateio?.periodo_inicio || ''} a ${rateio?.periodo_fim || ''}`.trim();
  const colunas = [
    'Colaborador',
    'Cargo',
    'Critério',
    'Base (Pontos/Horas)',
    'Período',
    'Valor Bruto (R$)',
    'Taxa Cartão (R$)',
    'Retenção (R$)',
    'Valor Líquido (R$)',
    'Centavo Extra'
  ];

  const linhas = [colunas.map((c) => escapeCSV(c, separator)).join(separator)];

  for (const item of rateio?.itens || []) {
    linhas.push([
      escapeCSV(item.colaborador_nome || '', separator),
      escapeCSV(item.cargo_nome || '', separator),
      escapeCSV(item.criterio || rateio?.criterio_rateio || '', separator),
      escapeCSV(String(item.peso ?? 1).replace('.', ','), separator),
      escapeCSV(periodo, separator),
      escapeCSV(formatarCentavosBRL(item.valor_bruto_centavos), separator),
      escapeCSV(formatarCentavosBRL(item.taxa_cartao_centavos || 0), separator),
      escapeCSV(formatarCentavosBRL(item.retencao_centavos || 0), separator),
      escapeCSV(formatarCentavosBRL(item.valor_liquido_centavos || 0), separator),
      escapeCSV(item.centavo_extra ? 'Sim' : 'Não', separator)
    ].join(separator));
  }

  const body = linhas.join('\r\n');
  return incluirBOM ? '\uFEFF' + body : body;
}
