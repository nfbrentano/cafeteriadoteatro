/* =========================================================
   ADMIN/PRODUCTS.JS — Gestão de Produtos
   ========================================================= */

import { escapeCSV } from '../utils/csv-export.js';

(function () {
  'use strict';

  const admin = window.cafeteriaAdmin;

  function productsEls() {
    return {
      tableBody:   document.getElementById('produtos-table-body'),
      filterCat:   document.getElementById('filter-categoria'),
      filterStatus: document.getElementById('filter-status'),
      search:      document.getElementById('search-produto'),
      btnNew:      document.getElementById('btn-novo-produto'),
      modal:       'modal-produto-overlay',
      form:        document.getElementById('form-produto'),
      selectCategoria: document.getElementById('produto-categoria'),
      btnSave:     document.getElementById('btn-salvar-produto'),
      // Upload
      zone:        document.getElementById('upload-zone'),
      fileInput:   document.getElementById('produto-imagem-file'),
      idle:        document.getElementById('upload-idle'),
      previewWrap: document.getElementById('upload-preview-wrap'),
      previewImg:  document.getElementById('upload-preview-img'),
      info:        document.getElementById('upload-info'),
      infoDims:    document.getElementById('upload-info-dims'),
      infoSize:    document.getElementById('upload-info-size'),
      infoSaving:  document.getElementById('upload-info-saving'),
      dataInput:   document.getElementById('produto-imagem-data'),
      urlInput:    document.getElementById('produto-imagem'),
      btnChange:   document.getElementById('btn-change-img'),
      btnRemove:   document.getElementById('btn-remove-img'),
      // Adicionais
      cbPermiteAdd: document.getElementById('produto-ativo-adicionais'),
      fieldVinculos: document.getElementById('field-produto-vinculos-adicionais'),
      wrapAdicionais: document.getElementById('produto-adicionais-wrap'),
      // Estoque
      selectEstoqueItem: document.getElementById('produto-estoque-item-id'),
      // Ficha Técnica (CAF-000032)
      inputCustoManual: document.getElementById('produto-custo-manual'),
      selectFichaInsumo: document.getElementById('ficha-insumo-select'),
      inputFichaQtd: document.getElementById('ficha-insumo-qtd'),
      btnAddFichaInsumo: document.getElementById('btn-add-ficha-insumo'),
      tbodyFichaInsumos: document.getElementById('ficha-insumos-body'),
      fichaResumoCusto: document.getElementById('ficha-resumo-custo'),
      fichaResumoMargem: document.getElementById('ficha-resumo-margem'),
      fichaAlertaMargem: document.getElementById('ficha-alerta-margem'),
      // Combos (CAF-000110)
      selectTipoMontagem: document.getElementById('produto-tipo-montagem'),
      fieldComboGrupos: document.getElementById('field-produto-combo-grupos'),
      containerComboGrupos: document.getElementById('combo-grupos-container'),
      btnAddComboGrupo: document.getElementById('btn-add-combo-grupo')
    };
  }

  let activeFichaItens = [];
  let activeComboGrupos = [];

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
      .filter(pf => produtoId && String(pf.produto_id) === String(produtoId));
    const precoMap = new Map(precosExistentes.map(pf => [String(pf.faixa_id), pf.preco]));
    const esc = window.escapeHtml || (s => String(s || ''));

    faixasWrap.innerHTML = faixas.map(f => `
      <label style="font-size:12px;display:flex;align-items:center;gap:4px;">
        <input type="checkbox" name="produto-faixa" value="${f.id}" ${selSet.has(String(f.id)) ? 'checked' : ''} />
        ${esc(f.nome)}
      </label>
    `).join('');

    precosWrap.innerHTML = faixas.map(f => {
      const val = precoMap.has(String(f.id)) ? Number(precoMap.get(String(f.id))).toFixed(2) : '';
      return `
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="font-size:12px;min-width:140px;">Preço "${esc(f.nome)}":</span>
          <input type="number" class="field__input produto-preco-faixa-input" data-faixa-id="${f.id}" step="0.01" min="0" placeholder="Padrão" value="${val}" style="max-width:120px;min-height:34px;padding:4px 8px;font-size:13px;" />
        </div>
      `;
    }).join('');
  }

  // --- Gestão de Combos (CAF-000110) ---
  function renderComboGrupos() {
    const el = productsEls();
    if (!el.containerComboGrupos) return;

    if (!activeComboGrupos || activeComboGrupos.length === 0) {
      el.containerComboGrupos.innerHTML = `
        <div style="text-align: center; color: var(--admin-text-sub); padding: 16px; border: 1px dashed var(--admin-border2, #475569); border-radius: var(--radius-sm, 6px);">
          Nenhum grupo de escolha configurado. Clique em "+ Adicionar Grupo" acima para definir as etapas do combo (ex: Bebida, Salgado, Sobremesa).
        </div>
      `;
      return;
    }

    const currentProdId = document.getElementById('produto-id')?.value;
    const todosProds = (admin.appData?.produtos || []).filter(p => p.id !== currentProdId);

    el.containerComboGrupos.innerHTML = activeComboGrupos.map((g, gIdx) => {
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

          <!-- Opções do grupo -->
          <div style="background: rgba(0,0,0,0.15); border-radius: 6px; padding: 8px; margin-top: 6px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
              <span style="font-size:11px; font-weight:700; color:var(--admin-text-sub); text-transform:uppercase;">Produtos da Etapa</span>
              <button type="button" class="btn btn--secondary btn--sm" style="font-size:11px; padding:2px 8px; min-height:28px;" data-action="combo-add-opcao" data-gidx="${gIdx}">+ Adicionar Produto</button>
            </div>
            ${opcoes.length === 0 ? `<div style="font-size:11px; color:var(--admin-text-sub); text-align:center; padding:6px;">Nenhum produto vinculado.</div>` : ''}
            <div style="display:flex; flex-direction:column; gap:6px;">
              ${opcoes.map((op, opIdx) => {
                const selId = op.produto_item_id || op.produto_id || '';
                return `
                  <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; background:var(--admin-bg, #0f172a); padding:4px 8px; border-radius:4px; border:1px solid var(--admin-border2, #334155);" data-op-idx="${opIdx}">
                    <select class="field__select opcao-prod-select" style="flex:2; min-width:160px; min-height:32px; font-size:12px; padding:2px 6px;" data-change="combo-opcao-prod" data-gidx="${gIdx}" data-opidx="${opIdx}">
                      <option value="">Selecione um produto...</option>
                      ${todosProds.map(p => `
                        <option value="${p.id}" ${String(p.id) === String(selId) ? 'selected' : ''}>
                          ${window.escapeHtml(p.nome)} (R$ ${Number(p.preco || 0).toFixed(2)})
                        </option>
                      `).join('')}
                    </select>
                    <div style="display:flex; align-items:center; gap:4px;">
                      <span style="font-size:11px; color:var(--admin-text-sub);">+ R$</span>
                      <input type="number" step="0.50" min="0" class="field__input opcao-preco-input" value="${op.preco_adicional || 0}" placeholder="0,00" style="width:75px; min-height:32px; font-size:12px; padding:2px 6px;" data-change="combo-opcao-preco" data-gidx="${gIdx}" data-opidx="${opIdx}" title="Acréscimo no preço do combo para esta opção" />
                    </div>
                    <button type="button" class="btn btn--icon btn--ghost" style="padding:2px 6px; font-size:11px; color:#ef4444;" aria-label="Remover opção ${opIdx + 1} da etapa ${window.escapeHtml(g.nome || '')}" data-action="combo-remover-opcao" data-gidx="${gIdx}" data-opidx="${opIdx}" title="Remover Opção">✕</button>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  window.updateComboGrupoNome = (gIdx, val) => {
    if (activeComboGrupos[gIdx]) activeComboGrupos[gIdx].nome = val;
  };
  window.updateComboGrupoMin = (gIdx, val) => {
    if (activeComboGrupos[gIdx]) activeComboGrupos[gIdx].min_escolhas = Math.max(0, parseInt(val, 10) || 0);
  };
  window.updateComboGrupoMax = (gIdx, val) => {
    if (activeComboGrupos[gIdx]) activeComboGrupos[gIdx].max_escolhas = Math.max(1, parseInt(val, 10) || 1);
  };
  window.removerComboGrupo = (gIdx) => {
    activeComboGrupos.splice(gIdx, 1);
    renderComboGrupos();
  };
  window.addOpcaoComboGrupo = (gIdx) => {
    if (!activeComboGrupos[gIdx]) return;
    if (!Array.isArray(activeComboGrupos[gIdx].opcoes)) activeComboGrupos[gIdx].opcoes = [];
    activeComboGrupos[gIdx].opcoes.push({
      produto_item_id: '',
      preco_adicional: 0,
      ativo: true
    });
    renderComboGrupos();
  };
  window.updateComboOpcaoProd = (gIdx, opIdx, prodId) => {
    if (activeComboGrupos[gIdx]?.opcoes?.[opIdx]) {
      activeComboGrupos[gIdx].opcoes[opIdx].produto_item_id = prodId;
    }
  };
  window.updateComboOpcaoPreco = (gIdx, opIdx, preco) => {
    if (activeComboGrupos[gIdx]?.opcoes?.[opIdx]) {
      activeComboGrupos[gIdx].opcoes[opIdx].preco_adicional = Math.max(0, parseFloat(preco) || 0);
    }
  };
  window.removerComboOpcao = (gIdx, opIdx) => {
    if (activeComboGrupos[gIdx]?.opcoes) {
      activeComboGrupos[gIdx].opcoes.splice(opIdx, 1);
      renderComboGrupos();
    }
  };

  // --- Renderização ---
  window.renderProdutos = function() {
    populateFilters();
    renderTable();
  };

  function populateFilters() {
    const el = productsEls();
    const cur = el.filterCat.value;
    const cats = admin.appData.categorias || [];
    el.filterCat.innerHTML = '<option value="">Todas as categorias</option>' + 
      cats.map(c => `<option value="${c.id}" ${cur === c.id ? 'selected' : ''}>${c.icone} ${c.nome}</option>`).join('');
    
    // Além do filtro, popular o select do modal
    if (el.selectCategoria) {
      const curModal = el.selectCategoria.value;
      el.selectCategoria.innerHTML = '<option value="">Selecione...</option>' + 
        cats.map(c => `<option value="${c.id}" ${curModal === c.id ? 'selected' : ''}>${c.icone} ${c.nome}</option>`).join('');
    }
  }

  function renderTable() {
    const el = productsEls();
    const catF    = el.filterCat.value;
    const statusF = el.filterStatus.value;
    const search  = (el.search.value || '').toLowerCase();

    const produtos = admin.appData.produtos || [];
    let filtered = produtos.filter(p => {
      const pCatId = p.categoria_id || p.categoriaId; // Compatibilidade
      if (catF    && pCatId !== catF) return false;
      if (statusF === 'ativo' && !p.ativo)  return false;
      if (statusF === 'inativo' && p.ativo) return false;
      return true;
    });

    if (search) {
      if (window.SmartSearch?.filterProducts) {
        filtered = window.SmartSearch.filterProducts(filtered, search);
      } else {
        filtered = filtered.filter(p => p.nome.toLowerCase().includes(search));
      }
    }

    if (filtered.length === 0) {
      el.tableBody.innerHTML = `<tr><td colspan="7"><div class="empty-state">🍽️<br>Nenhum produto encontrado</div></td></tr>`;
      return;
    }

      const cats = admin.appData.categorias || [];
      const estoqueItens = admin.appData.estoqueItens || [];

      el.tableBody.innerHTML = filtered.map(p => {
        const pCatId = p.categoria_id || p.categoriaId;
        const cat = cats.find(c => c.id === pCatId);
        const preco = Number(p.preco || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
        const badgesHTML = (p.badges || []).map(b => `<span class="badge-mini badge-mini--${b}">${b}</span>`).join(' ');

        const tempoProprio = (p.tempo_alvo_min !== null && p.tempo_alvo_min !== undefined && p.tempo_alvo_min !== '');
        const tempoVal = tempoProprio ? p.tempo_alvo_min : (cat?.tempo_alvo_min || 15);
        const tempoAlvoHtml = tempoProprio
          ? `<strong title="Tempo alvo específico deste produto">⏱️ ${tempoVal} min</strong>`
          : `<span style="color:var(--admin-text-dim)" title="Herdado da categoria ${cat ? cat.nome : ''}">⏱️ ${tempoVal} min <small>(cat)</small></span>`;

        let stockBadge = '';
        if (p.estoque_item_id) {
          const estItem = estoqueItens.find(i => String(i.id) === String(p.estoque_item_id));
          if (estItem) {
            const saldo = Number(estItem.quantidade ?? estItem.saldo_atual ?? 0);
            const min = Number(estItem.estoque_minimo || 0);
            const un = estItem.unidade || estItem.unidade_medida || 'un';
            if (saldo <= 0) {
              stockBadge = `<span class="badge-estoque badge-estoque--critico" title="Estoque zerado ou negativo">Estoque: ${saldo} ${un}</span>`;
            } else if (saldo <= min) {
              stockBadge = `<span class="badge-estoque badge-estoque--alerta" title="Estoque no limite mínimo">Estoque: ${saldo} ${un}</span>`;
            } else {
              stockBadge = `<span class="badge-estoque badge-estoque--ok" title="Estoque regular">Estoque: ${saldo} ${un}</span>`;
            }
          } else {
            stockBadge = `<span class="badge-estoque" style="background:rgba(255,255,255,0.06);color:var(--admin-text-sub);" title="Item de estoque vinculado">📦 Vinculado</span>`;
          }
        }

        // Cálculo de Custo e Margem para exibição na tabela (CAF-000032)
        const allFichas = admin.appData.fichasTecnicas || [];
        const prodFichas = allFichas.filter(f => f.produto_id === p.id);
        let custoProd = 0;
        let temCusto = false;

        if (prodFichas.length > 0) {
          custoProd = prodFichas.reduce((acc, f) => {
            const ei = f.estoque_itens || (estoqueItens || []).find(i => String(i.id) === String(f.estoque_item_id));
            return acc + (Number(f.quantidade || 0) * Number(ei?.custo_medio ?? ei?.custo_unitario_medio ?? 0));
          }, 0);
          temCusto = true;
        } else if (p.preco_custo_manual !== null && p.preco_custo_manual !== undefined && p.preco_custo_manual !== '') {
          custoProd = Number(p.preco_custo_manual);
          temCusto = true;
        } else if (p.estoque_item_id) {
          const ei = (estoqueItens || []).find(i => String(i.id) === String(p.estoque_item_id));
          if (ei) {
            custoProd = Number(ei.custo_medio ?? ei.custo_unitario_medio ?? 0);
            temCusto = true;
          }
        }

        let marginBadge = '';
        if (temCusto && custoProd > 0 && Number(p.preco) > 0) {
          const margem = ((Number(p.preco) - custoProd) / Number(p.preco)) * 100;
          let margemClass = 'badge-estoque--ok';
          if (margem < 40) margemClass = 'badge-estoque--critico';
          else if (margem < 55) margemClass = 'badge-estoque--alerta';

          marginBadge = `<div style="margin-top:3px; font-size:11px;">
            <span style="color:var(--admin-text-sub);">Custo: R$ ${custoProd.toFixed(2)}</span> · 
            <span class="badge-estoque ${margemClass}" title="Margem de lucro bruto estimada">${margem.toFixed(0)}% margem</span>
          </div>`;
        }

        return `
          <tr>
            <td class="td-name">${p.nome}</td>
            <td><span style="color:var(--admin-text-dim)">${cat ? cat.icone + ' ' + cat.nome : pCatId}</span></td>
            <td class="td-price">R$ ${preco}${marginBadge}</td>
            <td>${tempoAlvoHtml}</td>
            <td><div class="td-badges">${badgesHTML || '—'}</div></td>
            <td>
              ${p.ativo ? '<span class="status-pill status-pill--ativo">Ativo</span>' : '<span class="status-pill status-pill--inativo">Inativo</span>'}
              ${p.disponivel === false ? '<span class="status-pill" style="background:#e74c3c;color:white;font-size:0.7em;">Esgotado</span>' : ''}
              ${stockBadge ? `<div style="margin-top:4px;">${stockBadge}</div>` : ''}
            </td>
            <td>
              <div class="td-actions">
                <button class="btn btn--icon btn--ghost" aria-label="Editar ${window.escapeHtml(p.nome)}" data-action="admin-open-produto-modal" data-id="${p.id}">✏️</button>
                <button class="btn btn--icon btn--danger" aria-label="Excluir ${window.escapeHtml(p.nome)}" data-action="admin-delete-produto" data-id="${p.id}">🗑️</button>
              </div>
            </td>
          </tr>`;
      }).join('');
  }

  // --- Adicionais ---
  async function renderAdicionaisCheckboxes(produtoId) {
    const el = productsEls();
    if (!el.wrapAdicionais) return;

    // Assegurar dados
    if (!admin.appData.adicionais || admin.appData.adicionais.length === 0) {
      try { admin.appData.adicionais = await window.cafeteriaDB.adicionais.all(); } catch(e){}
    }
    if (!admin.appData.vinculos_adicionais || admin.appData.vinculos_adicionais.length === 0) {
      try { admin.appData.vinculos_adicionais = await window.cafeteriaDB.adicionais.vinculos(); } catch(e){}
    }

    const allAds = admin.appData.adicionais || [];
    const allVincs = admin.appData.vinculos_adicionais || [];
    
    const catId = el.selectCategoria.value;
    
    // Adicionais herdados da categoria
    const inheritedAddons = allVincs.filter(v => v.categoria_id === catId).map(v => v.adicional_id);
    // Adicionais marcados diretamente no produto
    const directAddons = allVincs.filter(v => v.produto_id === produtoId).map(v => v.adicional_id);

    el.wrapAdicionais.innerHTML = allAds.map(a => {
      const isInherited = inheritedAddons.includes(a.id);
      const isDirect = directAddons.includes(a.id);
      
      let checked = '';
      let disabled = '';
      let title = '';
      let style = 'display: block; margin-bottom: 4px;';
      let extraText = '';

      if (isInherited) {
        checked = 'checked';
        disabled = 'disabled';
        title = 'Herdado da categoria';
        style += ' opacity: 0.7;';
        extraText = ' <span style="font-size:0.8em; color:var(--text-muted)">(Herdado)</span>';
      } else if (isDirect) {
        checked = 'checked';
      }

      return `
        <label class="badge-check" style="${style}" title="${title}">
          <input type="checkbox" name="vinculo_adicional_produto" value="${a.id}" ${checked} ${disabled}>
          ${window.escapeHtml(a.nome)} ${extraText}
        </label>
      `;
    }).join('');
  }

  // --- Ficha Técnica Helpers (CAF-000032) ---
  function renderFichaTable() {
    const el = productsEls();
    if (!el.tbodyFichaInsumos) return;

    if (!activeFichaItens || activeFichaItens.length === 0) {
      el.tbodyFichaInsumos.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--admin-text-sub); padding: 12px;">Nenhum insumo na ficha técnica.</td></tr>`;
    } else {
      el.tbodyFichaInsumos.innerHTML = activeFichaItens.map((item, idx) => {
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
      }).join('');
    }

    atualizarResumoFicha();
  }

  function atualizarResumoFicha() {
    const el = productsEls();
    const precoVenda = parseFloat(document.getElementById('produto-preco')?.value || '0');
    const custoManual = parseFloat(el.inputCustoManual?.value || '0');

    let custoTotal = 0;
    if (activeFichaItens.length > 0) {
      custoTotal = activeFichaItens.reduce((acc, item) => {
        return acc + (Number(item.quantidade) * Number(item.custo_medio ?? item.custo_unitario_medio ?? 0));
      }, 0);
    } else if (!isNaN(custoManual) && custoManual > 0) {
      custoTotal = custoManual;
    }

    if (el.fichaResumoCusto) {
      el.fichaResumoCusto.textContent = `R$ ${custoTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    let margem = 0;
    if (precoVenda > 0 && custoTotal > 0) {
      margem = ((precoVenda - custoTotal) / precoVenda) * 100;
    }

    if (el.fichaResumoMargem) {
      el.fichaResumoMargem.textContent = `${margem.toFixed(1)}%`;
      el.fichaResumoMargem.className = 'badge-estoque ' + (margem < 40 ? 'badge-estoque--critico' : (margem < 55 ? 'badge-estoque--alerta' : 'badge-estoque--ok'));
    }

    if (el.fichaAlertaMargem) {
      const margemMinima = (window.cafeteriaConfig && window.cafeteriaConfig.ficha_margem_minima_percentual)
        ? Number(window.cafeteriaConfig.ficha_margem_minima_percentual)
        : (window._margemMinimaFicha || 50);

      if (precoVenda > 0 && custoTotal > 0 && margem < margemMinima) {
        el.fichaAlertaMargem.style.display = 'block';
      } else {
        el.fichaAlertaMargem.style.display = 'none';
      }
    }
  }

  window.removerInsumoFicha = function(index) {
    activeFichaItens.splice(index, 1);
    renderFichaTable();
  };

  // --- Modal e CRUD ---
  window.openProdutoModal = async function(id) {
    const el = productsEls();
    const isEdit = !!id;
    document.getElementById('modal-produto-title').textContent = isEdit ? 'Editar Produto' : 'Novo Produto';
    document.getElementById('produto-id').value = id || '';
    el.form.reset();
    resetUploadUI();
    populateFilters(); // Para garantir categorias atualizadas no select

    let p = null;
    const inputTempoAlvo = document.getElementById('produto-tempo-alvo');

    function updateTempoAlvoPlaceholder() {
      if (!inputTempoAlvo) return;
      const catId = document.getElementById('produto-categoria')?.value;
      const cat = (admin.appData.categorias || []).find(c => c.id === catId);
      const catTempo = cat ? (cat.tempo_alvo_min || 15) : 15;
      inputTempoAlvo.placeholder = `Herda da categoria (${catTempo} min)`;
      const hint = document.getElementById('hint-produto-tempo-alvo');
      if (hint) {
        hint.textContent = catId 
          ? `Se vazio, herdará ${catTempo} min da categoria "${cat ? cat.nome : ''}".` 
          : 'Se vazio, herdará o tempo alvo padrão da categoria selecionada.';
      }
    }

    // Popular opções de estoque
    if (el.selectEstoqueItem || el.selectFichaInsumo) {
      if (!admin.appData.estoqueItens || admin.appData.estoqueItens.length === 0) {
        try {
          admin.appData.estoqueItens = await window.cafeteriaDB.estoque.allItens();
        } catch(e) {}
      }
      const itens = admin.appData.estoqueItens || [];
      if (el.selectEstoqueItem) {
        el.selectEstoqueItem.innerHTML = '<option value="">-- Sem controle de revenda direta --</option>' +
          itens.map(i => {
            const s = i.quantidade ?? i.saldo_atual ?? 0;
            const u = i.unidade || i.unidade_medida || 'un';
            return `<option value="${i.id}">${window.escapeHtml(i.nome)} (Saldo: ${s} ${u})</option>`;
          }).join('');
      }
      if (el.selectFichaInsumo) {
        el.selectFichaInsumo.innerHTML = '<option value="">Selecione um insumo...</option>' +
          itens.map(i => {
            const u = i.unidade || i.unidade_medida || 'un';
            const c = Number(i.custo_medio ?? i.custo_unitario_medio ?? 0);
            return `<option value="${i.id}" data-un="${u}" data-custo="${c}">${window.escapeHtml(i.nome)} (${u} · Custo: R$ ${c.toFixed(2)})</option>`;
          }).join('');
      }
    }

    if (isEdit) {
      p = admin.appData.produtos.find(x => x.id === id);
      if (p) {
        document.getElementById('produto-nome').value = p.nome;
        document.getElementById('produto-categoria').value = p.categoria_id || p.categoriaId;
        document.getElementById('produto-preco').value = p.preco;
        document.getElementById('produto-descricao').value = p.descricao || '';
        document.getElementById('produto-ativo').checked = !!p.ativo;
        document.getElementById('produto-disponivel').checked = p.disponivel !== false;
        if (el.inputCustoManual) {
          el.inputCustoManual.value = (p.preco_custo_manual !== null && p.preco_custo_manual !== undefined) ? p.preco_custo_manual : '';
        }
        if (inputTempoAlvo) {
          inputTempoAlvo.value = (p.tempo_alvo_min !== null && p.tempo_alvo_min !== undefined) ? p.tempo_alvo_min : '';
        }
        if (el.cbPermiteAdd) el.cbPermiteAdd.checked = !!p.permite_adicionais;
        if (el.selectEstoqueItem) el.selectEstoqueItem.value = p.estoque_item_id ? String(p.estoque_item_id) : '';
        const inputAntec = document.getElementById('produto-antecedencia-horas');
        const cbEncomenda = document.getElementById('produto-apenas-encomenda');
        const cbExpresso = document.getElementById('produto-expresso');
        if (inputAntec) inputAntec.value = Number(p.antecedencia_min_horas || 0);
        if (cbEncomenda) cbEncomenda.checked = Boolean(p.apenas_encomenda);
        if (cbExpresso) cbExpresso.checked = Boolean(p.expresso);
        renderProdutoFaixasEPrecos(id, p.disponivel_em_faixas || []);
        
        // Badges
        (p.badges || []).forEach(b => {
          const cb = document.getElementById('badge-' + b);
          if (cb) cb.checked = true;
        });

        // Imagem
        if (p.imagem_url) {
          if (p.imagem_url.startsWith('data:')) {
            showPreview(p.imagem_url);
          } else {
            el.urlInput.value = p.imagem_url;
            el.dataInput.value = p.imagem_url;
          }
        }

        // Carrega Ficha Técnica do Produto
        try {
          const fichas = await window.cafeteriaDB.fichasTecnicas.getByProduto(id);
          activeFichaItens = (fichas || []).map(f => {
            const ei = f.estoque_itens || (admin.appData.estoqueItens || []).find(i => String(i.id) === String(f.estoque_item_id));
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
          });
        } catch(e) {
          activeFichaItens = [];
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
      renderProdutoFaixasEPrecos(null, []);
      if (cbEncomenda) cbEncomenda.checked = false;
      activeFichaItens = [];
    }

    // Dados Fiscais (CAF-000124)
    const inputNcm = document.getElementById('produto-ncm');
    const inputCfop = document.getElementById('produto-cfop');
    const inputCsosn = document.getElementById('produto-csosn');
    if (inputNcm) inputNcm.value = (isEdit && p?.ncm) ? p.ncm : '';
    if (inputCfop) inputCfop.value = (isEdit && p?.cfop) ? p.cfop : '';
    if (inputCsosn) inputCsosn.value = (isEdit && p?.csosn) ? p.csosn : '';

    renderFichaTable();

    // Combos (CAF-000110)
    const tipoMontagem = (isEdit && p?.tipo_montagem) ? p.tipo_montagem : 'padrao';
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

    activeComboGrupos = [];
    if (isEdit && id && tipoMontagem === 'combo' && window.cafeteriaDB?.combos?.getByProduto) {
      try {
        activeComboGrupos = await window.cafeteriaDB.combos.getByProduto(id);
      } catch (err) {
        console.error('Erro ao carregar combos:', err);
        activeComboGrupos = [];
      }
    }
    renderComboGrupos();

    // Grupos de opções (CAF-000143)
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
    const preco_custo_manual = el.inputCustoManual?.value ? parseFloat(el.inputCustoManual.value) : null;
    const descricao = document.getElementById('produto-descricao').value;
    const ativo = document.getElementById('produto-ativo').checked;
    const disponivel = document.getElementById('produto-disponivel').checked;
    const permite_adicionais = el.cbPermiteAdd ? el.cbPermiteAdd.checked : false;
    const estoque_item_id = el.selectEstoqueItem?.value ? parseInt(el.selectEstoqueItem.value, 10) : null;
    const antecedencia_min_horas = Math.max(0, parseInt(document.getElementById('produto-antecedencia-horas')?.value, 10) || 0);
    const apenas_encomenda = Boolean(document.getElementById('produto-apenas-encomenda')?.checked);
    const tempoAlvoStr = document.getElementById('produto-tempo-alvo')?.value.trim();
    const tempo_alvo_min = tempoAlvoStr ? parseInt(tempoAlvoStr, 10) : null;
    const catSelecionada = (admin.appData?.categorias || []).find(c => String(c.id) === String(categoria_id));
    const isEdit = Boolean(document.getElementById('produto-id')?.value);
    const cbExpressoEl = document.getElementById('produto-expresso');
    // D01: se usuário não marcou manualmente na criação, sugere expresso quando <= 5 min ou categoria bar
    const expresso = cbExpressoEl
      ? Boolean(cbExpressoEl.checked || (!isEdit && ((tempo_alvo_min !== null && tempo_alvo_min <= 5) || catSelecionada?.estacao === 'bar')))
      : false;
    const disponivel_em_faixas = Array.from(document.querySelectorAll('input[name="produto-faixa"]:checked')).map(cb => cb.value);
    const precosFaixaPayload = Array.from(document.querySelectorAll('.produto-preco-faixa-input')).map(inp => ({
      faixa_id: inp.dataset.faixaId,
      preco: inp.value
    }));
    const ncm = (document.getElementById('produto-ncm')?.value || '').replace(/\D/g, '').slice(0, 8) || null;
    const cfop = (document.getElementById('produto-cfop')?.value || '').replace(/\D/g, '').slice(0, 4) || null;
    const csosn = (document.getElementById('produto-csosn')?.value || '').replace(/\D/g, '').slice(0, 4) || null;
    
    if (admin.validarCampos && !admin.validarCampos([
      { id: 'produto-nome', erro: 'err-produto-nome', valido: !!nome, mensagem: 'Informe o nome do produto.' },
      { id: 'produto-categoria', erro: 'err-produto-categoria', valido: !!categoria_id, mensagem: 'Selecione uma categoria.' },
      { id: 'produto-preco', erro: 'err-produto-preco', valido: !isNaN(preco), mensagem: 'Informe o preço.' }
    ])) return;

    if (!nome || !categoria_id || isNaN(preco)) {
      return admin.toast('Erro', 'Preencha os campos obrigatórios (*)', 'error');
    }

    const badges = Array.from(document.querySelectorAll('input[name="badges"]:checked')).map(cb => cb.value);
    const tipo_montagem = el.selectTipoMontagem ? el.selectTipoMontagem.value : 'padrao';

    if (tipo_montagem === 'combo') {
      if (!activeComboGrupos || activeComboGrupos.length === 0) {
        return admin.toast('Erro', 'Um produto do tipo Combo deve ter ao menos 1 etapa/grupo configurada.', 'error');
      }
      for (const g of activeComboGrupos) {
        if (!g.nome || !g.nome.trim()) {
          return admin.toast('Erro', 'Todas as etapas do combo devem ter um nome.', 'error');
        }
        const opsValidas = (g.opcoes || []).filter(o => o.produto_item_id || o.produto_id);
        if (opsValidas.length === 0) {
          return admin.toast('Erro', `Adicione ao menos 1 produto na etapa "${g.nome}".`, 'error');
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
      await window.cafeteriaDB.products.upsert({
        id, nome, categoria_id, preco, descricao, ativo, badges, disponivel,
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
      }, imageBlob);

      // Salva Ficha Técnica (CAF-000032)
      await window.cafeteriaDB.fichasTecnicas.saveFichaProduto(id, activeFichaItens);

      // Salva Grupos de Combo (CAF-000110)
      if (tipo_montagem === 'combo' && window.cafeteriaDB?.combos?.saveGrupos) {
        await window.cafeteriaDB.combos.saveGrupos(id, activeComboGrupos);
      }

      // Salva Grupos de Opções (CAF-000143), depois da ficha base
      await window.cafeteriaOpcoesAdmin?.salvar(id);

      // Salva Preços por Faixa de Horário (CAF-000151)
      if (window.cafeteriaDB?.faixasHorario?.salvarPrecosProduto) {
        await window.cafeteriaDB.faixasHorario.salvarPrecosProduto(id, precosFaixaPayload);
      }
      
      // Salva Vínculos de Adicionais Diretos
      if (permite_adicionais && el.wrapAdicionais) {
        const directVinculos = [];
        const checkboxes = el.wrapAdicionais.querySelectorAll('input[name="vinculo_adicional_produto"]:checked:not(:disabled)');
        checkboxes.forEach(chk => {
          directVinculos.push({ adicional_id: chk.value, produto_id: id });
        });
        await window.cafeteriaDB.products.upsertAdicionaisVinculos(id, directVinculos);
        
        // Atualiza cache de vinculos
        try { admin.appData.vinculos_adicionais = await window.cafeteriaDB.adicionais.vinculos(); } catch(e){}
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

  window.deleteProduto = async function(id) {
    const p = admin.appData.produtos.find(x => x.id === id);
    if (!p) return;
    const ok = await admin.confirm({ title: 'Excluir?', msg: `Deseja remover "${p.nome}"?`, okLabel: 'Excluir' });
    if (!ok) return;

    try {
      await window.cafeteriaDB.products.delete(id);
      admin.toast('Removido', 'Produto excluído.', 'info');
      await admin.loadData();
    } catch (err) {
      console.error(err);
      admin.toast('Erro', 'Falha ao excluir.', 'error');
    }
  };

  // --- Upload Helpers ---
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
        el.infoSaving.style.display = result.originalSizeBytes > result.optimizedSizeBytes ? 'inline-block' : 'none';
      }
      if (el.info) el.info.style.display = 'flex';
    } catch (err) {
      console.error('Erro ao processar imagem do produto:', err);
      admin.toast('Erro', 'Não foi possível processar a imagem.', 'error');
    }
  }

  // --- Event Bindings ---
  document.addEventListener('DOMContentLoaded', () => {
    const els = productsEls();
    if (!els.tableBody) return;

    els.filterCat.addEventListener('change', renderTable);
    els.filterStatus.addEventListener('change', renderTable);
    els.search.addEventListener('input', renderTable);
    els.btnNew.addEventListener('click', () => window.openProdutoModal());
    els.btnSave.addEventListener('click', saveProduto);

    // CAF-000117: Delegação de eventos de produtos e combos para eliminar handlers inline
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      if (action === 'admin-open-produto-modal') {
        const id = btn.getAttribute('data-id');
        if (typeof window.openProdutoModal === 'function') window.openProdutoModal(id);
      } else if (action === 'admin-delete-produto') {
        const id = btn.getAttribute('data-id');
        if (typeof window.deleteProduto === 'function') window.deleteProduto(id);
      } else if (action === 'admin-remover-insumo-ficha') {
        const idx = Number(btn.getAttribute('data-idx'));
        if (typeof window.removerInsumoFicha === 'function') window.removerInsumoFicha(idx);
      } else if (action === 'combo-remover-grupo') {
        const gIdx = Number(btn.getAttribute('data-gidx'));
        if (typeof window.removerComboGrupo === 'function') window.removerComboGrupo(gIdx);
      } else if (action === 'combo-add-opcao') {
        const gIdx = Number(btn.getAttribute('data-gidx'));
        if (typeof window.addOpcaoComboGrupo === 'function') window.addOpcaoComboGrupo(gIdx);
      } else if (action === 'combo-remover-opcao') {
        const gIdx = Number(btn.getAttribute('data-gidx'));
        const opIdx = Number(btn.getAttribute('data-opidx'));
        if (typeof window.removerComboOpcao === 'function') window.removerComboOpcao(gIdx, opIdx);
      }
    });

    document.addEventListener('change', (e) => {
      const input = e.target.closest('[data-change]');
      if (!input) return;
      const changeType = input.getAttribute('data-change');
      const gIdx = Number(input.getAttribute('data-gidx'));
      const val = input.value;
      if (changeType === 'combo-grupo-nome') {
        if (typeof window.updateComboGrupoNome === 'function') window.updateComboGrupoNome(gIdx, val);
      } else if (changeType === 'combo-grupo-min') {
        if (typeof window.updateComboGrupoMin === 'function') window.updateComboGrupoMin(gIdx, val);
      } else if (changeType === 'combo-grupo-max') {
        if (typeof window.updateComboGrupoMax === 'function') window.updateComboGrupoMax(gIdx, val);
      } else if (changeType === 'combo-opcao-prod') {
        const opIdx = Number(input.getAttribute('data-opidx'));
        if (typeof window.updateComboOpcaoProd === 'function') window.updateComboOpcaoProd(gIdx, opIdx, val);
      } else if (changeType === 'combo-opcao-preco') {
        const opIdx = Number(input.getAttribute('data-opidx'));
        if (typeof window.updateComboOpcaoPreco === 'function') window.updateComboOpcaoPreco(gIdx, opIdx, val);
      }
    });
    
    if (els.cbPermiteAdd && els.fieldVinculos) {
      els.cbPermiteAdd.addEventListener('change', (e) => {
        els.fieldVinculos.style.display = e.target.checked ? 'block' : 'none';
      });
    }

    if (els.selectCategoria) {
      els.selectCategoria.addEventListener('change', () => {
        const pId = document.getElementById('produto-id').value;
        renderAdicionaisCheckboxes(pId);
      });
    }

    // Ficha Técnica event bindings (CAF-000032)
    if (els.btnAddFichaInsumo) {
      els.btnAddFichaInsumo.addEventListener('click', () => {
        const insumoId = els.selectFichaInsumo.value;
        const qtd = parseFloat(els.inputFichaQtd.value);

        if (!insumoId) {
          return admin.toast('Atenção', 'Selecione um insumo para a ficha técnica.', 'warn');
        }
        if (isNaN(qtd) || qtd <= 0) {
          return admin.toast('Atenção', 'Informe uma quantidade válida maior que zero.', 'warn');
        }

        const estoqueItens = admin.appData.estoqueItens || [];
        const insumo = estoqueItens.find(i => String(i.id) === String(insumoId));
        if (!insumo) return;

        const existingIdx = activeFichaItens.findIndex(i => String(i.estoque_item_id) === String(insumoId));
        if (existingIdx >= 0) {
          activeFichaItens[existingIdx].quantidade = qtd;
        } else {
          const u = insumo.unidade || insumo.unidade_medida || 'un';
          const c = Number(insumo.custo_medio ?? insumo.custo_unitario_medio ?? 0);
          activeFichaItens.push({
            estoque_item_id: insumo.id,
            quantidade: qtd,
            nome: insumo.nome,
            unidade: u,
            unidade_medida: u,
            custo_medio: c,
            custo_unitario_medio: c
          });
        }

        els.inputFichaQtd.value = '';
        renderFichaTable();
      });
    }

    const inputPreco = document.getElementById('produto-preco');
    if (inputPreco) {
      inputPreco.addEventListener('input', atualizarResumoFicha);
    }
    if (els.inputCustoManual) {
      els.inputCustoManual.addEventListener('input', atualizarResumoFicha);
    }

    // Combos event bindings (CAF-000110)
    if (els.btnAddComboGrupo) {
      els.btnAddComboGrupo.addEventListener('click', () => {
        activeComboGrupos.push({
          nome: `Etapa ${activeComboGrupos.length + 1}`,
          min_escolhas: 1,
          max_escolhas: 1,
          opcoes: []
        });
        renderComboGrupos();
      });
    }

    // Upload zone
    els.zone.addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', (e) => processFile(e.target.files[0]));
    els.btnRemove.addEventListener('click', (e) => { e.stopPropagation(); resetUploadUI(); });
    els.urlInput.addEventListener('input', (e) => {
      const url = e.target.value.trim();
      if (url) {
        els.dataInput.value = url;
        els.idle.classList.remove('hidden');
        els.previewWrap.classList.add('hidden');
      }
    });

    // Drag-drop
    els.zone.addEventListener('dragover', (e) => { e.preventDefault(); els.zone.classList.add('drag-over'); });
    els.zone.addEventListener('dragleave', () => els.zone.classList.remove('drag-over'));
    els.zone.addEventListener('drop', (e) => {
      e.preventDefault();
      els.zone.classList.remove('drag-over');
      processFile(e.dataTransfer.files[0]);
    });

    // --- Exportação Avançada de Produtos (Excel e CSV) ---
    function getExportData() {
      const el = productsEls();
      const catF    = el.filterCat.value;
      const statusF = el.filterStatus.value;
      const search  = (el.search.value || '').toLowerCase();

      const produtos = admin.appData.produtos || [];
      const cats = admin.appData.categorias || [];
      const catMap = {};
      cats.forEach(c => { catMap[c.id] = c; });

      const filtered = produtos.filter(p => {
        const pCatId = p.categoria_id || p.categoriaId;
        if (catF    && pCatId !== catF) return false;
        if (statusF === 'ativo' && !p.ativo)  return false;
        if (statusF === 'inativo' && p.ativo) return false;
        if (search  && !p.nome.toLowerCase().includes(search)) return false;
        return true;
      });

      // Ordenar por categoria e ordem do produto
      filtered.sort((a, b) => {
        const catA = catMap[a.categoria_id || a.categoriaId]?.ordem ?? 999;
        const catB = catMap[b.categoria_id || b.categoriaId]?.ordem ?? 999;
        if (catA !== catB) return catA - catB;
        return (a.ordem || 0) - (b.ordem || 0);
      });

      return { filtered, catMap };
    }

    function exportProductsCSV() {
      const { filtered, catMap } = getExportData();
      if (filtered.length === 0) {
        admin.toast('Aviso', 'Nenhum produto para exportar com os filtros atuais.', 'warn');
        return;
      }

      const headers = [
        'ID',
        'Categoria',
        'Nome do Produto',
        'Preço (R$)',
        'Preço Numérico',
        'Disponível',
        'Ativo',
        'Tipo de Montagem',
        'Permite Adicionais',
        'Badges / Destaques',
        'Descrição',
        'URL da Imagem',
        'Ordem'
      ];

      const rows = [headers.map(h => escapeCSV(h)).join(';')];

      filtered.forEach(p => {
        const catObj = catMap[p.categoria_id || p.categoriaId];
        const catNome = catObj ? (catObj.icone ? catObj.icone + ' ' : '') + catObj.nome : (p.categoria_id || 'Sem Categoria');
        const precoFormatado = Number(p.preco || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const precoNum = Number(p.preco || 0).toFixed(2);
        const disponivel = p.disponivel !== false ? 'Sim' : 'Não';
        const ativo = p.ativo !== false ? 'Sim' : 'Não';
        const permiteAdd = p.permite_adicionais ? 'Sim' : 'Não';
        const badges = Array.isArray(p.badges) ? p.badges.join(', ') : (p.badges || '');

        rows.push([
          escapeCSV(p.id),
          escapeCSV(catNome),
          escapeCSV(p.nome),
          escapeCSV(precoFormatado),
          escapeCSV(precoNum),
          escapeCSV(disponivel),
          escapeCSV(ativo),
          escapeCSV(p.tipo_montagem || 'simples'),
          escapeCSV(permiteAdd),
          escapeCSV(badges),
          escapeCSV(p.descricao || ''),
          escapeCSV(p.imagem_url || ''),
          escapeCSV(p.ordem ?? '')
        ].join(';'));
      });

      const dataHoje = new Date().toISOString().split('T')[0];
      admin.downloadCSV(`produtos_${dataHoje}.csv`, rows.join('\r\n'));
      admin.toast('Sucesso', `${filtered.length} produtos exportados para CSV!`, 'success');
    }

    function exportProductsExcel() {
      const { filtered, catMap } = getExportData();
      if (filtered.length === 0) {
        admin.toast('Aviso', 'Nenhum produto para exportar com os filtros atuais.', 'warn');
        return;
      }

      const escapeXml = (str) => {
        if (!str) return '';
        return String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&apos;');
      };

      const xmlParts = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<?mso-application progid="Excel.Sheet"?>',
        '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"',
        ' xmlns:o="urn:schemas-microsoft-com:office:office"',
        ' xmlns:x="urn:schemas-microsoft-com:office:excel"',
        ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"',
        ' xmlns:html="http://www.w3.org/TR/REC-html40">',
        ' <Styles>',
        '  <Style ss:ID="Default" ss:Name="Normal">',
        '   <Alignment ss:Vertical="Center"/>',
        '   <Font ss:FontName="Calibri" ss:Size="11" ss:Color="#333333"/>',
        '  </Style>',
        '  <Style ss:ID="Header">',
        '   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>',
        '   <Borders>',
        '    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#633918"/>',
        '   </Borders>',
        '   <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>',
        '   <Interior ss:Color="#6F3F19" ss:Pattern="Solid"/>',
        '  </Style>',
        '  <Style ss:ID="Currency">',
        '   <NumberFormat ss:Format="&quot;R$&quot;\\ #,##0.00"/>',
        '   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>',
        '  </Style>',
        '  <Style ss:ID="Center">',
        '   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>',
        '  </Style>',
        '  <Style ss:ID="Bold">',
        '   <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#111111"/>',
        '  </Style>',
        ' </Styles>',
        ' <Worksheet ss:Name="Produtos">',
        '  <Table>',
        '   <Column ss:Width="130"/>',
        '   <Column ss:Width="160"/>',
        '   <Column ss:Width="200"/>',
        '   <Column ss:Width="90"/>',
        '   <Column ss:Width="70"/>',
        '   <Column ss:Width="70"/>',
        '   <Column ss:Width="100"/>',
        '   <Column ss:Width="100"/>',
        '   <Column ss:Width="120"/>',
        '   <Column ss:Width="300"/>',
        '   <Column ss:Width="250"/>',
        '   <Column ss:Width="50"/>',
        '   <Row ss:Height="26" ss:StyleID="Header">'
      ];

      const headersList = [
        'ID', 'Categoria', 'Nome do Produto', 'Preço', 'Disponível',
        'Ativo', 'Tipo Montagem', 'Permite Adicionais', 'Badges',
        'Descrição', 'URL da Imagem', 'Ordem'
      ];
      headersList.forEach(h => {
        xmlParts.push(`    <Cell><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`);
      });
      xmlParts.push('   </Row>');

      for (const p of filtered) {
        const catObj = catMap[p.categoria_id || p.categoriaId];
        const catNome = catObj ? (catObj.icone ? catObj.icone + ' ' : '') + catObj.nome : (p.categoria_id || 'Sem Categoria');
        const preco = Number(p.preco || 0);
        const disponivel = p.disponivel !== false ? 'Sim' : 'Não';
        const ativo = p.ativo !== false ? 'Sim' : 'Não';
        const permiteAdd = p.permite_adicionais ? 'Sim' : 'Não';
        const badges = Array.isArray(p.badges) ? p.badges.join(', ') : (p.badges || '');

        xmlParts.push('   <Row ss:Height="20">');
        xmlParts.push(`    <Cell><Data ss:Type="String">${escapeXml(p.id)}</Data></Cell>`);
        xmlParts.push(`    <Cell><Data ss:Type="String">${escapeXml(catNome)}</Data></Cell>`);
        xmlParts.push(`    <Cell ss:StyleID="Bold"><Data ss:Type="String">${escapeXml(p.nome)}</Data></Cell>`);
        xmlParts.push(`    <Cell ss:StyleID="Currency"><Data ss:Type="Number">${preco.toFixed(2)}</Data></Cell>`);
        xmlParts.push(`    <Cell ss:StyleID="Center"><Data ss:Type="String">${escapeXml(disponivel)}</Data></Cell>`);
        xmlParts.push(`    <Cell ss:StyleID="Center"><Data ss:Type="String">${escapeXml(ativo)}</Data></Cell>`);
        xmlParts.push(`    <Cell><Data ss:Type="String">${escapeXml(p.tipo_montagem || 'simples')}</Data></Cell>`);
        xmlParts.push(`    <Cell ss:StyleID="Center"><Data ss:Type="String">${escapeXml(permiteAdd)}</Data></Cell>`);
        xmlParts.push(`    <Cell><Data ss:Type="String">${escapeXml(badges)}</Data></Cell>`);
        xmlParts.push(`    <Cell><Data ss:Type="String">${escapeXml(p.descricao || '')}</Data></Cell>`);
        xmlParts.push(`    <Cell><Data ss:Type="String">${escapeXml(p.imagem_url || '')}</Data></Cell>`);
        xmlParts.push(`    <Cell ss:StyleID="Center"><Data ss:Type="Number">${p.ordem ?? 0}</Data></Cell>`);
        xmlParts.push('   </Row>');
      }

      xmlParts.push('  </Table>');
      xmlParts.push(' </Worksheet>');
      xmlParts.push('</Workbook>');

      const dataHoje = new Date().toISOString().split('T')[0];
      if (typeof admin.downloadExcel === 'function') {
        admin.downloadExcel(`produtos_${dataHoje}.xls`, xmlParts.join('\r\n'));
      } else {
        const blob = new Blob([xmlParts.join('\r\n')], { type: 'application/vnd.ms-excel;charset=utf-8;' });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `produtos_${dataHoje}.xls`;
        link.click();
      }
      admin.toast('Sucesso', `${filtered.length} produtos exportados para Excel!`, 'success');
    }

    const btnExportProdutos = document.getElementById('btn-export-produtos');
    if (btnExportProdutos) {
      btnExportProdutos.addEventListener('click', exportProductsCSV);
    }

    const btnExportExcel = document.getElementById('btn-export-excel');
    if (btnExportExcel) {
      btnExportExcel.addEventListener('click', exportProductsExcel);
    }
  });

})();
