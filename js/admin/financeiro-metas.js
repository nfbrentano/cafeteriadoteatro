/**
 * js/admin/financeiro-metas.js
 * Recebíveis, Metas de Venda e Exportação CSV de Despesas (CAF-000137)
 */
import { escapeCSV } from "../utils/csv-export.js";

export function registrarMetasERecebiveis(ctx) {
  const {
    filtrarDespesas,
    formatarMoeda,
    formatarData,
    getHojeYMD,
    calcularDiferencaDias,
    abrirOverlay,
    fecharOverlay,
    comBotaoOcupado,
    showToast
  } = ctx;


  const metaDiariaBadge = document.getElementById('meta-diaria-badge');
  const metaDiariaProgressoTexto = document.getElementById('meta-diaria-progresso-texto');
  const metaDiariaBarra = document.getElementById('meta-diaria-barra');
  const metaDiariaFaltaLabel = document.getElementById('meta-diaria-falta-label');
  const metaDiariaPorcentagemLabel = document.getElementById('meta-diaria-porcentagem-label');
  const btnConfigurarMetas = document.getElementById('btn-configurar-metas');
  const modalMetasOverlay = document.getElementById('modal-metas-overlay');
  const formMetas = document.getElementById('form-metas');
  const inputMetaNormal = document.getElementById('input-meta-normal');
  const inputMetaEspetaculo = document.getElementById('input-meta-espetaculo');


  const btnRecarregarRecebiveis = document.getElementById('btn-recarregar-recebiveis');
  const kpiRecebiveisHoje = document.getElementById('kpi-recebiveis-hoje');
  const kpiRecebiveis7d = document.getElementById('kpi-recebiveis-7d');
  const kpiRecebiveis30d = document.getElementById('kpi-recebiveis-30d');
  const tbodyRecebiveis = document.getElementById('tbody-recebiveis');

  const btnConfigurarMetasEl = btnConfigurarMetas;
  const formMetasEl = formMetas;
  const btnRecarregarRecebiveisEl = btnRecarregarRecebiveis;
  let metaConfigCache = { normal: 1500, espetaculo: 3000 };

  function bindMetasEvents() {
    if (btnRecarregarRecebiveisEl) btnRecarregarRecebiveisEl.addEventListener("click", carregarRecebiveis);
    if (btnConfigurarMetasEl) btnConfigurarMetasEl.addEventListener("click", abrirModalMetas);
    if (formMetasEl) formMetasEl.addEventListener("submit", salvarMetas);
  }

  async function carregarRecebiveis() {
    if (!tbodyRecebiveis) return;
    try {
      tbodyRecebiveis.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px; color:#64748b;">Carregando recebíveis...</td></tr>`;
      const db = window.cafeteriaDB?.financeiro;
      if (!db || typeof db.obterPrevisaoRecebiveis !== 'function') return;

      const data = await db.obterPrevisaoRecebiveis();
      if (!data) {
        tbodyRecebiveis.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px; color:#64748b;">Nenhuma previsão de recebimento encontrada.</td></tr>`;
        return;
      }

      if (kpiRecebiveisHoje) kpiRecebiveisHoje.textContent = formatarMoeda(data.total_hoje || 0);
      if (kpiRecebiveis7d) kpiRecebiveis7d.textContent = formatarMoeda(data.total_7dias || 0);
      if (kpiRecebiveis30d) kpiRecebiveis30d.textContent = formatarMoeda(data.total_30dias || 0);

      const lista = data.recebiveis || [];
      if (lista.length === 0) {
        tbodyRecebiveis.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px; color:#64748b;">Nenhum recebível previsto no período.</td></tr>`;
        return;
      }

      tbodyRecebiveis.innerHTML = lista
        .map((r) => {
          const prazoLabel = Number(r.prazo_dias) === 0 ? 'D+0 (Hoje)' : `D+${r.prazo_dias}`;
          const formaLabel = String(r.forma || 'outros')
            .replace(/_/g, ' ')
            .toUpperCase();

          return `
          <tr style="border-bottom:1px solid #f1f5f9;">
            <td style="padding:10px 12px; font-weight:700; color:#1e293b;">${formatarData(r.data_prevista)}</td>
            <td style="padding:10px 12px; color:#64748b;">${formatarData(r.data_venda)}</td>
            <td style="padding:10px 12px; font-weight:600; color:#334155;">${formaLabel}</td>
            <td style="padding:10px 12px; text-align:center;"><span style="background:#e2e8f0; padding:2px 8px; border-radius:10px; font-size:11px; font-weight:700;">${prazoLabel}</span></td>
            <td style="padding:10px 12px; text-align:right; color:#334155;">${formatarMoeda(r.valor_bruto)}</td>
            <td style="padding:10px 12px; text-align:right; color:#b91c1c;">-${formatarMoeda(r.taxa_valor)}</td>
            <td style="padding:10px 12px; text-align:right; font-weight:700; color:#15803d;">${formatarMoeda(r.valor_liquido)}</td>
          </tr>
        `;
        })
        .join('');
    } catch (err) {
      console.error('Erro ao carregar recebíveis:', err);
      tbodyRecebiveis.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px; color:#ef4444;">Erro ao carregar recebíveis.</td></tr>`;
    }
  }

  async function carregarMetaDiaria() {
    try {
      const db = window.cafeteriaDB?.financeiro;
      if (!db || typeof db.obterMetaProgressoDia !== 'function') return;

      const meta = await db.obterMetaProgressoDia();
      if (!meta) return;

      const isEsp = Boolean(meta.is_espetaculo);
      const metaValor = Number(meta.meta_valor) || (isEsp ? 3000 : 1500);
      const vendasHoje = Number(meta.vendas_hoje) || 0;
      const pct = Number(meta.percentual_atingido) || 0;
      const falta = Number(meta.falta_para_meta) || Math.max(0, metaValor - vendasHoje);

      if (metaDiariaBadge) {
        metaDiariaBadge.textContent = isEsp ? '🎭 Modo Dia de Espetáculo' : 'Dia Normal';
        metaDiariaBadge.style.background = isEsp ? '#fae8ff' : '#e0f2fe';
        metaDiariaBadge.style.color = isEsp ? '#86198f' : '#0369a1';
      }

      if (metaDiariaProgressoTexto) {
        metaDiariaProgressoTexto.textContent = `${formatarMoeda(vendasHoje)} de ${formatarMoeda(metaValor)} (${pct.toFixed(0)}%)`;
      }

      if (metaDiariaBarra) {
        metaDiariaBarra.style.width = `${Math.min(100, Math.max(0, pct))}%`;
      }

      if (metaDiariaFaltaLabel) {
        metaDiariaFaltaLabel.textContent =
          falta > 0
            ? `Faltam ${formatarMoeda(falta)} para bater a meta`
            : '🎉 Meta do dia atingida com sucesso!';
      }

      if (metaDiariaPorcentagemLabel) {
        metaDiariaPorcentagemLabel.textContent = `${pct.toFixed(0)}%`;
      }
    } catch (err) {
      console.error('Erro ao carregar meta diária:', err);
    }
  }

  async function abrirModalMetas() {
    if (!modalMetasOverlay) return;
    try {
      if (window.cafeteriaSupabase) {
        const { data } = await window.cafeteriaSupabase
          .from('configuracoes_sistema')
          .select('chave, valor')
          .in('chave', ['meta_faturamento_dia_normal', 'meta_faturamento_dia_espetaculo']);

        if (data && Array.isArray(data)) {
          data.forEach((cfg) => {
            const valNum = Number(cfg.valor) || 0;
            if (cfg.chave === 'meta_faturamento_dia_normal') metaConfigCache.normal = valNum;
            if (cfg.chave === 'meta_faturamento_dia_espetaculo')
              metaConfigCache.espetaculo = valNum;
          });
        }
      }
    } catch (e) {
      console.warn('Erro ao buscar configuracoes de meta:', e);
    }

    if (inputMetaNormal) inputMetaNormal.value = metaConfigCache.normal || 1500;
    if (inputMetaEspetaculo) inputMetaEspetaculo.value = metaConfigCache.espetaculo || 3000;
    abrirOverlay(modalMetasOverlay);
  }

  function fecharModalMetas() {
    fecharOverlay(modalMetasOverlay);
  }

  async function salvarMetas(e) {
    if (e) e.preventDefault();
    const valNormal = parseFloat(inputMetaNormal?.value) || 1500;
    const valEspetaculo = parseFloat(inputMetaEspetaculo?.value) || 3000;

    await comBotaoOcupado('btn-salvar-metas', async () => {
      try {
        if (window.cafeteriaSupabase) {
          const respostas = await Promise.all([
            window.cafeteriaSupabase.from('configuracoes_sistema').upsert({
              chave: 'meta_faturamento_dia_normal',
              valor: valNormal,
              updated_at: new Date().toISOString()
            }),
            window.cafeteriaSupabase.from('configuracoes_sistema').upsert({
              chave: 'meta_faturamento_dia_espetaculo',
              valor: valEspetaculo,
              updated_at: new Date().toISOString()
            })
          ]);
          const recusada = respostas.find((r) => r?.error);
          if (recusada) throw recusada.error;
        }
        metaConfigCache.normal = valNormal;
        metaConfigCache.espetaculo = valEspetaculo;
        fecharModalMetas();
        await carregarMetaDiaria();
        showToast('Metas atualizadas com sucesso!', 'success');
      } catch (err) {
        console.error('Erro ao salvar metas:', err);
        showToast('Erro ao salvar metas.', 'error');
      }
    });
  }

  function exportarCSVDespesas() {
    const lista = filtrarDespesas();
    if (lista.length === 0) {
      showToast('Nenhuma despesa para exportar.', 'warning');
      return;
    }

    const headers = [
      'Vencimento',
      'Descrição',
      'Categoria',
      'Fornecedor',
      'Tipo',
      'Recorrência',
      'Valor',
      'Status',
      'Data Pagamento',
      'Valor Pago',
      'Forma Pagamento',
      'Nº Documento',
      'Observações'
    ];

    const rows = lista.map((d) => {
      const isPaga = Boolean(d.pago_em);
      const diffDias = calcularDiferencaDias(d.vencimento);
      const statusLabel = isPaga ? 'Pago' : diffDias < 0 ? 'Vencida' : 'Em Aberto';

      return [
        d.vencimento || '',
        escapeCSV(d.descricao || '', ';', { sempreAspas: true }),
        escapeCSV(d.categoria?.nome || '', ';', { sempreAspas: true }),
        escapeCSV(d.fornecedor?.nome || '', ';', { sempreAspas: true }),
        d.tipo || '',
        d.recorrencia || '',
        (Number(d.valor) || 0).toFixed(2).replace('.', ','),
        statusLabel,
        d.pago_em || '',
        d.valor_pago ? (Number(d.valor_pago) || 0).toFixed(2).replace('.', ',') : '',
        d.forma_pagamento || '',
        escapeCSV(d.documento || d.documento_numero || '', ';', { sempreAspas: true }),
        escapeCSV(d.observacoes || '', ';', { sempreAspas: true })
      ];
    });

    const csvContent = [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\r\n');
    const nomeArquivo = `despesas_financeiro_${getHojeYMD()}.csv`;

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

    showToast(`Arquivo ${nomeArquivo} baixado com sucesso!`, 'success');
  }

  return {
    bindMetasEvents,
    carregarRecebiveis,
    carregarMetaDiaria,
    salvarMetas,
    exportarCSVDespesas
  };
}
