/* =========================================================
   ADMIN/ESTOQUE.JS — Controle de Estoque e Insumos (CAF-000031)
   ========================================================= */

import { registrarMovimentosEstoque } from './estoque-movimentos.js';
import { registrarExtrasEstoque } from './estoque-extras.js';

(function () {
  'use strict';

  const admin = window.cafeteriaAdmin;

  let state = {
    itens: [],
    fornecedores: [],
    filtroSearch: '',
    filtroStatus: '',
    filtroTipo: '',
    extratoItemId: null,
    extratoMovimentos: [],
    scannerStream: null,
    scannerTimer: null,
    scannerTargetInputId: null,
    isInitialized: false,
    alertasValidade: { vencidos: [], vencendo: [], total: 0 },
    consumo30d: new Map(),
    comprasDiasCobertura: 14,
    comprasModoEspetaculo: false
  };

  function estoqueEls() {
    return {
      tableBody: document.getElementById('estoque-table-body'),
      search: document.getElementById('search-estoque'),
      filterStatus: document.getElementById('filter-estoque-status'),
      filterTipo: document.getElementById('filter-estoque-tipo'),
      btnNovo: document.getElementById('btn-novo-estoque-item'),
      btnScanner: document.getElementById('btn-scanner-barcode'),
      btnExportEstoque: document.getElementById('btn-exportar-estoque'),
      btnExportPerdas: document.getElementById('btn-exportar-perdas'),
      
      // KPIs
      kpiTotal: document.getElementById('stat-total-estoque-itens'),
      kpiCritico: document.getElementById('stat-estoque-critico'),
      kpiVencendo: document.getElementById('stat-estoque-vencimento'),
      kpiValorTotal: document.getElementById('stat-estoque-valor-total'),

      // Modal Item
      modalItemOverlay: 'modal-estoque-item-overlay',
      formItem: document.getElementById('form-estoque-item'),
      btnSalvarItem: document.getElementById('btn-salvar-estoque-item'),
      btnScanItemBarcode: document.getElementById('btn-scan-item-barcode'),

      // Modal Movimento
      modalMovOverlay: 'modal-estoque-movimento-overlay',
      formMov: document.getElementById('form-estoque-movimento'),
      btnSalvarMov: document.getElementById('btn-salvar-estoque-movimento'),
      selectMovItem: document.getElementById('mov-estoque-item-id'),
      selectMovTipo: document.getElementById('mov-estoque-tipo'),
      inputMovQtd: document.getElementById('mov-estoque-quantidade'),
      lblMovQtd: document.getElementById('lbl-mov-quantidade'),
      hintMovQtd: document.getElementById('hint-mov-quantidade'),
      boxMovEntrada: document.getElementById('box-mov-entrada'),
      boxMovAjuste: document.getElementById('box-mov-ajuste'),
      boxMovPerda: document.getElementById('box-mov-perda'),
      lblSaldoAtualAjuste: document.getElementById('lbl-saldo-atual-ajuste'),

      // Modal Extrato
      modalExtratoOverlay: 'modal-estoque-extrato-overlay',
      extratoTitle: document.getElementById('modal-estoque-extrato-title'),
      extratoSub: document.getElementById('modal-estoque-extrato-sub'),
      filterExtratoTipo: document.getElementById('filter-extrato-tipo'),
      filterExtratoPeriodo: document.getElementById('filter-extrato-periodo'),
      extratoTableBody: document.getElementById('estoque-extrato-table-body'),

      // Modal Scanner
      modalScannerOverlay: 'modal-barcode-scanner-overlay',
      scannerVideo: document.getElementById('barcode-scanner-video'),
      scannerStatus: document.getElementById('barcode-scanner-status'),
    };
  }

  // --- Inicialização da Página ---
  window.initAdminEstoque = async function () {
    const el = estoqueEls();
    if (!el.tableBody) return;

    if (!state.isInitialized) {
      setupEventListeners();
      state.isInitialized = true;
    }

    await carregarDadosEstoque();
  };

  async function carregarDadosEstoque() {
    const el = estoqueEls();
    try {
      if (el.tableBody) {
        el.tableBody.innerHTML = `<tr><td colspan="7"><div class="empty-state">⏳<br>Carregando inventário de estoque...</div></td></tr>`;
      }
      
      const itens = await window.cafeteriaDB.estoque.allItens();
      state.itens = itens || [];

      if (window.cafeteriaSupabase) {
        try {
          const { data: fornData } = await window.cafeteriaSupabase
            .from('fornecedores')
            .select('*')
            .order('nome', { ascending: true });
          state.fornecedores = fornData || [];

          const selItemForn = document.getElementById('estoque-item-fornecedor');
          if (selItemForn) {
            selItemForn.innerHTML = '<option value="">Nenhum fornecedor vinculado</option>' +
              state.fornecedores.map(f => `<option value="${f.id}">${window.escapeHtml(f.nome)}</option>`).join('');
          }
          const selMovForn = document.getElementById('mov-estoque-fornecedor');
          if (selMovForn) {
            selMovForn.innerHTML = '<option value="">Selecione um fornecedor...</option>' +
              state.fornecedores.map(f => `<option value="${f.id}">${window.escapeHtml(f.nome)}</option>`).join('');
          }
        } catch (fErr) {
          console.warn('[Estoque] Erro ao carregar fornecedores:', fErr);
        }
      }

      // Carregar alertas de validade de lotes e consumo 30d (CAF-000111)
      try {
        if (window.cafeteriaDB && window.cafeteriaDB.estoque) {
          if (typeof window.cafeteriaDB.estoque.listarAlertasValidade === 'function') {
            state.alertasValidade = await window.cafeteriaDB.estoque.listarAlertasValidade(7);
          }
          if (typeof window.cafeteriaDB.estoque.obterConsumo30d === 'function') {
            state.consumo30d = await window.cafeteriaDB.estoque.obterConsumo30d();
          }
        }
      } catch (lErr) {
        console.warn('[Estoque] Erro ao carregar alertas de lote/consumo 30d:', lErr);
      }

      if (admin && admin.appData) {
        admin.appData.estoqueItens = state.itens;
      }

      atualizarKPIs();
      renderAlertasValidade();
      renderTabelaEstoque();
    } catch (err) {
      console.error('Erro ao carregar estoque:', err);
      admin.toast('Erro', 'Não foi possível carregar os dados de estoque.', 'error');
    }
  }

  function renderAlertasValidade() {
    const painel = document.getElementById('painel-alertas-validade');
    const listaEl = document.getElementById('lista-alertas-validade-itens');
    const badgeEl = document.getElementById('badge-total-alertas-validade');
    if (!painel || !listaEl) return;

    const alertas = state.alertasValidade || { vencidos: [], vencendo: [], total: 0 };
    const todosLotes = [...(alertas.vencidos || []), ...(alertas.vencendo || [])];

    if (todosLotes.length === 0) {
      painel.style.display = 'none';
      return;
    }

    painel.style.display = 'block';
    if (badgeEl) {
      badgeEl.textContent = `${todosLotes.length} lote(s)`;
    }

    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);

    listaEl.innerHTML = todosLotes.map(lote => {
      const itemNome = lote.estoque_itens ? lote.estoque_itens.nome : `Item #${lote.item_id}`;
      const un = lote.estoque_itens ? (lote.estoque_itens.unidade || lote.estoque_itens.unidade_medida || 'un') : 'un';
      const dVal = lote.data_validade ? new Date(lote.data_validade + 'T00:00:00') : null;
      const dValStr = dVal ? dVal.toLocaleDateString('pt-BR') : 'Sem data';
      const isVencido = dVal && dVal < hoje;
      const diffDias = dVal ? Math.ceil((dVal - hoje) / 86400000) : 0;

      const badgeStatus = isVencido
        ? `<span class="badge" style="background:#fee2e2; color:#b91c1c; font-weight:700; padding:2px 8px; border-radius:999px; font-size:11px;">⛔ Vencido (${dValStr})</span>`
        : `<span class="badge" style="background:#fef3c7; color:#92400e; font-weight:700; padding:2px 8px; border-radius:999px; font-size:11px;">⏳ Vence em ${diffDias}d (${dValStr})</span>`;

      const codLote = lote.lote_codigo ? `Lote: <strong>${window.escapeHtml(lote.lote_codigo)}</strong>` : `Lote #${lote.id}`;

      return `
        <div style="background:#fff; border:1px solid ${isVencido ? '#fca5a5' : '#fde68a'}; border-radius:8px; padding:12px; display:flex; flex-direction:column; justify-content:space-between; gap:8px;">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px; margin-bottom:4px;">
              <strong style="color:var(--admin-text, #1e293b); font-size:13px;">${window.escapeHtml(itemNome)}</strong>
              ${badgeStatus}
            </div>
            <div style="font-size:12px; color:var(--text-sec, #64748b);">
              ${codLote} • Saldo no lote: <strong>${lote.quantidade_restante} ${un}</strong>
            </div>
          </div>
          <button type="button" class="btn btn--sm btn-baixar-lote-perda" data-lote-id="${lote.id}" style="width:100%; font-size:11px; padding:5px 8px; border:1px solid #ef4444; color:#ef4444; background:transparent; border-radius:6px; cursor:pointer;">
            🗑️ Dar baixa por vencimento
          </button>
        </div>
      `;
    }).join('');

    listaEl.querySelectorAll('.btn-baixar-lote-perda').forEach(btn => {
      btn.addEventListener('click', async () => {
        const loteId = parseInt(btn.dataset.loteId, 10);
        if (!loteId) return;
        const confirmou = await admin.confirm({
          icon: '🗑️',
          title: 'Dar baixa por vencimento',
          msg: 'Deseja registrar a perda total deste lote vencido e zerar o saldo restante?',
          okLabel: 'Registrar perda'
        });
        if (!confirmou) return;

        btn.disabled = true;
        btn.textContent = 'Baixando...';
        try {
          await window.cafeteriaDB.estoque.darBaixaLoteVencido(loteId);
          admin.toast('Lote Baixado', 'A perda do lote foi registrada com sucesso!', 'success');
          await carregarDadosEstoque();
        } catch (err) {
          console.error('Erro ao dar baixa em lote vencido:', err);
          admin.toast('Erro', err.message || 'Não foi possível baixar o lote.', 'error');
          btn.disabled = false;
          btn.textContent = '🗑️ Dar baixa por vencimento';
        }
      });
    });
  }

  function atualizarKPIs() {
    const el = estoqueEls();
    const itens = state.itens;

    const totalItens = itens.length;
    const abaixoMinimo = itens.filter(i => Number(i.quantidade ?? i.saldo_atual ?? 0) <= Number(i.estoque_minimo || 0)).length;

    // Próximos 7 dias para validade
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    const limite7Dias = new Date(hoje.getTime() + 7 * 24 * 60 * 60 * 1000);
    limite7Dias.setHours(23, 59, 59, 999);

    const vencendo = itens.filter(i => {
      if (!i.validade_proxima) return false;
      const d = new Date(i.validade_proxima + 'T00:00:00');
      return d >= hoje && d <= limite7Dias;
    }).length;

    const totalAlertas = (state.alertasValidade && state.alertasValidade.total !== undefined)
      ? state.alertasValidade.total
      : vencendo;

    // Valor total do inventário (apenas saldo positivo * custo médio)
    const valorTotal = itens.reduce((acc, i) => {
      const saldo = Math.max(0, Number(i.quantidade ?? i.saldo_atual ?? 0));
      const custo = Number(i.custo_medio ?? i.custo_unitario_medio ?? 0);
      return acc + (saldo * custo);
    }, 0);

    if (el.kpiTotal) el.kpiTotal.textContent = totalItens;
    if (el.kpiCritico) el.kpiCritico.textContent = abaixoMinimo;
    if (el.kpiVencendo) el.kpiVencendo.textContent = totalAlertas;
    if (el.kpiValorTotal) {
      el.kpiValorTotal.textContent = valorTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }
  }

  function renderTabelaEstoque() {
    const el = estoqueEls();
    const search = (state.filtroSearch || '').toLowerCase().trim();
    const statusF = state.filtroStatus;
    const tipoF = state.filtroTipo;

    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    const limite3Dias = new Date(hoje.getTime() + 3 * 24 * 60 * 60 * 1000);
    limite3Dias.setHours(23, 59, 59, 999);

    const filtrados = state.itens.filter(item => {
      // Busca por nome ou código de barras
      if (search) {
        const nomeMatch = (item.nome || '').toLowerCase().includes(search);
        const codeMatch = (item.codigo_barras || '').toLowerCase().includes(search);
        if (!nomeMatch && !codeMatch) return false;
      }

      // Filtro de tipo
      if (tipoF && item.tipo !== tipoF) return false;

      // Filtro de status
      const saldo = Number(item.quantidade ?? item.saldo_atual ?? 0);
      const min = Number(item.estoque_minimo || 0);
      const isVencendo = item.validade_proxima && (() => {
        const d = new Date(item.validade_proxima + 'T00:00:00');
        return d >= hoje && d <= limite3Dias;
      })();

      if (statusF === 'critico' && saldo > 0) return false;
      if (statusF === 'alerta' && (saldo <= 0 || saldo > min)) return false;
      if (statusF === 'ok' && saldo <= min) return false;
      if (statusF === 'vencendo' && !isVencendo) return false;

      return true;
    });

    if (filtrados.length === 0) {
      el.tableBody.innerHTML = `<tr><td colspan="7"><div class="empty-state">📦<br>Nenhum item de estoque encontrado com os filtros selecionados.</div></td></tr>`;
      return;
    }

    el.tableBody.innerHTML = filtrados.map(item => {
      const saldo = Number(item.quantidade ?? item.saldo_atual ?? 0);
      const min = Number(item.estoque_minimo || 0);
      const un = item.unidade || item.unidade_medida || 'un';
      const custo = Number(item.custo_medio ?? item.custo_unitario_medio ?? 0);
      const totalValor = Math.max(0, saldo) * custo;

      let badgeSaldo = '';
      if (saldo <= 0) {
        badgeSaldo = `<span class="badge-estoque badge-estoque--critico" title="Estoque zerado ou negativo">⚠️ ${saldo} ${un}</span>`;
      } else if (saldo <= min) {
        badgeSaldo = `<span class="badge-estoque badge-estoque--alerta" title="Estoque no limite de segurança">⚡ ${saldo} ${un}</span>`;
      } else {
        badgeSaldo = `<span class="badge-estoque badge-estoque--ok" title="Estoque regular">✓ ${saldo} ${un}</span>`;
      }

      let validadeHtml = '';
      if (item.validade_proxima) {
        const d = new Date(item.validade_proxima + 'T00:00:00');
        const dFormatada = d.toLocaleDateString('pt-BR');
        if (d < hoje) {
          validadeHtml = `<div style="margin-top:4px;"><span class="badge-estoque badge-estoque--critico" title="Lote vencido!">⛔ Venceu em ${dFormatada}</span></div>`;
        } else if (d <= limite3Dias) {
          validadeHtml = `<div style="margin-top:4px;"><span class="badge-estoque badge-estoque--vencendo" title="Vencendo em breve!">⏳ Vence ${dFormatada}</span></div>`;
        } else {
          validadeHtml = `<div style="margin-top:2px; font-size:11px; color:var(--admin-text-sub);">Val: ${dFormatada}</div>`;
        }
      }

      const barcodeHtml = item.codigo_barras 
        ? `<span style="font-family:monospace; font-size:11px; background:rgba(255,255,255,0.06); padding:1px 6px; border-radius:4px; color:var(--caramelo);" title="Código de barras"># ${item.codigo_barras}</span>` 
        : '';

      const autoEsgotadoBadge = item.esgotado_automatico 
        ? `<span class="status-pill" style="background:#e74c3c;color:#fff;font-size:0.7em;" title="Esgotado automaticamente devido ao saldo zerado">Auto-Esgotado</span>`
        : '';

      return `
        <tr>
          <td class="td-name">
            <div style="font-weight:600; color:var(--admin-text);">${window.escapeHtml(item.nome)}</div>
            <div style="display:flex; align-items:center; gap:6px; margin-top:2px; flex-wrap:wrap;">
              ${validadeHtml}
            </div>
          </td>
          <td>${barcodeHtml || '—'}</td>
          <td>${badgeSaldo}</td>
          <td><span style="font-size:12px; color:var(--admin-text-sub);">${min} ${un}</span></td>
          <td class="td-price" style="font-size:12px;">R$ ${custo.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          <td class="td-price" style="font-weight:600;">R$ ${totalValor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          <td>
            ${item.ativo ? '<span class="status-pill status-pill--ativo">Ativo</span>' : '<span class="status-pill status-pill--inativo">Inativo</span>'}
            ${autoEsgotadoBadge}
          </td>
          <td>
            <div class="td-actions">
              <button class="btn btn--icon btn--ghost" title="Entrada / Ajuste / Perda" aria-label="Movimentar ${window.escapeHtml(item.nome)}" data-action="admin-open-movimento-modal" data-id="${item.id}">⚖️</button>
              <button class="btn btn--icon btn--ghost" title="Extrato / Histórico" aria-label="Extrato de ${window.escapeHtml(item.nome)}" data-action="admin-open-extrato-modal" data-id="${item.id}">📜</button>
              <button class="btn btn--icon btn--ghost" title="Editar Item" aria-label="Editar ${window.escapeHtml(item.nome)}" data-action="admin-open-estoque-item-modal" data-id="${item.id}">✏️</button>
              <button class="btn btn--icon btn--danger" title="Excluir Item" aria-label="Excluir ${window.escapeHtml(item.nome)}" data-action="admin-delete-estoque-item" data-id="${item.id}">🗑️</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    if (el.tableBody && !el.tableBody._hasEstoqueActionsListener) {
      el.tableBody._hasEstoqueActionsListener = true;
      el.tableBody.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action]');
        if (!btn) return;
        const action = btn.getAttribute('data-action');
        const id = Number(btn.getAttribute('data-id'));
        if (action === 'admin-open-movimento-modal' && typeof window.openMovimentoModal === 'function') {
          window.openMovimentoModal(id);
        } else if (action === 'admin-open-extrato-modal' && typeof window.openExtratoModal === 'function') {
          window.openExtratoModal(id);
        } else if (action === 'admin-open-estoque-item-modal' && typeof window.openEstoqueItemModal === 'function') {
          window.openEstoqueItemModal(id);
        } else if (action === 'admin-delete-estoque-item' && typeof window.deleteEstoqueItem === 'function') {
          window.deleteEstoqueItem(id);
        }
      });
    }
  }

  // --- Modal de Item de Estoque (CRUD) ---
  window.openEstoqueItemModal = function (itemId = null) {
    const el = estoqueEls();
    const isEdit = !!itemId;
    document.getElementById('modal-estoque-item-title').textContent = isEdit ? 'Editar Item de Estoque' : 'Novo Item de Estoque';
    document.getElementById('estoque-item-id').value = itemId || '';
    el.formItem.reset();

    if (isEdit) {
      const item = state.itens.find(i => String(i.id) === String(itemId));
      if (item) {
        document.getElementById('estoque-item-nome').value = item.nome || '';
        document.getElementById('estoque-item-unidade').value = item.unidade || item.unidade_medida || 'un';
        document.getElementById('estoque-item-minimo').value = item.estoque_minimo !== undefined ? item.estoque_minimo : 5;
        document.getElementById('estoque-item-codigo-barras').value = item.codigo_barras || '';
        document.getElementById('estoque-item-fornecedor').value = item.fornecedor_padrao_id || '';
        document.getElementById('estoque-item-validade').checked = !!item.controla_validade;
        document.getElementById('estoque-item-ativo').checked = item.ativo !== false;
      }
    } else {
      document.getElementById('estoque-item-fornecedor').value = '';
      document.getElementById('estoque-item-minimo').value = '5';
      document.getElementById('estoque-item-ativo').checked = true;
    }

    admin.openModal(el.modalItemOverlay);
  };

  const { salvarItemEstoque, atualizarCamposMovimento, salvarMovimentacaoEstoque } =
    registrarMovimentosEstoque({
      admin,
      state,
      estoqueEls,
      carregarDadosEstoque
    });

  const { carregarExtratoMovimentos, exportarEstoqueCSV, exportarPerdasCSV } =
    registrarExtrasEstoque({
      admin,
      state,
      estoqueEls
    });

  // --- Setup de Listeners ---
  function setupEventListeners() {
    const el = estoqueEls();

    // Filtros
    if (el.search) {
      el.search.addEventListener('input', (e) => {
        state.filtroSearch = e.target.value;
        renderTabelaEstoque();
      });
    }
    if (el.filterStatus) {
      el.filterStatus.addEventListener('change', (e) => {
        state.filtroStatus = e.target.value;
        renderTabelaEstoque();
      });
    }
    if (el.filterTipo) {
      el.filterTipo.addEventListener('change', (e) => {
        state.filtroTipo = e.target.value;
        renderTabelaEstoque();
      });
    }

    // Botões principais da página
    if (el.btnNovo) {
      el.btnNovo.addEventListener('click', () => window.openEstoqueItemModal());
    }
    if (el.btnScanner) {
      el.btnScanner.addEventListener('click', () => window.startBarcodeScanner('search-estoque'));
    }
    if (el.btnExportEstoque) {
      el.btnExportEstoque.addEventListener('click', exportarEstoqueCSV);
    }
    if (el.btnExportPerdas) {
      el.btnExportPerdas.addEventListener('click', exportarPerdasCSV);
    }

    // Modal Item
    if (el.btnSalvarItem) {
      el.btnSalvarItem.addEventListener('click', salvarItemEstoque);
    }
    if (el.btnScanItemBarcode) {
      el.btnScanItemBarcode.addEventListener('click', () => window.startBarcodeScanner('estoque-item-codigo-barras'));
    }

    // Modal Movimento
    if (el.selectMovItem) {
      el.selectMovItem.addEventListener('change', atualizarCamposMovimento);
    }
    if (el.selectMovTipo) {
      el.selectMovTipo.addEventListener('change', atualizarCamposMovimento);
    }
    if (el.btnSalvarMov) {
      el.btnSalvarMov.addEventListener('click', salvarMovimentacaoEstoque);
    }
    // Modal Extrato
    if (el.filterExtratoTipo) {
      el.filterExtratoTipo.addEventListener('change', carregarExtratoMovimentos);
    }
    if (el.filterExtratoPeriodo) {
      el.filterExtratoPeriodo.addEventListener('change', carregarExtratoMovimentos);
    }
    // Modal Scanner: qualquer fechamento (✕, Cancelar, Esc, fundo) desliga a câmera
    document.getElementById(el.modalScannerOverlay)
      ?.addEventListener('admin:modal-fechado', () => window.stopBarcodeScanner());

    // CAF-000068: Botão Lista de Compras
    const btnLista = document.getElementById('btn-estoque-lista-compras');
    if (btnLista) {
      btnLista.addEventListener('click', window.abrirModalListaCompras);
    }

    // CAF-000068: Toggle de lançamento financeiro
    const checkGerarFin = document.getElementById('mov-estoque-gerar-financeiro');
    const boxFinDetalhes = document.getElementById('box-mov-financeiro-detalhes');
    if (checkGerarFin && boxFinDetalhes) {
      checkGerarFin.addEventListener('change', () => {
        boxFinDetalhes.style.display = checkGerarFin.checked ? 'grid' : 'none';
      });
    }

    // CAF-000068: Recálculo automático de custo unitário com base no custo total
    const inputCustoTotal = document.getElementById('mov-estoque-custo-total');
    const inputQtd = el.inputMovQtd;
    const inputCustoUnit = document.getElementById('mov-estoque-custo');
    function recalcularUnit() {
      const tot = parseFloat(inputCustoTotal?.value || '0');
      const q = parseFloat(inputQtd?.value || '0');
      if (tot > 0 && q > 0 && inputCustoUnit) {
        inputCustoUnit.value = (tot / q).toFixed(4);
      }
    }
    inputCustoTotal?.addEventListener('input', recalcularUnit);
    inputQtd?.addEventListener('input', recalcularUnit);

    // CAF-000111: Toggle Alertas de Validade
    const btnToggleAlertas = document.getElementById('btn-toggle-alertas-validade');
    const listaAlertas = document.getElementById('lista-alertas-validade-itens');
    if (btnToggleAlertas && listaAlertas) {
      btnToggleAlertas.addEventListener('click', () => {
        const isHidden = listaAlertas.style.display === 'none';
        listaAlertas.style.display = isHidden ? 'grid' : 'none';
        btnToggleAlertas.textContent = isHidden ? 'Recolher' : 'Expandir';
      });
    }
  }

})();
