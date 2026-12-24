/**
 * Relatórios complementares do Admin: Clientes, Desempenho de Operadores e Funil do Cardápio.
 */
import { escapeCSV } from '../utils/csv-export.js';

export function criarRelatoriosExtras({ formatarDinheiro }) {
  function formatarTelefoneAdmin(tel) {
    if (!tel) return '-';
    let d = String(tel).replace(/\D/g, '');
    if (d.startsWith('55') && d.length > 10) d = d.slice(2);
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return tel;
  }

  async function renderClientesRelatorio(p_start, p_end) {
    const elNovos = document.getElementById('relatorio-clientes-novos');
    const elRecorrentes = document.getElementById('relatorio-clientes-recorrentes');
    const elTaxa = document.getElementById('relatorio-clientes-taxa-recorrencia');
    const tbody = document.getElementById('relatorio-ranking-clientes');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="6" class="text-center" style="padding:15px;">Carregando análise de clientes...</td></tr>';

    try {
      const { data: resumo, error } = await window.cafeteriaSupabase
        .rpc('resumo_pedidos_clientes', { p_inicio: p_start, p_fim: p_end });

      if (error) throw error;

      if (!resumo || resumo.length === 0) {
        if (elNovos) elNovos.textContent = '0';
        if (elRecorrentes) elRecorrentes.textContent = '0';
        if (elTaxa) elTaxa.textContent = '0%';
        tbody.innerHTML = '<tr><td colspan="6" class="text-center" style="padding:15px; color:#64748b;">Nenhum cliente identificado realizou pedidos no período.</td></tr>';
        return;
      }

      const pStartDate = new Date(p_start);
      const recorrentesCount = resumo.filter(c => c.primeiro_pedido && new Date(c.primeiro_pedido) < pStartDate).length;
      const novosCount = resumo.length - recorrentesCount;
      const taxaRec = Math.round((recorrentesCount / resumo.length) * 100);

      if (elNovos) elNovos.textContent = novosCount;
      if (elRecorrentes) elRecorrentes.textContent = recorrentesCount;
      if (elTaxa) elTaxa.textContent = `${taxaRec}%`;

      const ranking = [...resumo].sort((a, b) => Number(b.valor_total) - Number(a.valor_total));
      const formatarData = window.datasSP?.formatarDataSP || ((d) => new Date(d).toLocaleDateString('pt-BR'));

      tbody.innerHTML = ranking.map((item, index) => `
        <tr>
          <td style="text-align:center; font-weight:bold; color:#64748b;">${index + 1}º</td>
          <td><strong>${window.escapeHtml(item.nome || 'Cliente')}</strong></td>
          <td style="color:#64748b; font-size:13px;">${item.telefone ? formatarTelefoneAdmin(item.telefone) : '-'}</td>
          <td style="text-align:center; font-weight:600;">${Number(item.qtd_pedidos)}</td>
          <td style="text-align:right; font-weight:bold; color:#15803d;">${formatarDinheiro(Number(item.valor_total))}</td>
          <td style="color:#64748b; font-size:13px;">${item.primeiro_pedido ? formatarData(item.primeiro_pedido) : '-'}</td>
        </tr>
      `).join('');
    } catch (err) {
      console.warn('[Relatorios] Erro ao carregar análise de clientes:', err);
      tbody.innerHTML = '<tr><td colspan="6" class="text-center" style="padding:15px; color:#c62828;">Falha ao carregar métricas de clientes.</td></tr>';
    }
  }

  let ultimosDadosOperadores = [];

  async function renderDesempenhoOperadores(p_start, p_end) {
    const tbody = document.getElementById('relatorio-desempenho-operadores');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="7" class="text-center" style="padding:15px; color:var(--admin-text-sub);">Carregando desempenho dos operadores...</td></tr>';

    try {
      const db = window.cafeteriaDB?.cargos;
      if (!db) return;

      ultimosDadosOperadores = await db.getRelatorioDesempenho(p_start, p_end);

      if (!ultimosDadosOperadores || ultimosDadosOperadores.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-center" style="padding:15px; color:var(--admin-text-sub);">Nenhum pedido ou operador registrado no período.</td></tr>';
        return;
      }

      tbody.innerHTML = ultimosDadosOperadores.map(op => {
        const conc = op.pedidos_concluidos || 0;
        const canc = (op.pedidos_cancelados || 0) + (op.qtd_itens_cancelados || 0);
        const fat = formatarDinheiro(op.faturamento_total || 0);
        const ticket = formatarDinheiro(op.ticket_medio || 0);
        const desc = formatarDinheiro(op.total_descontos_concedidos || 0);

        return `
          <tr>
            <td><strong>${op.operador_nome || 'Operador'}</strong></td>
            <td><span class="badge" style="background:#f1f5f9; color:#475569; padding:2px 8px; border-radius:12px; font-size:11px;">${op.cargo_nome || 'Sem Cargo'}</span></td>
            <td style="text-align: right; font-weight: 600;">${conc}</td>
            <td style="text-align: right; color: #15803d; font-weight: 700;">${fat}</td>
            <td style="text-align: right;">${ticket}</td>
            <td style="text-align: center; color: ${canc > 0 ? '#b91c1c' : '#64748b'}; font-weight: ${canc > 0 ? '700' : 'normal'};">
              ${canc} ${canc > 0 ? '⚠️' : ''}
            </td>
            <td style="text-align: right; color: ${op.total_descontos_concedidos > 0 ? '#c2410c' : '#64748b'};">
              ${desc}
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      console.error('Erro ao buscar desempenho dos operadores:', err);
      tbody.innerHTML = '<tr><td colspan="7" class="text-center" style="color:#b91c1c;">Erro ao carregar relatório de operadores.</td></tr>';
    }
  }

  const btnExportOp = document.getElementById('btn-exportar-operadores-csv');
  if (btnExportOp) {
    btnExportOp.addEventListener('click', () => {
      if (!ultimosDadosOperadores || ultimosDadosOperadores.length === 0) {
        window.cafeteriaAdmin?.toast?.('Aviso', 'Nenhum dado de operadores para exportar.', 'warn');
        return;
      }
      const headers = ['Operador', 'Cargo', 'Pedidos Concluídos', 'Pedidos Cancelados', 'Itens Cancelados', 'Faturamento Total', 'Ticket Médio', 'Descontos Concedidos'];
      const rows = ultimosDadosOperadores.map(d => [
        escapeCSV(d.operador_nome || '', ';', { sempreAspas: true }),
        escapeCSV(d.cargo_nome || '', ';', { sempreAspas: true }),
        d.pedidos_concluidos || 0,
        d.pedidos_cancelados || 0,
        d.qtd_itens_cancelados || 0,
        Number(d.faturamento_total || 0).toFixed(2),
        Number(d.ticket_medio || 0).toFixed(2),
        Number(d.total_descontos_concedidos || 0).toFixed(2)
      ].join(';'));

      const csvContent = [headers.join(';'), ...rows].join('\r\n');
      if (window.cafeteriaAdmin && window.cafeteriaAdmin.downloadCSV) {
        window.cafeteriaAdmin.downloadCSV(`relatorio_desempenho_operadores_${new Date().toISOString().slice(0, 10)}.csv`, csvContent);
        window.cafeteriaAdmin.toast?.('Sucesso', 'Arquivo CSV exportado.', 'success');
      }
    });
  }

  let ultimosEventosFunil = [];

  async function renderMenuAnalyticsFunil(p_start, p_end) {
    const cardsEl = document.getElementById('funil-etapas-cards');
    const tbodyProd = document.getElementById('tabela-produtos-conversao');
    if (!cardsEl || !tbodyProd) return;

    cardsEl.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: var(--admin-text-sub); padding: 15px;">⏳ Carregando funil do cardápio...</div>';
    tbodyProd.innerHTML = '<tr><td colspan="6" class="text-center" style="padding:15px; color:#64748b;">Carregando métricas de conversão...</td></tr>';

    const dataInicio = p_start ? p_start.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const dataFim = p_end ? p_end.slice(0, 10) : new Date().toISOString().slice(0, 10);

    try {
      if (window.cafeteriaSupabase) {
        const { data: evData, error: evErr } = await window.cafeteriaSupabase
          .from('cardapio_eventos_diarios')
          .select('*')
          .gte('data', dataInicio)
          .lte('data', dataFim);

        if (evErr) throw evErr;
        ultimosEventosFunil = evData || [];
      } else {
        ultimosEventosFunil = [];
      }
    } catch (e) {
      console.warn('[MenuAnalytics] Erro ao carregar eventos:', e);
      ultimosEventosFunil = [];
    }

    renderizarFunilView();
  }

  function renderizarFunilView() {
    const cardsEl = document.getElementById('funil-etapas-cards');
    const tbodyProd = document.getElementById('tabela-produtos-conversao');
    const selCanal = document.getElementById('filter-funil-canal');
    if (!cardsEl || !tbodyProd || !window.cafeteriaMenuAnalytics) return;

    const canalFiltro = selCanal?.value || 'todos';
    let eventosFiltrados = ultimosEventosFunil;
    if (canalFiltro !== 'todos') {
      eventosFiltrados = ultimosEventosFunil.filter(e => e.canal === canalFiltro);
    }

    const funnel = window.cafeteriaMenuAnalytics.buildFunnelData(eventosFiltrados);

    cardsEl.innerHTML = funnel.etapas.map((et, idx) => `
      <div style="background:#fff; border:1px solid #e2e8f0; border-radius:10px; padding:12px; text-align:center; position:relative;">
        <div style="font-size:1.5rem; margin-bottom:4px;">${et.icone}</div>
        <div style="font-size:0.78rem; font-weight:700; color:#64748b; text-transform:uppercase;">${et.rotulo}</div>
        <div style="font-size:1.4rem; font-weight:800; color:#1e293b; margin:4px 0;">${et.total.toLocaleString('pt-BR')}</div>
        <div style="font-size:0.75rem; color:${idx === 0 ? '#64748b' : (et.taxaPasso >= 50 ? '#16a34a' : '#d97706')}; font-weight:600;">
          ${idx === 0 ? '100% de entrada' : `↳ ${et.taxaPasso}% da etapa anterior`}
        </div>
      </div>
    `).join('');

    const prods = (window.cafeteriaAdmin?.appData?.products) || [];
    const prodMetrics = window.cafeteriaMenuAnalytics.calculateProductConversionMetrics(eventosFiltrados, prods);

    if (prodMetrics.length === 0 || prodMetrics.every(p => p.views === 0 && p.adds === 0)) {
      tbodyProd.innerHTML = '<tr><td colspan="6" class="text-center" style="padding:20px; color:#64748b;">Nenhuma interação registrada no cardápio para este período.</td></tr>';
      return;
    }

    tbodyProd.innerHTML = prodMetrics.map(p => {
      let badgeStyle = 'background:#f1f5f9; color:#475569;';
      if (p.status === 'alta_conversao') badgeStyle = 'background:#dcfce7; color:#15803d; font-weight:700;';
      else if (p.status === 'muito_visto_pouco_comprado') badgeStyle = 'background:#fee2e2; color:#b91c1c; font-weight:700;';
      else if (p.status === 'equilibrado') badgeStyle = 'background:#fef3c7; color:#b45309;';

      return `
        <tr>
          <td style="font-weight:600; color:var(--admin-text);">${window.escapeHtml ? window.escapeHtml(p.nome) : p.nome}</td>
          <td style="font-size:0.85rem; color:#64748b;">${p.categoria}</td>
          <td style="text-align:center; font-weight:600;">${p.views}</td>
          <td style="text-align:center; font-weight:600; color:#16a34a;">${p.adds}</td>
          <td style="text-align:center; font-weight:700;">${p.taxaConversao}%</td>
          <td style="text-align:center;">
            <span style="display:inline-block; padding:4px 8px; border-radius:12px; font-size:0.75rem; ${badgeStyle}">
              ${p.statusLabel}
            </span>
          </td>
        </tr>
      `;
    }).join('');
  }

  document.getElementById('filter-funil-canal')?.addEventListener('change', renderizarFunilView);

  return { renderClientesRelatorio, renderDesempenhoOperadores, renderMenuAnalyticsFunil };
}
