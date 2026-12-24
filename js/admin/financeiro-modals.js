/**
 * js/admin/financeiro-modals.js
 * Modais de Despesas, Baixa de Pagamento e Fornecedores (CAF-000137)
 */

export function registrarModaisFinanceiro(ctx) {
  const {
    getDespesasCache,
    getFornecedoresCache,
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
  } = ctx;

  const modalDespesaOverlay = document.getElementById('modal-despesa-overlay');
  const modalDespesaTitle = document.getElementById('modal-despesa-title');
  const formDespesa = document.getElementById('form-despesa');
  const formDespesaId = document.getElementById('form-despesa-id');
  const formDespesaDescricao = document.getElementById('form-despesa-descricao');
  const formDespesaValor = document.getElementById('form-despesa-valor');
  const formDespesaVencimento = document.getElementById('form-despesa-vencimento');
  const formDespesaCategoria = document.getElementById('form-despesa-categoria');
  const formDespesaFornecedor = document.getElementById('form-despesa-fornecedor');
  const formDespesaTipo = document.getElementById('form-despesa-tipo');
  const formDespesaRecorrencia = document.getElementById('form-despesa-recorrencia');
  const formDespesaDoc = document.getElementById('form-despesa-doc');
  const formDespesaObs = document.getElementById('form-despesa-obs');
  const boxDespesaPagaCriacao = document.getElementById('box-despesa-paga-criacao');
  const formDespesaJaPaga = document.getElementById('form-despesa-ja-paga');
  const boxDespesaPagamentoDetalhes = document.getElementById('box-despesa-pagamento-detalhes');
  const formDespesaFormaPagamento = document.getElementById('form-despesa-forma-pagamento');
  const formDespesaDataPagamento = document.getElementById('form-despesa-data-pagamento');

  const modalBaixarOverlay = document.getElementById('modal-baixar-despesa-overlay');
  const formBaixar = document.getElementById('form-baixar-despesa');
  const formBaixarId = document.getElementById('form-baixar-id');
  const baixarInfoDescricao = document.getElementById('baixar-info-descricao');
  const baixarInfoVencimento = document.getElementById('baixar-info-vencimento');
  const baixarInfoValorOriginal = document.getElementById('baixar-info-valor-original');
  const formBaixarValor = document.getElementById('form-baixar-valor');
  const formBaixarData = document.getElementById('form-baixar-data');
  const formBaixarForma = document.getElementById('form-baixar-forma');
  const formBaixarComprovante = document.getElementById('form-baixar-comprovante');
  const formBaixarObs = document.getElementById('form-baixar-obs');
  const baixarBoxRecorrencia = document.getElementById('baixar-box-recorrencia');

  const modalFornecedoresOverlay = document.getElementById('modal-fornecedores-overlay');
  const formNovoFornecedor = document.getElementById('form-novo-fornecedor');
  const formFornecedorNome = document.getElementById('form-fornecedor-nome');
  const formFornecedorTelefone = document.getElementById('form-fornecedor-telefone');
  const formFornecedorCnpj = document.getElementById('form-fornecedor-cnpj');
  const formFornecedorPix = document.getElementById('form-fornecedor-pix');
  const formFornecedorCategoria = document.getElementById('form-fornecedor-categoria');
  const tbodyFornecedores = document.getElementById('tbody-fornecedores');

  function bindModalEvents() {
    if (formDespesaJaPaga) {
      formDespesaJaPaga.addEventListener('change', () => {
        boxDespesaPagamentoDetalhes.style.display = formDespesaJaPaga.checked ? 'block' : 'none';
        if (formDespesaJaPaga.checked && !formDespesaDataPagamento.value) {
          formDespesaDataPagamento.value = getHojeYMD();
        }
      });
    }
    if (formDespesa) formDespesa.addEventListener('submit', salvarDespesa);
    if (formBaixar) formBaixar.addEventListener('submit', confirmarBaixaDespesa);
    if (formNovoFornecedor) formNovoFornecedor.addEventListener('submit', salvarNovoFornecedor);
  }

  function abrirModalDespesa(despesa = null) {
    if (!modalDespesaOverlay) return;
    formDespesa.reset();

    if (boxDespesaPagamentoDetalhes) boxDespesaPagamentoDetalhes.style.display = 'none';

    if (despesa) {
      modalDespesaTitle.textContent = 'Editar Despesa';
      formDespesaId.value = despesa.id;
      formDespesaDescricao.value = despesa.descricao || '';
      formDespesaValor.value = Number(despesa.valor).toFixed(2);
      formDespesaVencimento.value = despesa.vencimento || '';
      formDespesaCategoria.value = despesa.categoria_id || '';
      formDespesaFornecedor.value = despesa.fornecedor_id || '';
      formDespesaTipo.value = despesa.tipo || 'variavel';
      formDespesaRecorrencia.value = despesa.recorrencia || 'nenhuma';
      formDespesaDoc.value = despesa.documento || despesa.documento_numero || '';
      formDespesaObs.value = despesa.observacoes || '';

      if (boxDespesaPagaCriacao) boxDespesaPagaCriacao.style.display = 'none';
    } else {
      modalDespesaTitle.textContent = 'Nova Despesa / Conta a Pagar';
      formDespesaId.value = '';
      formDespesaVencimento.value = getHojeYMD();
      formDespesaTipo.value = 'variavel';
      formDespesaRecorrencia.value = 'nenhuma';

      if (boxDespesaPagaCriacao) {
        boxDespesaPagaCriacao.style.display = 'block';
        formDespesaJaPaga.checked = false;
      }
    }

    abrirOverlay(modalDespesaOverlay);
    if (formDespesaDescricao) formDespesaDescricao.focus();
  }

  function fecharModalDespesa() {
    fecharOverlay(modalDespesaOverlay);
  }

  async function salvarDespesa(e) {
    e.preventDefault();
    const id = formDespesaId.value;
    const descricao = formDespesaDescricao.value.trim();
    const valor = parseFloat(formDespesaValor.value);
    const vencimento = formDespesaVencimento.value;
    const categoria_id = formDespesaCategoria.value;
    const fornecedor_id = formDespesaFornecedor.value || null;
    const recorrencia = formDespesaRecorrencia.value === 'mensal' ? 'mensal' : 'nenhuma';
    const documento = formDespesaDoc.value.trim() || null;
    const observacoes = formDespesaObs.value.trim() || null;

    const camposValidos =
      ui()?.validarCampos?.([
        {
          id: 'form-despesa-descricao',
          valido: !!descricao,
          mensagem: 'Informe a descrição da despesa.'
        },
        {
          id: 'form-despesa-valor',
          valido: valor > 0,
          mensagem: 'Informe um valor maior que zero.'
        },
        {
          id: 'form-despesa-vencimento',
          valido: !!vencimento,
          mensagem: 'Informe a data de vencimento.'
        },
        {
          id: 'form-despesa-categoria',
          valido: !!categoria_id,
          mensagem: 'Selecione uma categoria.'
        }
      ]) ?? true;

    if (!camposValidos || !descricao || isNaN(valor) || valor <= 0 || !vencimento || !categoria_id) {
      showToast('Preencha os campos obrigatórios corretamente.', 'warning');
      return;
    }

    const payload = {
      descricao,
      valor,
      vencimento,
      categoria_id: Number(categoria_id),
      fornecedor_id,
      recorrencia,
      documento,
      observacoes
    };

    if (!id && formDespesaJaPaga && formDespesaJaPaga.checked) {
      payload.valor_pago = valor;
      payload.pago_em = formDespesaDataPagamento.value || getHojeYMD();
      payload.forma_pagamento = formDespesaFormaPagamento.value || 'pix';
    }

    await comBotaoOcupado('btn-salvar-despesa', async () => {
      try {
        const db = window.cafeteriaDB?.financeiro?.despesas;
        if (!db) throw new Error('Módulo de banco indisponível');

        if (id) {
          await db.update(id, payload);
          showToast('Despesa atualizada com sucesso!', 'success');
        } else {
          await db.create(payload);
          showToast('Despesa cadastrada com sucesso!', 'success');
        }

        fecharModalDespesa();
        await carregarDespesas();
        await carregarResumoKPIs();
      } catch (err) {
        console.error('Erro ao salvar despesa:', err);
        showToast(
          'Erro ao salvar despesa: ' +
            (err.message || 'Verifique se você tem permissão de administrador.'),
          'error'
        );
      }
    });
  }

  async function excluirDespesa(id) {
    const despesa = getDespesasCache().find((d) => d.id === id);
    if (!despesa) return;

    const conf = await window.cafeteriaAdmin.confirm({
      title: 'Excluir despesa?',
      msg: `Deseja realmente excluir a despesa "${despesa.descricao}" no valor de ${formatarMoeda(despesa.valor)}?`,
      okLabel: 'Excluir'
    });
    if (!conf) return;

    try {
      const db = window.cafeteriaDB?.financeiro?.despesas;
      if (!db) return;
      await db.delete(id);
      showToast('Despesa excluída.', 'success');
      await carregarDespesas();
      await carregarResumoKPIs();
    } catch (err) {
      console.error('Erro ao excluir despesa:', err);
      showToast('Erro ao excluir: ' + (err.message || err), 'error');
    }
  }

  function abrirModalBaixar(despesa) {
    if (!modalBaixarOverlay) return;
    formBaixar.reset();

    formBaixarId.value = despesa.id;
    if (baixarInfoDescricao) baixarInfoDescricao.textContent = despesa.descricao;
    if (baixarInfoVencimento) baixarInfoVencimento.textContent = formatarData(despesa.vencimento);
    if (baixarInfoValorOriginal)
      baixarInfoValorOriginal.textContent = formatarMoeda(despesa.valor);

    formBaixarValor.value = Number(despesa.valor).toFixed(2);
    formBaixarData.value = getHojeYMD();
    formBaixarForma.value = 'pix';
    formBaixarComprovante.value = '';
    formBaixarObs.value = '';

    if (baixarBoxRecorrencia) {
      baixarBoxRecorrencia.style.display = despesa.recorrencia === 'mensal' ? 'block' : 'none';
    }

    abrirOverlay(modalBaixarOverlay);
    if (formBaixarValor) formBaixarValor.focus();
  }

  function fecharModalBaixar() {
    fecharOverlay(modalBaixarOverlay);
  }

  async function confirmarBaixaDespesa(e) {
    e.preventDefault();
    const id = formBaixarId.value;
    const valor_pago = parseFloat(formBaixarValor.value);
    const pago_em = formBaixarData.value;
    const forma_pagamento = formBaixarForma.value;
    const comprovante = formBaixarComprovante.value.trim() || null;
    const obs = formBaixarObs.value.trim() || null;

    if (!id || isNaN(valor_pago) || valor_pago <= 0 || !pago_em) {
      showToast('Informe o valor e a data de pagamento.', 'warning');
      return;
    }

    await comBotaoOcupado('btn-confirmar-baixar', async () => {
      try {
        const db = window.cafeteriaDB?.financeiro?.despesas;
        if (!db) return;

        const res = await db.baixar(id, {
          valor_pago,
          pago_em,
          forma_pagamento,
          comprovante,
          obs
        });

        if (res && res.recorrencia_criada) {
          showToast(
            `Pagamento registrado! Despesa do próximo mês gerada automaticamente (${formatarData(res.novo_vencimento)}).`,
            'success'
          );
        } else {
          showToast('Pagamento registrado com sucesso!', 'success');
        }

        fecharModalBaixar();
        await carregarDespesas();
        await carregarResumoKPIs();
      } catch (err) {
        console.error('Erro ao baixar despesa:', err);
        showToast('Erro ao confirmar baixa: ' + (err.message || err), 'error');
      }
    });
  }

  function abrirModalFornecedores() {
    if (!modalFornecedoresOverlay) return;
    renderTabelaFornecedores();
    abrirOverlay(modalFornecedoresOverlay);
    if (formFornecedorNome) formFornecedorNome.focus();
  }

  function renderTabelaFornecedores() {
    if (!tbodyFornecedores) return;
    const fornecedoresCache = getFornecedoresCache();

    if (fornecedoresCache.length === 0) {
      tbodyFornecedores.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:15px; color:#64748b;">Nenhum fornecedor cadastrado.</td></tr>`;
      return;
    }

    tbodyFornecedores.innerHTML = fornecedoresCache
      .map((f) => {
        const contato = [f.telefone, f.email].filter(Boolean).join(' • ') || '--';
        const docs =
          [
            f.documento ? `Doc: ${window.escapeHtml(f.documento)}` : '',
            f.chave_pix ? `PIX: ${f.chave_pix}` : ''
          ]
            .filter(Boolean)
            .join(' | ') || '--';

        return `
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:8px 12px; font-weight:600; color:#1e293b;">
            ${window.escapeHtml(f.nome)}
            ${f.categoria ? `<div style="font-size:11px; color:#64748b; font-weight:normal;">${f.categoria}</div>` : ''}
          </td>
          <td style="padding:8px 12px; font-size:12px; color:#475569;">${contato}</td>
          <td style="padding:8px 12px; font-size:12px; color:#475569;">${docs}</td>
          <td style="padding:8px 12px; text-align:center;">
            <button aria-label="Excluir fornecedor ${window.escapeHtml(f.nome)}" class="btn btn--ghost btn-sm btn-excluir-fornecedor" data-id="${f.id}" title="Excluir fornecedor" style="padding:3px 6px; font-size:11px; color:#dc2626;">🗑️</button>
          </td>
        </tr>
      `;
      })
      .join('');

    tbodyFornecedores.querySelectorAll('.btn-excluir-fornecedor').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const forn = getFornecedoresCache().find((f) => f.id === id);
        if (!forn) return;
        const ok = await window.cafeteriaAdmin.confirm({
          title: 'Remover fornecedor?',
          msg: `Deseja remover o fornecedor "${forn.nome}"?`,
          okLabel: 'Remover'
        });
        if (!ok) return;

        try {
          await window.cafeteriaDB.financeiro.fornecedores.delete(id);
          showToast('Fornecedor removido.', 'success');
          await carregarFornecedores();
        } catch (err) {
          showToast('Erro ao remover fornecedor: ' + err.message, 'error');
        }
      });
    });
  }

  async function salvarNovoFornecedor(e) {
    e.preventDefault();
    const nome = formFornecedorNome.value.trim();
    const telefone = formFornecedorTelefone.value.trim() || null;
    const cnpj_cpf = formFornecedorCnpj.value.trim() || null;
    const chave_pix = formFornecedorPix.value.trim() || null;
    const categoria = formFornecedorCategoria.value.trim() || null;

    if (!nome) {
      showToast('O nome do fornecedor é obrigatório.', 'warning');
      return;
    }

    await comBotaoOcupado('btn-salvar-fornecedor', async () => {
      try {
        const db = window.cafeteriaDB?.financeiro?.fornecedores;
        if (!db) return;

        await db.create({
          nome,
          telefone,
          documento: cnpj_cpf,
          chave_pix,
          categoria
        });

        showToast(`Fornecedor "${nome}" cadastrado!`, 'success');
        formNovoFornecedor.reset();
        await carregarFornecedores();
      } catch (err) {
        console.error('Erro ao cadastrar fornecedor:', err);
        showToast('Erro ao cadastrar fornecedor: ' + err.message, 'error');
      }
    });
  }

  return {
    bindModalEvents,
    abrirModalDespesa,
    excluirDespesa,
    abrirModalBaixar,
    abrirModalFornecedores,
    renderTabelaFornecedores
  };
}
