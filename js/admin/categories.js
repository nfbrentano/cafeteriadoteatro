/* =========================================================
   ADMIN/CATEGORIES.JS — Gestão de Categorias
   ========================================================= */

(function () {
  'use strict';

  const admin = window.cafeteriaAdmin;

  function catEls() {
    return {
      container: document.getElementById('cat-list-container'),
      modal:     'modal-cat-overlay',
      form:      document.getElementById('form-categoria'),
      btnSave:   document.getElementById('btn-salvar-categoria'),
      btnNew:    document.getElementById('btn-nova-categoria')
    };
  }

  window.renderCategorias = function() {
    const el = catEls();
    const cats = admin.appData.categorias;

    if (cats.length === 0) {
      el.container.innerHTML = `<div class="empty-state">🏷️<br>Nenhuma categoria encontrada</div>`;
      return;
    }

    el.container.innerHTML = cats.map((c, i) => `
      <div class="cat-item" data-id="${c.id}" data-index="${i}" draggable="true">
        <div class="cat-item__drag">⠿</div>
        <div class="cat-item__icon">${c.icone}</div>
        <div class="cat-item__info">
          <div class="cat-item__name">${c.nome}</div>
          <div class="cat-item__meta">${c.descricao || 'Sem descrição'} • <strong>Estação:</strong> ${c.estacao === 'bar' ? 'Bar' : 'Cozinha'} • <strong>Tempo Alvo:</strong> ${c.tempo_alvo_min || 15} min</div>
        </div>
        ${c.ativo ? '<span class="status-pill status-pill--ativo">Ativa</span>' : '<span class="status-pill status-pill--inativo">Inativa</span>'}
        <div class="cat-item__actions">
          <button class="btn btn--icon btn--ghost" aria-label="Editar ${window.escapeHtml(c.nome)}" data-action="admin-open-cat-modal" data-id="${c.id}">✏️</button>
          <button class="btn btn--icon btn--danger" aria-label="Excluir ${window.escapeHtml(c.nome)}" data-action="admin-delete-categoria" data-id="${c.id}">🗑️</button>
        </div>
      </div>`).join('');

    setupDragAndDrop();
    if (typeof window.renderFaixasHorarioAdmin === 'function') {
      window.renderFaixasHorarioAdmin();
    }
  };

  function renderCatFaixasCheckboxes(selectedIds = []) {
    const wrap = document.getElementById('cat-faixas-wrap');
    if (!wrap) return;
    const faixas = admin.appData?.faixasHorario || [];
    if (faixas.length === 0) {
      wrap.innerHTML = `<span class="hint">Nenhuma faixa cadastrada.</span>`;
      return;
    }
    const selSet = new Set((selectedIds || []).map(String));
    wrap.innerHTML = faixas.map(f => `
      <label style="font-size:12px;display:flex;align-items:center;gap:4px;">
        <input type="checkbox" name="cat-faixa" value="${f.id}" ${selSet.has(String(f.id)) ? 'checked' : ''} />
        ${window.escapeHtml ? window.escapeHtml(f.nome) : f.nome}
      </label>
    `).join('');
  }

  window.openCatModal = function(id) {
    const el = catEls();
    const isEdit = !!id;
    document.getElementById('modal-cat-title').textContent = isEdit ? 'Editar Categoria' : 'Nova Categoria';
    document.getElementById('cat-id').value = id || '';
    el.form.reset();
    
    if (isEdit) {
      const c = admin.appData.categorias.find(x => x.id === id);
      if (c) {
        document.getElementById('cat-nome').value = c.nome;
        document.getElementById('cat-icone').value = c.icone;
        document.getElementById('cat-icone-preview').textContent = c.icone;
        document.getElementById('cat-descricao').value = c.descricao || '';
        document.getElementById('cat-estacao').value = c.estacao || 'cozinha';
        document.getElementById('cat-tempo-alvo').value = (c.tempo_alvo_min !== null && c.tempo_alvo_min !== undefined) ? c.tempo_alvo_min : 15;
        document.getElementById('cat-ativo').checked = !!c.ativo;
        const cbExpresso = document.getElementById('cat-expresso');
        if (cbExpresso) cbExpresso.checked = Boolean(c.expresso);
        renderCatFaixasCheckboxes(c.disponivel_em_faixas || []);
      }
    } else {
      document.getElementById('cat-icone').value = '☕';
      document.getElementById('cat-icone-preview').textContent = '☕';
      document.getElementById('cat-estacao').value = 'cozinha';
      document.getElementById('cat-tempo-alvo').value = 15;
      const cbExpresso = document.getElementById('cat-expresso');
      if (cbExpresso) cbExpresso.checked = false;
      renderCatFaixasCheckboxes([]);
    }
    
    admin.openModal(el.modal);
  };

  async function saveCategoria() {
    const el = catEls();
    const editId = document.getElementById('cat-id').value;
    const nome = document.getElementById('cat-nome').value.trim();
    const icone = document.getElementById('cat-icone').value;
    const descricao = document.getElementById('cat-descricao').value;
    const estacao = document.getElementById('cat-estacao').value;
    const tempoAlvoInput = document.getElementById('cat-tempo-alvo').value.trim();
    const tempo_alvo_min = tempoAlvoInput ? parseInt(tempoAlvoInput, 10) : 15;
    const ativo = document.getElementById('cat-ativo').checked;
    const expresso = Boolean(document.getElementById('cat-expresso')?.checked);
    const disponivel_em_faixas = Array.from(document.querySelectorAll('input[name="cat-faixa"]:checked'))
      .map(cb => cb.value);

    if (admin.validarCampos && !admin.validarCampos([
      { id: 'cat-nome', erro: 'err-cat-nome', valido: !!nome, mensagem: 'Informe o nome da categoria.' }
    ])) return;
    if (!nome) return admin.toast('Erro', 'Nome é obrigatório', 'error');

    el.btnSave.disabled = true;
    el.btnSave.textContent = 'Salvando...';

    try {
      const id = editId || admin.slugify(nome) || crypto.randomUUID();
      const ordem = editId 
        ? admin.appData.categorias.find(c => c.id === editId).ordem 
        : admin.appData.categorias.length;

      await window.cafeteriaDB.categories.upsert({
        id, nome, icone, descricao, estacao, tempo_alvo_min, ativo, ordem,
        expresso, disponivel_em_faixas,
        updated_at: new Date().toISOString()
      });

      admin.toast('Sucesso', 'Categoria salva.', 'success');
      admin.closeModal(el.modal);
      await admin.loadData();
    } catch (err) {
      console.error(err);
      admin.toast('Erro', 'Falha ao salvar categoria.', 'error');
    } finally {
      el.btnSave.disabled = false;
      el.btnSave.textContent = 'Salvar Categoria';
    }
  }

  window.deleteCategoria = async function(id) {
    const c = admin.appData.categorias.find(x => x.id === id);
    if (!c) return;
    const hasProducts = admin.appData.produtos.some(p => (p.categoria_id || p.categoriaId) === id);
    if (hasProducts) return admin.toast('Erro', 'Esta categoria possui produtos vinculados.', 'error');

    const ok = await admin.confirm({ title: 'Excluir?', msg: `Deseja remover "${c.nome}"?` });
    if (!ok) return;

    try {
      await window.cafeteriaDB.categories.delete(id);
      admin.toast('Sucesso', 'Categoria removida.', 'info');
      await admin.loadData();
    } catch (err) {
      console.error(err);
      admin.toast('Erro', 'Falha ao excluir.', 'error');
    }
  };

  function setupDragAndDrop() {
    const container = catEls().container;
    const items = container.querySelectorAll('.cat-item');
    let draggedItem = null;

    items.forEach(item => {
      item.addEventListener('dragstart', () => {
        draggedItem = item;
        item.classList.add('dragging');
      });

      item.addEventListener('dragend', async () => {
        item.classList.remove('dragging');
        const newOrder = Array.from(container.querySelectorAll('.cat-item')).map((el, i) => {
          const cat = admin.appData.categorias.find(c => c.id === el.dataset.id);
          return { ...cat, ordem: i };
        });
        
        try {
          await Promise.all(newOrder.map(c => window.cafeteriaDB.categories.upsert(c)));
          admin.toast('Ordenado', 'Nova ordem salva.', 'success', 1500);
          await admin.loadData();
        } catch (err) {
          console.error(err);
          admin.toast('Erro', 'Falha ao salvar ordenação.', 'error');
        }
      });

      item.addEventListener('dragover', e => {
        e.preventDefault();
        const afterElement = getDragAfterElement(container, e.clientY);
        if (afterElement == null) {
          container.appendChild(draggedItem);
        } else {
          container.insertBefore(draggedItem, afterElement);
        }
      });
    });
  }

  function getDragAfterElement(container, y) {
    const draggableElements = [...container.querySelectorAll('.cat-item:not(.dragging)')];
    return draggableElements.reduce((closest, child) => {
      const box = child.getBoundingClientRect();
      const offset = y - box.top - box.height / 2;
      if (offset < 0 && offset > closest.offset) {
        return { offset: offset, element: child };
      } else {
        return closest;
      }
    }, { offset: Number.NEGATIVE_INFINITY }).element;
  }

  // Bind Events
  document.addEventListener('DOMContentLoaded', () => {
    const els = catEls();
    if (!els.container) return;

    els.btnNew.addEventListener('click', () => window.openCatModal());
    els.btnSave.addEventListener('click', saveCategoria);

    // CAF-000117: Delegação de eventos para botões de editar e excluir categorias
    els.container.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');
      if (action === 'admin-open-cat-modal' && typeof window.openCatModal === 'function') {
        window.openCatModal(id);
      } else if (action === 'admin-delete-categoria' && typeof window.deleteCategoria === 'function') {
        window.deleteCategoria(id);
      }
    });

    // Emoji Picker
    document.querySelectorAll('.emoji-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.emoji;
        document.getElementById('cat-icone').value = emoji;
        document.getElementById('cat-icone-preview').textContent = emoji;
      });
    });
  });

})();
