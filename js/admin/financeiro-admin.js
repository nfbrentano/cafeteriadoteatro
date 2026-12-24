/**
 * js/admin/financeiro-admin.js
 * Módulo de Gestão Financeira, Contas a Pagar, Fornecedores, Fluxo de Caixa e DRE Gerencial (CAF-000035)
 */
import { registrarModaisFinanceiro } from './financeiro-modals.js';
import { registrarDreEFluxoFinanceiro } from './financeiro-dre.js';

(function() {
  'use strict';

  // Cache de dados
  let despesasCache = [];
  let categoriasCache = [];
  let fornecedoresCache = [];
  let resumoAtual = null;
  let initialized = false;

  // Elementos - Sub-abas
  const pageFinanceiro = document.getElementById('page-financeiro');
  if (!pageFinanceiro) return;

  const btnTabContas = document.getElementById('btn-tab-contas');
  const btnTabFluxo = document.getElementById('btn-tab-fluxo');
  const btnTabResultado = document.getElementById('btn-tab-resultado');
  const btnTabRecebiveis = document.getElementById('btn-tab-recebiveis');

  const subtabContas = document.getElementById('subtab-financeiro-contas');
  const subtabFluxo = document.getElementById('subtab-financeiro-fluxo');
  const subtabResultado = document.getElementById('subtab-financeiro-resultado');
  const subtabRecebiveis = document.getElementById('subtab-financeiro-recebiveis');

  // KPIs Topo
  const kpiVencidasTotal = document.getElementById('kpi-contas-vencidas-total');
  const kpiVencidasCount = document.getElementById('kpi-contas-vencidas-count');
  const kpi7diasTotal = document.getElementById('kpi-contas-7dias-total');
  const kpi7diasCount = document.getElementById('kpi-contas-7dias-count');
  const kpiPagoMes = document.getElementById('kpi-contas-pago-mes');
  const kpiPagoMesSub = document.getElementById('kpi-contas-pago-mes-sub');
  const kpiResultadoMes = document.getElementById('kpi-financeiro-resultado-mes');
  const kpiResultadoSub = document.getElementById('kpi-financeiro-resultado-sub');
  const cardKpiResultado = document.getElementById('card-kpi-resultado');

  // Filtros Contas
  const filterStatus = document.getElementById('filter-despesa-status');
  const filterTipo = document.getElementById('filter-despesa-tipo');
  const filterCategoria = document.getElementById('filter-despesa-categoria');
  const filterPeriodo = document.getElementById('filter-despesa-periodo');
  const searchInput = document.getElementById('search-despesas');
  const tbodyDespesas = document.getElementById('tbody-despesas');

  // Ações Topo
  const btnNovaDespesa = document.getElementById('btn-nova-despesa');
  const btnAbrirFornecedores = document.getElementById('btn-abrir-fornecedores');
  const btnExportarCSV = document.getElementById('btn-exportar-financeiro-csv');

  // --- Helpers de Formatação ---
  function formatarMoeda(val) {
    const num = Number(val) || 0;
    return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function formatarData(dtStr) {
    if (!dtStr) return '--';
    const partes = String(dtStr).substring(0, 10).split('-');
    if (partes.length === 3) {
      return `${partes[2]}/${partes[1]}/${partes[0]}`;
    }
    return dtStr;
  }

  function getHojeYMD() {
    const d = new Date();
    const ano = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const dia = String(d.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
  }

  function getMesAtualYM() {
    const d = new Date();
    const ano = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    return `${ano}-${mes}`;
  }

  function calcularDiferencaDias(vencimentoStr) {
    if (!vencimentoStr) return 0;
    const [y, m, d] = vencimentoStr.split('-').map(Number);
    const dtVenc = new Date(y, m - 1, d);
    const agora = new Date();
    const hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
    const diffMs = dtVenc.getTime() - hoje.getTime();
    return Math.round(diffMs / (1000 * 60 * 60 * 24));
  }

  function ui() {
    return window.cafeteriaAdmin;
  }

  function showToast(msg, tipo = 'info') {
    const titulos = { success: 'Sucesso', error: 'Erro', warning: 'Atenção', info: 'Informação' };
    ui()?.toast?.(titulos[tipo] || 'Aviso', msg, tipo);
  }

  function abrirOverlay(overlay) {
    if (ui()?.openModal) ui().openModal(overlay.id);
    else overlay.classList.add('open');
  }

  function fecharOverlay(overlay) {
    if (!overlay) return;
    if (ui()?.closeModal) ui().closeModal(overlay.id);
    else overlay.classList.remove('open');
  }

  function comBotaoOcupado(botaoId, tarefa) {
    const botao = document.getElementById(botaoId);
    return ui()?.comBotaoOcupado ? ui().comBotaoOcupado(botao, tarefa) : tarefa();
  }

  // --- Sub-abas Navigation ---
  function switchTab(tab) {
    [btnTabContas, btnTabFluxo, btnTabResultado, btnTabRecebiveis].forEach(b => {
      if (b) {
        b.classList.remove('active');
        b.style.background = '#f8fafc';
        b.style.color = '#64748b';
      }
    });
    [subtabContas, subtabFluxo, subtabResultado, subtabRecebiveis].forEach(s => {
      if (s) s.style.display = 'none';
    });

    if (tab === 'contas') {
      if (btnTabContas) {
        btnTabContas.classList.add('active');
        btnTabContas.style.background = '#fff';
        btnTabContas.style.color = '#1e293b';
      }
      if (subtabContas) subtabContas.style.display = 'block';
      renderTabelaDespesas();
    } else if (tab === 'fluxo') {
      if (btnTabFluxo) {
        btnTabFluxo.classList.add('active');
        btnTabFluxo.style.background = '#fff';
        btnTabFluxo.style.color = '#1e293b';
      }
      if (subtabFluxo) subtabFluxo.style.display = 'block';
      dreApi.carregarFluxoCaixa();
    } else if (tab === 'resultado') {
      if (btnTabResultado) {
        btnTabResultado.classList.add('active');
        btnTabResultado.style.background = '#fff';
        btnTabResultado.style.color = '#1e293b';
      }
      if (subtabResultado) subtabResultado.style.display = 'block';
      dreApi.carregarResultadoDRE();
    } else if (tab === 'recebiveis') {
      if (btnTabRecebiveis) {
        btnTabRecebiveis.classList.add('active');
        btnTabRecebiveis.style.background = '#fff';
        btnTabRecebiveis.style.color = '#1e293b';
      }
      if (subtabRecebiveis) subtabRecebiveis.style.display = 'block';
      dreApi.carregarRecebiveis();
    }
  }

  // --- Inicialização Principal ---
  window.initAdminFinanceiro = async function() {
    if (!initialized) {
      bindEvents();
      initialized = true;
    }

    dreApi.initDefaultMonths();

    await Promise.all([
      carregarCategorias(),
      carregarFornecedores()
    ]);

    await carregarDespesas();
    await carregarResumoKPIs();
    await dreApi.carregarMetaDiaria();
  };

  function bindEvents() {
    if (btnTabContas) btnTabContas.addEventListener('click', () => switchTab('contas'));
    if (btnTabFluxo) btnTabFluxo.addEventListener('click', () => switchTab('fluxo'));
    if (btnTabResultado) btnTabResultado.addEventListener('click', () => switchTab('resultado'));
    if (btnTabRecebiveis) btnTabRecebiveis.addEventListener('click', () => switchTab('recebiveis'));

    if (filterStatus) filterStatus.addEventListener('change', renderTabelaDespesas);
    if (filterTipo) filterTipo.addEventListener('change', renderTabelaDespesas);
    if (filterCategoria) filterCategoria.addEventListener('change', renderTabelaDespesas);
    if (filterPeriodo) filterPeriodo.addEventListener('change', renderTabelaDespesas);
    if (searchInput) searchInput.addEventListener('input', renderTabelaDespesas);

    if (btnNovaDespesa) btnNovaDespesa.addEventListener('click', () => abrirModalDespesa());
    if (btnAbrirFornecedores) btnAbrirFornecedores.addEventListener('click', abrirModalFornecedores);
    if (btnExportarCSV) btnExportarCSV.addEventListener('click', dreApi.exportarCSVDespesas);

    bindModalEvents();
    dreApi.bindDreEvents();
  }

  // --- Carregamento de Categorias & Fornecedores ---
  async function carregarCategorias() {
    try {
      const db = window.cafeteriaDB?.financeiro?.categorias;
      if (!db) return;
      categoriasCache = await db.all();

      // Popula selects
      if (filterCategoria) {
        filterCategoria.innerHTML = '<option value="">Todas as Categorias</option>' +
          categoriasCache.map(c => `<option value="${c.id}">${c.icone || ''} ${c.nome} (${c.tipo === 'fixa' ? 'Fixa' : 'Variável'})</option>`).join('');
      }
      const formDespesaCategoria = document.getElementById('form-despesa-categoria');
      if (formDespesaCategoria) {
        formDespesaCategoria.innerHTML = '<option value="">Selecione uma categoria...</option>' +
          categoriasCache.map(c => `<option value="${c.id}" data-tipo="${c.tipo}">${c.icone || ''} ${c.nome}</option>`).join('');
      }
    } catch (err) {
      console.error('Erro ao carregar categorias financeiras:', err);
    }
  }

  async function carregarFornecedores() {
    try {
      const db = window.cafeteriaDB?.financeiro?.fornecedores;
      if (!db) return;
      fornecedoresCache = await db.all();

      const formDespesaFornecedor = document.getElementById('form-despesa-fornecedor');
      if (formDespesaFornecedor) {
        formDespesaFornecedor.innerHTML = '<option value="">Sem fornecedor vinculado</option>' +
          fornecedoresCache.map(f => `<option value="${f.id}">${window.escapeHtml(f.nome)} ${f.documento ? `(${window.escapeHtml(f.documento)})` : ''}</option>`).join('');
      }
      renderTabelaFornecedores();
    } catch (err) {
      console.error('Erro ao carregar fornecedores:', err);
    }
  }

  // --- Carregamento de Despesas & KPIs ---
  async function carregarDespesas() {
    try {
      if (tbodyDespesas) {
        tbodyDespesas.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:20px; color:#64748b;">Carregando despesas...</td></tr>';
      }
      const db = window.cafeteriaDB?.financeiro?.despesas;
      if (!db) return;
      const raw = await db.all();
      despesasCache = (raw || []).map(d => window.cafeteriaDespesaMapper ? window.cafeteriaDespesaMapper.normalizeDespesaFromDB(d) : d);
      renderTabelaDespesas();
    } catch (err) {
      console.error('Erro ao carregar despesas:', err);
      if (tbodyDespesas) {
        tbodyDespesas.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:20px; color:#ef4444;">Erro ao carregar despesas ou acesso restrito a administradores.</td></tr>';
      }
    }
  }

  async function carregarResumoKPIs() {
    try {
      const db = window.cafeteriaDB?.financeiro;
      if (!db) return;
      const mesYM = getMesAtualYM();
      const [anoStr, mesStr] = (mesYM || '').split('-');
      const mesNum = parseInt(mesStr, 10);
      const anoNum = parseInt(anoStr, 10);
      resumoAtual = await db.getResumo(mesNum, anoNum);

      if (!resumoAtual) return;

      if (kpiVencidasTotal) kpiVencidasTotal.textContent = formatarMoeda(resumoAtual.total_vencidas);
      if (kpiVencidasCount) kpiVencidasCount.textContent = `${resumoAtual.qtd_vencidas || 0} conta(s) em atraso`;

      if (kpi7diasTotal) kpi7diasTotal.textContent = formatarMoeda(resumoAtual.total_a_vencer_7d);
      if (kpi7diasCount) kpi7diasCount.textContent = `${resumoAtual.qtd_a_vencer_7d || 0} conta(s) a pagar`;

      if (kpiPagoMes) kpiPagoMes.textContent = formatarMoeda(resumoAtual.total_despesas_pagas);
      if (kpiPagoMesSub) kpiPagoMesSub.textContent = `Em ${formatarNomeMes(mesYM)}`;

      const resOperacional = Number(resumoAtual.resultado_operacional) || 0;
      if (kpiResultadoMes) {
        kpiResultadoMes.textContent = formatarMoeda(resOperacional);
        kpiResultadoMes.style.color = resOperacional >= 0 ? '#15803d' : '#dc2626';
      }
      if (kpiResultadoSub) {
        kpiResultadoSub.textContent = `Fat. Líq. (${formatarMoeda(resumoAtual.faturamento_liquido)}) − Despesas`;
      }
      if (cardKpiResultado) {
        cardKpiResultado.style.borderLeftColor = resOperacional >= 0 ? '#10b981' : '#ef4444';
      }
    } catch (err) {
      console.error('Erro ao carregar resumo de KPIs:', err);
    }
  }

  function formatarNomeMes(ymStr) {
    if (!ymStr) return '';
    const [ano, mes] = ymStr.split('-');
    const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    return `${meses[Number(mes) - 1]} / ${ano}`;
  }

  // --- Renderização da Tabela de Despesas ---
  function filtrarDespesas() {
    const fStatus = filterStatus ? filterStatus.value : 'pendentes';
    const fTipo = filterTipo ? filterTipo.value : '';
    const fCat = filterCategoria ? filterCategoria.value : '';
    const fPeriodo = filterPeriodo ? filterPeriodo.value : 'mes_atual';
    const termo = searchInput ? searchInput.value.trim().toLowerCase() : '';

    const mesAtual = getMesAtualYM();
    const dHoje = new Date();
    const proximoMesDate = new Date(dHoje.getFullYear(), dHoje.getMonth() + 1, 1);
    const proxAno = proximoMesDate.getFullYear();
    const proxMes = String(proximoMesDate.getMonth() + 1).padStart(2, '0');
    const mesProximo = `${proxAno}-${proxMes}`;

    return despesasCache.filter(d => {
      const diffDias = calcularDiferencaDias(d.vencimento);
      const isPaga = Boolean(d.pago_em);

      // Filtro Status
      if (fStatus === 'pendentes' && isPaga) return false;
      if (fStatus === 'pagas' && !isPaga) return false;
      if (fStatus === 'vencidas' && (isPaga || diffDias >= 0)) return false;
      if (fStatus === '7dias' && (isPaga || diffDias < 0 || diffDias > 7)) return false;
      if (fStatus === 'hoje' && (isPaga || diffDias !== 0)) return false;

      // Filtro Tipo
      if (fTipo && d.tipo !== fTipo) return false;

      // Filtro Categoria
      if (fCat && d.categoria_id !== fCat) return false;

      // Filtro Período de Vencimento
      if (fPeriodo === 'mes_atual') {
        const dYM = d.vencimento ? d.vencimento.substring(0, 7) : '';
        if (dYM !== mesAtual && !(fStatus === 'pendentes' && diffDias < 0)) {
          // Permite que vencidas de meses anteriores continuem visíveis se o status for pendente
          return false;
        }
      } else if (fPeriodo === 'proximo_mes') {
        const dYM = d.vencimento ? d.vencimento.substring(0, 7) : '';
        if (dYM !== mesProximo) return false;
      }

      // Filtro Termo de Busca
      if (termo) {
        const desc = (d.descricao || '').toLowerCase();
        const fornecedorNome = (d.fornecedor?.nome || '').toLowerCase();
        const doc = (d.documento || d.documento_numero || '').toLowerCase();
        const catNome = (d.categoria?.nome || '').toLowerCase();
        if (!desc.includes(termo) && !fornecedorNome.includes(termo) && !doc.includes(termo) && !catNome.includes(termo)) {
          return false;
        }
      }

      return true;
    });
  }

  function renderTabelaDespesas() {
    if (!tbodyDespesas) return;

    const lista = filtrarDespesas();

    if (lista.length === 0) {
      tbodyDespesas.innerHTML = `
        <tr>
          <td colspan="9" style="text-align:center; padding:30px; color:#64748b;">
            Nenhuma despesa encontrada para os filtros selecionados.
          </td>
        </tr>
      `;
      return;
    }

    // Ordena: pendentes primeiro (por vencimento), depois pagas
    lista.sort((a, b) => {
      const isPagaA = Boolean(a.pago_em);
      const isPagaB = Boolean(b.pago_em);
      if (!isPagaA && isPagaB) return -1;
      if (isPagaA && !isPagaB) return 1;
      return (a.vencimento || '').localeCompare(b.vencimento || '');
    });

    tbodyDespesas.innerHTML = lista.map(d => {
      const isPaga = Boolean(d.pago_em);
      const diffDias = calcularDiferencaDias(d.vencimento);

      // Status Badge
      let statusHtml = '';
      if (isPaga) {
        statusHtml = `<span style="background:#dcfce7; color:#15803d; font-weight:600; padding:3px 8px; border-radius:12px; font-size:11px; display:inline-block;">🟢 Paga em ${formatarData(d.pago_em)}</span>`;
      } else if (diffDias < 0) {
        statusHtml = `<span style="background:#fee2e2; color:#b91c1c; font-weight:700; padding:3px 8px; border-radius:12px; font-size:11px; display:inline-block;">🔴 Vencida (${Math.abs(diffDias)}d)</span>`;
      } else if (diffDias === 0) {
        statusHtml = `<span style="background:#fef3c7; color:#b45309; font-weight:700; padding:3px 8px; border-radius:12px; font-size:11px; display:inline-block;">🟡 Vence Hoje</span>`;
      } else if (diffDias <= 7) {
        statusHtml = `<span style="background:#ffedd5; color:#c2410c; font-weight:600; padding:3px 8px; border-radius:12px; font-size:11px; display:inline-block;">🟠 Em ${diffDias} dias</span>`;
      } else {
        statusHtml = `<span style="background:#f1f5f9; color:#475569; font-weight:500; padding:3px 8px; border-radius:12px; font-size:11px; display:inline-block;">⚪ Em Aberto</span>`;
      }

      // Tipo Badge
      const tipoBadge = d.tipo === 'fixa'
        ? `<span style="font-size:11px; padding:2px 6px; border-radius:4px; background:#f1f5f9; color:#334155;">Fixa</span>`
        : `<span style="font-size:11px; padding:2px 6px; border-radius:4px; background:#fff7ed; color:#c2410c;">Variável</span>`;

      // Recorrência Badge
      const recBadge = d.recorrencia === 'mensal'
        ? `<span style="font-size:11px; padding:2px 6px; border-radius:4px; background:#eff6ff; color:#1d4ed8;" title="Gera o próximo mês automaticamente na baixa">🔁 Mensal</span>`
        : `<span style="font-size:11px; color:#94a3b8;">Única</span>`;

      // Fornecedor
      const fornNome = d.fornecedor?.nome
        ? `<span title="${d.fornecedor.telefone ? 'Tel: ' + window.escapeHtml(d.fornecedor.telefone) : ''}">${window.escapeHtml(d.fornecedor.nome)}</span>`
        : `<span style="color:#94a3b8;">--</span>`;

      // Categoria com ícone
      const catNome = d.categoria ? `${d.categoria.icone || '🏷️'} ${d.categoria.nome}` : '--';

      // Doc / NF
      const docHtml = (d.documento || d.documento_numero)
        ? `<div style="font-size:11px; color:#64748b;">Doc: ${window.escapeHtml(d.documento || d.documento_numero)}</div>`
        : '';

      // Ações
      const btnPagar = !isPaga
        ? `<button aria-label="Pagar ${window.escapeHtml(d.descricao)}" class="btn btn--primary btn-sm btn-pagar-despesa" data-id="${d.id}" style="padding:4px 8px; font-size:11px;">💵 Pagar</button>`
        : '';

      const btnEditar = `<button aria-label="Editar ${window.escapeHtml(d.descricao)}" class="btn btn--ghost btn-sm btn-editar-despesa" data-id="${d.id}" title="Editar despesa" style="padding:4px 8px; font-size:12px;">✏️</button>`;
      const btnExcluir = `<button aria-label="Excluir ${window.escapeHtml(d.descricao)}" class="btn btn--ghost btn-sm btn-excluir-despesa" data-id="${d.id}" title="Excluir despesa" style="padding:4px 8px; font-size:12px; color:#dc2626;">🗑️</button>`;

      return `
        <tr style="border-bottom:1px solid #f1f5f9; ${isPaga ? 'background:#fafafa;' : ''}">
          <td style="padding:10px 12px; font-weight:600; font-size:13px; color:${!isPaga && diffDias < 0 ? '#dc2626' : '#1e293b'};">
            ${formatarData(d.vencimento)}
          </td>
          <td style="padding:10px 12px;">
            <div style="font-weight:600; color:#1e293b; font-size:13px;">${window.escapeHtml(d.descricao)}</div>
            ${docHtml}
          </td>
          <td style="padding:10px 12px; font-size:12px; color:#475569;">${catNome}</td>
          <td style="padding:10px 12px; font-size:12px; color:#475569;">${fornNome}</td>
          <td style="padding:10px 12px; text-align:center;">${tipoBadge}</td>
          <td style="padding:10px 12px; text-align:center;">${recBadge}</td>
          <td style="padding:10px 12px; text-align:right; font-weight:700; font-size:13px; color:#0f172a;">
            ${formatarMoeda(d.valor)}
            ${isPaga && Number(d.valor_pago) !== Number(d.valor) ? `<div style="font-size:10px; color:#15803d;">Pago: ${formatarMoeda(d.valor_pago)}</div>` : ''}
          </td>
          <td style="padding:10px 12px; text-align:center;">${statusHtml}</td>
          <td style="padding:10px 12px; text-align:center;">
            <div style="display:flex; gap:4px; justify-content:center; align-items:center;">
              ${btnPagar}
              ${btnEditar}
              ${btnExcluir}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    // Adiciona event listeners nas ações
    tbodyDespesas.querySelectorAll('.btn-pagar-despesa').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const despesa = despesasCache.find(d => d.id === id);
        if (despesa) abrirModalBaixar(despesa);
      });
    });

    tbodyDespesas.querySelectorAll('.btn-editar-despesa').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const despesa = despesasCache.find(d => d.id === id);
        if (despesa) abrirModalDespesa(despesa);
      });
    });

    tbodyDespesas.querySelectorAll('.btn-excluir-despesa').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        excluirDespesa(id);
      });
    });
  }

  const {
    bindModalEvents,
    abrirModalDespesa,
    excluirDespesa,
    abrirModalBaixar,
    abrirModalFornecedores,
    renderTabelaFornecedores
  } = registrarModaisFinanceiro({
    getDespesasCache: () => despesasCache,
    getFornecedoresCache: () => fornecedoresCache,
    formatarMoeda,
    formatarData,
    getHojeYMD,
    ui,
    showToast,
    abrirOverlay,
    fecharOverlay,
    comBotaoOcupado,
    carregarDespesas,
    carregarResumoKPIs,
    carregarFornecedores
  });

  const dreApi = registrarDreEFluxoFinanceiro({
    getDespesasCache: () => despesasCache,
    filtrarDespesas,
    formatarMoeda,
    formatarData,
    formatarNomeMes,
    getHojeYMD,
    getMesAtualYM,
    calcularDiferencaDias,
    abrirOverlay,
    fecharOverlay,
    comBotaoOcupado,
    showToast
  });

  window.cafeteriaFinanceiroAdmin = {
    initAdminFinanceiro: window.initAdminFinanceiro,
    switchTab,
    carregarResultadoDRE: dreApi.carregarResultadoDRE,
    carregarRecebiveis: dreApi.carregarRecebiveis,
    carregarMetaDiaria: dreApi.carregarMetaDiaria,
    exportarCSVDRE: dreApi.exportarCSVDRE,
    salvarMetas: dreApi.salvarMetas
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.initAdminFinanceiro = window.initAdminFinanceiro;
    globalThis.cafeteriaFinanceiroAdmin = window.cafeteriaFinanceiroAdmin;
  }
})();
