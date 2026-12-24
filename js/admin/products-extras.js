/* =========================================================
   ADMIN/PRODUCTS-EXTRAS.JS — Combos, Ficha Técnica, Faixas e Upload
   ========================================================= */

export function registrarExtrasProdutos(ctx) {
  const { admin, productsEls, getFichaItens, setFichaItens, getComboGrupos } = ctx;

  function renderProdutoFaixasEPrecos(produtoId = null, selectedFaixas = []) {
    const faixasWrap = document.getElementById('produto-faixas-wrap');
    const precosWrap = document.getElementById('produto-precos-faixa-wrap');
    if (!faixasWrap || !precosWrap) return;

    const faixas = admin.appData?.faixasHorario || [];
    if (faixas.length === 0) {
      faixasWrap.innerHTML = `<span class="hint">Nenhuma faixa cadastrada.</span>`;
      precosWrap.innerHTML = '';
      return;
    }

    const selSet = new Set((selectedFaixas || []).map(String));
    const precosExistentes = (admin.appData?.precosFaixa || [])
      .filter((pf) => produtoId && String(pf.produto_id) === String(produtoId));
    const precoMap = new Map(precosExistentes.map((pf) => [String(pf.faixa_id), pf.preco]));
    const esc = window.escapeHtml || ((s) => String(s || ''));

    faixasWrap.innerHTML = faixas
      .map(
        (f) => `
      <label style="font-size:12px;display:flex;align-items:center;gap:4px;">
        <input type="checkbox" name="produto-faixa" value="${f.id}" ${selSet.has(String(f.id)) ? 'checked' : ''} />
        ${esc(f.nome)}
      </label>
    `
      )
      .join('');

    precosWrap.innerHTML = faixas
      .map((f) => {
        const val = precoMap.has(String(f.id))
          ? Number(precoMap.get(String(f.id))).toFixed(2)
          : '';
        return `
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="font-size:12px;min-width:140px;">Preço "${esc(f.nome)}":</span>
          <input type="number" class="field__input produto-preco-faixa-input" data-faixa-id="${f.id}" step="0.01" min="0" placeholder="Padrão" value="${val}" style="max-width:120px;min-height:34px;padding:4px 8px;font-size:13px;" />
        </div>
      `;
      })
      .join('');
  }

  function renderComboGrupos() {
    const el = productsEls();
    if (!el.containerComboGrupos) return;
    const activeComboGrupos = getComboGrupos();

    if (!activeComboGrupos || activeComboGrupos.length === 0) {
      el.containerComboGrupos.innerHTML = `
        <div style="text-align: center; color: var(--admin-text-sub); padding: 16px; border: 1px dashed var(--admin-border2, #475569); border-radius: var(--radius-sm, 6px);">
          Nenhum grupo de escolha configurado. Clique em "+ Adicionar Grupo" acima para definir as etapas do combo (ex: Bebida, Salgado, Sobremesa).
        </div>
      `;
      return;
    }

    const currentProdId = document.getElementById('produto-id')?.value;
    const todosProds = (admin.appData?.produtos || []).filter((p) => p.id !== currentProdId);

    el.containerComboGrupos.innerHTML = activeComboGrupos
      .map((g, gIdx) => {
        const opcoes = Array.isArray(g.opcoes) ? g.opcoes : [];
        return `
        <div class="combo-grupo-card" style="background: var(--admin-surface, #1e293b); border: 1px solid var(--admin-border2, #334155); border-radius: var(--radius-sm, 6px); padding: 12px; margin-bottom: 8px;" data-grupo-idx="${gIdx}">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 8px; flex-wrap:wrap; gap:8px;">
            <div style="display:flex; gap:8px; align-items:center; flex:1; min-width: 200px;">
              <span style="font-weight:700; color:var(--admin-text, #fff); font-size:13px;">Etapa ${gIdx + 1}:</span>
              <input type="text" class="field__input grupo-nome-input" value="${window.escapeHtml(g.nome || '')}" placeholder="Nome (ex: Bebida, Salgado)" style="min-height:36px; padding:4px 8px; font-size:13px; font-weight:600;" data-change="combo-grupo-nome" data-gidx="${gIdx}" />
            </div>
            <div style="display:flex; gap:8px; align-items:center;">
              <label style="font-size:11px; color:var(--admin-text-sub);">Mín:</label>
              <input type="number" class="field__input grupo-min-input" min="0" max="10" value="${g.min_escolhas ?? 1}" style="width:55px; min-height:36px; padding:4px;" data-change="combo-grupo-min" data-gidx="${gIdx}" />
              <label style="font-size:11px; color:var(--admin-text-sub);">Máx:</label>
              <input type="number" class="field__input grupo-max-input" min="1" max="10" value="${g.max_escolhas ?? 1}" style="width:55px; min-height:36px; padding:4px;" data-change="combo-grupo-max" data-gidx="${gIdx}" />
              <button type="button" class="btn btn--icon btn--ghost" style="padding:4px 8px; color:#ef4444;" aria-label="Excluir etapa ${window.escapeHtml(g.nome || '')}" data-action="combo-remover-grupo" data-gidx="${gIdx}" title="Excluir Etapa">🗑️</button>
            </div>
          </div>

          <div style="background: rgba(0,0,0,0.15); border-radius: 6px; padding: 8px; margin-top: 6px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
              <span style="font-size:11px; font-weight:700; color:var(--admin-text-sub); text-transform:uppercase;">Produtos da Etapa</span>
              <button type="button" class="btn btn--secondary btn--sm" style="font-size:11px; padding:2px 8px; min-height:28px;" data-action="combo-add-opcao" data-gidx="${gIdx}">+ Adicionar Produto</button>
            </div>
            ${opcoes.length === 0 ? `<div style="font-size:11px; color:var(--admin-text-sub); text-align:center; padding:6px;">Nenhum produto vinculado.</div>` : ''}
            <div style="display:flex; flex-direction:column; gap:6px;">
              ${opcoes
                .map((op, opIdx) => {
                  const selId = op.produto_item_id || op.produto_id || '';
                  return `
                  <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; background:var(--admin-bg, #0f172a); padding:4px 8px; border-radius:4px; border:1px solid var(--admin-border2, #334155);" data-op-idx="${opIdx}">
                    <select class="field__select opcao-prod-select" style="flex:2; min-width:160px; min-height:32px; font-size:12px; padding:2px 6px;" data-change="combo-opcao-prod" data-gidx="${gIdx}" data-opidx="${opIdx}">
                      <option value="">Selecione um produto...</option>
                      ${todosProds
                        .map(
                          (p) => `
                        <option value="${p.id}" ${String(p.id) === String(selId) ? 'selected' : ''}>
                          ${window.escapeHtml(p.nome)} (R$ ${Number(p.preco || 0).toFixed(2)})
                        </option>
                      `
                        )
                        .join('')}
                    </select>
                    <div style="display:flex; align-items:center; gap:4px;">
                      <span style="font-size:11px; color:var(--admin-text-sub);">+ R$</span>
                      <input type="number" step="0.50" min="0" class="field__input opcao-preco-input" value="${op.preco_adicional || 0}" placeholder="0,00" style="width:75px; min-height:32px; font-size:12px; padding:2px 6px;" data-change="combo-opcao-preco" data-gidx="${gIdx}" data-opidx="${opIdx}" title="Acréscimo no preço do combo para esta opção" />
                    </div>
                    <button type="button" class="btn btn--icon btn--ghost" style="padding:2px 6px; font-size:11px; color:#ef4444;" aria-label="Remover opção ${opIdx + 1} da etapa ${window.escapeHtml(g.nome || '')}" data-action="combo-remover-opcao" data-gidx="${gIdx}" data-opidx="${opIdx}" title="Remover Opção">✕</button>
                  </div>
                `;
                })
                .join('')}
            </div>
          </div>
        </div>
      `;
      })
      .join('');
  }

  window.updateComboGrupoNome = (gIdx, val) => {
    const grupos = getComboGrupos();
    if (grupos[gIdx]) grupos[gIdx].nome = val;
  };
  window.updateComboGrupoMin = (gIdx, val) => {
    const grupos = getComboGrupos();
    if (grupos[gIdx]) grupos[gIdx].min_escolhas = Math.max(0, parseInt(val, 10) || 0);
  };
  window.updateComboGrupoMax = (gIdx, val) => {
    const grupos = getComboGrupos();
    if (grupos[gIdx]) grupos[gIdx].max_escolhas = Math.max(1, parseInt(val, 10) || 1);
  };
  window.removerComboGrupo = (gIdx) => {
    const grupos = getComboGrupos();
    grupos.splice(gIdx, 1);
    renderComboGrupos();
  };
  window.addOpcaoComboGrupo = (gIdx) => {
    const grupos = getComboGrupos();
    if (!grupos[gIdx]) return;
    if (!Array.isArray(grupos[gIdx].opcoes)) grupos[gIdx].opcoes = [];
    grupos[gIdx].opcoes.push({
      produto_item_id: '',
      preco_adicional: 0,
      ativo: true
    });
    renderComboGrupos();
  };
  window.updateComboOpcaoProd = (gIdx, opIdx, prodId) => {
    const grupos = getComboGrupos();
    if (grupos[gIdx]?.opcoes?.[opIdx]) {
      grupos[gIdx].opcoes[opIdx].produto_item_id = prodId;
    }
  };
  window.updateComboOpcaoPreco = (gIdx, opIdx, preco) => {
    const grupos = getComboGrupos();
    if (grupos[gIdx]?.opcoes?.[opIdx]) {
      grupos[gIdx].opcoes[opIdx].preco_adicional = Math.max(0, parseFloat(preco) || 0);
    }
  };
  window.removerComboOpcao = (gIdx, opIdx) => {
    const grupos = getComboGrupos();
    if (grupos[gIdx]?.opcoes) {
      grupos[gIdx].opcoes.splice(opIdx, 1);
      renderComboGrupos();
    }
  };

  function renderFichaTable() {
    const el = productsEls();
    if (!el.tbodyFichaInsumos) return;
    const activeFichaItens = getFichaItens();

    if (!activeFichaItens || activeFichaItens.length === 0) {
      el.tbodyFichaInsumos.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--admin-text-sub); padding: 12px;">Nenhum insumo na ficha técnica.</td></tr>`;
    } else {
      el.tbodyFichaInsumos.innerHTML = activeFichaItens
        .map((item, idx) => {
          const custoUnit = Number(item.custo_medio ?? item.custo_unitario_medio ?? 0);
          const subtotal = Number(item.quantidade) * custoUnit;
          const un = item.unidade || item.unidade_medida || 'un';
          return `
          <tr style="border-bottom: 1px solid var(--admin-border2);">
            <td style="padding: 6px 8px; font-weight: 600;">${window.escapeHtml(item.nome)}</td>
            <td style="padding: 6px 8px;">${item.quantidade} ${un}</td>
            <td style="padding: 6px 8px;">R$ ${custoUnit.toFixed(2)}</td>
            <td style="padding: 6px 8px; font-weight: 600;">R$ ${subtotal.toFixed(2)}</td>
            <td style="padding: 6px 8px; text-align: right;">
              <button type="button" class="btn btn--icon btn--ghost" style="padding:2px 6px; font-size:12px;" aria-label="Remover ${window.escapeHtml(item.nome)} da ficha técnica" data-action="admin-remover-insumo-ficha" data-idx="${idx}">🗑️</button>
            </td>
          </tr>`;
        })
        .join('');
    }

    atualizarResumoFicha();
  }

  function atualizarResumoFicha() {
    const el = productsEls();
    const activeFichaItens = getFichaItens();
    const precoVenda = parseFloat(document.getElementById('produto-preco')?.value || '0');
    const custoManual = parseFloat(el.inputCustoManual?.value || '0');

    let custoTotal = 0;
    if (activeFichaItens.length > 0) {
      custoTotal = activeFichaItens.reduce((acc, item) => {
        return (
          acc +
          Number(item.quantidade) * Number(item.custo_medio ?? item.custo_unitario_medio ?? 0)
        );
      }, 0);
    } else if (!isNaN(custoManual) && custoManual > 0) {
      custoTotal = custoManual;
    }

    if (el.fichaResumoCusto) {
      el.fichaResumoCusto.textContent = `R$ ${custoTotal.toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })}`;
    }

    let margem = 0;
    if (precoVenda > 0 && custoTotal > 0) {
      margem = ((precoVenda - custoTotal) / precoVenda) * 100;
    }

    if (el.fichaResumoMargem) {
      el.fichaResumoMargem.textContent = `${margem.toFixed(1)}%`;
      el.fichaResumoMargem.className =
        'badge-estoque ' +
        (margem < 40
          ? 'badge-estoque--critico'
          : margem < 55
          ? 'badge-estoque--alerta'
          : 'badge-estoque--ok');
    }

    if (el.fichaAlertaMargem) {
      const margemMinima =
        window.cafeteriaConfig && window.cafeteriaConfig.ficha_margem_minima_percentual
          ? Number(window.cafeteriaConfig.ficha_margem_minima_percentual)
          : window._margemMinimaFicha || 50;

      if (precoVenda > 0 && custoTotal > 0 && margem < margemMinima) {
        el.fichaAlertaMargem.style.display = 'block';
      } else {
        el.fichaAlertaMargem.style.display = 'none';
      }
    }
  }

  window.removerInsumoFicha = function (index) {
    const itens = getFichaItens();
    itens.splice(index, 1);
    setFichaItens(itens);
    renderFichaTable();
  };

  function resetUploadUI() {
    const el = productsEls();
    el.idle.classList.remove('hidden');
    el.previewWrap.classList.add('hidden');
    el.info.style.display = 'none';
    el.dataInput.value = '';
    el.urlInput.value = '';
    el.fileInput.value = '';
  }

  function showPreview(dataUrl) {
    const el = productsEls();
    el.previewImg.src = dataUrl;
    el.idle.classList.add('hidden');
    el.previewWrap.classList.remove('hidden');
    el.dataInput.value = dataUrl;
  }

  async function processFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const el = productsEls();
    try {
      const result = await admin.compressImage(file, 'product');
      showPreview(result.dataUrl);
      if (el.infoDims) el.infoDims.textContent = `${result.width} × ${result.height}px`;
      if (el.infoSize) el.infoSize.textContent = `${result.format} • ${result.formattedOptimizedSize}`;
      if (el.infoSaving) {
        el.infoSaving.textContent = result.savedPercentage;
        el.infoSaving.style.display =
          result.originalSizeBytes > result.optimizedSizeBytes ? 'inline-block' : 'none';
      }
      if (el.info) el.info.style.display = 'flex';
    } catch (err) {
      console.error('Erro ao processar imagem do produto:', err);
      admin.toast('Erro', 'Não foi possível processar a imagem.', 'error');
    }
  }

  return {
    renderProdutoFaixasEPrecos,
    renderComboGrupos,
    renderFichaTable,
    atualizarResumoFicha,
    resetUploadUI,
    showPreview,
    processFile
  };
}
