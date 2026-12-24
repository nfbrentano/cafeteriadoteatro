/* =========================================================
   ADMIN/ESTOQUE-MOVIMENTOS.JS — CRUD de Itens e Movimentações
   ========================================================= */

export function registrarMovimentosEstoque(ctx) {
  const { admin, state, estoqueEls, carregarDadosEstoque } = ctx;

  async function salvarItemEstoque() {
    const el = estoqueEls();
    const idVal = document.getElementById('estoque-item-id').value;
    const nome = document.getElementById('estoque-item-nome').value.trim();
    const unidade = document.getElementById('estoque-item-unidade').value;
    const estoque_minimo = parseFloat(document.getElementById('estoque-item-minimo').value);
    const fornecedor_padrao_id = document.getElementById('estoque-item-fornecedor').value || null;
    const codigo_barras =
      document.getElementById('estoque-item-codigo-barras').value.trim() || null;
    const controla_validade = document.getElementById('estoque-item-validade').checked;
    const ativo = document.getElementById('estoque-item-ativo').checked;

    if (
      admin.validarCampos &&
      !admin.validarCampos([
        { id: 'estoque-item-nome', valido: !!nome, mensagem: 'Informe o nome do item.' },
        {
          id: 'estoque-item-minimo',
          valido: estoque_minimo >= 0,
          mensagem: 'Informe um estoque mínimo válido (0 ou mais).'
        }
      ])
    )
      return;
    if (!nome) {
      return admin.toast('Atenção', 'Informe o nome do item.', 'warn');
    }
    if (isNaN(estoque_minimo) || estoque_minimo < 0) {
      return admin.toast('Atenção', 'Informe um estoque mínimo válido (>= 0).', 'warn');
    }

    const payload = {
      nome,
      unidade,
      estoque_minimo,
      fornecedor_padrao_id,
      codigo_barras,
      controla_validade,
      ativo,
      updated_at: new Date().toISOString()
    };
    if (idVal) {
      payload.id = parseInt(idVal, 10);
    }

    el.btnSalvarItem.disabled = true;
    el.btnSalvarItem.textContent = 'Salvando...';

    try {
      await window.cafeteriaDB.estoque.upsertItem(payload);
      admin.toast('Sucesso', 'Item de estoque salvo com sucesso.', 'success');
      admin.closeModal(el.modalItemOverlay);
      await carregarDadosEstoque();
    } catch (err) {
      console.error('Erro ao salvar item de estoque:', err);
      admin.toast('Erro', 'Não foi possível salvar o item. Verifique os dados.', 'error');
    } finally {
      el.btnSalvarItem.disabled = false;
      el.btnSalvarItem.textContent = 'Salvar Item';
    }
  }

  window.deleteEstoqueItem = async function (id) {
    const item = state.itens.find((i) => String(i.id) === String(id));
    if (!item) return;

    const ok = await admin.confirm({
      title: 'Excluir Item de Estoque?',
      msg: `Deseja realmente excluir "${item.nome}"? Seu histórico e vínculos serão impactados.`,
      okLabel: 'Excluir',
      okClass: 'btn--danger'
    });
    if (!ok) return;

    try {
      await window.cafeteriaDB.estoque.deleteItem(id);
      admin.toast('Item Excluído', `"${item.nome}" foi removido do estoque.`, 'info');
      await carregarDadosEstoque();
    } catch (err) {
      console.error('Erro ao excluir item de estoque:', err);
      admin.toast(
        'Erro',
        'Não foi possível excluir o item. Ele pode possuir movimentações registradas.',
        'error'
      );
    }
  };

  window.openMovimentoModal = function (preselectedItemId = null, tipoPredefinido = 'entrada') {
    const el = estoqueEls();
    el.formMov.reset();

    el.selectMovItem.innerHTML =
      '<option value="">Selecione um item...</option>' +
      state.itens
        .map((i) => {
          const s = i.quantidade ?? i.saldo_atual ?? 0;
          const u = i.unidade || i.unidade_medida || 'un';
          return `<option value="${i.id}" data-saldo="${s}" data-un="${u}">${window.escapeHtml(i.nome)} (Saldo: ${s} ${u})</option>`;
        })
        .join('');

    if (preselectedItemId) {
      el.selectMovItem.value = String(preselectedItemId);
      const selectedItem = state.itens.find((i) => String(i.id) === String(preselectedItemId));
      const selForn = document.getElementById('mov-estoque-fornecedor');
      if (selForn) {
        selForn.value = selectedItem?.fornecedor_padrao_id || '';
      }
    }
    if (tipoPredefinido) {
      el.selectMovTipo.value = tipoPredefinido;
    }

    const custoTotEl = document.getElementById('mov-estoque-custo-total');
    if (custoTotEl) custoTotEl.value = '';
    const checkFin = document.getElementById('mov-estoque-gerar-financeiro');
    if (checkFin) checkFin.checked = false;
    const boxFin = document.getElementById('box-mov-financeiro-detalhes');
    if (boxFin) boxFin.style.display = 'none';
    const vencEl = document.getElementById('mov-estoque-vencimento');
    if (vencEl) vencEl.value = new Date().toISOString().slice(0, 10);
    const pagoHojeEl = document.getElementById('mov-estoque-pago-hoje');
    if (pagoHojeEl) pagoHojeEl.checked = false;

    atualizarCamposMovimento();
    admin.openModal(el.modalMovOverlay);
  };

  function atualizarCamposMovimento() {
    const el = estoqueEls();
    const tipo = el.selectMovTipo.value;
    const selectedOpt = el.selectMovItem.selectedOptions[0];
    const saldoAtual = selectedOpt ? parseFloat(selectedOpt.dataset.saldo || '0') : 0;
    const unidade = selectedOpt ? selectedOpt.dataset.un : 'un';

    el.boxMovEntrada.style.display = 'none';
    el.boxMovAjuste.style.display = 'none';
    el.boxMovPerda.style.display = 'none';

    if (tipo === 'entrada') {
      el.boxMovEntrada.style.display = 'grid';
      el.lblMovQtd.textContent = 'Quantidade de Entrada *';
      el.hintMovQtd.textContent = 'Informe a quantidade comprada / reposta.';
      el.inputMovQtd.placeholder = `Ex: 10 ${unidade}`;

      const selectedItemId = el.selectMovItem.value;
      const currentItem = state.itens.find((i) => String(i.id) === String(selectedItemId));
      const selForn = document.getElementById('mov-estoque-fornecedor');
      if (selForn && currentItem && currentItem.fornecedor_padrao_id) {
        selForn.value = currentItem.fornecedor_padrao_id;
      }
    } else if (tipo === 'ajuste') {
      el.boxMovAjuste.style.display = 'block';
      el.lblSaldoAtualAjuste.textContent = `${saldoAtual} ${unidade}`;
      el.lblMovQtd.textContent = 'Novo Saldo Real Apurado *';
      el.hintMovQtd.textContent = 'Digite a quantidade física real encontrada na contagem.';
      el.inputMovQtd.placeholder = `Ex: ${saldoAtual}`;
      el.inputMovQtd.value = saldoAtual;
    } else if (tipo === 'perda') {
      el.boxMovPerda.style.display = 'block';
      el.lblMovQtd.textContent = 'Quantidade Perdida / Descartada *';
      el.hintMovQtd.textContent = 'Esta quantidade será debitada do estoque.';
      el.inputMovQtd.placeholder = `Ex: 1 ${unidade}`;
    }
  }

  async function salvarMovimentacaoEstoque() {
    const el = estoqueEls();
    const itemId = parseInt(el.selectMovItem.value, 10);
    const tipo = el.selectMovTipo.value;
    const qtdInput = parseFloat(el.inputMovQtd.value);
    const custoUnit = parseFloat(document.getElementById('mov-estoque-custo').value) || null;
    const dataValidade = document.getElementById('mov-estoque-validade').value || null;
    const loteCodigo = document.getElementById('mov-estoque-lote-codigo')?.value.trim() || null;
    const motivoRapido = document.getElementById('mov-estoque-motivo-rapido').value;
    const obs = document.getElementById('mov-estoque-observacao').value.trim();

    if (!itemId) {
      return admin.toast('Atenção', 'Selecione um item de estoque.', 'warn');
    }
    if (isNaN(qtdInput) || qtdInput < 0) {
      return admin.toast('Atenção', 'Informe uma quantidade válida.', 'warn');
    }

    const item = state.itens.find((i) => i.id === itemId);
    const saldoAtual = Number(item ? item.quantidade ?? item.saldo_atual ?? 0 : 0);

    let qtdFinal = qtdInput;
    let motivoFinal = obs;

    if (tipo === 'ajuste') {
      const diferenca = qtdInput - saldoAtual;
      if (diferenca === 0) {
        return admin.toast(
          'Aviso',
          'O saldo apurado é idêntico ao saldo atual. Nenhuma alteração necessária.',
          'info'
        );
      }
      qtdFinal = diferenca;
      motivoFinal = `Ajuste de inventário (de ${saldoAtual} para ${qtdInput}): ${obs || 'Contagem física'}`;
    } else if (tipo === 'perda') {
      if (qtdInput <= 0) {
        return admin.toast('Atenção', 'A quantidade de perda deve ser maior que zero.', 'warn');
      }
      motivoFinal = `Perda [${motivoRapido}]: ${obs || 'Descarte'}`;
    } else if (tipo === 'entrada') {
      if (qtdInput <= 0) {
        return admin.toast('Atenção', 'A quantidade de entrada deve ser maior que zero.', 'warn');
      }
      motivoFinal = obs || 'Entrada manual de compra / reposição';
    }

    el.btnSalvarMov.disabled = true;
    el.btnSalvarMov.textContent = 'Registrando...';

    try {
      let despesaId = null;
      const fornId =
        document.getElementById('mov-estoque-fornecedor')?.value ||
        item?.fornecedor_padrao_id ||
        null;
      const gerarFin = document.getElementById('mov-estoque-gerar-financeiro')?.checked;

      if (tipo === 'entrada' && gerarFin && window.cafeteriaSupabase) {
        try {
          const custoTotal =
            parseFloat(document.getElementById('mov-estoque-custo-total')?.value) ||
            (custoUnit || 0) * qtdInput;
          if (custoTotal > 0) {
            const vencimento =
              document.getElementById('mov-estoque-vencimento')?.value ||
              new Date().toISOString().slice(0, 10);
            const pagoHoje = document.getElementById('mov-estoque-pago-hoje')?.checked || false;

            let catId = null;
            const { data: cats } = await window.cafeteriaSupabase
              .from('despesa_categorias')
              .select('id, nome')
              .or('nome.ilike.%Insumos%,nome.ilike.%Mercadorias%')
              .limit(1);
            if (cats && cats.length > 0) catId = cats[0].id;

            const despPayload = window.cafeteriaStockPurchase
              ? window.cafeteriaStockPurchase.buildStockPayableExpensePayload({
                  itemNome: item ? item.nome : 'Item',
                  quantidade: qtdInput,
                  unidade: item ? item.unidade_medida || item.unidade || 'un' : 'un',
                  custoTotal: custoTotal,
                  fornecedorId: fornId,
                  vencimento: vencimento,
                  pagoHoje: pagoHoje,
                  categoriaId: catId
                })
              : {
                  descricao: `Entrada Estoque: ${qtdInput} - ${item ? item.nome : 'Item'}`,
                  valor: custoTotal,
                  vencimento: vencimento,
                  fornecedor_id: fornId,
                  origem: 'estoque'
                };

            const { data: despData, error: despErr } = await window.cafeteriaSupabase
              .from('despesas')
              .insert([despPayload])
              .select()
              .single();

            if (!despErr && despData) {
              despesaId = despData.id;
            }
          }
        } catch (fErr) {
          console.warn('[Estoque] Erro ao lançar despesa em contas_pagar:', fErr);
        }
      }

      await window.cafeteriaDB.estoque.criarMovimento({
        item_id: itemId,
        tipo,
        quantidade: qtdFinal,
        custo_unitario: custoUnit,
        validade: dataValidade,
        lote_codigo: loteCodigo,
        fornecedor_id: fornId,
        despesa_id: despesaId,
        motivo: motivoFinal
      });

      admin.toast(
        'Movimentação Registrada',
        'O estoque foi atualizado com sucesso' +
          (despesaId ? ' e a despesa foi lançada em Contas a Pagar.' : '.'),
        'success'
      );
      admin.closeModal(el.modalMovOverlay);
      await carregarDadosEstoque();
    } catch (err) {
      console.error('Erro ao criar movimentação de estoque:', err);
      admin.toast('Erro', 'Não foi possível registrar a movimentação.', 'error');
    } finally {
      el.btnSalvarMov.disabled = false;
      el.btnSalvarMov.textContent = 'Confirmar Movimentação';
    }
  }

  return {
    salvarItemEstoque,
    atualizarCamposMovimento,
    salvarMovimentacaoEstoque
  };
}
