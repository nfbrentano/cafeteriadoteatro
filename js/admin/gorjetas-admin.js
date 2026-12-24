/**
 * js/admin/gorjetas-admin.js
 * CAF-000144 — Painel administrativo de Gorjetas, Rateio (Lei 13.419/2017) e Folha.
 */

import {
  formatarCentavosBRL,
  obterLimiteRetencao,
  validarRetencaoGorjeta,
  gerarCsvFolhaGorjetas
} from '../utils/rateio-gorjetas.js';

const escapeHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

const brl = (cents) => `R$ ${formatarCentavosBRL(cents)}`;

const LABELS_ORIGEM = {
  fechamento_mesa: 'Mesa',
  fechamento_parcial: 'Mesa (parcial)',
  pedido_balcao: 'Balcão',
  pedido_totem: 'Totem',
  pedido_online: 'Online'
};

const LABELS_TIPO = {
  taxa_servico: 'Taxa de serviço',
  espontanea: 'Espontânea'
};

const LABELS_FORMA = {
  dinheiro: 'Dinheiro',
  pix: 'PIX',
  cartao_credito: 'Crédito',
  cartao_debito: 'Débito',
  outros: 'Outros',
  conta_cliente: 'Conta cliente'
};

const LABELS_CRITERIO = {
  partes_iguais: 'Partes iguais',
  pontos: 'Pontos',
  horas: 'Horas'
};

function baixarCsv(conteudo, nomeArquivo) {
  const blob = new Blob([conteudo], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function datasMesAtualSP() {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const [ano, mes] = hoje.split('-').map(Number);
  const inicio = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const ultimo = new Date(ano, mes, 0).getDate();
  const fim = `${ano}-${String(mes).padStart(2, '0')}-${String(ultimo).padStart(2, '0')}`;
  return { inicio, fim };
}

window.initAdminGorjetas = async function () {
  const admin = window.cafeteriaAdmin;
  const supabase = window.cafeteriaSupabase;
  if (!supabase) return;

  let configAtual = null;
  let participantes = [];
  let colaboradores = [];
  let ultimaPrevia = null;
  let listenersLigados = false;

  const elRegime = document.getElementById('gorjeta-regime');
  const elRetencao = document.getElementById('gorjeta-retencao');
  const elCriterio = document.getElementById('gorjeta-criterio');
  const elPeriodo = document.getElementById('gorjeta-periodo-padrao');
  const elNorma = document.getElementById('gorjeta-norma-coletiva');
  const elDescontarTaxa = document.getElementById('gorjeta-descontar-taxa');
  const elNovoColab = document.getElementById('gorjeta-novo-colab');
  const elNovoCargo = document.getElementById('gorjeta-novo-cargo');
  const elNovoPontos = document.getElementById('gorjeta-novo-pontos');
  const elInicio = document.getElementById('gorjeta-inicio');
  const elFim = document.getElementById('gorjeta-fim');
  const elHorasWrap = document.getElementById('gorjeta-horas-wrap');
  const elPrevia = document.getElementById('gorjeta-previa-resumo');
  const btnFechar = document.getElementById('btn-gorjeta-fechar');
  const tbodyPart = document.getElementById('gorjeta-participantes-tbody');
  const tbodyRateios = document.getElementById('gorjeta-rateios-tbody');
  const tbodyLanc = document.getElementById('gorjeta-lancamentos-tbody');

  if (elInicio && !elInicio.value) {
    const { inicio, fim } = datasMesAtualSP();
    elInicio.value = inicio;
    if (elFim) elFim.value = fim;
  }

  function atualizarTetoInput() {
    if (!elRegime || !elRetencao) return;
    const limite = obterLimiteRetencao(elRegime.value);
    elRetencao.max = String(limite);
  }

  function renderHorasInputs() {
    if (!elHorasWrap) return;
    const ativos = participantes.filter((p) => p.ativo);
    if (elCriterio?.value !== 'horas' || ativos.length === 0) {
      elHorasWrap.style.display = 'none';
      elHorasWrap.innerHTML = '';
      return;
    }
    elHorasWrap.style.display = 'block';
    elHorasWrap.innerHTML = `
      <div style="font-size:13px; font-weight:600; margin-bottom:6px;">Horas trabalhadas no período:</div>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        ${ativos
          .map(
            (p) => `
          <label style="display:flex; align-items:center; gap:6px; font-size:13px;">
            <span>${escapeHtml(p.nome || p.colaborador_nome || p.colaborador_id)}</span>
            <input type="number" class="field__input gorjeta-hora-input" data-colab-id="${escapeHtml(p.colaborador_id)}"
                   min="0" step="0.5" value="0" style="width:80px;" />
          </label>`
          )
          .join('')}
      </div>
    `;
  }

  function coletarHoras() {
    if (elCriterio?.value !== 'horas') return null;
    const map = {};
    document.querySelectorAll('.gorjeta-hora-input').forEach((inp) => {
      const id = inp.getAttribute('data-colab-id');
      const v = Number(inp.value) || 0;
      if (id && v > 0) map[id] = v;
    });
    return map;
  }

  async function carregarTudo() {
    try {
      const [cfgRes, colabRes, partRes, ratRes, lancRes] = await Promise.all([
        supabase.from('gorjeta_config').select('*').eq('id', true).maybeSingle(),
        supabase.rpc('listar_colaboradores_gorjetas'),
        supabase.from('gorjeta_participantes').select('*').order('created_at', { ascending: true }),
        supabase.from('gorjeta_rateios').select('*').order('periodo_fim', { ascending: false }).limit(24),
        supabase.from('gorjeta_lancamentos').select('*').order('created_at', { ascending: false }).limit(50)
      ]);

      if (cfgRes.data) {
        configAtual = cfgRes.data;
        if (elRegime) elRegime.value = configAtual.regime_tributario || 'simples';
        if (elRetencao) elRetencao.value = String(configAtual.retencao_percentual ?? 0);
        if (elCriterio) elCriterio.value = configAtual.criterio_rateio || 'partes_iguais';
        if (elPeriodo) elPeriodo.value = configAtual.periodo_padrao || 'mensal';
        if (elNorma) elNorma.checked = Boolean(configAtual.norma_coletiva_preve_retencao);
        if (elDescontarTaxa) elDescontarTaxa.checked = Boolean(configAtual.descontar_taxa_cartao);
        atualizarTetoInput();
      }

      colaboradores = colabRes.data || [];
      const colabMap = new Map(colaboradores.map((c) => [c.id, c]));

      if (elNovoColab) {
        elNovoColab.innerHTML =
          '<option value="">Selecione...</option>' +
          colaboradores
            .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.nome)} (${escapeHtml(c.role)})</option>`)
            .join('');
      }

      participantes = (partRes.data || []).map((p) => ({
        ...p,
        nome: colabMap.get(p.colaborador_id)?.nome || p.colaborador_id
      }));
      renderParticipantes();
      renderHorasInputs();
      renderRateios(ratRes.data || []);
      renderLancamentos(lancRes.data || []);
    } catch (err) {
      console.error('[Gorjetas] Erro ao carregar:', err);
      admin?.toast?.('Erro', err.message || 'Falha ao carregar módulo de gorjetas.', 'error');
    }
  }

  function renderParticipantes() {
    if (!tbodyPart) return;
    if (participantes.length === 0) {
      tbodyPart.innerHTML = '<tr><td colspan="5" class="text-center">Nenhum participante cadastrado.</td></tr>';
      return;
    }
    tbodyPart.innerHTML = participantes
      .map(
        (p) => `
      <tr>
        <td>${escapeHtml(p.nome)}</td>
        <td>${escapeHtml(p.cargo_nome || '—')}</td>
        <td>${escapeHtml(String(p.pontos).replace('.', ','))}</td>
        <td>${p.ativo ? 'Ativo' : 'Inativo'}</td>
        <td>
          <button type="button" class="btn btn--ghost btn--sm" data-action="toggle-part" data-id="${escapeHtml(p.id)}" data-ativo="${p.ativo ? '1' : '0'}">
            ${p.ativo ? 'Desativar' : 'Ativar'}
          </button>
        </td>
      </tr>`
      )
      .join('');
  }

  function renderRateios(rows) {
    if (!tbodyRateios) return;
    if (rows.length === 0) {
      tbodyRateios.innerHTML = '<tr><td colspan="8" class="text-center">Nenhum rateio fechado ainda.</td></tr>';
      return;
    }
    tbodyRateios.innerHTML = rows
      .map(
        (r) => `
      <tr>
        <td>${escapeHtml(r.periodo_inicio)} a ${escapeHtml(r.periodo_fim)}</td>
        <td>${escapeHtml(LABELS_CRITERIO[r.criterio_rateio] || r.criterio_rateio)}</td>
        <td>${brl(r.total_bruto_centavos)}</td>
        <td>${brl(r.total_taxa_cartao_centavos)}${r.descontar_taxa_cartao ? ' (desc.)' : ''}</td>
        <td>${brl(r.total_retencao_centavos)}</td>
        <td><strong>${brl(r.total_distribuivel_centavos)}</strong></td>
        <td>${r.centavos_residuo > 0 ? brl(r.centavos_residuo) : '—'}</td>
        <td>
          <button type="button" class="btn btn--secondary btn--sm" data-action="exportar-folha"
                  data-id="${escapeHtml(r.id)}" data-inicio="${escapeHtml(r.periodo_inicio)}" data-fim="${escapeHtml(r.periodo_fim)}">
            📄 CSV Folha
          </button>
        </td>
      </tr>`
      )
      .join('');
  }

  function renderLancamentos(rows) {
    if (!tbodyLanc) return;
    if (rows.length === 0) {
      tbodyLanc.innerHTML = '<tr><td colspan="8" class="text-center">Nenhum lançamento registrado ainda.</td></tr>';
      return;
    }
    tbodyLanc.innerHTML = rows
      .map((l) => {
        const statusTxt = l.estornado ? 'Estornado' : l.rateio_id ? 'Fechado' : 'Em aberto';
        const podeEstornar = !l.estornado && !l.rateio_id;
        return `
        <tr>
          <td>${escapeHtml(l.data_operacional)}</td>
          <td>${escapeHtml(LABELS_ORIGEM[l.origem] || l.origem)}</td>
          <td>${escapeHtml(LABELS_TIPO[l.tipo] || l.tipo)}</td>
          <td>${escapeHtml(LABELS_FORMA[l.forma_pagamento] || l.forma_pagamento)}</td>
          <td>${brl(l.valor_centavos)}</td>
          <td>${brl(l.taxa_cartao_centavos)}</td>
          <td>${statusTxt}</td>
          <td>
            ${
              podeEstornar
                ? `<button type="button" class="btn btn--ghost btn--sm" data-action="estornar-lanc" data-id="${escapeHtml(l.id)}">Estornar</button>`
                : '—'
            }
          </td>
        </tr>`;
      })
      .join('');
  }

  function renderPrevia(res) {
    if (!elPrevia) return;
    elPrevia.style.display = 'block';
    const itens = res.itens || [];
    const linhas = itens
      .map(
        (it) => `
      <tr>
        <td>${escapeHtml(it.colaborador_nome)}${it.centavo_extra ? ' <small>(+R$ 0,01)</small>' : ''}</td>
        <td>${escapeHtml(it.cargo_nome || '—')}</td>
        <td>${escapeHtml(String(it.peso).replace('.', ','))}</td>
        <td>${brl(it.valor_bruto_centavos)}</td>
        <td>${brl(it.taxa_cartao_centavos)}</td>
        <td>${brl(it.retencao_centavos)}</td>
        <td><strong>${brl(it.valor_liquido_centavos)}</strong></td>
      </tr>`
      )
      .join('');

    elPrevia.innerHTML = `
      <div style="display:flex; gap:16px; flex-wrap:wrap; margin-bottom:10px; font-size:13px;">
        <span>Bruto: <strong>${brl(res.total_bruto_centavos)}</strong></span>
        <span>Taxa cartão: <strong>${brl(res.total_taxa_cartao_centavos)}</strong>${res.descontar_taxa_cartao ? ' (descontada)' : ' (informativa)'}</span>
        <span>Retenção (${escapeHtml(String(res.retencao_percentual_efetivo))}%): <strong>${brl(res.total_retencao_centavos)}</strong></span>
        <span>A distribuir: <strong>${brl(res.total_distribuivel_centavos)}</strong></span>
        ${res.centavos_residuo > 0 ? `<span>Resíduo alocado: <strong>${brl(res.centavos_residuo)}</strong></span>` : ''}
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Colaborador</th><th>Cargo</th><th>Peso</th><th>Bruto</th><th>Taxa</th><th>Retenção</th><th>Líquido</th>
            </tr>
          </thead>
          <tbody>${linhas || '<tr><td colspan="7" class="text-center">Sem itens</td></tr>'}</tbody>
        </table>
      </div>
    `;
  }

  async function exportarFolha(rateioId, inicio, fim) {
    try {
      const { data: itens, error } = await supabase
        .from('gorjeta_rateio_itens')
        .select('*')
        .eq('rateio_id', rateioId)
        .order('colaborador_nome', { ascending: true });
      if (error) throw error;

      const csv = gerarCsvFolhaGorjetas({
        periodo_inicio: inicio,
        periodo_fim: fim,
        itens: itens || []
      });
      baixarCsv(csv, `folha-gorjetas-${inicio}-a-${fim}.csv`);
      admin?.toast?.('Sucesso', 'CSV da folha exportado.', 'success');
    } catch (err) {
      admin?.toast?.('Erro', err.message || 'Não foi possível exportar o CSV.', 'error');
    }
  }

  if (!listenersLigados && !window.__gorjetasListenersBound) {
    listenersLigados = true;
    window.__gorjetasListenersBound = true;

    elRegime?.addEventListener('change', atualizarTetoInput);
    elCriterio?.addEventListener('change', renderHorasInputs);

    document.getElementById('btn-gorjetas-atualizar')?.addEventListener('click', carregarTudo);

    document.getElementById('form-gorjeta-config')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const validacao = validarRetencaoGorjeta({
        regimeTributario: elRegime.value,
        retencaoPercentual: elRetencao.value,
        normaColetivaPreveRetencao: elNorma.checked
      });
      if (!validacao.valido) {
        admin?.toast?.('Atenção', validacao.erro, 'warn');
        return;
      }

      try {
        const { error } = await supabase.rpc('salvar_config_gorjetas', {
          p_regime_tributario: elRegime.value,
          p_norma_coletiva_preve_retencao: elNorma.checked,
          p_retencao_percentual: Number(elRetencao.value) || 0,
          p_criterio_rateio: elCriterio.value,
          p_descontar_taxa_cartao: elDescontarTaxa.checked,
          p_periodo_padrao: elPeriodo.value
        });
        if (error) throw error;
        admin?.toast?.('Sucesso', 'Regra de gorjetas atualizada.', 'success');
        await carregarTudo();
      } catch (err) {
        admin?.toast?.('Erro', err.message || 'Não foi possível salvar a regra.', 'error');
      }
    });

    document.getElementById('btn-gorjeta-add-part')?.addEventListener('click', async () => {
      const colabId = elNovoColab?.value;
      if (!colabId) {
        admin?.toast?.('Aviso', 'Selecione um colaborador.', 'warn');
        return;
      }
      try {
        const { error } = await supabase.from('gorjeta_participantes').upsert(
          {
            colaborador_id: colabId,
            cargo_nome: (elNovoCargo?.value || '').trim(),
            pontos: Number(elNovoPontos?.value) || 1,
            ativo: true
          },
          { onConflict: 'colaborador_id' }
        );
        if (error) throw error;
        if (elNovoCargo) elNovoCargo.value = '';
        admin?.toast?.('Sucesso', 'Participante salvo.', 'success');
        await carregarTudo();
      } catch (err) {
        admin?.toast?.('Erro', err.message || 'Falha ao salvar participante.', 'error');
      }
    });

    tbodyPart?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action="toggle-part"]');
      if (!btn) return;
      const id = btn.getAttribute('data-id');
      const novoAtivo = btn.getAttribute('data-ativo') !== '1';
      try {
        const { error } = await supabase
          .from('gorjeta_participantes')
          .update({ ativo: novoAtivo, updated_at: new Date().toISOString() })
          .eq('id', id);
        if (error) throw error;
        await carregarTudo();
      } catch (err) {
        admin?.toast?.('Erro', err.message || 'Falha ao atualizar participante.', 'error');
      }
    });

    document.getElementById('btn-gorjeta-apurar')?.addEventListener('click', async () => {
      try {
        const { data, error } = await supabase.rpc('apurar_rateio_gorjetas', {
          p_inicio: elInicio.value,
          p_fim: elFim.value,
          p_horas: coletarHoras()
        });
        if (error) throw error;
        ultimaPrevia = data;
        renderPrevia(data);
        if (btnFechar) btnFechar.disabled = Number(data?.total_bruto_centavos || 0) <= 0;
      } catch (err) {
        ultimaPrevia = null;
        if (btnFechar) btnFechar.disabled = true;
        admin?.toast?.('Erro', err.message || 'Falha ao apurar gorjetas.', 'error');
      }
    });

    btnFechar?.addEventListener('click', async () => {
      if (!ultimaPrevia) return;
      const ok = typeof admin?.confirm === 'function'
        ? await admin.confirm(
            'Fechar período de gorjetas?',
            `Os lançamentos de ${elInicio.value} a ${elFim.value} ficarão bloqueados e o rateio será imutável.`
          )
        : true;
      if (!ok) return;

      try {
        const { error } = await supabase.rpc('fechar_rateio_gorjetas', {
          p_inicio: elInicio.value,
          p_fim: elFim.value,
          p_horas: coletarHoras(),
          p_observacoes: null
        });
        if (error) throw error;
        ultimaPrevia = null;
        btnFechar.disabled = true;
        if (elPrevia) elPrevia.style.display = 'none';
        admin?.toast?.('Sucesso', 'Período fechado com sucesso!', 'success');
        await carregarTudo();
      } catch (err) {
        admin?.toast?.('Erro', err.message || 'Falha ao fechar período.', 'error');
      }
    });

    tbodyRateios?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="exportar-folha"]');
      if (!btn) return;
      exportarFolha(
        btn.getAttribute('data-id'),
        btn.getAttribute('data-inicio'),
        btn.getAttribute('data-fim')
      );
    });

    tbodyLanc?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action="estornar-lanc"]');
      if (!btn) return;
      const id = btn.getAttribute('data-id');
      const motivo = typeof admin?.prompt === 'function'
        ? await admin.prompt('Motivo do estorno', 'Informe a justificativa do estorno desta gorjeta:')
        : '';
      if (!motivo || !motivo.trim()) return;
      try {
        const { error } = await supabase.rpc('estornar_gorjeta_lancamento', {
          p_lancamento_id: id,
          p_motivo: motivo.trim()
        });
        if (error) throw error;
        admin?.toast?.('Sucesso', 'Lançamento estornado.', 'success');
        await carregarTudo();
      } catch (err) {
        admin?.toast?.('Erro', err.message || 'Não foi possível estornar o lançamento.', 'error');
      }
    });
  }

  await carregarTudo();
};
