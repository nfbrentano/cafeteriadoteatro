/**
 * js/admin/clientes-admin.js
 * Gestão de Clientes, Ficha 360, Conta Corrente, Segmentação RFV, Tags e Campanhas WhatsApp
 * (CAF-000033, CAF-000034, CAF-000041)
 */
(function () {
  'use strict';

  let clientesCache = [];
  let rfvMap = new Map(); // cliente_id -> dados de v_clientes_rfv ou fallback
  let pedidosResumoMap = new Map(); // cliente_id -> { visitas, totalGasto, ultimaVisita }
  let saldosResumoMap = new Map();  // cliente_id -> { saldo, limite_credito, limite_disponivel, conta_habilitada, dia_vencimento }
  let tagsCache = []; // [{ id, nome, cor }]
  let tagVinculosMap = new Map(); // cliente_id -> Set<tag_id>
  let selectedClienteIds = new Set();

  let crmConfig = {
    dias_ativo: 30,
    dias_perdido: 90,
    pedidos_fiel_90d: 4,
    antispam_dias: 7
  };

  // Elementos da Página
  const pageClientes = document.getElementById('page-clientes');
  if (!pageClientes) return;

  const tbody = document.getElementById('tbody-clientes');
  const searchInput = document.getElementById('search-cliente');
  const filterSegmento = document.getElementById('filter-cliente-segmento');
  const filterTag = document.getElementById('filter-cliente-tag');
  const filterProduto = document.getElementById('filter-cliente-produto');
  const filterPeriodo = document.getElementById('filter-cliente-periodo');
  const filterContato = document.getElementById('filter-cliente-contato');
  const filterConta = document.getElementById('filter-cliente-conta');
  const filterStatus = document.getElementById('filter-cliente-status');
  const btnExportCSV = document.getElementById('btn-export-clientes');
  const batchTagSelect = document.getElementById('batch-tag-select');

  // KPIs
  const kpiTotal = document.getElementById('kpi-clientes-total');
  const kpiComPedidos = document.getElementById('kpi-clientes-com-pedidos');
  const kpiWhatsappPct = document.getElementById('kpi-clientes-whatsapp-pct');
  const kpiWhatsappCount = document.getElementById('kpi-clientes-whatsapp-count');
  const kpiTicketMedio = document.getElementById('kpi-clientes-ticket-medio');

  function abrirOverlay(overlay) {
    if (!overlay) return;
    if (window.cafeteriaAdmin?.openModal) window.cafeteriaAdmin.openModal(overlay.id);
    else overlay.classList.add('open');
  }

  function fecharOverlay(overlay) {
    if (!overlay) return;
    if (window.cafeteriaAdmin?.closeModal) window.cafeteriaAdmin.closeModal(overlay.id);
    else overlay.classList.remove('open');
  }

  const SEGMENTO_STYLES = {
    'Novo': { bg: '#dbeafe', color: '#1d4ed8', icon: '🌱' },
    'Fiel': { bg: '#fef9c3', color: '#a16207', icon: '👑' },
    'Ativo': { bg: '#dcfce7', color: '#15803d', icon: '✅' },
    'Em risco': { bg: '#ffedd5', color: '#c2410c', icon: '⚠️' },
    'Perdido': { bg: '#fee2e2', color: '#b91c1c', icon: '💤' }
  };

  function renderSegmentoBadge(seg) {
    const s = SEGMENTO_STYLES[seg] || SEGMENTO_STYLES['Perdido'];
    return `<span class="badge" style="background:${s.bg}; color:${s.color}; font-size:11px; font-weight:700; padding:2px 8px; border-radius:12px; white-space:nowrap;">${s.icon} ${seg || 'Perdido'}</span>`;
  }

  function renderTagChip(tag, removable = false, clienteId = null) {
    const cor = tag.cor || '#c9973a';
    const btnRemove = removable
      ? `<button type="button" class="btn-rm-tag-ficha" data-cliente="${clienteId}" data-tag="${tag.id}" style="background:none;border:none;color:inherit;cursor:pointer;font-weight:bold;margin-left:4px;padding:0 2px;" title="Remover tag">✕</button>`
      : '';
    return `<span style="display:inline-flex;align-items:center;background:${cor}22;color:${cor};border:1px solid ${cor}66;font-size:10px;font-weight:600;padding:1px 7px;border-radius:999px;">${window.escapeHtml(tag.nome)}${btnRemove}</span>`;
  }

  // --- Helpers de Formatação ---
  function formatarTelefone(tel) {
    if (!tel) return '-';
    let d = String(tel).replace(/\D/g, '');
    if (d.startsWith('55') && d.length > 10) d = d.slice(2);
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return tel;
  }

  function formatarMoeda(val) {
    return (val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function formatarDataHora(isoString) {
    if (!isoString) return '-';
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function formatarData(isoString) {
    if (!isoString) return '-';
    const parts = String(isoString).split('T')[0].split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return isoString;
  }

  function calcularSegmentoLocal(primeiraCompra, ultimaCompra, pedidos90d) {
    if (!ultimaCompra) return 'Perdido';
    const agora = Date.now();
    const diasUltima = (agora - new Date(ultimaCompra).getTime()) / (1000 * 60 * 60 * 24);
    const diasPrimeira = primeiraCompra ? (agora - new Date(primeiraCompra).getTime()) / (1000 * 60 * 60 * 24) : 999;

    if (diasPrimeira <= crmConfig.dias_ativo) return 'Novo';
    if (diasUltima <= crmConfig.dias_ativo && pedidos90d >= crmConfig.pedidos_fiel_90d) return 'Fiel';
    if (diasUltima <= crmConfig.dias_ativo) return 'Ativo';
    if (diasUltima <= crmConfig.dias_perdido) return 'Em risco';
    return 'Perdido';
  }

  // Máscara dinâmica de telefone no formulário
  const formClienteTelefone = document.getElementById('form-cliente-telefone');
  if (formClienteTelefone) {
    formClienteTelefone.addEventListener('input', (e) => {
      let v = e.target.value.replace(/\D/g, '');
      if (v.length > 11) v = v.slice(0, 11);
      if (v.length > 6) {
        v = `(${v.slice(0, 2)}) ${v.slice(2, 7)}-${v.slice(7)}`;
      } else if (v.length > 2) {
        v = `(${v.slice(0, 2)}) ${v.slice(2)}`;
      } else if (v.length > 0) {
        v = `(${v}`;
      }
      e.target.value = v;
    });
  }

  async function carregarConfigECrmAuxiliar() {
    const sb = window.getSupabase();
    if (!sb) return;

    // 1. Parâmetros configuráveis de CRM
    try {
      const { data: cfgs } = await sb
        .from('configuracoes_sistema')
        .select('chave, valor')
        .in('chave', ['crm_dias_ativo', 'crm_dias_perdido', 'crm_pedidos_fiel_90d', 'crm_antispam_dias']);

      if (Array.isArray(cfgs)) {
        cfgs.forEach(row => {
          const n = parseInt(String(row.valor).replace(/\D/g, ''), 10);
          if (!isNaN(n) && n > 0) {
            if (row.chave === 'crm_dias_ativo') crmConfig.dias_ativo = n;
            if (row.chave === 'crm_dias_perdido') crmConfig.dias_perdido = n;
            if (row.chave === 'crm_pedidos_fiel_90d') crmConfig.pedidos_fiel_90d = n;
            if (row.chave === 'crm_antispam_dias') crmConfig.antispam_dias = n;
          }
        });
      }
    } catch (e) { /* ignora */ }

    // 2. Tags e vínculos
    tagsCache = [];
    tagVinculosMap.clear();
    try {
      const [{ data: tagsData }, { data: vincData }] = await Promise.all([
        sb.from('cliente_tags').select('*').order('nome'),
        window.cafeteriaDB.buscarEmLotes(() => sb.from('cliente_tag_vinculos')
          .select('cliente_id, tag_id', { count: 'exact' })
          .order('cliente_id', { ascending: true })
          .order('tag_id', { ascending: true }))
      ]);
      if (Array.isArray(tagsData)) tagsCache = tagsData;
      if (Array.isArray(vincData)) {
        vincData.forEach(v => {
          if (!tagVinculosMap.has(v.cliente_id)) tagVinculosMap.set(v.cliente_id, new Set());
          tagVinculosMap.get(v.cliente_id).add(Number(v.tag_id));
        });
      }
    } catch (e) { /* tabela pode ainda não estar migrada */ }

    popularSelectsTagsEProdutos();
  }

  function popularSelectsTagsEProdutos() {
    const tagOptionsHtml = tagsCache.map(t => `<option value="${t.id}">🏷️ ${window.escapeHtml(t.nome)}</option>`).join('');

    if (filterTag) {
      const cur = filterTag.value;
      filterTag.innerHTML = `<option value="">Todas as Tags</option>${tagOptionsHtml}`;
      filterTag.value = cur;
    }
    if (batchTagSelect) {
      batchTagSelect.innerHTML = `<option value="">Escolher Tag...</option>${tagOptionsHtml}`;
    }
    const fichaSelectNovaTag = document.getElementById('ficha-select-nova-tag');
    if (fichaSelectNovaTag) {
      fichaSelectNovaTag.innerHTML = `<option value="">+ Adicionar tag ao cliente...</option>${tagOptionsHtml}`;
    }
    const campTag = document.getElementById('camp-tag');
    if (campTag) {
      const cur = campTag.value;
      campTag.innerHTML = `<option value="">Qualquer tag</option>${tagOptionsHtml}`;
      campTag.value = cur;
    }

    // Produtos para filtro
    const prods = (window.cafeteriaAdmin && window.cafeteriaAdmin.appData && Array.isArray(window.cafeteriaAdmin.appData.produtos))
      ? window.cafeteriaAdmin.appData.produtos
      : [];
    const prodOptionsHtml = prods
      .slice()
      .sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || '')))
      .map(p => `<option value="${p.id}">${window.escapeHtml(p.nome)}</option>`)
      .join('');

    if (filterProduto) {
      const cur = filterProduto.value;
      filterProduto.innerHTML = `<option value="">Qualquer produto comprado</option>${prodOptionsHtml}`;
      filterProduto.value = cur;
    }
    const campProd = document.getElementById('camp-produto');
    if (campProd) {
      const cur = campProd.value;
      campProd.innerHTML = `<option value="">Qualquer produto</option>${prodOptionsHtml}`;
      campProd.value = cur;
    }
  }

  // --- Carregamento de Dados ---
  async function loadData() {
    tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; padding:20px;">Carregando clientes e segmentação RFV...</td></tr>';

    try {
      await carregarConfigECrmAuxiliar();
      const sb = window.getSupabase();

      // 1. Carregar todos os clientes
      const clientes = await window.cafeteriaDB.clientes.all({ apenasAtivos: false });
      clientesCache = clientes || [];

      // 2. Tentar carregar v_clientes_rfv (CAF-000041)
      rfvMap.clear();
      pedidosResumoMap.clear();

      let rfvCarregada = false;
      if (sb) {
        try {
          const { data: rfvData, error: rfvErr } = await window.cafeteriaDB.buscarEmLotes(() => sb
            .from('v_clientes_rfv')
            .select('*', { count: 'exact' })
            .order('cliente_id', { ascending: true }));
          if (!rfvErr && Array.isArray(rfvData)) {
            rfvCarregada = true;
            rfvData.forEach(r => {
              rfvMap.set(r.cliente_id, r);
              pedidosResumoMap.set(r.cliente_id, {
                visitas: Number(r.total_pedidos) || 0,
                pedidos90d: Number(r.pedidos_90d) || 0,
                totalGasto: Number(r.total_gasto) || 0,
                ultimaVisita: r.ultima_compra || null,
                primeiraCompra: r.primeira_compra || null,
                produtoFavorito: r.produto_favorito || null,
                produtosCompradosIds: r.produtos_comprados_ids || [],
                segmento: r.segmento || 'Perdido',
                segmentoMesAnterior: r.segmento_mes_anterior || null,
                bloqueadoAntispam: Boolean(r.bloqueado_antispam)
              });
            });
          }
        } catch (e) {
          rfvCarregada = false;
        }
      }

      // Fallback caso a view v_clientes_rfv ainda não tenha sido aplicada no banco
      if (!rfvCarregada && sb) {
        try {
          // CAF-000139: agregado no banco em vez de trazer os pedidos brutos
          const { data: resumo, error: resumoErr } = await sb.rpc('resumo_pedidos_clientes', {});
          if (resumoErr) throw resumoErr;
          (resumo || []).forEach(r => {
            pedidosResumoMap.set(r.cliente_id, {
              visitas: Number(r.qtd_pedidos) || 0,
              pedidos90d: Number(r.pedidos_90d) || 0,
              totalGasto: Number(r.valor_total) || 0,
              ultimaVisita: r.ultimo_pedido || null,
              primeiraCompra: r.primeiro_pedido || null,
              produtoFavorito: null, produtosCompradosIds: [], segmento: null, segmentoMesAnterior: null
            });
          });
        } catch (errPedidos) {
          console.warn('[Clientes] Falha ao agregar compras dos clientes:', errPedidos);
          window.cafeteriaAdmin?.toast?.('Aviso', 'Não foi possível calcular o histórico de compras dos clientes.', 'warn');
        }
      }

      // Garantir que todo cliente tenha resumo e segmento calculado
      clientesCache.forEach(c => {
        if (!pedidosResumoMap.has(c.id)) {
          pedidosResumoMap.set(c.id, {
            visitas: 0, pedidos90d: 0, totalGasto: 0, ultimaVisita: null, primeiraCompra: null,
            produtoFavorito: null, produtosCompradosIds: [], segmento: 'Perdido', segmentoMesAnterior: null,
            bloqueadoAntispam: false
          });
        } else {
          const r = pedidosResumoMap.get(c.id);
          if (!r.segmento) {
            r.segmento = calcularSegmentoLocal(r.primeiraCompra, r.ultimaVisita, r.pedidos90d);
          }
        }
      });

      // 3. Carregar saldos das contas dos clientes (CAF-000034)
      saldosResumoMap.clear();
      try {
        const saldos = await window.cafeteriaDB.clientes.getSaldos();
        if (Array.isArray(saldos)) {
          saldos.forEach(s => {
            saldosResumoMap.set(s.cliente_id, s);
          });
        }
      } catch (errSaldos) {
        console.warn('[Clientes] Falha ao carregar saldos de contas:', errSaldos);
      }

      atualizarKPIsESegmentos();
      ctxCli.renderTabela?.();
    } catch (err) {
      console.error('[Clientes] Erro ao carregar:', err);
      tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; color:#c62828; padding:20px;">Erro ao carregar clientes: ${err.message || 'tente novamente'}</td></tr>`;
    }
  }

  function atualizarKPIsESegmentos() {
    const total = clientesCache.length;
    let comPedidosCount = 0;
    let whatsappCount = 0;
    let totalGastoGeral = 0;
    let totalVisitasGeral = 0;

    const segAtual = { 'Novo': 0, 'Fiel': 0, 'Ativo': 0, 'Em risco': 0, 'Perdido': 0 };
    const segAnt = { 'Novo': 0, 'Fiel': 0, 'Ativo': 0, 'Em risco': 0, 'Perdido': 0 };

    clientesCache.forEach(c => {
      if (c.aceita_contato) whatsappCount++;
      const res = pedidosResumoMap.get(c.id);
      if (res && res.visitas > 0) {
        comPedidosCount++;
        totalGastoGeral += res.totalGasto;
        totalVisitasGeral += res.visitas;
      }
      if (c.ativo !== false) {
        const s = (res && res.segmento) || 'Perdido';
        if (segAtual[s] !== undefined) segAtual[s]++;
        if (res && res.segmentoMesAnterior && segAnt[res.segmentoMesAnterior] !== undefined) {
          segAnt[res.segmentoMesAnterior]++;
        }
      }
    });

    // Atualiza cartões de segmento e variação vs mês anterior
    ['Novo', 'Fiel', 'Ativo', 'Em risco', 'Perdido'].forEach(seg => {
      const countEl = document.getElementById(`count-seg-${seg}`);
      const varEl = document.getElementById(`var-seg-${seg}`);
      if (countEl) countEl.textContent = segAtual[seg];
      if (varEl) {
        const diff = segAtual[seg] - segAnt[seg];
        const sinal = diff > 0 ? `+${diff}` : String(diff);
        const cor = diff > 0 ? '#15803d' : (diff < 0 ? '#dc2626' : '#64748b');
        varEl.innerHTML = `<span style="color:${cor}; font-weight:700;" title="Variação em relação a 30 dias atrás">${sinal} vs. mês ant.</span>`;
      }
    });

    if (kpiTotal) kpiTotal.textContent = total;
    if (kpiComPedidos) kpiComPedidos.textContent = comPedidosCount;

    const pct = total > 0 ? Math.round((whatsappCount / total) * 100) : 0;
    if (kpiWhatsappPct) kpiWhatsappPct.textContent = `${pct}%`;
    if (kpiWhatsappCount) kpiWhatsappCount.textContent = `${whatsappCount} autorizados (LGPD)`;

    const ticketMedio = totalVisitasGeral > 0 ? (totalGastoGeral / totalVisitasGeral) : 0;
    if (kpiTicketMedio) kpiTicketMedio.textContent = formatarMoeda(ticketMedio);
  }

  function getClientesFiltrados() {
    const termo = (searchInput ? searchInput.value : '').toLowerCase().trim();
    const termoDigitos = termo.replace(/\D/g, '');
    const segVal = filterSegmento ? filterSegmento.value : '';
    const tagVal = filterTag && filterTag.value ? Number(filterTag.value) : null;
    const prodVal = filterProduto ? filterProduto.value : '';
    const periodoVal = filterPeriodo ? filterPeriodo.value : '';
    const filtroZap = filterContato ? filterContato.value : '';
    const filtroConta = filterConta ? filterConta.value : 'todas';
    const filtroSt = filterStatus ? filterStatus.value : 'ativos';

    const agora = Date.now();

    return clientesCache.filter(c => {
      if (filtroSt === 'ativos' && !c.ativo) return false;
      if (filtroZap === 'sim' && !c.aceita_contato) return false;
      if (filtroZap === 'nao' && c.aceita_contato) return false;

      const res = pedidosResumoMap.get(c.id) || {
        visitas: 0, pedidos90d: 0, totalGasto: 0, ultimaVisita: null,
        produtoFavorito: null, produtosCompradosIds: [], segmento: 'Perdido'
      };

      // Filtro Segmento RFV
      if (segVal && res.segmento !== segVal) return false;

      // Filtro Tag
      if (tagVal) {
        const setTags = tagVinculosMap.get(c.id);
        if (!setTags || !setTags.has(tagVal)) return false;
      }

      // Filtro Produto já comprado
      if (prodVal) {
        const listaProds = Array.isArray(res.produtosCompradosIds) ? res.produtosCompradosIds : [];
        if (!listaProds.includes(prodVal)) return false;
      }

      // Filtro Período da última compra
      if (periodoVal) {
        const dias = res.ultimaVisita
          ? (agora - new Date(res.ultimaVisita).getTime()) / (1000 * 60 * 60 * 24)
          : 99999;
        if (periodoVal === '7d' && dias > 7) return false;
        if (periodoVal === '30d' && dias > 30) return false;
        if (periodoVal === '31_90d' && (dias <= 30 || dias > 90)) return false;
        if (periodoVal === 'mais_90d' && dias <= 90) return false;
      }

      // Filtro Conta Corrente
      const sInfo = saldosResumoMap.get(c.id);
      const isContaHab = sInfo ? sInfo.conta_habilitada : Boolean(c.conta_habilitada);
      const saldoVal = sInfo ? (Number(sInfo.saldo) || 0) : 0;

      if (filtroConta === 'conta_ativa' && !isContaHab) return false;
      if (filtroConta === 'com_saldo_positivo' && (!isContaHab || saldoVal <= 0)) return false;
      if (filtroConta === 'com_saldo_devedor' && (!isContaHab || saldoVal >= 0)) return false;

      // Filtro termo de busca
      if (termo) {
        const matchNome = (c.nome || '').toLowerCase().includes(termo);
        const matchEmail = (c.email || '').toLowerCase().includes(termo);
        const matchFav = (res.produtoFavorito || '').toLowerCase().includes(termo);
        const matchTel = termoDigitos.length >= 2 && (c.telefone || '').includes(termoDigitos);
        if (!matchNome && !matchEmail && !matchFav && !matchTel) return false;
      }

      return true;
    });
  }

  // --- Exportar CSV (Restrito a Admin conforme LGPD CAF-000041) ---
  if (btnExportCSV) {
    btnExportCSV.addEventListener('click', () => {
      const role = window.cafeteriaAdmin?.session?.user?.role;
      if (role !== 'admin') {
        if (window.cafeteriaAdmin?.toast) {
          window.cafeteriaAdmin.toast('Acesso Restrito (LGPD)', 'A exportação da base de clientes é permitida apenas para administradores.', 'error');
        } else {
          alert('Acesso restrito: permissão de administrador necessária.');
        }
        return;
      }

      const lista = getClientesFiltrados();
      if (lista.length === 0) {
        window.cafeteriaAdmin?.toast ? window.cafeteriaAdmin.toast('Aviso', 'Não há clientes para exportar com os filtros atuais.', 'warn') : null;
        return;
      }

      // csv-export.js é carregado pelo main.js do admin
      const esc = window.escapeCSV;

      const cabecalho = ['ID', 'Nome', 'Segmento_RFV', 'Produto_Favorito', 'Telefone', 'Email', 'Data_Nascimento', 'Autoriza_WhatsApp_LGPD', 'Ativo', 'Visitas', 'Pedidos_90d', 'Total_Gasto_RS', 'Ultima_Visita', 'Criado_Em'];
      const linhas = lista.map(c => {
        const res = pedidosResumoMap.get(c.id) || { visitas: 0, pedidos90d: 0, totalGasto: 0, ultimaVisita: null, produtoFavorito: '', segmento: 'Perdido' };
        return [
          esc(c.id),
          esc(c.nome || ''),
          esc(res.segmento || 'Perdido'),
          esc(res.produtoFavorito || ''),
          esc(c.telefone || ''),
          esc(c.email || ''),
          esc(c.data_nascimento || ''),
          esc(c.aceita_contato ? 'SIM' : 'NAO'),
          esc(c.ativo ? 'SIM' : 'NAO'),
          esc(res.visitas),
          esc(res.pedidos90d || 0),
          esc(res.totalGasto.toFixed(2).replace('.', ',')),
          esc(formatarDataHora(res.ultimaVisita)),
          esc(formatarDataHora(c.created_at))
        ].join(';');
      });

      const csvContent = [cabecalho.map(c => esc(c)).join(';'), ...linhas].join('\r\n');
      window.cafeteriaAdmin.downloadCSV(`clientes_crm_cafeteria_${new Date().toISOString().slice(0, 10)}.csv`, '\uFEFF' + csvContent);
      window.cafeteriaAdmin?.toast ? window.cafeteriaAdmin.toast('Sucesso', `${lista.length} clientes exportados para CSV!`, 'success') : null;
    });
  }

  // --- Filtros e Busca ---
  if (searchInput) {
    let timerBusca = null;
    searchInput.addEventListener('input', () => {
      clearTimeout(timerBusca);
      timerBusca = setTimeout(() => ctxCli.renderTabela?.(), 150);
    });
  }
  [filterSegmento, filterTag, filterProduto, filterPeriodo, filterContato, filterConta, filterStatus].forEach(el => {
    if (el) el.addEventListener('change', () => ctxCli.renderTabela?.());
  });

  // Expor globalmente para navegação do admin
  const ctxCli = {
    getClientesCache: () => clientesCache,
    getRfvMap: () => rfvMap,
    getPedidosResumoMap: () => pedidosResumoMap,
    getSaldosResumoMap: () => saldosResumoMap,
    getTagsCache: () => tagsCache,
    getTagVinculosMap: () => tagVinculosMap,
    getSelectedClienteIds: () => selectedClienteIds,
    getCrmConfig: () => crmConfig,
    getClientesFiltrados,
    loadData,
    popularSelectsTagsEProdutos,
    abrirOverlay,
    fecharOverlay,
    renderSegmentoBadge,
    renderTagChip,
    formatarTelefone,
    formatarMoeda,
    formatarDataHora,
    formatarData
  };
  if (typeof window !== "undefined") {
    window.cafeteriaAdmin = window.cafeteriaAdmin || {};
    window.cafeteriaAdmin._clientes = ctxCli;
    window.initAdminClientes = loadData;
  }
})();
