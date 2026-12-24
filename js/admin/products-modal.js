/* =========================================================
   ADMIN/PRODUCTS-MODAL.JS — Modal de Criação/Edição de Produto
   ========================================================= */

export function registrarModalProduto(ctx) {
  const {
    admin,
    productsEls,
    populateFilters,
    renderAdicionaisCheckboxes,
    extras,
    getFichaItens,
    setFichaItens,
    getComboGrupos,
    setComboGrupos
  } = ctx;

  window.openProdutoModal = async function (id) {
    const el = productsEls();
    const isEdit = !!id;
    document.getElementById('modal-produto-title').textContent = isEdit
      ? 'Editar Produto'
      : 'Novo Produto';
    document.getElementById('produto-id').value = id || '';
    el.form.reset();
    extras.resetUploadUI();
    populateFilters();

    let p = null;
    const inputTempoAlvo = document.getElementById('produto-tempo-alvo');

    function updateTempoAlvoPlaceholder() {
      if (!inputTempoAlvo) return;
      const catId = document.getElementById('produto-categoria')?.value;
      const cat = (admin.appData.categorias || []).find((c) => c.id === catId);
      const catTempo = cat ? cat.tempo_alvo_min || 15 : 15;
      inputTempoAlvo.placeholder = `Herda da categoria (${catTempo} min)`;
      const hint = document.getElementById('hint-produto-tempo-alvo');
      if (hint) {
        hint.textContent = catId
          ? `Se vazio, herdará ${catTempo} min da categoria "${cat ? cat.nome : ''}".`
          : 'Se vazio, herdará o tempo alvo padrão da categoria selecionada.';
      }
    }

    if (el.selectEstoqueItem || el.selectFichaInsumo) {
      if (!admin.appData.estoqueItens || admin.appData.estoqueItens.length === 0) {
        try {
          admin.appData.estoqueItens = await window.cafeteriaDB.estoque.allItens();
        } catch (e) {}
      }
      const itens = admin.appData.estoqueItens || [];
      if (el.selectEstoqueItem) {
        el.selectEstoqueItem.innerHTML =
          '<option value="">-- Sem controle de revenda direta --</option>' +
          itens
            .map((i) => {
              const s = i.quantidade ?? i.saldo_atual ?? 0;
              const u = i.unidade || i.unidade_medida || 'un';
              return `<option value="${i.id}">${window.escapeHtml(i.nome)} (Saldo: ${s} ${u})</option>`;
            })
            .join('');
      }
      if (el.selectFichaInsumo) {
        el.selectFichaInsumo.innerHTML =
          '<option value="">Selecione um insumo...</option>' +
          itens
            .map((i) => {
              const u = i.unidade || i.unidade_medida || 'un';
              const c = Number(i.custo_medio ?? i.custo_unitario_medio ?? 0);
              return `<option value="${i.id}" data-un="${u}" data-custo="${c}">${window.escapeHtml(i.nome)} (${u} · Custo: R$ ${c.toFixed(2)})</option>`;
            })
            .join('');
      }
    }

    if (isEdit) {
      p = admin.appData.produtos.find((x) => x.id === id);
      if (p) {
        document.getElementById('produto-nome').value = p.nome;
        document.getElementById('produto-categoria').value = p.categoria_id || p.categoriaId;
        document.getElementById('produto-preco').value = p.preco;
        document.getElementById('produto-descricao').value = p.descricao || '';
        document.getElementById('produto-ativo').checked = !!p.ativo;
        document.getElementById('produto-disponivel').checked = p.disponivel !== false;
        if (el.inputCustoManual) {
          el.inputCustoManual.value =
            p.preco_custo_manual !== null && p.preco_custo_manual !== undefined
              ? p.preco_custo_manual
              : '';
        }
        if (inputTempoAlvo) {
          inputTempoAlvo.value =
            p.tempo_alvo_min !== null && p.tempo_alvo_min !== undefined ? p.tempo_alvo_min : '';
        }
        if (el.cbPermiteAdd) el.cbPermiteAdd.checked = !!p.permite_adicionais;
        if (el.selectEstoqueItem)
          el.selectEstoqueItem.value = p.estoque_item_id ? String(p.estoque_item_id) : '';
        const inputAntec = document.getElementById('produto-antecedencia-horas');
        const cbEncomenda = document.getElementById('produto-apenas-encomenda');
        const cbExpresso = document.getElementById('produto-expresso');
        if (inputAntec) inputAntec.value = Number(p.antecedencia_min_horas || 0);
        if (cbEncomenda) cbEncomenda.checked = Boolean(p.apenas_encomenda);
        if (cbExpresso) cbExpresso.checked = Boolean(p.expresso);
        extras.renderProdutoFaixasEPrecos(id, p.disponivel_em_faixas || []);

        (p.badges || []).forEach((b) => {
          const cb = document.getElementById('badge-' + b);
          if (cb) cb.checked = true;
        });

        if (p.imagem_url) {
          if (p.imagem_url.startsWith('data:')) {
            extras.showPreview(p.imagem_url);
          } else {
            el.urlInput.value = p.imagem_url;
            el.dataInput.value = p.imagem_url;
          }
        }

        try {
          const fichas = await window.cafeteriaDB.fichasTecnicas.getByProduto(id);
          setFichaItens(
            (fichas || []).map((f) => {
              const ei =
                f.estoque_itens ||
                (admin.appData.estoqueItens || []).find(
                  (i) => String(i.id) === String(f.estoque_item_id)
                );
              const u = ei?.unidade || ei?.unidade_medida || 'un';
              const c = Number(ei?.custo_medio ?? ei?.custo_unitario_medio ?? 0);
              return {
                estoque_item_id: f.estoque_item_id,
                quantidade: f.quantidade,
                nome: ei?.nome || 'Insumo',
                unidade: u,
                unidade_medida: u,
                custo_medio: c,
                custo_unitario_medio: c
              };
            })
          );
        } catch (e) {
          setFichaItens([]);
        }
      }
    } else {
      if (inputTempoAlvo) inputTempoAlvo.value = '';
      if (el.inputCustoManual) el.inputCustoManual.value = '';
      if (el.cbPermiteAdd) el.cbPermiteAdd.checked = false;
      if (el.selectEstoqueItem) el.selectEstoqueItem.value = '';
      const inputAntec = document.getElementById('produto-antecedencia-horas');
      const cbEncomenda = document.getElementById('produto-apenas-encomenda');
      const cbExpresso = document.getElementById('produto-expresso');
      if (inputAntec) inputAntec.value = '0';
      if (cbExpresso) cbExpresso.checked = false;
      extras.renderProdutoFaixasEPrecos(null, []);
      if (cbEncomenda) cbEncomenda.checked = false;
      setFichaItens([]);
    }

    const inputNcm = document.getElementById('produto-ncm');
    const inputCfop = document.getElementById('produto-cfop');
    const inputCsosn = document.getElementById('produto-csosn');
    if (inputNcm) inputNcm.value = isEdit && p?.ncm ? p.ncm : '';
    if (inputCfop) inputCfop.value = isEdit && p?.cfop ? p.cfop : '';
    if (inputCsosn) inputCsosn.value = isEdit && p?.csosn ? p.csosn : '';

    extras.renderFichaTable();

    const tipoMontagem = isEdit && p?.tipo_montagem ? p.tipo_montagem : 'padrao';
    if (el.selectTipoMontagem) {
      el.selectTipoMontagem.value = tipoMontagem;
      el.selectTipoMontagem.onchange = () => {
        const isCombo = el.selectTipoMontagem.value === 'combo';
        if (el.fieldComboGrupos) el.fieldComboGrupos.style.display = isCombo ? 'block' : 'none';
      };
    }
    if (el.fieldComboGrupos) {
      el.fieldComboGrupos.style.display = tipoMontagem === 'combo' ? 'block' : 'none';
    }

    setComboGrupos([]);
    if (isEdit && id && tipoMontagem === 'combo' && window.cafeteriaDB?.combos?.getByProduto) {
      try {
        setComboGrupos(await window.cafeteriaDB.combos.getByProduto(id));
      } catch (err) {
        console.error('Erro ao carregar combos:', err);
        setComboGrupos([]);
      }
    }
    extras.renderComboGrupos();

    await window.cafeteriaOpcoesAdmin?.abrir(isEdit ? id : null);

    updateTempoAlvoPlaceholder();
    if (el.selectCategoria) {
      el.selectCategoria.onchange = () => {
        updateTempoAlvoPlaceholder();
        renderAdicionaisCheckboxes(id);
      };
    }

    if (el.cbPermiteAdd) {
      el.cbPermiteAdd.dispatchEvent(new Event('change'));
    }

    await renderAdicionaisCheckboxes(id);
    admin.openModal(el.modal);
  };

  async function saveProduto() {
    const el = productsEls();
    const id = document.getElementById('produto-id').value || crypto.randomUUID();
    const nome = document.getElementById('produto-nome').value.trim();
    const categoria_id = document.getElementById('produto-categoria').value;
    const preco = parseFloat(document.getElementById('produto-preco').value);
    const preco_custo_manual = el.inputCustoManual?.value
      ? parseFloat(el.inputCustoManual.value)
      : null;
    const descricao = document.getElementById('produto-descricao').value;
    const ativo = document.getElementById('produto-ativo').checked;
    const disponivel = document.getElementById('produto-disponivel').checked;
    const permite_adicionais = el.cbPermiteAdd ? el.cbPermiteAdd.checked : false;
    const estoque_item_id = el.selectEstoqueItem?.value
      ? parseInt(el.selectEstoqueItem.value, 10)
      : null;
    const antecedencia_min_horas = Math.max(
      0,
      parseInt(document.getElementById('produto-antecedencia-horas')?.value, 10) || 0
    );
    const apenas_encomenda = Boolean(document.getElementById('produto-apenas-encomenda')?.checked);
    const tempoAlvoStr = document.getElementById('produto-tempo-alvo')?.value.trim();
    const tempo_alvo_min = tempoAlvoStr ? parseInt(tempoAlvoStr, 10) : null;
    const catSelecionada = (admin.appData?.categorias || []).find(
      (c) => String(c.id) === String(categoria_id)
    );
    const isEdit = Boolean(document.getElementById('produto-id')?.value);
    const cbExpressoEl = document.getElementById('produto-expresso');
    const expresso = cbExpressoEl
      ? Boolean(
          cbExpressoEl.checked ||
            (!isEdit &&
              ((tempo_alvo_min !== null && tempo_alvo_min <= 5) ||
                catSelecionada?.estacao === 'bar'))
        )
      : false;
    const disponivel_em_faixas = Array.from(
      document.querySelectorAll('input[name="produto-faixa"]:checked')
    ).map((cb) => cb.value);
    const precosFaixaPayload = Array.from(
      document.querySelectorAll('.produto-preco-faixa-input')
    ).map((inp) => ({
      faixa_id: inp.dataset.faixaId,
      preco: inp.value
    }));
    const ncm =
      (document.getElementById('produto-ncm')?.value || '').replace(/\D/g, '').slice(0, 8) ||
      null;
    const cfop =
      (document.getElementById('produto-cfop')?.value || '').replace(/\D/g, '').slice(0, 4) ||
      null;
    const csosn =
      (document.getElementById('produto-csosn')?.value || '').replace(/\D/g, '').slice(0, 4) ||
      null;

    if (
      admin.validarCampos &&
      !admin.validarCampos([
        {
          id: 'produto-nome',
          erro: 'err-produto-nome',
          valido: !!nome,
          mensagem: 'Informe o nome do produto.'
        },
        {
          id: 'produto-categoria',
          erro: 'err-produto-categoria',
          valido: !!categoria_id,
          mensagem: 'Selecione uma categoria.'
        },
        {
          id: 'produto-preco',
          erro: 'err-produto-preco',
          valido: !isNaN(preco),
          mensagem: 'Informe o preço.'
        }
      ])
    )
      return;

    if (!nome || !categoria_id || isNaN(preco)) {
      return admin.toast('Erro', 'Preencha os campos obrigatórios (*)', 'error');
    }

    const badges = Array.from(document.querySelectorAll('input[name="badges"]:checked')).map(
      (cb) => cb.value
    );
    const tipo_montagem = el.selectTipoMontagem ? el.selectTipoMontagem.value : 'padrao';
    const activeComboGrupos = getComboGrupos();
    const activeFichaItens = getFichaItens();

    if (tipo_montagem === 'combo') {
      if (!activeComboGrupos || activeComboGrupos.length === 0) {
        return admin.toast(
          'Erro',
          'Um produto do tipo Combo deve ter ao menos 1 etapa/grupo configurada.',
          'error'
        );
      }
      for (const g of activeComboGrupos) {
        if (!g.nome || !g.nome.trim()) {
          return admin.toast('Erro', 'Todas as etapas do combo devem ter um nome.', 'error');
        }
        const opsValidas = (g.opcoes || []).filter((o) => o.produto_item_id || o.produto_id);
        if (opsValidas.length === 0) {
          return admin.toast(
            'Erro',
            `Adicione ao menos 1 produto na etapa "${g.nome}".`,
            'error'
          );
        }
      }
    }

    const erroOpcoes = window.cafeteriaOpcoesAdmin?.validar();
    if (erroOpcoes) return admin.toast('Erro', erroOpcoes, 'error');

    const dataUrl = el.dataInput.value;
    const isNewImage = dataUrl.startsWith('data:');
    const imageBlob = isNewImage ? admin.dataURLtoBlob(dataUrl) : null;

    el.btnSave.disabled = true;
    el.btnSave.textContent = 'Salvando...';

    try {
      await window.cafeteriaDB.products.upsert(
        {
          id,
          nome,
          categoria_id,
          preco,
          descricao,
          ativo,
          badges,
          disponivel,
          permite_adicionais,
          tipo_montagem,
          estoque_item_id,
          preco_custo_manual,
          tempo_alvo_min,
          antecedencia_min_horas,
          apenas_encomenda,
          expresso,
          disponivel_em_faixas,
          ncm,
          cfop,
          csosn,
          imagem_url: isNewImage ? null : dataUrl,
          updated_at: new Date().toISOString()
        },
        imageBlob
      );

      await window.cafeteriaDB.fichasTecnicas.saveFichaProduto(id, activeFichaItens);

      if (tipo_montagem === 'combo' && window.cafeteriaDB?.combos?.saveGrupos) {
        await window.cafeteriaDB.combos.saveGrupos(id, activeComboGrupos);
      }

      await window.cafeteriaOpcoesAdmin?.salvar(id);

      if (window.cafeteriaDB?.faixasHorario?.salvarPrecosProduto) {
        await window.cafeteriaDB.faixasHorario.salvarPrecosProduto(id, precosFaixaPayload);
      }

      if (permite_adicionais && el.wrapAdicionais) {
        const directVinculos = [];
        const checkboxes = el.wrapAdicionais.querySelectorAll(
          'input[name="vinculo_adicional_produto"]:checked:not(:disabled)'
        );
        checkboxes.forEach((chk) => {
          directVinculos.push({ adicional_id: chk.value, produto_id: id });
        });
        await window.cafeteriaDB.products.upsertAdicionaisVinculos(id, directVinculos);

        try {
          admin.appData.vinculos_adicionais = await window.cafeteriaDB.adicionais.vinculos();
        } catch (e) {}
      }

      admin.toast('Sucesso', 'Produto salvo com sucesso.', 'success');
      admin.closeModal(el.modal);
      await admin.loadData();
    } catch (err) {
      console.error(err);
      admin.toast('Erro', 'Falha ao salvar produto.', 'error');
    } finally {
      el.btnSave.disabled = false;
      el.btnSave.textContent = 'Salvar Produto';
    }
  }

  return { saveProduto };
}
