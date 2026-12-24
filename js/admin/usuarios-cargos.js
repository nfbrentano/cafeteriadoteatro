/**
 * Gestão de Cargos e Permissões no Admin de Usuários (CAF-000036 / CAF-000137).
 */
export function criarGestorCargos(ctx) {
  const {
    tbodyCargos, modalCargoOverlay, modalCargoTitle, formCargo, formCargoId,
    formCargoNome, formCargoDesc, cargoSistemaAviso, chkPermAdminUsuarios,
    getCargosCache, abrirOverlay, fecharOverlay, showToast, comBotaoOcupado,
    carregarCargos, carregarUsuarios
  } = ctx;

  function renderCargos() {
    if (!tbodyCargos) return;
    const cargosCache = getCargosCache();

    if (cargosCache.length === 0) {
      tbodyCargos.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px; color:#64748b;">Nenhum cargo cadastrado.</td></tr>';
      return;
    }

    tbodyCargos.innerHTML = cargosCache.map(c => {
      const permissoes = (c.cargo_permissoes || []).map(cp => cp.permissao);
      const isSistema = Boolean(c.sistema);

      const tipoBadge = isSistema
        ? '<span style="background:#e0e7ff; color:#3730a3; padding:2px 8px; border-radius:12px; font-size:11px; font-weight:600;">🔒 Sistema</span>'
        : '<span style="background:#f1f5f9; color:#475569; padding:2px 8px; border-radius:12px; font-size:11px;">Custom</span>';

      const permsBadge = c.nome === 'Admin'
        ? '<span style="font-size:12px; color:#15803d; font-weight:600;">⭐ Acesso Total (Todas as Permissões)</span>'
        : permissoes.length > 0
          ? `<div style="display:flex; flex-wrap:wrap; gap:4px; max-width:400px;">
              ${permissoes.map(p => `<span style="background:#f1f5f9; border:1px solid #cbd5e1; border-radius:4px; padding:2px 6px; font-size:10px; color:#334155;">${p}</span>`).join('')}
             </div>`
          : '<span style="font-size:12px; color:#94a3b8; font-style:italic;">Nenhuma permissão vinculada</span>';

      const btnEditar = `<button aria-label="Editar permissões do cargo ${window.escapeHtml(c.nome)}" class="btn btn--ghost btn-sm btn-editar-cargo" data-id="${c.id}" title="Editar permissões do cargo" style="padding:4px 8px; font-size:12px;">✏️ Permissões</button>`;
      const btnExcluir = !isSistema
        ? `<button aria-label="Excluir cargo ${window.escapeHtml(c.nome)}" class="btn btn--ghost btn-sm btn-excluir-cargo" data-id="${c.id}" title="Excluir cargo" style="padding:4px 8px; font-size:12px; color:#dc2626;">🗑️</button>`
        : '';

      return `
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:10px 12px; font-weight:600; color:#1e293b;">${c.nome}</td>
          <td style="padding:10px 12px; font-size:13px; color:#475569;">${c.descricao || '--'}</td>
          <td style="padding:10px 12px; text-align:center;">${tipoBadge}</td>
          <td style="padding:10px 12px;">${permsBadge}</td>
          <td style="padding:10px 12px; text-align:center;">
            <div style="display:flex; gap:4px; justify-content:center; align-items:center;">
              ${btnEditar}
              ${btnExcluir}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbodyCargos.querySelectorAll('.btn-editar-cargo').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const cargo = getCargosCache().find(c => c.id === id);
        if (cargo) abrirModalCargo(cargo);
      });
    });

    tbodyCargos.querySelectorAll('.btn-excluir-cargo').forEach(btn => {
      btn.addEventListener('click', () => {
        excluirCargo(btn.getAttribute('data-id'));
      });
    });
  }

  function abrirModalCargo(cargo = null) {
    if (!modalCargoOverlay) return;
    formCargo.reset();

    const checkboxes = modalCargoOverlay.querySelectorAll('.cargo-perm-chk');
    checkboxes.forEach(chk => {
      chk.checked = false;
      chk.disabled = false;
    });

    if (cargo) {
      modalCargoTitle.textContent = `Editar Cargo: ${cargo.nome}`;
      formCargoId.value = cargo.id;
      formCargoNome.value = cargo.nome;
      formCargoDesc.value = cargo.descricao || '';

      const perms = (cargo.cargo_permissoes || []).map(cp => cp.permissao);
      checkboxes.forEach(chk => {
        if (perms.includes(chk.value) || cargo.nome === 'Admin') {
          chk.checked = true;
        }
      });

      if (cargo.sistema) {
        formCargoNome.disabled = true;
        if (cargoSistemaAviso) cargoSistemaAviso.style.display = 'block';
        if (cargo.nome === 'Admin' && chkPermAdminUsuarios) {
          chkPermAdminUsuarios.disabled = true;
          chkPermAdminUsuarios.checked = true;
        }
      } else {
        formCargoNome.disabled = false;
        if (cargoSistemaAviso) cargoSistemaAviso.style.display = 'none';
      }
    } else {
      modalCargoTitle.textContent = 'Novo Cargo';
      formCargoId.value = '';
      formCargoNome.disabled = false;
      if (cargoSistemaAviso) cargoSistemaAviso.style.display = 'none';
    }

    abrirOverlay(modalCargoOverlay);
    if (formCargoNome) formCargoNome.focus();
  }

  function fecharModalCargo() {
    fecharOverlay(modalCargoOverlay);
  }

  async function salvarCargo() {
    const id = formCargoId.value;
    const nome = formCargoNome.value.trim();
    const descricao = formCargoDesc.value.trim();

    if (!nome) {
      showToast('O nome do cargo é obrigatório.', 'warning');
      formCargoNome.focus();
      return;
    }

    const checkboxes = modalCargoOverlay.querySelectorAll('.cargo-perm-chk:checked');
    const permissoes = Array.from(checkboxes).map(c => c.value);

    const cargoExistente = getCargosCache().find(c => c.id === id);
    if (cargoExistente && cargoExistente.nome === 'Admin') {
      if (!permissoes.includes('admin.usuarios')) {
        permissoes.push('admin.usuarios');
      }
    }

    await comBotaoOcupado('btn-salvar-cargo', async () => {
      try {
        const db = window.cafeteriaDB?.cargos;
        if (!db) return;

        if (id) {
          await db.update(id, { nome, descricao, permissoes });
          showToast('Cargo e permissões atualizados!', 'success');
        } else {
          await db.create({ nome, descricao, permissoes });
          showToast('Novo cargo criado com sucesso!', 'success');
        }

        fecharModalCargo();
        await carregarCargos();
      } catch (err) {
        console.error('Erro ao salvar cargo:', err);
        showToast('Erro ao salvar cargo: ' + (err.message || err), 'error');
      }
    });
  }

  async function excluirCargo(id) {
    const cargo = getCargosCache().find(c => c.id === id);
    if (!cargo) return;

    if (cargo.sistema) {
      showToast('Cargos padrão do sistema não podem ser excluídos.', 'warning');
      return;
    }

    const admin = window.cafeteriaAdmin;
    const conf = await admin.confirm({
      title: 'Excluir cargo?',
      msg: `Deseja realmente excluir o cargo "${cargo.nome}"? Usuários vinculados a ele ficarão sem cargo definido.`,
      okLabel: 'Excluir'
    });
    if (!conf) return;

    try {
      await window.cafeteriaDB.cargos.delete(id);
      showToast('Cargo excluído com sucesso.', 'success');
      await carregarCargos();
      await carregarUsuarios();
    } catch (err) {
      showToast('Erro ao excluir cargo: ' + err.message, 'error');
    }
  }

  return { renderCargos, abrirModalCargo, fecharModalCargo, salvarCargo, excluirCargo };
}
