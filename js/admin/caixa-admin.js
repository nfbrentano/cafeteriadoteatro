/**
 * js/admin/caixa-admin.js
 * Lógica para a aba Caixa do Dia no painel de administração (CAF-000015 + CAF-000044).
 * Suporta conferência cega, contagem por cédulas/moedas, cálculo estrito no banco e histórico auditável.
 */

import { calcularDiferencaCaixaCego } from '../utils/caixa-calculos.js';
import { registrarHistoricoCaixa } from './caixa-historico.js';

export const CEDULAS_MOEDAS = [
  { valor: 200, label: 'R$ 200' },
  { valor: 100, label: 'R$ 100' },
  { valor: 50, label: 'R$ 50' },
  { valor: 20, label: 'R$ 20' },
  { valor: 10, label: 'R$ 10' },
  { valor: 5, label: 'R$ 5' },
  { valor: 2, label: 'R$ 2' },
  { valor: 1, label: 'R$ 1,00' },
  { valor: 0.5, label: 'R$ 0,50' },
  { valor: 0.25, label: 'R$ 0,25' },
  { valor: 0.1, label: 'R$ 0,10' },
  { valor: 0.05, label: 'R$ 0,05' }
];

export function normalizarTotaisResponse(data, caixaFallback) {
  const fundo = Number(data?.fundo_troco ?? caixaFallback?.fundo_troco ?? 0);
  const suprimentos = Number(
    data?.suprimentos ?? caixaFallback?.total_suprimentos ?? caixaFallback?.total_entradas ?? 0
  );
  const sangrias = Number(
    data?.sangrias ?? caixaFallback?.total_sangrias ?? caixaFallback?.total_saidas ?? 0
  );
  const modoCego = Boolean(data?.modo_cego);
  const conferenciaCega =
    data?.conferencia_cega !== undefined
      ? Boolean(data.conferencia_cega)
      : Boolean(caixaFallback?.conferencia_cega ?? true);
  const limiteObs = Number(
    data?.limite_diferenca_obs ?? caixaFallback?.limite_diferenca_obs ?? 5.0
  );

  const mapaVendas = {
    dinheiro: 0,
    pix: 0,
    cartao_credito: 0,
    cartao_debito: 0,
    outros: 0,
    conta_cliente: 0
  };
  const mapaTaxas = {
    dinheiro: 0,
    pix: 0,
    cartao_credito: 0,
    cartao_debito: 0,
    outros: 0,
    conta_cliente: 0
  };
  const mapaLiquido = {
    dinheiro: 0,
    pix: 0,
    cartao_credito: 0,
    cartao_debito: 0,
    outros: 0,
    conta_cliente: 0
  };
  const mapaGorjetas = {
    dinheiro: 0,
    pix: 0,
    cartao_credito: 0,
    cartao_debito: 0,
    outros: 0,
    conta_cliente: 0
  };
  const mapaGorjetasTaxa = {
    dinheiro: 0,
    pix: 0,
    cartao_credito: 0,
    cartao_debito: 0,
    outros: 0,
    conta_cliente: 0
  };

  if (Array.isArray(data)) {
    data.forEach((row) => {
      const raw = row.forma || row.metodo || 'outros';
      const key =
        raw === 'credito' ? 'cartao_credito' : raw === 'debito' ? 'cartao_debito' : raw;
      if (mapaVendas[key] !== undefined) {
        const bruto = Number(row.total_vendas ?? row.total ?? 0);
        const taxa = Number(row.total_taxas ?? row.total_taxa ?? 0);
        const liq = row.total_liquido !== undefined ? Number(row.total_liquido) : bruto - taxa;
        mapaVendas[key] += bruto;
        mapaTaxas[key] += taxa;
        mapaLiquido[key] += liq;
      }
    });
  } else if (data && typeof data === 'object') {
    if (Array.isArray(data.itens)) {
      data.itens.forEach((row) => {
        const raw = row.forma || row.metodo || 'outros';
        const key =
          raw === 'credito' ? 'cartao_credito' : raw === 'debito' ? 'cartao_debito' : raw;
        if (mapaVendas[key] !== undefined) {
          const bruto = Number(row.total_vendas ?? row.total ?? 0);
          const taxa = Number(row.total_taxas ?? row.total_taxa ?? 0);
          const liq = row.total_liquido !== undefined ? Number(row.total_liquido) : bruto - taxa;
          mapaVendas[key] = bruto;
          mapaTaxas[key] = taxa;
          mapaLiquido[key] = liq;
          mapaGorjetas[key] = Number(row.total_gorjetas ?? 0);
          mapaGorjetasTaxa[key] = Number(row.total_gorjetas_taxa_cartao ?? 0);
        }
      });
    } else if (data.pagamentos && typeof data.pagamentos === 'object') {
      Object.entries(data.pagamentos).forEach(([raw, val]) => {
        const key =
          raw === 'credito' ? 'cartao_credito' : raw === 'debito' ? 'cartao_debito' : raw;
        if (mapaVendas[key] !== undefined) {
          const bruto = Number(val || 0);
          mapaVendas[key] += bruto;
          mapaLiquido[key] += bruto;
        }
      });
    }
    if (data.gorjetas && typeof data.gorjetas === 'object') {
      Object.entries(data.gorjetas).forEach(([raw, val]) => {
        const key =
          raw === 'credito' ? 'cartao_credito' : raw === 'debito' ? 'cartao_debito' : raw;
        if (mapaGorjetas[key] !== undefined && Number(val || 0) > 0 && mapaGorjetas[key] === 0) {
          mapaGorjetas[key] = Number(val || 0);
        }
      });
    }
  }

  const totalGorjetas =
    data?.total_gorjetas !== undefined && data?.total_gorjetas !== null
      ? Number(data.total_gorjetas)
      : Object.values(mapaGorjetas).reduce((acc, v) => acc + Number(v || 0), 0);
  const gorjetasDinheiro =
    data?.gorjetas_dinheiro !== undefined && data?.gorjetas_dinheiro !== null
      ? Number(data.gorjetas_dinheiro)
      : mapaGorjetas.dinheiro;

  const dinheiroEsperado =
    data?.dinheiro_esperado !== undefined && data?.dinheiro_esperado !== null
      ? Number(data.dinheiro_esperado)
      : calcularDiferencaCaixaCego(
          fundo,
          mapaVendas.dinheiro + gorjetasDinheiro,
          suprimentos,
          sangrias,
          0
        ).saldoEsperado;

  return {
    modoCego,
    conferenciaCega,
    limiteObs,
    fundo,
    suprimentos,
    sangrias,
    dinheiroEsperado,
    totalGorjetas,
    totalVendaVales: Number(data?.total_venda_vales || 0),
    gorjetasDinheiro,
    mapaVendas,
    mapaTaxas,
    mapaLiquido,
    mapaGorjetas,
    mapaGorjetasTaxa
  };
}

window.initAdminCaixa = async function () {
  // A tela é reinicializada a cada navegação e carga de dados; os listeners são
  // registrados uma vez só, senão um clique abre ou fecha o caixa mais de uma vez
  const raizCaixa = document.getElementById('caixa-estado-fechado');
  if (raizCaixa?.recarregarCaixa) return raizCaixa.recarregarCaixa();

  const admin = window.cafeteriaAdmin;
  const supabase = window.cafeteriaSupabase;
  let currentCaixa = null;
  let ultimoResultadoFechamento = null;

  const FORMAS_OFICIAIS = [
    { codigo: 'dinheiro', label: 'Dinheiro (Gaveta)' },
    { codigo: 'pix', label: 'PIX' },
    { codigo: 'cartao_credito', label: 'Cartão de Crédito' },
    { codigo: 'cartao_debito', label: 'Cartão de Débito' },
    { codigo: 'outros', label: 'Outros' }
  ];

  const LABELS_FORMA = {
    dinheiro: 'Dinheiro',
    pix: 'PIX',
    cartao_credito: 'Cartão de Crédito',
    credito: 'Cartão de Crédito',
    cartao_debito: 'Cartão de Débito',
    debito: 'Cartão de Débito',
    outros: 'Outros',
    conta_cliente: 'Conta do Cliente (Fiado / A Receber)'
  };

  const fmt = (val) =>
    Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  const fmtDateTime = (iso) => {
    if (!iso) return '--';
    const d = new Date(iso);
    return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit'
    })}`;
  };

  // DOM Elements
  const divFechado = document.getElementById('caixa-estado-fechado');
  const divAberto = document.getElementById('caixa-estado-aberto');
  const btnAbrirCaixa = document.getElementById('btn-abrir-caixa');
  const sectionHistorico = document.getElementById('caixa-historico-section');
  const tbodyHistorico = document.getElementById('caixa-historico-tbody');
  if (tbodyHistorico) {
    // CAF-000117: Delegação de eventos para botões de histórico de caixa
    tbodyHistorico.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      if (action === 'admin-imprimir-caixa-historico' && typeof window.imprimirCaixaHistorico === 'function') {
        const idx = Number(btn.getAttribute('data-idx'));
        window.imprimirCaixaHistorico(idx);
      } else if (action === 'admin-reabrir-caixa' && typeof window.reabrirCaixaAdmin === 'function') {
        const id = btn.getAttribute('data-id');
        window.reabrirCaixaAdmin(id);
      }
    });
  }

  const statData = document.getElementById('stat-caixa-data');
  const statFundo = document.getElementById('stat-caixa-fundo');
  const statEntradas = document.getElementById('stat-caixa-entradas');
  const statSaidas = document.getElementById('stat-caixa-saidas');
  const tbodyResumo = document.getElementById('caixa-resumo-table-body');
  const badgeModoCaixa = document.getElementById('badge-modo-caixa');

  const btnSuprimento = document.getElementById('btn-suprimento');
  const btnSangria = document.getElementById('btn-sangria');

  const { initCedulasGrid, exibirResultadoFechamento, loadHistoricoCaixas } =
    registrarHistoricoCaixa({
      admin,
      supabase,
      CEDULAS_MOEDAS,
      FORMAS_OFICIAIS,
      LABELS_FORMA,
      fmt,
      fmtDateTime,
      normalizarTotaisResponse,
      calcularDiferencaCaixaCego,
      getCurrentCaixa: () => currentCaixa,
      getUltimoResultado: () => ultimoResultadoFechamento,
      loadCaixaState
    });

  // Inicializar grade de cédulas
  initCedulasGrid();

  // Carregar estado inicial
  if (raizCaixa) raizCaixa.recarregarCaixa = loadCaixaState;
  await loadCaixaState();

  async function loadCaixaState() {
    try {
      const { data, error } = await supabase.rpc('get_caixa_atual');
      if (error) throw error;

      const btnFecharCaixaHeader = document.getElementById('btn-fechar-caixa');
      if (!data || data.length === 0) {
        currentCaixa = null;
        divFechado.style.display = 'block';
        divAberto.style.display = 'none';
        if (btnFecharCaixaHeader) btnFecharCaixaHeader.style.display = 'none';
      } else {
        currentCaixa = data[0];
        divFechado.style.display = 'none';
        divAberto.style.display = 'block';
        if (btnFecharCaixaHeader) btnFecharCaixaHeader.style.display = 'inline-flex';
        await renderCaixaAberto();
      }
    } catch (err) {
      console.error('Erro ao carregar caixa:', err);
      admin.toast('Erro', 'Não foi possível carregar o status do caixa.', 'error');
    }
  }

  async function renderCaixaAberto() {
    if (!currentCaixa) return;

    const dateObj = new Date(currentCaixa.aberto_em);
    const operadorTxt = currentCaixa.aberto_por_nome ? ` · ${currentCaixa.aberto_por_nome}` : '';
    statData.textContent = `Desde ${dateObj.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit'
    })}${operadorTxt}`;

    const suprimentosVal = Number(
      currentCaixa.total_suprimentos ?? currentCaixa.total_entradas ?? 0
    );
    const sangriasVal = Number(currentCaixa.total_sangrias ?? currentCaixa.total_saidas ?? 0);

    statFundo.textContent = fmt(currentCaixa.fundo_troco);
    statEntradas.textContent = fmt(suprimentosVal);
    statSaidas.textContent = fmt(sangriasVal);

    if (badgeModoCaixa) {
      badgeModoCaixa.style.display =
        currentCaixa.conferencia_cega !== false ? 'inline-flex' : 'none';
    }

    try {
      const { data, error } = await supabase.rpc('get_totais_caixa', {
        p_caixa_id: currentCaixa.id
      });
      if (error) throw error;

      const parsed = normalizarTotaisResponse(data, currentCaixa);
      tbodyResumo.innerHTML = '';

      if (parsed.modoCego) {
        tbodyResumo.innerHTML = `
          <tr>
            <td colspan="4" style="text-align:center; padding:18px; color:var(--text-sec);">
              🔒 <strong>Conferência Cega ativa para operadores.</strong><br>
              Os valores esperados por forma de pagamento ficam ocultos até a confirmação do fechamento de caixa.
            </td>
          </tr>
        `;
        return;
      }

      FORMAS_OFICIAIS.forEach((f) => {
        const valor = parsed.mapaVendas[f.codigo] || 0;
        const taxa = parsed.mapaTaxas[f.codigo] || 0;
        const liquido = parsed.mapaLiquido[f.codigo] !== undefined ? parsed.mapaLiquido[f.codigo] : valor - taxa;
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td>${LABELS_FORMA[f.codigo]} (Vendas)</td>
          <td>${fmt(valor)}</td>
          <td style="color:${taxa > 0 ? '#dc2626' : 'var(--text-sec)'};">${taxa > 0 ? `- ${fmt(taxa)}` : fmt(0)}</td>
          <td style="font-weight:600; color:#15803d;">${fmt(liquido)}</td>
        `;
        tbodyResumo.appendChild(tr);

        // CAF-000144 (RF02 / CA03): linha separada para gorjetas da equipe
        const gorjeta = parsed.mapaGorjetas?.[f.codigo] || 0;
        const gorjetaTaxa = parsed.mapaGorjetasTaxa?.[f.codigo] || 0;
        if (gorjeta > 0) {
          const trGorj = document.createElement('tr');
          trGorj.dataset.tipoLinha = 'gorjeta';
          trGorj.style.backgroundColor = 'rgba(217, 119, 6, 0.06)';
          trGorj.innerHTML = `
            <td>${LABELS_FORMA[f.codigo]} (Gorjetas — equipe)</td>
            <td>${fmt(gorjeta)}</td>
            <td style="color:${gorjetaTaxa > 0 ? '#dc2626' : 'var(--text-sec)'};">${gorjetaTaxa > 0 ? `- ${fmt(gorjetaTaxa)}` : fmt(0)}</td>
            <td style="font-weight:600; color:#b45309;">${fmt(Math.max(0, gorjeta - gorjetaTaxa))}</td>
          `;
          tbodyResumo.appendChild(trGorj);
        }
      });

      if (parsed.mapaVendas.conta_cliente > 0) {
        const trConta = document.createElement('tr');
        trConta.style.color = '#b45309';
        trConta.innerHTML = `
          <td>${LABELS_FORMA.conta_cliente}</td>
          <td>${fmt(parsed.mapaVendas.conta_cliente)}</td>
          <td>—</td>
          <td>${fmt(parsed.mapaVendas.conta_cliente)}</td>
        `;
        tbodyResumo.appendChild(trConta);
      }

      // CAF-000148 (CA02): venda de vale já está nas formas acima; aqui aparece separada
      if (parsed.totalVendaVales) {
        const trVale = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 4;
        td.textContent = `🎁 Venda de vale (incluída acima, fora da receita): ${fmt(parsed.totalVendaVales)}`;
        trVale.appendChild(td);
        tbodyResumo.appendChild(trVale);
      }

      const trTotal = document.createElement('tr');
      trTotal.style.fontWeight = 'bold';
      trTotal.style.backgroundColor = 'var(--bg-card)';
      const rotuloTotal =
        parsed.gorjetasDinheiro > 0
          ? 'Dinheiro Total Esperado na Gaveta (Fundo + Suprimentos − Sangrias + Vendas + Gorjetas em Dinheiro)'
          : 'Dinheiro Total Esperado na Gaveta (Fundo + Suprimentos − Sangrias + Vendas em Dinheiro)';
      trTotal.innerHTML = `
        <td colspan="3">${rotuloTotal}</td>
        <td>${fmt(parsed.dinheiroEsperado)}</td>
      `;
      tbodyResumo.appendChild(trTotal);
    } catch (err) {
      console.error('Erro ao carregar totais do caixa:', err);
      tbodyResumo.innerHTML =
        '<tr><td colspan="4" class="text-center text-danger">Erro ao carregar totais do caixa</td></tr>';
    }
  }

  // ABRIR CAIXA
  btnAbrirCaixa?.addEventListener('click', async () => {
    const fundoInput = document.getElementById('caixa-fundo-troco').value;
    const fundo = parseFloat(fundoInput) || 0;

    btnAbrirCaixa.disabled = true;
    try {
      const userRes = await supabase.auth.getUser();
      const userId = userRes.data.user.id;

      const { error } = await supabase.from('caixas').insert([
        {
          aberto_por: userId,
          fundo_troco: fundo
        }
      ]);

      if (error) throw error;

      admin.toast('Sucesso', 'Caixa aberto com sucesso!');
      await loadCaixaState();
    } catch (err) {
      console.error('Erro ao abrir caixa:', err);
      admin.toast('Erro', err.message || 'Erro ao abrir caixa', 'error');
    } finally {
      btnAbrirCaixa.disabled = false;
    }
  });

  // SANGRIA / SUPRIMENTO
  function abrirModalMovimento(tipo) {
    document.getElementById('movimento-tipo').value = tipo;
    document.getElementById('modal-movimento-caixa-title').textContent =
      tipo === 'suprimento' ? 'Novo Suprimento (Entrada)' : 'Nova Sangria (Retirada)';
    document.getElementById('form-movimento-caixa').reset();
    document.getElementById('movimento-tipo').value = tipo;
    admin.openModal('modal-movimento-caixa-overlay');
  }

  btnSuprimento?.addEventListener('click', () => abrirModalMovimento('suprimento'));
  btnSangria?.addEventListener('click', () => abrirModalMovimento('sangria'));

  document.getElementById('form-movimento-caixa')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentCaixa) return;

    const rawTipo = document.getElementById('movimento-tipo').value;
    const tipo =
      rawTipo === 'entrada' ? 'suprimento' : rawTipo === 'saida' ? 'sangria' : rawTipo;
    const valor = parseFloat(document.getElementById('movimento-valor').value);
    const motivo = document.getElementById('movimento-motivo').value.trim();

    if (!valor || valor <= 0) {
      admin.toast('Aviso', 'Informe um valor válido maior que zero.', 'warn');
      return;
    }

    const btnSalvar = document.getElementById('btn-salvar-movimento');
    if (btnSalvar.disabled) return;
    btnSalvar.disabled = true;
    btnSalvar.textContent = 'Salvando...';

    try {
      const userRes = await supabase.auth.getUser();
      const userId = userRes.data.user.id;

      const { error } = await supabase.from('caixa_movimentos').insert([
        {
          caixa_id: currentCaixa.id,
          tipo: tipo,
          valor: valor,
          motivo: motivo,
          criado_por: userId
        }
      ]);

      if (error) throw error;

      admin.toast('Sucesso', 'Movimento registrado com sucesso!');
      admin.closeModal('modal-movimento-caixa-overlay');
      await loadCaixaState();
    } catch (err) {
      console.error('Erro ao registrar movimento:', err);
      admin.toast('Erro', err.message || 'Erro ao registrar movimento', 'error');
    } finally {
      btnSalvar.disabled = false;
      btnSalvar.textContent = 'Salvar';
    }
  });

  document.getElementById('btn-salvar-movimento')?.addEventListener('click', () => {
    document.getElementById('form-movimento-caixa')?.requestSubmit();
  });

  // Confirmar Fechamento de Caixa (envia apenas valores contados para cálculo no banco)
  document.getElementById('btn-confirmar-fechar-caixa')?.addEventListener('click', async () => {
    if (!currentCaixa) return;

    const inputs = document.querySelectorAll('.form-contado');
    const obsInput = document.getElementById('fechar-caixa-observacoes');
    const observacoes = obsInput.value.trim();

    const contagem = Array.from(inputs).map((inp) => ({
      forma: inp.getAttribute('data-forma'),
      valor_informado: parseFloat(inp.value) || 0
    }));

    const btnConfirmar = document.getElementById('btn-confirmar-fechar-caixa');
    btnConfirmar.disabled = true;
    const originalText = btnConfirmar.textContent;
    btnConfirmar.textContent = 'Processando...';

    try {
      const { data, error } = await supabase.rpc('fechar_caixa', {
        p_caixa_id: currentCaixa.id,
        p_contagem: contagem,
        p_observacoes: observacoes || null
      });

      if (error) throw error;

      ultimoResultadoFechamento = data;
      exibirResultadoFechamento(data);
      admin.toast('Sucesso', 'Caixa fechado e conferido com sucesso!');
      await loadCaixaState();
      if (sectionHistorico && sectionHistorico.style.display !== 'none') {
        await loadHistoricoCaixas();
      }
    } catch (err) {
      console.error('Erro ao fechar caixa:', err);
      if (err.message && err.message.toLowerCase().includes('observa')) {
        obsInput.style.borderColor = 'var(--danger)';
        obsInput.focus();
      }
      admin.toast('Atenção', err.message || 'Erro ao fechar o caixa.', 'error');
    } finally {
      btnConfirmar.disabled = false;
      btnConfirmar.textContent = originalText;
    }
  });
};

window.initAdminCaixa.CEDULAS_MOEDAS = CEDULAS_MOEDAS;
window.initAdminCaixa.normalizarTotaisResponse = normalizarTotaisResponse;

if (typeof globalThis !== 'undefined') {
  globalThis.initAdminCaixa = window.initAdminCaixa;
}
