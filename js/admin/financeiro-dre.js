/**
 * js/admin/financeiro-dre.js
 * Fluxo de Caixa, DRE Gerencial, Recebíveis, Metas de Venda e Exportação CSV (CAF-000137)
 */
import { escapeCSV } from '../utils/csv-export.js';
import { registrarMetasERecebiveis } from "./financeiro-metas.js";

export function registrarDreEFluxoFinanceiro(ctx) {
  const {
    getDespesasCache,
    formatarMoeda,
    formatarData,
    formatarNomeMes,
    getMesAtualYM,
    showToast
  } = ctx;

  const filterFluxoMes = document.getElementById('filter-fluxo-mes');
  const btnRecarregarFluxo = document.getElementById('btn-recarregar-fluxo');
  const fluxoTotalEntradas = document.getElementById('fluxo-total-entradas');
  const fluxoTotalSaidas = document.getElementById('fluxo-total-saidas');
  const fluxoTotalSaldo = document.getElementById('fluxo-total-saldo');
  const cardFluxoSaldo = document.getElementById('card-fluxo-saldo');
  const tbodyFluxoCaixa = document.getElementById('tbody-fluxo-caixa');
  const filterResultadoMes = document.getElementById('filter-resultado-mes');
  const filterResultadoRegime = document.getElementById('filter-resultado-regime');
  const btnRecarregarResultado = document.getElementById('btn-recarregar-resultado');
  const btnExportarDRECSV = document.getElementById('btn-exportar-dre-csv');
  const drePeriodoLabel = document.getElementById('dre-periodo-label');
  const dreFaturamentoBruto = document.getElementById('dre-faturamento-bruto');
  const dreFaturamentoBrutoPct = document.getElementById('dre-faturamento-bruto-pct');
  const dreDescontos = document.getElementById('dre-descontos');
  const dreDescontosPct = document.getElementById('dre-descontos-pct');
  const dreTaxasPagamento = document.getElementById('dre-taxas-pagamento');
  const dreTaxasPagamentoPct = document.getElementById('dre-taxas-pagamento-pct');
  const dreFaturamentoLiquido = document.getElementById('dre-faturamento-liquido');
  const dreFaturamentoLiquidoPct = document.getElementById('dre-faturamento-liquido-pct');
  const dreTotalCMV = document.getElementById('dre-total-cmv');
  const dreTotalCMVPct = document.getElementById('dre-total-cmv-pct');
  const dreCMVItens = document.getElementById('dre-cmv-itens');
  const dreCMVPerdas = document.getElementById('dre-cmv-perdas');
  const dreMargemContribuicao = document.getElementById('dre-margem-contribuicao');
  const dreMargemContribuicaoPct = document.getElementById('dre-margem-contribuicao-pct');
  const dreTotalDespesasOperacionais = document.getElementById('dre-total-despesas-operacionais');
  const dreTotalDespesasPct = document.getElementById('dre-total-despesas-pct');
  const dreTotalVariaveis = document.getElementById('dre-total-variaveis');
  const dreListaVariaveis = document.getElementById('dre-lista-variaveis');
  const dreTotalFixas = document.getElementById('dre-total-fixas');
  const dreListaFixas = document.getElementById('dre-lista-fixas');
  const dreBoxResultadoFinal = document.getElementById('dre-box-resultado-final');
  const dreResultadoFinal = document.getElementById('dre-resultado-final');
  const dreResultadoFinalPct = document.getElementById('dre-resultado-final-pct');

  const metasApi = registrarMetasERecebiveis(ctx);
  let fluxoAtual = [];
  let dreCacheAtual = null;

  function bindDreEvents() {
    if (filterResultadoMes) filterResultadoMes.addEventListener('change', carregarResultadoDRE);
    if (filterResultadoRegime) filterResultadoRegime.addEventListener('change', carregarResultadoDRE);
    if (btnRecarregarResultado) btnRecarregarResultado.addEventListener('click', carregarResultadoDRE);
    if (btnExportarDRECSV) btnExportarDRECSV.addEventListener('click', exportarCSVDRE);
    metasApi.bindMetasEvents();
    if (btnRecarregarFluxo) btnRecarregarFluxo.addEventListener('click', carregarFluxoCaixa);
    if (filterFluxoMes) filterFluxoMes.addEventListener('change', carregarFluxoCaixa);
  }

  function initDefaultMonths() {
    if (filterFluxoMes && !filterFluxoMes.value) {
      filterFluxoMes.value = getMesAtualYM();
    }
    if (filterResultadoMes && !filterResultadoMes.value) {
      filterResultadoMes.value = getMesAtualYM();
    }
  }

  async function carregarFluxoCaixa() {
    if (!tbodyFluxoCaixa) return;
    const mesYM = filterFluxoMes ? filterFluxoMes.value : getMesAtualYM();
    if (!mesYM) return;

    tbodyFluxoCaixa.innerHTML =
      '<tr><td colspan="7" style="text-align:center; padding:20px; color:#64748b;">Carregando fluxo de caixa...</td></tr>';

    try {
      const [ano, mes] = mesYM.split('-').map(Number);
      const ultimoDia = new Date(ano, mes, 0).getDate();
      const dtInicio = `${mesYM}-01`;
      const dtFim = `${mesYM}-${String(ultimoDia).padStart(2, '0')}`;

      const db = window.cafeteriaDB?.financeiro;
      if (!db) return;

      fluxoAtual = await db.getFluxoCaixa(dtInicio, dtFim);

      let totalVendas = 0;
      let totalCreditos = 0;
      let totalDespesas = 0;
      let totalSangrias = 0;

      fluxoAtual.forEach((f) => {
        totalVendas += Number(f.total_vendas) || 0;
        totalCreditos += Number(f.total_creditos) || 0;
        totalDespesas += Number(f.total_despesas_pagas) || 0;
        totalSangrias += Number(f.total_sangrias) || 0;
      });

      const totalEntradas = totalVendas + totalCreditos;
      const totalSaidas = totalDespesas + totalSangrias;
      const saldoPeriodo = totalEntradas - totalSaidas;

      if (fluxoTotalEntradas) fluxoTotalEntradas.textContent = formatarMoeda(totalEntradas);
      if (fluxoTotalSaidas) fluxoTotalSaidas.textContent = formatarMoeda(totalSaidas);
      if (fluxoTotalSaldo) {
        fluxoTotalSaldo.textContent = formatarMoeda(saldoPeriodo);
        fluxoTotalSaldo.style.color = saldoPeriodo >= 0 ? '#15803d' : '#dc2626';
      }
      if (cardFluxoSaldo) {
        cardFluxoSaldo.style.borderColor = saldoPeriodo >= 0 ? '#bbf7d0' : '#fecaca';
        cardFluxoSaldo.style.background = saldoPeriodo >= 0 ? '#f0fdf4' : '#fef2f2';
      }

      if (fluxoAtual.length === 0) {
        tbodyFluxoCaixa.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:25px; color:#64748b;">Nenhuma movimentação financeira no período selecionado.</td></tr>`;
        return;
      }

      tbodyFluxoCaixa.innerHTML = fluxoAtual
        .map((f) => {
          const saldoDia = Number(f.saldo_dia) || 0;
          const saldoAcum = Number(f.saldo_acumulado) || 0;

          return `
          <tr style="border-bottom:1px solid #f1f5f9;">
            <td style="padding:10px 12px; font-weight:600; color:#1e293b;">${formatarData(f.data)}</td>
            <td style="padding:10px 12px; text-align:right; color:#15803d; font-weight:500;">${formatarMoeda(f.total_vendas)}</td>
            <td style="padding:10px 12px; text-align:right; color:#2563eb; font-weight:500;">${formatarMoeda(f.total_creditos)}</td>
            <td style="padding:10px 12px; text-align:right; color:#b91c1c; font-weight:500;">${formatarMoeda(f.total_despesas_pagas)}</td>
            <td style="padding:10px 12px; text-align:right; color:#ea580c; font-weight:500;">${formatarMoeda(f.total_sangrias)}</td>
            <td style="padding:10px 12px; text-align:right; font-weight:700; color:${saldoDia >= 0 ? '#15803d' : '#dc2626'};">
              ${formatarMoeda(saldoDia)}
            </td>
            <td style="padding:10px 12px; text-align:right; font-weight:700; color:${saldoAcum >= 0 ? '#1e293b' : '#dc2626'};">
              ${formatarMoeda(saldoAcum)}
            </td>
          </tr>
        `;
        })
        .join('');
    } catch (err) {
      console.error('Erro ao carregar fluxo de caixa:', err);
      tbodyFluxoCaixa.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px; color:#ef4444;">Erro ao carregar fluxo de caixa.</td></tr>`;
    }
  }

  async function carregarResultadoDRE() {
    const mesYM = filterResultadoMes ? filterResultadoMes.value : getMesAtualYM();
    if (!mesYM) return;
    const regime = filterResultadoRegime ? filterResultadoRegime.value : 'caixa';

    const [anoStr, mesStr] = mesYM.split('-');
    const ano = parseInt(anoStr, 10);
    const mes = parseInt(mesStr, 10);
    const ultimoDia = new Date(ano, mes, 0).getDate();
    const inicio = `${mesYM}-01`;
    const fim = `${mesYM}-${String(ultimoDia).padStart(2, '0')}`;

    if (drePeriodoLabel) {
      drePeriodoLabel.textContent = `Período de Apuração: ${formatarNomeMes(mesYM)} (Regime de ${regime === 'competencia' ? 'Competência' : 'Caixa'})`;
    }

    try {
      const db = window.cafeteriaDB?.financeiro;
      let dreData = null;
      if (db && typeof db.obterDRE === 'function') {
        dreData = await db.obterDRE(inicio, fim, regime);
      }

      if (!dreData) {
        const pagasNoPeriodo = getDespesasCache().filter((d) => {
          const refDate = regime === 'competencia' ? d.vencimento : d.pago_em;
          return refDate && refDate.substring(0, 7) === mesYM;
        });

        let fixas = 0;
        let variaveis = 0;
        const mapaCategorias = new Map();

        pagasNoPeriodo.forEach((d) => {
          const catNome = d.categoria?.nome || 'Outros';
          const catTipo = d.tipo || 'fixa';
          const val = Number(d.valor_pago || d.valor) || 0;
          if (catNome.toLowerCase().includes('taxa') || catNome.toLowerCase().includes('maquininha'))
            return;
          if (catTipo === 'variavel') variaveis += val;
          else fixas += val;
          mapaCategorias.set(catNome, {
            categoria: catNome,
            tipo: catTipo,
            total: (mapaCategorias.get(catNome)?.total || 0) + val
          });
        });

        dreData = {
          faturamento_bruto: 0,
          faturamento_bruto_pct: 100.0,
          descontos: 0,
          descontos_pct: 0,
          taxas_pagamento: 0,
          taxas_pagamento_pct: 0,
          receita_liquida: 0,
          receita_liquida_pct: 0,
          cmv_itens: 0,
          cmv_perdas: 0,
          cmv_total: 0,
          cmv_total_pct: 0,
          margem_contribuicao: 0,
          margem_contribuicao_pct: 0,
          despesas_fixas: fixas,
          despesas_fixas_pct: 0,
          despesas_variaveis: variaveis,
          despesas_variaveis_pct: 0,
          despesas_total: fixas + variaveis,
          despesas_total_pct: 0,
          despesas_categorias: Array.from(mapaCategorias.values()),
          resultado_liquido: -(fixas + variaveis),
          resultado_liquido_pct: 0
        };
      }

      dreCacheAtual = dreData;

      const fatBruto = Number(dreData.faturamento_bruto) || 0;
      const fatBrutoPct = Number(dreData.faturamento_bruto_pct) || 100;
      const descontos = Number(dreData.descontos) || 0;
      const descontosPct = Number(dreData.descontos_pct) || 0;
      const taxas = Number(dreData.taxas_pagamento) || 0;
      const taxasPct = Number(dreData.taxas_pagamento_pct) || 0;
      const fatLiquido = Number(dreData.receita_liquida) || 0;
      const fatLiquidoPct = Number(dreData.receita_liquida_pct) || 0;
      const cmvTotal = Number(dreData.cmv_total) || 0;
      const cmvTotalPct = Number(dreData.cmv_total_pct) || 0;
      const cmvItens = Number(dreData.cmv_itens) || 0;
      const cmvPerdas = Number(dreData.cmv_perdas) || 0;
      const margem = Number(dreData.margem_contribuicao) || 0;
      const margemPct = Number(dreData.margem_contribuicao_pct) || 0;
      const totalDespesas = Number(dreData.despesas_total) || 0;
      const totalDespesasPct = Number(dreData.despesas_total_pct) || 0;
      const totalFixas = Number(dreData.despesas_fixas) || 0;
      const totalVar = Number(dreData.despesas_variaveis) || 0;
      const resultado = Number(dreData.resultado_liquido) || 0;
      const resultadoPct = Number(dreData.resultado_liquido_pct) || 0;

      if (dreFaturamentoBruto) dreFaturamentoBruto.textContent = formatarMoeda(fatBruto);
      if (dreFaturamentoBrutoPct) dreFaturamentoBrutoPct.textContent = `(${fatBrutoPct.toFixed(1)}%)`;
      if (dreDescontos) dreDescontos.textContent = `-${formatarMoeda(descontos)}`;
      if (dreDescontosPct) dreDescontosPct.textContent = `(${descontosPct.toFixed(1)}%)`;
      if (dreTaxasPagamento) dreTaxasPagamento.textContent = `-${formatarMoeda(taxas)}`;
      if (dreTaxasPagamentoPct) dreTaxasPagamentoPct.textContent = `(${taxasPct.toFixed(1)}%)`;
      if (dreFaturamentoLiquido) dreFaturamentoLiquido.textContent = formatarMoeda(fatLiquido);
      if (dreFaturamentoLiquidoPct)
        dreFaturamentoLiquidoPct.textContent = `(${fatLiquidoPct.toFixed(1)}%)`;
      if (dreTotalCMV) dreTotalCMV.textContent = `-${formatarMoeda(cmvTotal)}`;
      if (dreTotalCMVPct) dreTotalCMVPct.textContent = `(${cmvTotalPct.toFixed(1)}%)`;
      if (dreCMVItens) dreCMVItens.textContent = formatarMoeda(cmvItens);
      if (dreCMVPerdas) dreCMVPerdas.textContent = formatarMoeda(cmvPerdas);
      if (dreMargemContribuicao) dreMargemContribuicao.textContent = formatarMoeda(margem);
      if (dreMargemContribuicaoPct)
        dreMargemContribuicaoPct.textContent = `(${margemPct.toFixed(1)}%)`;
      if (dreTotalDespesasOperacionais)
        dreTotalDespesasOperacionais.textContent = `-${formatarMoeda(totalDespesas)}`;
      if (dreTotalDespesasPct)
        dreTotalDespesasPct.textContent = `(${totalDespesasPct.toFixed(1)}%)`;
      if (dreTotalFixas) dreTotalFixas.textContent = formatarMoeda(totalFixas);
      if (dreTotalVariaveis) dreTotalVariaveis.textContent = formatarMoeda(totalVar);

      if (dreResultadoFinal) {
        dreResultadoFinal.textContent = formatarMoeda(resultado);
      }
      if (dreResultadoFinalPct) {
        dreResultadoFinalPct.textContent = `(${resultadoPct.toFixed(1)}%)`;
      }
      if (dreBoxResultadoFinal) {
        dreBoxResultadoFinal.style.background = resultado >= 0 ? '#f0fdf4' : '#fef2f2';
        dreBoxResultadoFinal.style.color = resultado >= 0 ? '#15803d' : '#b91c1c';
        dreBoxResultadoFinal.style.borderColor = resultado >= 0 ? '#bbf7d0' : '#fecaca';
      }

      renderDRECategoriasDetalhe(dreData.despesas_categorias || []);
    } catch (err) {
      console.error('Erro ao calcular DRE:', err);
    }
  }

  function renderDRECategoriasDetalhe(categorias = []) {
    if (!dreListaVariaveis || !dreListaFixas) return;

    const fixas = categorias.filter((c) => c.tipo !== 'variavel');
    const variaveis = categorias.filter((c) => c.tipo === 'variavel');

    if (fixas.length === 0) {
      dreListaFixas.innerHTML = `<div style="font-size:12px; color:#94a3b8; font-style:italic;">Nenhuma despesa fixa no período.</div>`;
    } else {
      dreListaFixas.innerHTML = fixas
        .map(
          (c) => `
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span>• ${c.categoria}</span>
          <span style="font-weight:600; color:#334155;">${formatarMoeda(c.total)}</span>
        </div>
      `
        )
        .join('');
    }

    if (variaveis.length === 0) {
      dreListaVariaveis.innerHTML = `<div style="font-size:12px; color:#94a3b8; font-style:italic;">Nenhum custo variável no período.</div>`;
    } else {
      dreListaVariaveis.innerHTML = variaveis
        .map(
          (c) => `
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span>• ${c.categoria}</span>
          <span style="font-weight:600; color:#334155;">${formatarMoeda(c.total)}</span>
        </div>
      `
        )
        .join('');
    }
  }

  const TITULO_DETALHE_DRE = '--- Detalhamento por Categoria ---';
  function exportarCSVDRE() {
    if (!dreCacheAtual) {
      showToast('Calcule o DRE antes de exportar.', 'warning');
      return;
    }
    const mesYM = filterResultadoMes ? filterResultadoMes.value : getMesAtualYM();
    const d = dreCacheAtual;

    const linhas = [
      ['Estrutura do DRE Gerencial', 'Valor (R$)', 'AV (%)'],
      [
        '(+) Faturamento Bruto (Vendas Realizadas)',
        (Number(d.faturamento_bruto) || 0).toFixed(2).replace('.', ','),
        '100,0%'
      ],
      [
        '(-) Descontos e Cupons Concedidos',
        `-${(Number(d.descontos) || 0).toFixed(2).replace('.', ',')}`,
        `${(Number(d.descontos_pct) || 0).toFixed(1).replace('.', ',')}%`
      ],
      [
        '(-) Taxas de Meios de Pagamento',
        `-${(Number(d.taxas_pagamento) || 0).toFixed(2).replace('.', ',')}`,
        `${(Number(d.taxas_pagamento_pct) || 0).toFixed(1).replace('.', ',')}%`
      ],
      [
        '(=) Receita Operacional Líquida',
        (Number(d.receita_liquida) || 0).toFixed(2).replace('.', ','),
        `${(Number(d.receita_liquida_pct) || 0).toFixed(1).replace('.', ',')}%`
      ],
      [
        '(-) Custo da Mercadoria Vendida (CMV Real + Perdas)',
        `-${(Number(d.cmv_total) || 0).toFixed(2).replace('.', ',')}`,
        `${(Number(d.cmv_total_pct) || 0).toFixed(1).replace('.', ',')}%`
      ],
      [
        '   • CMV dos Produtos Vendidos (Fichas Técnicas)',
        (Number(d.cmv_itens) || 0).toFixed(2).replace('.', ','),
        ''
      ],
      [
        '   • Perdas e Quebras de Estoque',
        (Number(d.cmv_perdas) || 0).toFixed(2).replace('.', ','),
        ''
      ],
      [
        '(=) Margem de Contribuição Bruta',
        (Number(d.margem_contribuicao) || 0).toFixed(2).replace('.', ','),
        `${(Number(d.margem_contribuicao_pct) || 0).toFixed(1).replace('.', ',')}%`
      ],
      [
        '(-) Despesas Operacionais Totais',
        `-${(Number(d.despesas_total) || 0).toFixed(2).replace('.', ',')}`,
        `${(Number(d.despesas_total_pct) || 0).toFixed(1).replace('.', ',')}%`
      ],
      [
        '   • Despesas Fixas',
        `-${(Number(d.despesas_fixas) || 0).toFixed(2).replace('.', ',')}`,
        `${(Number(d.despesas_fixas_pct) || 0).toFixed(1).replace('.', ',')}%`
      ],
      [
        '   • Despesas Variáveis (sem taxas)',
        `-${(Number(d.despesas_variaveis) || 0).toFixed(2).replace('.', ',')}`,
        `${(Number(d.despesas_variaveis_pct) || 0).toFixed(1).replace('.', ',')}%`
      ]
    ];

    if (Array.isArray(d.despesas_categorias) && d.despesas_categorias.length > 0) {
      linhas.push([TITULO_DETALHE_DRE, '', '']);
      d.despesas_categorias.forEach((cat) => {
        linhas.push([
          `   [${cat.tipo === 'fixa' ? 'Fixa' : 'Variável'}] ${cat.categoria}`,
          `-${(Number(cat.total) || 0).toFixed(2).replace('.', ',')}`,
          `${(Number(cat.percentual_receita || 0)).toFixed(1).replace('.', ',')}%`
        ]);
      });
    }

    linhas.push([
      '(=) Resultado Operacional Líquido',
      (Number(d.resultado_liquido) || 0).toFixed(2).replace('.', ','),
      `${(Number(d.resultado_liquido_pct) || 0).toFixed(1).replace('.', ',')}%`
    ]);

    const csvContent = linhas
      .map((l) =>
        l
          .map((c) =>
            c === TITULO_DETALHE_DRE ? `"${c}"` : escapeCSV(c, ';', { sempreAspas: true })
          )
          .join(';')
      )
      .join('\r\n');
    const nomeArquivo = `dre_gerencial_${mesYM}.csv`;

    if (window.cafeteriaAdmin && typeof window.cafeteriaAdmin.downloadCSV === 'function') {
      window.cafeteriaAdmin.downloadCSV(nomeArquivo, csvContent);
    } else {
      const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nomeArquivo;
      a.click();
      URL.revokeObjectURL(url);
    }

    showToast(`DRE ${nomeArquivo} exportado com sucesso!`, 'success');
  }

  return {
    bindDreEvents,
    initDefaultMonths,
    carregarFluxoCaixa,
    carregarResultadoDRE,
    exportarCSVDRE,
    carregarRecebiveis: metasApi.carregarRecebiveis,
    carregarMetaDiaria: metasApi.carregarMetaDiaria,
    salvarMetas: metasApi.salvarMetas,
    exportarCSVDespesas: metasApi.exportarCSVDespesas
  };
}