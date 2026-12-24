/**
 * js/admin/pedidos-admin.js
 * Lógica para listagem, gestão e métricas de pedidos na tela de Admin.
 */
import { escapeCSV } from '../utils/csv-export.js';
import { hojeSP, inicioDoDiaSP } from '../utils/datas-sp.js';
import { renderizarPaginacao } from '../utils/paginacao.js';
import { descreverOpcoes } from '../utils/opcoes-produto.js';
import { criarDetalhesPedidoAdmin } from './pedidos-detalhes.js';

(function() {
  if (!window.escapeHtml) {
    window.escapeHtml = function(unsafe) {
      if (!unsafe) return '';
      return unsafe.toString()
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    };
  }

  const pagePedidos = document.getElementById('page-pedidos');
  if (!pagePedidos) return;

  const tbody = document.getElementById('pedidos-table-body');
  const btnRefresh = document.getElementById('btn-refresh-pedidos');
  const filterStatus = document.getElementById('filter-pedido-status');
  const filterPeriodo = document.getElementById('filter-pedido-periodo');
  const filterPagamento = document.getElementById('filter-pedido-pagamento');
  const filterUsuario = document.getElementById('filter-pedido-usuario');
  const filterBusca = document.getElementById('filter-pedido-busca');

  async function loadUsuariosFilter() {
    if (!filterUsuario) return;
    try {
      const { data, error } = await window.cafeteriaSupabase
        .from('perfis')
        .select('id, nome, role')
        .order('nome', { ascending: true });
      if (!error && data) {
        const currentVal = filterUsuario.value;
        filterUsuario.innerHTML = '<option value="">Todos os atendentes / operadores</option>';
        data.forEach(u => {
          const opt = document.createElement('option');
          opt.value = u.id;
          opt.textContent = `${u.nome} (${u.role})`;
          filterUsuario.appendChild(opt);
        });
        filterUsuario.value = currentVal;
      }
    } catch (err) {
      console.error('Erro ao carregar filtro de usuários:', err);
    }
  }

  // KPIs
  const statFaturamento = document.getElementById('stat-pedidos-faturamento');
  const statTotal = document.getElementById('stat-pedidos-total');
  const statTicket = document.getElementById('stat-pedidos-ticket');
  const statAbertos = document.getElementById('stat-pedidos-abertos');

  // Modal
  const modalOverlay = document.getElementById('modal-pedido-overlay');
  const modalBody = document.getElementById('modal-pedido-body');

  let realtimeChannel = null;

  // CAF-000139: lista paginada no servidor; exportação em lotes
  const POR_PAGINA = 50;
  const LOTE_EXPORTACAO = 1000;
  const paginacao = document.getElementById('pedidos-paginacao');
  let paginaAtual = 0;
  let sequenciaCarga = 0;

  function openModal() {
    const ui = window.cafeteriaAdmin;
    if (ui?.openModal) ui.openModal(modalOverlay.id);
    else modalOverlay.classList.add('open');
  }
  function closeModal() {
    const ui = window.cafeteriaAdmin;
    if (ui?.closeModal) ui.closeModal(modalOverlay.id);
    else modalOverlay.classList.remove('open');
  }

  // Utils
  function formatStatus(status) {
    const map = {
      'pendente': '<span class="status status--inactive" style="background:#FFF8E1; color:#E65100; font-weight:bold;">Pendente</span>',
      'em_preparo': '<span class="status status--active" style="background:#E3F2FD; color:#1565C0; font-weight:bold;">Em Preparo</span>',
      'concluido': '<span class="status status--active" style="background:#E8F5E9; color:#2E7D32; font-weight:bold;">Concluído</span>',
      'entregue': '<span class="status status--active" style="background:#E0E0E0; color:#424242; font-weight:bold;">Entregue</span>',
      'cancelado': '<span class="status status--inactive" style="background:#FFEBEE; color:#C62828; font-weight:bold;">Cancelado</span>'
    };
    return map[status] || status;
  }

  function formatPagamento(forma, status) {
    const mapForma = {
      'pix': 'PIX',
      'dinheiro': 'Dinheiro',
      'cartao_credito': 'Crédito',
      'cartao_debito': 'Débito',
      'outros': 'Outros'
    };
    const nomeForma = mapForma[forma] || (forma ? forma.toUpperCase() : 'Não informado');
    const badgeStatus = status === 'pago' 
      ? '<span style="color:#2E7D32; font-size:11px; font-weight:bold;">(Pago ✅)</span>' 
      : '<span style="color:#E65100; font-size:11px; font-weight:bold;">(A pagar)</span>';

    return `${nomeForma} ${badgeStatus}`;
  }

  async function updateKPIs() {
    // Buscar todos os pedidos de hoje (dia de São Paulo) para calcular métricas
    const hojeStart = inicioDoDiaSP(hojeSP());

    const { data: pedidosHoje, error } = await window.cafeteriaDB.buscarEmLotes(() => window.cafeteriaSupabase
      .from('pedidos')
      .select('id, total, status, created_at', { count: 'exact' })
      .gte('created_at', hojeStart)
      .order('id', { ascending: true }));

    // Buscar pedidos abertos gerais
    const { count: abertosCount } = await window.cafeteriaSupabase
      .from('pedidos')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pendente', 'em_preparo']);

    if (!error && pedidosHoje) {
      const validos = pedidosHoje.filter(p => p.status !== 'cancelado');
      const faturamento = validos.reduce((acc, p) => acc + Number(p.total || 0), 0);
      const concluidosCount = validos.filter(p => p.status === 'concluido' || p.status === 'entregue').length;
      const ticketMedio = validos.length > 0 ? faturamento / validos.length : 0;

      if (statFaturamento) statFaturamento.textContent = `R$ ${faturamento.toFixed(2).replace('.', ',')}`;
      if (statTotal) statTotal.textContent = String(concluidosCount);
      if (statTicket) statTicket.textContent = `R$ ${ticketMedio.toFixed(2).replace('.', ',')}`;
      if (statAbertos) statAbertos.textContent = String(abertosCount || 0);
    }
  }

  const COLUNAS_PEDIDO = `
        *,
        pedido_itens (
          *,
          pedido_item_adicionais (*),
          pedido_item_opcoes (*),
          pedido_item_sabores (*)
        )
      `;

  function buildPedidosQuery({ colunas = COLUNAS_PEDIDO, opcoes = { count: 'exact' } } = {}) {
    let query = window.cafeteriaSupabase
      .from('pedidos')
      .select(colunas, opcoes)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    // Filtro Período (CAF-000080: Sempre ancorado em America/Sao_Paulo)
    const periodoVal = filterPeriodo ? filterPeriodo.value : 'hoje';
    const now = new Date();
    let inicio, fim;

    const datasHelper = window.datasSP || {
      hojeSP: () => new Date().toISOString().split('T')[0],
      inicioDoDiaSP: (d) => new Date(`${d || new Date().toISOString().split('T')[0]}T00:00:00-03:00`).toISOString(),
      fimDoDiaSP: (d) => new Date(`${d || new Date().toISOString().split('T')[0]}T23:59:59.999-03:00`).toISOString()
    };

    if (periodoVal === 'hoje') {
      const hojeYmd = datasHelper.hojeSP();
      inicio = datasHelper.inicioDoDiaSP(hojeYmd);
      fim = datasHelper.fimDoDiaSP(hojeYmd);
      query = query.gte('created_at', inicio);
    } else if (periodoVal === 'ontem') {
      const hojeDt = new Date(datasHelper.inicioDoDiaSP());
      hojeDt.setDate(hojeDt.getDate() - 1);
      const ontemYmd = datasHelper.hojeSP(hojeDt);
      inicio = datasHelper.inicioDoDiaSP(ontemYmd);
      fim = datasHelper.fimDoDiaSP(ontemYmd);
      query = query.gte('created_at', inicio).lte('created_at', fim);
    } else if (periodoVal === '7dias') {
      inicio = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
      fim = now.toISOString();
      query = query.gte('created_at', inicio);
    } else if (periodoVal === 'mes') {
      const partes = (window.datasSP && window.datasSP.getPartesDataSP)
        ? window.datasSP.getPartesDataSP()
        : { ano: now.getFullYear(), mes: String(now.getMonth() + 1).padStart(2, '0') };
      inicio = new Date(`${partes.ano}-${partes.mes}-01T00:00:00-03:00`).toISOString();
      fim = now.toISOString();
      query = query.gte('created_at', inicio);
    } else {
      inicio = new Date(2000, 0, 1).toISOString();
      fim = now.toISOString();
    }

    // Filtro Status
    const statusVal = filterStatus ? filterStatus.value : '';
    if (statusVal) {
      query = query.eq('status', statusVal);
    }

    // Filtro Pagamento
    const pagamentoVal = filterPagamento ? filterPagamento.value : '';
    if (pagamentoVal) {
      query = query.eq('forma_pagamento', pagamentoVal);
    }

    // Filtro Usuário / Atendente
    const usuarioVal = filterUsuario ? filterUsuario.value : '';
    if (usuarioVal) {
      if (statusVal === 'cancelado') {
        query = query.or(`cancelado_por.eq.${usuarioVal},criado_por.eq.${usuarioVal}`);
      } else {
        query = query.or(`criado_por.eq.${usuarioVal},cancelado_por.eq.${usuarioVal},concluido_por.eq.${usuarioVal},entregue_por.eq.${usuarioVal}`);
      }
    }

    // Busca no servidor (a lista é paginada). Caracteres que a sintaxe do
    // .or() reserva viram "_", o curinga de um caractere do ILIKE.
    const termoBusca = (filterBusca ? filterBusca.value : '').trim().toLowerCase();
    if (termoBusca) {
      const termo = termoBusca.replace(/[",()\\%*:]/g, '_');
      const condicoes = [`cliente_nome.ilike.%${termo}%`, `mesa_codigo.ilike.%${termo}%`];
      const numero = termoBusca.replace(/^#/, '');
      if (/^\d{1,9}$/.test(numero)) condicoes.push(`numero_pedido.eq.${numero}`);
      query = query.or(condicoes.join(','));
    }

    return { query, inicio, fim };
  }

  // inicio e fim chegam como texto ISO; o nome do arquivo usa o dia de São Paulo
  function formatDateFile(d) {
    return hojeSP(new Date(d));
  }

  function mostrarPaginacao(total) {
    renderizarPaginacao(paginacao, {
      pagina: paginaAtual,
      porPagina: POR_PAGINA,
      total,
      rotulo: 'pedidos',
      aoMudar: (destino) => {
        paginaAtual = destino;
        loadPedidos();
      }
    });
  }

  async function loadPedidos() {
    const sequencia = ++sequenciaCarga;
    tbody.innerHTML = '<tr><td colspan="10" class="text-center">Carregando pedidos...</td></tr>';
    
    updateKPIs();

    const de = paginaAtual * POR_PAGINA;
    const { data, error, count } = await buildPedidosQuery().query.range(de, de + POR_PAGINA - 1);

    // Resposta de um filtro ou página que o usuário já abandonou
    if (sequencia !== sequenciaCarga) return;

    if (error) {
      // Página além do fim (pedidos saíram do filtro): volta ao começo
      if (error.code === 'PGRST103' && paginaAtual > 0) {
        paginaAtual = 0;
        return loadPedidos();
      }
      tbody.innerHTML = `<tr><td colspan="10" class="text-center" style="color:red;">Erro: ${window.escapeHtml(error.message)}</td></tr>`;
      mostrarPaginacao(0);
      return;
    }

    const pedidosLista = data || [];
    const total = typeof count === 'number' ? count : de + pedidosLista.length;
    if (pedidosLista.length === 0 && paginaAtual > 0) {
      paginaAtual = Math.max(0, Math.ceil(total / POR_PAGINA) - 1);
      return loadPedidos();
    }
    mostrarPaginacao(total);

    if (pedidosLista.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" class="text-center" style="color:var(--admin-text-sub); padding:24px;">Nenhum pedido encontrado para os filtros selecionados.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    pedidosLista.forEach(pedido => {
      const dataCriacao = new Date(pedido.created_at).toLocaleString('pt-BR');
      const total = Number(pedido.total).toFixed(2).replace('.', ',');
      const qtdItens = pedido.pedido_itens ? pedido.pedido_itens.reduce((acc, item) => acc + item.quantidade, 0) : 0;
      
      let statusExtra = '';
      if (pedido.status === 'cancelado') {
        const cancelador = pedido.cancelado_por_nome ? ` por ${window.escapeHtml(pedido.cancelado_por_nome)}` : '';
        const motivo = pedido.motivo_cancelamento ? `<div style="font-size:11px; color:var(--danger); margin-top:3px; max-width:180px; line-height:1.2;">↳ Motivo: ${window.escapeHtml(pedido.motivo_cancelamento)}</div>` : '';
        statusExtra = `<div style="font-size:10px; color:var(--admin-text-sub); margin-top:2px;">${cancelador}</div>${motivo}`;
      }

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>#${pedido.numero_pedido || pedido.id}</strong></td>
        <td><span style="font-weight:bold; font-size:14px;">${window.escapeHtml(pedido.mesa_codigo)}</span></td>
        <td>${pedido.cliente_nome ? window.escapeHtml(pedido.cliente_nome) : '<span style="color:var(--admin-text-sub);">—</span>'}</td>
        <td>${qtdItens} un</td>
        <td><strong style="color:var(--admin-primary, #C07F43);">R$ ${total}</strong></td>
        <td>${formatPagamento(pedido.forma_pagamento, pedido.status_pagamento)}</td>
        <td>${formatStatus(pedido.status)}${statusExtra}</td>
        <td>${pedido.criado_por_nome ? window.escapeHtml(pedido.criado_por_nome) : '—'}</td>
        <td style="font-size:12px; color:var(--admin-text-dim);">${dataCriacao}</td>
        <td class="table-actions">
          <button aria-label="Ver detalhes do pedido ${pedido.numero_pedido || pedido.id}" class="btn btn--outline-dark btn-small btn-detalhes" title="Ver Detalhes">👁️</button>
        </td>
      `;
      
      tr.querySelector('.btn-detalhes').addEventListener('click', () => showDetalhes(pedido));
      tbody.appendChild(tr);
    });
  }

  const { showDetalhes } = criarDetalhesPedidoAdmin({
    modalBody, formatStatus, formatPagamento, openModal, closeModal, loadPedidos
  });

  let fetchTimeout = null;
  function debouncedLoadPedidos() {
    if (fetchTimeout) clearTimeout(fetchTimeout);
    fetchTimeout = setTimeout(() => {
      if (pagePedidos.classList.contains('active')) {
        loadPedidos();
      }
    }, 300);
  }

  function updateConnectionStatus(isConnected) {
    const indicator = document.querySelector('.status-indicator');
    if (!indicator) return;
    const dot = indicator.querySelector('.pulse-dot');
    const text = indicator.querySelector('.status-text');
    
    if (isConnected) {
      if(dot) dot.style.backgroundColor = '#4CAF50';
      if(text) { text.textContent = 'Conectado'; text.style.color = '#666'; }
    } else {
      if(dot) dot.style.backgroundColor = '#e74c3c';
      if(text) { text.textContent = 'Reconectando...'; text.style.color = '#e74c3c'; }
    }
  }

  function setupRealtime() {
    if (realtimeChannel) return;
    realtimeChannel = window.cafeteriaSupabase.channel('admin-pedidos-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' }, () => {
        debouncedLoadPedidos();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedido_itens' }, () => {
        debouncedLoadPedidos();
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          updateConnectionStatus(true);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          updateConnectionStatus(false);
        }
      });
  }

  // Lidar com conexão caindo ou voltando
  window.addEventListener('online', () => {
    updateConnectionStatus(true);
    debouncedLoadPedidos();
  });
  window.addEventListener('offline', () => {
    updateConnectionStatus(false);
  });

  // Lidar com repouso/troca de aba
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      debouncedLoadPedidos();
    }
  });

  // Eventos
  function refiltrar() {
    paginaAtual = 0;
    loadPedidos();
  }
  let buscaTimeout = null;

  if (btnRefresh) btnRefresh.addEventListener('click', loadPedidos);
  if (filterStatus) filterStatus.addEventListener('change', refiltrar);
  if (filterPeriodo) filterPeriodo.addEventListener('change', refiltrar);
  if (filterPagamento) filterPagamento.addEventListener('change', refiltrar);
  if (filterUsuario) filterUsuario.addEventListener('change', refiltrar);
  if (filterBusca) filterBusca.addEventListener('input', () => {
    clearTimeout(buscaTimeout);
    buscaTimeout = setTimeout(refiltrar, 300);
  });

  // Expor init
  window.initAdminPedidos = () => {
    loadUsuariosFilter();
    loadPedidos();
    setupRealtime();
  };

  // Funções de Exportação (CSV)
  const btnExportPedidos = document.getElementById('btn-export-pedidos');
  const btnExportItens = document.getElementById('btn-export-itens');

  /** Avisa o total, busca em lotes e mostra o progresso no botão. */
  async function buscarPedidosParaExportar(botao) {
    const admin = window.cafeteriaAdmin;
    const falhar = () => {
      admin.toast('Erro', 'Não foi possível buscar dados para exportação', 'error');
      return null;
    };
    // Pedidos criados durante a exportação não deslocam os lotes
    const ate = new Date().toISOString();
    const rotulo = botao.innerHTML;
    const numero = (v) => v.toLocaleString('pt-BR');
    botao.disabled = true;
    try {
      const contagem = buildPedidosQuery({ colunas: 'id', opcoes: { count: 'exact', head: true } });
      const { error: erroContagem, count } = await contagem.query.lte('created_at', ate);
      if (erroContagem) return falhar();
      const temTotal = typeof count === 'number';
      if (temTotal) admin.toast('Exportação', `Exportando ${numero(count)} pedido(s)...`, 'info');

      const { inicio, fim } = contagem;
      const { data, error } = await window.cafeteriaDB.buscarEmLotes(
        () => buildPedidosQuery().query.lte('created_at', ate),
        {
          lote: LOTE_EXPORTACAO,
          aoProgredir: (feitos, total) => {
            botao.textContent = `Exportando ${numero(feitos)} de ${numero(total ?? feitos)}...`;
          }
        }
      );
      if (error || !data) return falhar();
      return { data, inicio, fim };
    } catch (err) {
      console.error('Erro na exportação:', err);
      return falhar();
    } finally {
      botao.disabled = false;
      botao.innerHTML = rotulo;
    }
  }

  if (btnExportPedidos) {
    btnExportPedidos.addEventListener('click', async () => {
      const admin = window.cafeteriaAdmin;
      const resultado = await buscarPedidosParaExportar(btnExportPedidos);
      if (!resultado) return;
      const { data, inicio, fim } = resultado;
      
      const linhas = [];
      // Cabeçalho: nº, data/hora, mesa, status, pagamento, total
      linhas.push(['Nº', 'Data/Hora', 'Mesa', 'Status', 'Pagamento', 'Total'].join(';'));
      
      data.forEach(p => {
        const d = (window.datasSP && window.datasSP.formatarDataHoraSP)
          ? window.datasSP.formatarDataHoraSP(p.created_at)
          : new Date(p.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        const num = p.numero_pedido || p.id;
        const total = Number(p.total).toFixed(2).replace('.', ',');
        linhas.push([
          escapeCSV(num),
          escapeCSV(d),
          escapeCSV(p.mesa_codigo),
          escapeCSV(p.status),
          escapeCSV(p.forma_pagamento),
          escapeCSV(total)
        ].join(';'));
      });

      const fileName = `pedidos_${formatDateFile(inicio)}_a_${formatDateFile(fim)}.csv`;
      admin.downloadCSV(fileName, linhas.join('\n'));
      admin.toast?.('Sucesso', 'Arquivo CSV exportado.', 'success');
    });
  }

  if (btnExportItens) {
    btnExportItens.addEventListener('click', async () => {
      const admin = window.cafeteriaAdmin;
      const resultado = await buscarPedidosParaExportar(btnExportItens);
      if (!resultado) return;
      const { data, inicio, fim } = resultado;
      
      const linhas = [];
      // Cabeçalho: nº do pedido, produto, quantidade, preço, adicionais, desconto, cortesia, cancelado
      linhas.push(['Nº Pedido', 'Produto', 'Quantidade', 'Preço Unit.', 'Adicionais', 'Desconto', 'Cortesia', 'Cancelado', 'Observação'].join(';'));
      
      data.forEach(p => {
        const num = p.numero_pedido || p.id;
        if (p.pedido_itens) {
          p.pedido_itens.forEach(item => {
            const preco = Number(item.preco_unitario).toFixed(2).replace('.', ',');
            const desc = Number(item.desconto || 0).toFixed(2).replace('.', ',');
            const adds = (item.pedido_item_adicionais || []).map(a => `${a.nome} (+R$ ${Number(a.preco).toFixed(2).replace('.',',')})`).join(' | ');
            const sabs = (item.pedido_item_sabores || []).map(s => s.nome).join(' | ');
            const opcs = descreverOpcoes(item.pedido_item_opcoes);
            const prodStr = item.nome_produto + (opcs ? ` (${opcs})` : '') + (sabs ? ` [${sabs}]` : '');

            linhas.push([
              escapeCSV(num),
              escapeCSV(prodStr),
              escapeCSV(item.quantidade),
              escapeCSV(preco),
              escapeCSV(adds),
              escapeCSV(desc),
              escapeCSV(item.cortesia_de_item_id ? 'Sim' : 'Não'),
              escapeCSV(item.cancelado ? 'Sim' : 'Não'),
              escapeCSV(item.observacoes || '')
            ].join(';'));
          });
        }
      });

      const fileName = `itens_pedidos_${formatDateFile(inicio)}_a_${formatDateFile(fim)}.csv`;
      admin.downloadCSV(fileName, linhas.join('\n'));
      admin.toast?.('Sucesso', 'Arquivo CSV exportado.', 'success');
    });
  }

})();

