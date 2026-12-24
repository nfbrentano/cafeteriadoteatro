/* =========================================================
   ADMIN/PRODUCTS.JS — Gestão de Produtos
   ========================================================= */

import { registrarExportacaoProdutos } from './products-export.js';
import { registrarExtrasProdutos } from './products-extras.js';
import { registrarModalProduto } from './products-modal.js';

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

  const extras = registrarExtrasProdutos({
    admin,
    productsEls,
    getFichaItens: () => activeFichaItens,
    setFichaItens: (itens) => {
      activeFichaItens = itens;
    },
    getComboGrupos: () => activeComboGrupos,
    setComboGrupos: (grupos) => {
      activeComboGrupos = grupos;
    }
  });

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

  const { saveProduto } = registrarModalProduto({
    admin,
    productsEls,
    populateFilters,
    renderAdicionaisCheckboxes,
    extras,
    getFichaItens: () => activeFichaItens,
    setFichaItens: (itens) => {
      activeFichaItens = itens;
    },
    getComboGrupos: () => activeComboGrupos,
    setComboGrupos: (grupos) => {
      activeComboGrupos = grupos;
    }
  });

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

  // --- Event Bindings ---
  document.addEventListener('DOMContentLoaded', () => {
    const els = productsEls();
    if (!els.tableBody) return;

    els.filterCat.addEventListener('change', renderTable);
    els.filterStatus.addEventListener('change', renderTable);
    els.search.addEventListener('input', renderTable);
    els.btnNew.addEventListener('click', () => window.openProdutoModal());
    els.btnSave.addEventListener('click', saveProduto);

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
        extras.renderFichaTable();
      });
    }

    const inputPreco = document.getElementById('produto-preco');
    if (inputPreco) {
      inputPreco.addEventListener('input', extras.atualizarResumoFicha);
    }
    if (els.inputCustoManual) {
      els.inputCustoManual.addEventListener('input', extras.atualizarResumoFicha);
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
        extras.renderComboGrupos();
      });
    }

    // Upload zone
    els.zone.addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', (e) => extras.processFile(e.target.files[0]));
    els.btnRemove.addEventListener('click', (e) => { e.stopPropagation(); extras.resetUploadUI(); });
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
      extras.processFile(e.dataTransfer.files[0]);
    });

    registrarExportacaoProdutos(admin, productsEls);
  });

})();
