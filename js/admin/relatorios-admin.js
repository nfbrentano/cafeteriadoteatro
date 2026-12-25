/**
 * js/admin/relatorios-admin.js
 * Lógica para a aba de relatórios no painel de administração.
 */

import { escapeCSV } from '../utils/csv-export.js';
import { criarRelatoriosExtras } from './relatorios-extras.js';

document.addEventListener('DOMContentLoaded', () => {
  const btnNav = document.getElementById('nav-relatorios');
  const section = document.getElementById('page-relatorios');
  const btnGerar = document.getElementById('btn-gerar-relatorio');
  
  if (!btnNav || !section || !btnGerar) return;

  // Chart instances
  let chartHorariosHora = null;
  let chartHorariosDia = null;
  let chartPagamentos = null;

  // Carregar Categorias para o filtro
  carregarCategorias();

  btnGerar.addEventListener('click', carregarRelatorio);

  document.getElementById('filter-relatorio-periodo').addEventListener('change', (e) => {
    const customDiv = document.getElementById('relatorio-datas-custom');
    if (e.target.value === 'personalizado') {
      customDiv.style.display = 'flex';
    } else {
      customDiv.style.display = 'none';
    }
  });

  document.getElementById('filter-relatorio-categoria').addEventListener('change', carregarRelatorio);

  async function carregarCategorias() {
    try {
      const { data, error } = await window.cafeteriaSupabase
        .from('categorias')
        .select('id, nome')
        .order('nome');
      if (!error && data) {
        const select = document.getElementById('filter-relatorio-categoria');
        data.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c.id;
          opt.textContent = c.nome;
          select.appendChild(opt);
        });
      }
    } catch(err) {
      console.error('Erro ao carregar categorias', err);
    }
  }

  function formatarDinheiro(valor) {
    return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function getDates() {
    const p = document.getElementById('filter-relatorio-periodo').value;
    const now = new Date();
    let p_start, p_end;
    
    // Configura os horários limites no fuso America/Sao_Paulo localmente convertidos
    now.setHours(23,59,59,999);
    p_end = new Date(now).toISOString();

    if (p === 'hoje') {
      const start = new Date();
      start.setHours(0,0,0,0);
      p_start = start.toISOString();
    } else if (p === 'ontem') {
      const start = new Date();
      start.setDate(start.getDate() - 1);
      start.setHours(0,0,0,0);
      p_start = start.toISOString();
      const end = new Date(start);
      end.setHours(23,59,59,999);
      p_end = end.toISOString();
    } else if (p === '7dias') {
      const start = new Date();
      start.setDate(start.getDate() - 7);
      start.setHours(0,0,0,0);
      p_start = start.toISOString();
    } else if (p === 'mes') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      p_start = start.toISOString();
    } else if (p === 'personalizado') {
      const s = document.getElementById('relatorio-data-inicio').value;
      const e = document.getElementById('relatorio-data-fim').value;
      if (s) p_start = new Date(s + 'T00:00:00').toISOString();
      if (e) p_end = new Date(e + 'T23:59:59').toISOString();
    }

    return { p_start, p_end };
  }

  async function carregarRelatorio() {
    const { p_start, p_end } = getDates();
    if (!p_start) return;

    btnGerar.disabled = true;
    btnGerar.textContent = 'Carregando...';

    const p_categoria_id = document.getElementById('filter-relatorio-categoria').value || null;

    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('get_admin_reports', {
        p_inicio: p_start,
        p_fim: p_end,
        p_categoria_id: p_categoria_id
      });

      if (error) throw error;
      if (data) {
        renderRelatorio(data, p_start, p_end);
      }
    } catch (err) {
      console.error('Erro ao carregar relatórios:', err);
      window.cafeteriaAdmin?.toast?.('Erro', 'Erro ao carregar dados do relatório.', 'error');
    } finally {
      btnGerar.disabled = false;
      btnGerar.textContent = 'Gerar';
    }
  }

  let ultimosDadosMargem = [];

  function renderRelatorio(data, p_start, p_end) {
    // 1. KPIs Operacionais
    document.getElementById('relatorio-faturamento').textContent = formatarDinheiro(data.resumo?.faturamento_total || 0);
    document.getElementById('relatorio-ticket').textContent = formatarDinheiro(data.resumo?.ticket_medio || 0);
    document.getElementById('relatorio-fila').textContent = data.tempo_preparo?.media_fila_minutos ? Math.round(data.tempo_preparo.media_fila_minutos) + ' min' : '0 min';
    document.getElementById('relatorio-preparo').textContent = data.tempo_preparo?.media_preparo_minutos ? Math.round(data.tempo_preparo.media_preparo_minutos) + ' min' : '0 min';

    // 2. KPIs Financeiros e CMV (CAF-000032 + CAF-000039)
    const cmv = data.cmv_resumo || {};
    const elCmvTotal = document.getElementById('relatorio-cmv-total');
    const elCmvPct = document.getElementById('relatorio-cmv-pct');
    const elLucroBruto = document.getElementById('relatorio-lucro-bruto');
    const elMargemMedia = document.getElementById('relatorio-margem-media');
    const elCustoCortesias = document.getElementById('relatorio-custo-cortesias');
    const elTaxasPag = document.getElementById('relatorio-taxas-pagamento');
    const elFatLiquido = document.getElementById('relatorio-faturamento-liquido');

    const totalBruto = Number(data.resumo?.faturamento_total || 0);
    const totalTaxas = Number(
      data.resumo?.taxas_pagamento_total ?? cmv.taxas_pagamento_total ?? 0
    );
    const totalLiquido = Number(
      data.resumo?.faturamento_liquido ?? Math.max(0, totalBruto - totalTaxas)
    );

    if (elCmvTotal) elCmvTotal.textContent = formatarDinheiro(cmv.cmv_total || 0);
    if (elCmvPct) elCmvPct.textContent = `${Number(cmv.cmv_percentual || 0).toFixed(1)}%`;
    if (elLucroBruto) elLucroBruto.textContent = formatarDinheiro(cmv.lucro_bruto_total || 0);
    if (elMargemMedia) elMargemMedia.textContent = `${Number(cmv.margem_media_percentual || 0).toFixed(1)}%`;
    if (elCustoCortesias) elCustoCortesias.textContent = formatarDinheiro(cmv.custo_cortesias || 0);
    if (elTaxasPag) elTaxasPag.textContent = formatarDinheiro(totalTaxas);
    if (elFatLiquido) elFatLiquido.textContent = formatarDinheiro(totalLiquido);

    // 3. Charts
    renderChartHorariosHora(data.horarios_pico_hora || []);
    renderChartHorariosDia(data.horarios_pico_dia || []);
    renderChartPagamentos(data.pagamentos || []);
    renderTablePagamentos(data.pagamentos || []);

    // 4. Tables
    ultimosDadosMargem = data.margem_produtos || [];
    renderTableMargemProdutos(ultimosDadosMargem);
    renderTableMaisVendidos(data.mais_vendidos);
    renderTableCortesias(data.cortesias);
    renderTablePromocoes(data.promocoes);
    renderTableTempoCategorias(data.tempo_por_categoria);
    renderClientesRelatorio(p_start, p_end);
    renderDesempenhoOperadores(p_start, p_end);
    renderMenuAnalyticsFunil(p_start, p_end);
  }

  function renderTableMargemProdutos(dados) {
    const tbody = document.getElementById('relatorio-margem-produtos');
    if (!tbody) return;
    tbody.innerHTML = '';
    if (!dados || dados.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center" style="padding:20px; color:var(--admin-text-sub);">Sem produtos vendidos no período selecionado.</td></tr>';
      return;
    }

    dados.forEach(d => {
      const margem = Number(d.margem_percentual || 0);
      let badgeClass = 'badge-estoque--ok';
      if (margem < 40) badgeClass = 'badge-estoque--critico';
      else if (margem < 55) badgeClass = 'badge-estoque--alerta';

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="font-weight:600;">${window.escapeHtml(d.nome_produto || 'Produto')}</td>
        <td style="text-align:right;">${d.quantidade_vendida}</td>
        <td style="text-align:right;">${formatarDinheiro(d.faturamento)}</td>
        <td style="text-align:right; color:var(--admin-text-sub);">${formatarDinheiro(d.custo_total)}</td>
        <td style="text-align:right; font-weight:600; color:#10b981;">${formatarDinheiro(d.lucro_bruto)}</td>
        <td style="text-align:center;">
          <span class="badge-estoque ${badgeClass}">${margem.toFixed(1)}%</span>
        </td>
      `;
      tbody.appendChild(tr);
    });
  }

  // Exportar Margens em CSV
  const btnExportMargens = document.getElementById('btn-exportar-margens-csv');
  if (btnExportMargens) {
    btnExportMargens.addEventListener('click', () => {
      if (!ultimosDadosMargem || ultimosDadosMargem.length === 0) {
        return window.cafeteriaAdmin?.toast?.('Aviso', 'Nenhum dado para exportar no período atual.', 'warn');
      }
      const headers = ['Produto', 'Quantidade Vendida', 'Faturamento', 'Custo Total', 'Lucro Bruto', 'Margem Percentual'];
      const rows = ultimosDadosMargem.map(d => [
        escapeCSV(d.nome_produto || '', ';', { sempreAspas: true }),
        d.quantidade_vendida,
        Number(d.faturamento || 0).toFixed(2),
        Number(d.custo_total || 0).toFixed(2),
        Number(d.lucro_bruto || 0).toFixed(2),
        `${Number(d.margem_percentual || 0).toFixed(1)}%`
      ].join(';'));

      const csvContent = [headers.join(';'), ...rows].join('\r\n');
      if (window.cafeteriaAdmin && window.cafeteriaAdmin.downloadCSV) {
        window.cafeteriaAdmin.downloadCSV(`relatorio_margens_cmv_${new Date().toISOString().slice(0, 10)}.csv`, csvContent);
        window.cafeteriaAdmin.toast?.('Sucesso', 'Arquivo CSV exportado.', 'success');
      }
    });
  }

  function renderChartHorariosHora(dados) {
    const ctx = document.getElementById('chartHorariosHora').getContext('2d');
    if (chartHorariosHora) chartHorariosHora.destroy();

    const horasMap = {};
    for(let i=0; i<24; i++) horasMap[i] = 0;
    dados.forEach(d => { horasMap[d.hora] = Number(d.faturamento); });

    chartHorariosHora = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: Object.keys(horasMap).map(h => h.padStart(2, '0') + 'h'),
        datasets: [{
          label: 'Faturamento (R$)',
          data: Object.values(horasMap),
          backgroundColor: '#a37153'
        }]
      },
      options: { responsive: true, scales: { y: { beginAtZero: true } } }
    });
  }

  function renderChartHorariosDia(dados) {
    const ctx = document.getElementById('chartHorariosDia').getContext('2d');
    if (chartHorariosDia) chartHorariosDia.destroy();

    const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const diasMap = {0:0, 1:0, 2:0, 3:0, 4:0, 5:0, 6:0};
    dados.forEach(d => { diasMap[d.dia] = Number(d.faturamento); });

    chartHorariosDia = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: dias,
        datasets: [{
          label: 'Faturamento (R$)',
          data: Object.values(diasMap),
          backgroundColor: '#9fa353'
        }]
      },
      options: { responsive: true, scales: { y: { beginAtZero: true } } }
    });
  }

  const NOMES_FORMAS_PAG = {
    pix: 'PIX',
    dinheiro: 'Dinheiro',
    cartao_credito: 'Cartão de Crédito',
    credito: 'Cartão de Crédito',
    cartao_debito: 'Cartão de Débito',
    debito: 'Cartão de Débito',
    conta_cliente: 'Conta do Cliente',
    vale_presente: 'Vale-presente',
    outros: 'Outros'
  };

  function renderChartPagamentos(dados) {
    const ctx = document.getElementById('chartPagamentos').getContext('2d');
    if (chartPagamentos) chartPagamentos.destroy();

    const labels = (dados || []).map(d => {
      const f = d.forma || d.metodo || 'outros';
      return NOMES_FORMAS_PAG[f] || String(f).toUpperCase();
    });
    const valores = (dados || []).map(d => Number(d.total_bruto ?? d.total_valor ?? d.total ?? 0));

    chartPagamentos = new Chart(ctx, {
      type: 'pie',
      data: {
        labels: labels,
        datasets: [{
          data: valores,
          backgroundColor: ['#a37153', '#53a38a', '#5365a3', '#a3536b', '#d97706', '#c2c2c2']
        }]
      },
      options: { responsive: true }
    });
  }

  function renderTablePagamentos(dados) {
    const tbody = document.getElementById('relatorio-pagamentos-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (!dados || dados.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center">Sem pagamentos no período</td></tr>';
      return;
    }

    let somaBruto = 0;
    let somaTaxa = 0;
    let somaLiquido = 0;

    dados.forEach(d => {
      const f = d.forma || d.metodo || 'outros';
      const bruto = Number(d.total_bruto ?? d.total_valor ?? d.total ?? 0);
      const taxa = Number(d.total_taxa || 0);
      const liquido = Number(d.total_liquido ?? Math.max(0, bruto - taxa));

      somaBruto += bruto;
      somaTaxa += taxa;
      somaLiquido += liquido;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${NOMES_FORMAS_PAG[f] || String(f).toUpperCase()}</strong></td>
        <td style="text-align:right;">${formatarDinheiro(bruto)}</td>
        <td style="text-align:right; color:#ef4444;">-${formatarDinheiro(taxa)}</td>
        <td style="text-align:right; font-weight:700; color:#059669;">${formatarDinheiro(liquido)}</td>
      `;
      tbody.appendChild(tr);
    });

    const trTot = document.createElement('tr');
    trTot.style.fontWeight = '700';
    trTot.style.background = 'var(--bg-card)';
    trTot.innerHTML = `
      <td>TOTAL</td>
      <td style="text-align:right;">${formatarDinheiro(somaBruto)}</td>
      <td style="text-align:right; color:#ef4444;">-${formatarDinheiro(somaTaxa)}</td>
      <td style="text-align:right; color:#059669;">${formatarDinheiro(somaLiquido)}</td>
    `;
    tbody.appendChild(trTot);
  }

  document.getElementById('btn-lancar-taxas-despesa')?.addEventListener('click', async () => {
    const now = new Date();
    const mes = now.getMonth() + 1;
    const ano = now.getFullYear();
    const btn = document.getElementById('btn-lancar-taxas-despesa');
    if (btn) btn.disabled = true;

    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('lancar_taxas_pagamento_despesa', {
        p_ano: ano,
        p_mes: mes
      });
      if (error) throw error;
      if (window.cafeteriaAdmin?.toast) {
        window.cafeteriaAdmin.toast(
          'Despesa Lançada',
          `${data.descricao}: ${formatarDinheiro(data.valor)} lançado em Contas a Pagar!`,
          'success'
        );
      }
    } catch (err) {
      console.error('Erro ao lançar taxas como despesa:', err);
      if (window.cafeteriaAdmin?.toast) {
        window.cafeteriaAdmin.toast('Aviso', err.message || 'Erro ao lançar despesa.', 'warn');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  function renderTableMaisVendidos(dados) {
    const tbody = document.getElementById('relatorio-mais-vendidos');
    tbody.innerHTML = '';
    if (!dados || dados.length === 0) {
      tbody.innerHTML = '<tr><td colspan="3" class="text-center">Sem dados</td></tr>';
      return;
    }
    dados.forEach(d => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${window.escapeHtml(d.nome_produto || d.produto_nome || '')}</td>
        <td>${d.quantidade_vendida ?? d.quantidade ?? 0}</td>
        <td>${formatarDinheiro(d.faturamento)}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  function renderTableCortesias(dados) {
    const tbody = document.getElementById('relatorio-cortesias');
    tbody.innerHTML = '';
    if (!dados || dados.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center">Sem dados</td></tr>';
      return;
    }
    dados.forEach(d => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${window.escapeHtml(d.prato_liberador || d.produto_liberador_nome || 'Cortesia')}</td>
        <td style="text-align:right;">${d.total_cortesias || d.quantidade || 0}</td>
        <td style="text-align:right;">${formatarDinheiro(d.valor_abonado)}</td>
        <td style="text-align:right; color:#ef4444; font-weight:600;">${formatarDinheiro(d.custo_cortesias || 0)}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  function renderTablePromocoes(dados) {
    const tbody = document.getElementById('relatorio-promocoes');
    tbody.innerHTML = '';
    if (!dados || dados.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center">Sem dados</td></tr>';
      return;
    }
    dados.forEach(d => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="font-weight:600;">${window.escapeHtml(d.promocao_nome || 'Promoção')}</td>
        <td style="text-align:right;">${d.vezes_aplicada || d.aplicacoes || 0}</td>
        <td style="text-align:right; color:#f59e0b;">${formatarDinheiro(d.desconto_total)}</td>
        <td style="text-align:right;">${formatarDinheiro(d.faturamento || 0)}</td>
        <td style="text-align:right; color:var(--admin-text-sub);">${formatarDinheiro(d.custo_total || 0)}</td>
        <td style="text-align:right; font-weight:600; color:#10b981;">${formatarDinheiro(d.lucro_com_desconto || 0)}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  function renderTableTempoCategorias(dados) {
    const tbody = document.getElementById('relatorio-tempo-categorias');
    if (!tbody) return;
    tbody.innerHTML = '';
    if (!dados || dados.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center">Sem itens finalizados no período</td></tr>';
      return;
    }
    dados.forEach(d => {
      const tr = document.createElement('tr');
      const media = Number(d.media_preparo_minutos || 0);
      const alvo = Number(d.tempo_alvo_min || 15);
      const ratio = alvo > 0 ? (media / alvo) : 0;
      
      let statusHtml = '';
      if (ratio <= 0.7) {
        statusHtml = '<span class="status-pill status-pill--ativo" style="background:#27ae60;color:#fff;">🟢 No Prazo</span>';
      } else if (ratio <= 1.0) {
        statusHtml = '<span class="status-pill" style="background:#f39c12;color:#fff;">🟡 Próximo ao Limite</span>';
      } else {
        const excesso = (media - alvo).toFixed(1);
        statusHtml = `<span class="status-pill" style="background:#e74c3c;color:#fff;">🔴 Acima da Meta (+${excesso} min)</span>`;
      }

      const icone = d.categoria_icone || '🏷️';
      const nome = d.categoria_nome || d.categoria_id;

      tr.innerHTML = `
        <td><strong>${icone} ${nome}</strong></td>
        <td>⏱️ ${alvo} min</td>
        <td><strong>${media.toFixed(1)} min</strong></td>
        <td>${statusHtml}</td>
        <td>${d.total_itens_concluidos} item(ns)</td>
      `;
      tbody.appendChild(tr);
    });
  }

  const {
    renderClientesRelatorio,
    renderDesempenhoOperadores,
    renderMenuAnalyticsFunil
  } = criarRelatoriosExtras({ formatarDinheiro });
});
