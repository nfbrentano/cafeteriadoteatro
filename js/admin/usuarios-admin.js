/**
 * js/admin/usuarios-admin.js
 * Gestão de Colaboradores, Cargos, Permissões Granulares e PIN de Supervisor (CAF-000036)
 */
import { criarGestorCargos } from './usuarios-cargos.js';

(function() {
  'use strict';

  const pageUsuarios = document.getElementById('page-usuarios');
  if (!pageUsuarios) return;

  // Sub-abas
  const btnTabColabs = document.getElementById('btn-tab-usuarios-colabs');
  const btnTabCargos = document.getElementById('btn-tab-usuarios-cargos');
  const subtabColabs = document.getElementById('subtab-usuarios-colabs');
  const subtabCargos = document.getElementById('subtab-usuarios-cargos');

  // Botões do Topo
  const btnNovoUsuario = document.getElementById('btn-novo-usuario');
  const btnNovoCargo = document.getElementById('btn-novo-cargo');

  // Tabelas
  const tbodyUsuarios = document.getElementById('usuarios-table-body');
  const tbodyCargos = document.getElementById('cargos-table-body');

  // Modal Novo / Editar Usuário
  const modalUsuarioOverlay = document.getElementById('modal-usuario-overlay');
  const modalUsuarioTitle = document.getElementById('modal-usuario-title');
  const formUsuario = document.getElementById('form-usuario');
  const inputNome = document.getElementById('usuario-nome');
  const inputEmail = document.getElementById('usuario-email');
  const inputSenha = document.getElementById('usuario-senha');
  const selectCargo = document.getElementById('usuario-cargo');
  const inputPin = document.getElementById('usuario-pin');
  const btnSalvarUsuario = document.getElementById('btn-salvar-usuario');

  // Modal Cargo & Permissões
  const modalCargoOverlay = document.getElementById('modal-cargo-overlay');
  const modalCargoTitle = document.getElementById('modal-cargo-title');
  const formCargo = document.getElementById('form-cargo');
  const formCargoId = document.getElementById('form-cargo-id');
  const formCargoNome = document.getElementById('form-cargo-nome');
  const formCargoDesc = document.getElementById('form-cargo-desc');
  const cargoSistemaAviso = document.getElementById('cargo-sistema-aviso');
  const chkPermAdminUsuarios = document.getElementById('chk-perm-admin-usuarios');
  const btnSalvarCargo = document.getElementById('btn-salvar-cargo');

  // Modal PIN Supervisor
  const modalPinOverlay = document.getElementById('modal-pin-usuario-overlay');
  const formPinUserId = document.getElementById('form-pin-user-id');
  const formPinUserNome = document.getElementById('form-pin-user-nome');
  const formPinNovo = document.getElementById('form-pin-novo');
  const btnSalvarPin = document.getElementById('btn-salvar-pin-usuario');

  // Caches
  let cargosCache = [];
  let usuariosCache = [];
  let initialized = false;

  function ui() {
    return window.cafeteriaAdmin;
  }

  function showToast(msg, tipo = 'info') {
    const titulos = { success: 'Sucesso', error: 'Erro', warning: 'Atenção', info: 'Informação' };
    ui()?.toast?.(titulos[tipo] || 'Aviso', msg, tipo);
  }

  function abrirOverlay(overlay) {
    if (ui()?.openModal) ui().openModal(overlay.id);
    else overlay.classList.add('open');
  }

  function fecharOverlay(overlay) {
    if (!overlay) return;
    if (ui()?.closeModal) ui().closeModal(overlay.id);
    else overlay.classList.remove('open');
  }

  function comBotaoOcupado(botaoId, tarefa) {
    const botao = document.getElementById(botaoId);
    return ui()?.comBotaoOcupado ? ui().comBotaoOcupado(botao, tarefa) : tarefa();
  }

  // --- Sub-abas Navigation ---
  function switchSubtab(aba) {
    if (aba === 'colabs') {
      btnTabColabs.classList.add('active');
      btnTabColabs.style.background = '#fff';
      btnTabColabs.style.color = '#1e293b';
      btnTabCargos.classList.remove('active');
      btnTabCargos.style.background = '#f8fafc';
      btnTabCargos.style.color = '#64748b';

      subtabColabs.style.display = 'block';
      subtabCargos.style.display = 'none';
      if (btnNovoUsuario) btnNovoUsuario.style.display = 'inline-block';
      if (btnNovoCargo) btnNovoCargo.style.display = 'none';
    } else {
      btnTabCargos.classList.add('active');
      btnTabCargos.style.background = '#fff';
      btnTabCargos.style.color = '#1e293b';
      btnTabColabs.classList.remove('active');
      btnTabColabs.style.background = '#f8fafc';
      btnTabColabs.style.color = '#64748b';

      subtabColabs.style.display = 'none';
      subtabCargos.style.display = 'block';
      if (btnNovoUsuario) btnNovoUsuario.style.display = 'none';
      if (btnNovoCargo) btnNovoCargo.style.display = 'inline-block';
      renderCargos();
    }
  }

  // --- Inicialização ---
  window.loadUsuarios = async function() {
    if (!initialized) {
      bindEvents();
      initialized = true;
    }
    await carregarCargos();
    await carregarUsuarios();
  };

  function bindEvents() {
    if (btnTabColabs) btnTabColabs.addEventListener('click', () => switchSubtab('colabs'));
    if (btnTabCargos) btnTabCargos.addEventListener('click', () => switchSubtab('cargos'));

    // Modal Usuário
    if (btnNovoUsuario) btnNovoUsuario.addEventListener('click', () => abrirModalUsuario());
    if (formUsuario) {
      formUsuario.addEventListener('submit', e => {
        e.preventDefault();
        salvarUsuario();
      });
    }
    if (btnSalvarUsuario) btnSalvarUsuario.addEventListener('click', salvarUsuario);

    // Modal Cargo
    if (btnNovoCargo) btnNovoCargo.addEventListener('click', () => abrirModalCargo());
    if (btnSalvarCargo) btnSalvarCargo.addEventListener('click', salvarCargo);

    // Modal PIN
    if (btnSalvarPin) btnSalvarPin.addEventListener('click', salvarPin);
  }

  // --- Carregamento de Cargos ---
  async function carregarCargos() {
    try {
      const db = window.cafeteriaDB?.cargos;
      if (!db) return;
      cargosCache = await db.all();

      // Popula select de cargos no modal de usuário
      if (selectCargo) {
        selectCargo.innerHTML = '<option value="">Selecione um cargo...</option>' +
          cargosCache.map(c => `<option value="${c.id}">${c.nome} ${c.sistema ? '(Sistema)' : ''}</option>`).join('');
      }

      renderCargos();
    } catch (err) {
      console.error('Erro ao carregar cargos:', err);
    }
  }

  function renderCargos() {
    gestorCargos.renderCargos();
  }

  // --- Carregamento de Usuários ---
  async function carregarUsuarios() {
    if (!tbodyUsuarios) return;
    tbodyUsuarios.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:20px; color:#64748b;">Carregando colaboradores...</td></tr>';

    try {
      const { data, error } = await window.cafeteriaSupabase
        .from('perfis')
        .select('id, nome, role, ativo, created_at, cargo_id, pode_dar_desconto, tem_pin, cargo:cargos(id, nome, sistema)')
        .order('created_at', { ascending: false });

      if (error) throw error;
      usuariosCache = data || [];
      renderUsuarios();
    } catch (err) {
      console.error('Erro ao buscar usuários:', err);
      tbodyUsuarios.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px; color:#ef4444;">Erro ao carregar colaboradores: ${err.message}</td></tr>`;
    }
  }

  function renderUsuarios() {
    if (!tbodyUsuarios) return;

    if (usuariosCache.length === 0) {
      tbodyUsuarios.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px; color:#64748b;">Nenhum usuário cadastrado.</td></tr>`;
      return;
    }

    tbodyUsuarios.innerHTML = usuariosCache.map(u => {
      const cargoNome = u.cargo?.nome || (u.role ? u.role.toUpperCase() : 'Sem Cargo');
      const dataCriacao = new Date(u.created_at).toLocaleDateString('pt-BR');

      // Badge Cargo
      let badgeCor = '#f1f5f9';
      let textoCor = '#334155';
      if (cargoNome.toLowerCase().includes('admin')) {
        badgeCor = '#dcfce7'; textoCor = '#15803d';
      } else if (cargoNome.toLowerCase().includes('gerente')) {
        badgeCor = '#e0e7ff'; textoCor = '#3730a3';
      } else if (cargoNome.toLowerCase().includes('barista') || cargoNome.toLowerCase().includes('atendente')) {
        badgeCor = '#ffedd5'; textoCor = '#c2410c';
      } else if (cargoNome.toLowerCase().includes('cozinha')) {
        badgeCor = '#fef3c7'; textoCor = '#b45309';
      }

      const cargoBadge = `<span style="background:${badgeCor}; color:${textoCor}; padding:2px 8px; border-radius:12px; font-size:11px; font-weight:700;">${cargoNome}</span>`;

      // PIN Status
      const pinBadge = (u.tem_pin ?? Boolean(u.pin_hash))
        ? `<span style="color:#15803d; font-size:12px; font-weight:600;" title="PIN configurado para liberação">🔑 Ativo</span>`
        : `<span style="color:#94a3b8; font-size:12px;">⚪ Sem PIN</span>`;

      // Status Ativo
      const statusBadge = u.ativo
        ? `<span style="background:#dcfce7; color:#15803d; padding:2px 6px; border-radius:4px; font-size:11px; font-weight:600;">Ativo</span>`
        : `<span style="background:#fee2e2; color:#b91c1c; padding:2px 6px; border-radius:4px; font-size:11px; font-weight:600;">Inativo</span>`;

      return `
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:10px 12px; font-weight:600; color:#1e293b;">${u.nome}</td>
          <td style="padding:10px 12px; font-size:13px; color:#64748b;"><em>Registrado no Auth</em></td>
          <td style="padding:10px 12px;">${cargoBadge}</td>
          <td style="padding:10px 12px; text-align:center;">${pinBadge}</td>
          <td style="padding:10px 12px; text-align:center;">${statusBadge}</td>
          <td style="padding:10px 12px; font-size:12px; color:#64748b;">${dataCriacao}</td>
          <td style="padding:10px 12px; text-align:center;">
            <div style="display:flex; gap:4px; justify-content:center; align-items:center;">
              <button aria-label="Configurar PIN de ${window.escapeHtml(u.nome)}" class="btn btn--ghost btn-sm btn-definir-pin" data-id="${u.id}" data-nome="${u.nome}" title="Configurar PIN de Supervisor" style="padding:4px 8px; font-size:12px;">🔑 PIN</button>
              <button aria-label="Alterar cargo de ${window.escapeHtml(u.nome)}" class="btn btn--ghost btn-sm btn-alterar-cargo" data-id="${u.id}" data-cargo="${u.cargo_id || ''}" title="Alterar Cargo do Colaborador" style="padding:4px 8px; font-size:12px;">🛡️ Cargo</button>
              <button aria-label="${u.ativo ? 'Desativar' : 'Ativar'} ${window.escapeHtml(u.nome)}" class="btn btn--ghost btn-sm btn-toggle-ativo" data-id="${u.id}" data-ativo="${u.ativo}" title="Alternar Status" style="padding:4px 8px; font-size:12px; color:${u.ativo ? '#b91c1c' : '#15803d'};">
                ${u.ativo ? 'Desativar' : 'Ativar'}
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbodyUsuarios.querySelectorAll('.btn-definir-pin').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const nome = btn.getAttribute('data-nome');
        abrirModalPin(id, nome);
      });
    });

    tbodyUsuarios.querySelectorAll('.btn-alterar-cargo').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const cargoAtual = btn.getAttribute('data-cargo');
        alterarCargoUsuario(id, cargoAtual);
      });
    });

    tbodyUsuarios.querySelectorAll('.btn-toggle-ativo').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const ativo = btn.getAttribute('data-ativo') === 'true';
        alternarStatusUsuario(id, !ativo);
      });
    });
  }

  // --- Modal Novo Usuário ---
  function abrirModalUsuario() {
    if (!modalUsuarioOverlay) return;
    formUsuario.reset();
    if (modalUsuarioTitle) modalUsuarioTitle.textContent = 'Novo Usuário';
    if (inputEmail) inputEmail.disabled = false;
    abrirOverlay(modalUsuarioOverlay);
    if (inputNome) inputNome.focus();
  }

  function fecharModalUsuario() {
    fecharOverlay(modalUsuarioOverlay);
  }

  async function salvarUsuario() {
    const nome = inputNome.value.trim();
    const email = inputEmail.value.trim();
    const senha = inputSenha.value;
    const cargoId = selectCargo.value;
    const pin = inputPin.value.trim();

    const regras = [
      { id: inputNome.id, erro: 'err-usuario-nome', valido: !!nome, mensagem: 'Informe o nome do colaborador.' },
      { id: inputEmail.id, erro: 'err-usuario-email', valido: !!email && email.includes('@'), mensagem: 'Informe um e-mail válido.' },
      { id: inputSenha.id, erro: 'err-usuario-senha', valido: senha.length >= 6, mensagem: 'A senha deve conter no mínimo 6 caracteres.' },
      { id: selectCargo.id, erro: 'err-usuario-cargo', valido: !!cargoId, mensagem: 'Selecione um cargo para o colaborador.' },
      { id: inputPin.id, valido: !pin || /^\d{4,8}$/.test(pin), mensagem: 'O PIN deve conter entre 4 e 8 dígitos numéricos.' }
    ];
    if (ui()?.validarCampos) ui().validarCampos(regras);

    const invalida = regras.find(r => !r.valido);
    if (invalida) {
      showToast(invalida.mensagem, 'warning');
      return;
    }

    // Identifica role compatível com base no cargo
    const cargoObj = cargosCache.find(c => c.id === cargoId);
    let roleCompativel = 'barista';
    if (cargoObj) {
      const nomeLower = cargoObj.nome.toLowerCase();
      if (nomeLower.includes('admin')) roleCompativel = 'admin';
      else if (nomeLower.includes('cozinha')) roleCompativel = 'cozinha';
    }

    await comBotaoOcupado('btn-salvar-usuario', async () => {
      try {
        const { data, error } = await window.cafeteriaSupabase.rpc('admin_create_user', {
          email: email,
          password: senha,
          nome: nome,
          role_param: roleCompativel,
          pode_dar_desconto_param: true
        });

        if (error) throw error;

        const newUserId = data.id;

        // Atualiza o cargo_id na tabela perfis
        const { error: updErr } = await window.cafeteriaSupabase
          .from('perfis')
          .update({ cargo_id: cargoId })
          .eq('id', newUserId);

        if (updErr) console.warn('Aviso ao vincular cargo:', updErr);

        // Define PIN se informado
        if (pin) {
          await window.cafeteriaDB.cargos.setPin(newUserId, pin);
        }

        showToast(`Colaborador ${nome} criado com sucesso!`, 'success');
        fecharModalUsuario();
        await carregarUsuarios();
      } catch (err) {
        console.error('Erro ao criar usuário:', err);
        showToast('Erro ao criar usuário: ' + (err.message || err), 'error');
      }
    });
  }

  const gestorCargos = criarGestorCargos({
    tbodyCargos, modalCargoOverlay, modalCargoTitle, formCargo, formCargoId,
    formCargoNome, formCargoDesc, cargoSistemaAviso, chkPermAdminUsuarios,
    getCargosCache: () => cargosCache,
    abrirOverlay, fecharOverlay, showToast, comBotaoOcupado,
    carregarCargos, carregarUsuarios
  });
  const { abrirModalCargo, salvarCargo } = gestorCargos;

  // --- Modal PIN Supervisor ---
  function abrirModalPin(userId, userNome) {
    if (!modalPinOverlay) return;
    formPinUserId.value = userId;
    formPinUserNome.textContent = userNome;
    formPinNovo.value = '';
    abrirOverlay(modalPinOverlay);
    formPinNovo.focus();
  }

  function fecharModalPin() {
    fecharOverlay(modalPinOverlay);
  }

  async function salvarPin() {
    const userId = formPinUserId.value;
    const pin = formPinNovo.value.trim();

    if (pin && (pin.length < 4 || pin.length > 8 || !/^\d+$/.test(pin))) {
      showToast('O PIN deve conter entre 4 e 8 dígitos numéricos.', 'warning');
      formPinNovo.focus();
      return;
    }

    await comBotaoOcupado('btn-salvar-pin-usuario', async () => {
      try {
        await window.cafeteriaDB.cargos.setPin(userId, pin);
        showToast(pin ? 'PIN configurado com sucesso!' : 'PIN removido.', 'success');
        fecharModalPin();
        await carregarUsuarios();
      } catch (err) {
        console.error('Erro ao salvar PIN:', err);
        showToast('Erro ao salvar PIN: ' + err.message, 'error');
      }
    });
  }

  // --- Alterar Cargo Rápido do Usuário ---
  async function alterarCargoUsuario(userId, cargoAtualId) {
    const admin = window.cafeteriaAdmin;
    const cargoNomePrompt = await admin.prompt({
      title: 'Alterar Cargo do Colaborador',
      msg: 'Selecione ou digite o novo cargo:',
      options: cargosCache.map(c => c.nome),
      placeholder: 'Nome do cargo'
    });
    if (!cargoNomePrompt) return;

    const cargoAlvo = cargosCache.find(c => c.nome.toLowerCase() === cargoNomePrompt.trim().toLowerCase());
    if (!cargoAlvo) {
      showToast(`Cargo "${cargoNomePrompt}" não encontrado.`, 'warning');
      return;
    }

    try {
      const { error } = await window.cafeteriaSupabase
        .from('perfis')
        .update({ cargo_id: cargoAlvo.id })
        .eq('id', userId);

      if (error) throw error;
      showToast(`Cargo atualizado para "${cargoAlvo.nome}"!`, 'success');
      await carregarUsuarios();
    } catch (err) {
      showToast('Erro ao alterar cargo: ' + err.message, 'error');
    }
  }

  // --- Alternar Ativo/Inativo ---
  async function alternarStatusUsuario(userId, novoStatus) {
    const admin = window.cafeteriaAdmin;
    const acao = novoStatus ? 'ativar' : 'desativar';
    const ok = await admin.confirm({
      title: `${novoStatus ? 'Ativar' : 'Desativar'} colaborador?`,
      msg: `Deseja realmente ${acao} este colaborador?`,
      okLabel: 'Confirmar'
    });
    if (!ok) return;

    try {
      const { error } = await window.cafeteriaSupabase
        .from('perfis')
        .update({ ativo: novoStatus })
        .eq('id', userId);

      if (error) throw error;
      showToast(`Colaborador ${novoStatus ? 'ativado' : 'desativado'}.`, 'success');
      await carregarUsuarios();
    } catch (err) {
      showToast('Erro ao atualizar status: ' + err.message, 'error');
    }
  }

  // Carrega se estiver na página
  window.loadUsuarios();

})();
