/**
 * js/admin/clientes-tabela.js
 * Tabela, Seleção em Lote e Formulário de Cliente (CAF-000137)
 */
(function () {
  "use strict";
  const ctxCli = window.cafeteriaAdmin?._clientes;
  if (!ctxCli) return;

  const tbody = document.getElementById("tbody-clientes");
  const btnNovoCliente = document.getElementById("btn-novo-cliente");
  const chkSelectAll = document.getElementById("chk-select-all-clientes");
  const batchBar = document.getElementById("clientes-batch-bar");
  const batchCount = document.getElementById("clientes-batch-count");
  const batchTagSelect = document.getElementById("batch-tag-select");
  const btnBatchAplicarTag = document.getElementById("btn-batch-aplicar-tag");
  const btnBatchRemoverTag = document.getElementById("btn-batch-remover-tag");
  const modalClienteOverlay = document.getElementById("modal-cliente-overlay");
  const formCliente = document.getElementById("form-cliente");
  const formClienteId = document.getElementById("form-cliente-id");
  const formClienteNome = document.getElementById("form-cliente-nome");
  const formClienteTelefone = document.getElementById("form-cliente-telefone");
  const formClienteNascimento = document.getElementById("form-cliente-nascimento");
  const formClienteEmail = document.getElementById("form-cliente-email");
  const formClienteObs = document.getElementById("form-cliente-obs");
  const formClienteContaHabilitada = document.getElementById("form-cliente-conta-habilitada");
  const boxContaConfig = document.getElementById("box-conta-config");
  const formClienteLimiteCredito = document.getElementById("form-cliente-limite-credito");
  const formClienteDiaVencimento = document.getElementById("form-cliente-dia-vencimento");
  const formClienteAceitaContato = document.getElementById("form-cliente-aceita-contato");
  const formClienteAtivo = document.getElementById("form-cliente-ativo");
  const modalClienteTitle = document.getElementById("modal-cliente-title");

  function atualizarBarraBatch() {
    if (!batchBar || !batchCount) return;
    const qtd = ctxCli.getSelectedClienteIds().size;
    if (qtd > 0) {
      batchCount.textContent = `${qtd} selecionado(s)`;
      batchBar.style.display = 'flex';
    } else {
      batchBar.style.display = 'none';
    }
  }

  function renderTabela() {
    const lista = ctxCli.getClientesFiltrados();
    tbody.innerHTML = '';

    if (lista.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; padding:30px; color:var(--admin-text-sub);">Nenhum cliente encontrado com os filtros aplicados.</td></tr>';
      atualizarBarraBatch();
      return;
    }

    lista.forEach(c => {
      const tr = document.createElement('tr');
      if (!c.ativo) tr.style.opacity = '0.6';

      const res = ctxCli.getPedidosResumoMap().get(c.id) || {
        visitas: 0, pedidos90d: 0, totalGasto: 0, ultimaVisita: null, produtoFavorito: null, segmento: 'Perdido'
      };
      const zapBadge = c.aceita_contato
        ? `<span class="badge" style="background:#dcfce7; color:#15803d; font-size:11px; padding:2px 8px; border-radius:12px;">Sim 💬</span>`
        : `<span class="badge" style="background:#f1f5f9; color:#64748b; font-size:11px; padding:2px 8px; border-radius:12px;">Não</span>`;

      const statusBadge = !c.ativo
        ? ` <span class="badge" style="background:#fee2e2; color:#991b1b; font-size:10px; margin-left:4px;">Inativo</span>`
        : '';

      const anonBadge = c.anonimizado
        ? ` <span class="badge" style="background:#fef3c7; color:#92400e; font-size:10px; margin-left:4px;">Anonimizado</span>`
        : '';

      // Tags vinculadas ao cliente
      const clienteTagSet = ctxCli.getTagVinculosMap().get(c.id) || new Set();
      const tagsHtml = Array.from(clienteTagSet)
        .map(tid => ctxCli.getTagsCache().find(t => Number(t.id) === Number(tid)))
        .filter(Boolean)
        .map(t => ctxCli.renderTagChip(t))
        .join(' ');

      const sInfo = ctxCli.getSaldosResumoMap().get(c.id);
      const isContaHab = sInfo ? sInfo.conta_habilitada : Boolean(c.conta_habilitada);
      const saldoVal = sInfo ? (Number(sInfo.saldo) || 0) : 0;
      const limiteDisp = sInfo ? (Number(sInfo.limite_disponivel) || 0) : (Number(c.limite_credito) || 0);

      let contaTdHtml = '<span style="color:var(--admin-text-sub); font-size:12px;">Desabilitada</span>';
      if (isContaHab) {
        if (saldoVal > 0) {
          contaTdHtml = `
            <span class="badge" style="background:#dcfce7; color:#15803d; font-weight:700; font-size:11px; padding:2px 8px; border-radius:12px;" title="Crédito pré-pago">+ ${ctxCli.formatarMoeda(saldoVal)}</span>
            <div style="font-size:10px; color:var(--admin-text-sub); margin-top:2px;">Disp: ${ctxCli.formatarMoeda(limiteDisp)}</div>
          `;
        } else if (saldoVal < 0) {
          contaTdHtml = `
            <span class="badge" style="background:#fee2e2; color:#b91c1c; font-weight:700; font-size:11px; padding:2px 8px; border-radius:12px;" title="Débito / Fiado a pagar">${ctxCli.formatarMoeda(saldoVal)}</span>
            <div style="font-size:10px; color:var(--admin-text-sub); margin-top:2px;">Disp: ${ctxCli.formatarMoeda(limiteDisp)}</div>
          `;
        } else {
          contaTdHtml = `
            <span class="badge" style="background:#f1f5f9; color:#475569; font-size:11px; padding:2px 8px; border-radius:12px;">R$ 0,00</span>
            <div style="font-size:10px; color:var(--admin-text-sub); margin-top:2px;">Disp: ${ctxCli.formatarMoeda(limiteDisp)}</div>
          `;
        }
      }

      const checkedAttr = ctxCli.getSelectedClienteIds().has(c.id) ? 'checked' : '';
      const favHtml = res.produtoFavorito
        ? `<div style="font-size:11px; color:var(--admin-text-sub); margin-top:2px;">☕ Fav: ${window.escapeHtml(res.produtoFavorito)}</div>`
        : '';

      tr.innerHTML = `
        <td style="text-align:center;">
          <input type="checkbox" class="chk-cliente-row" data-id="${c.id}" ${checkedAttr} />
        </td>
        <td>
          <strong>${window.escapeHtml(c.nome)}</strong>
          ${statusBadge}${anonBadge}
          ${favHtml}
        </td>
        <td>
          <div style="display:flex; flex-direction:column; gap:4px; align-items:flex-start;">
            ${ctxCli.renderSegmentoBadge(res.segmento)}
            ${tagsHtml ? `<div style="display:flex; flex-wrap:wrap; gap:3px;">${tagsHtml}</div>` : ''}
          </div>
        </td>
        <td>
          <div>${ctxCli.formatarTelefone(c.telefone)}</div>
          ${c.email ? `<div style="font-size:11px; color:var(--admin-text-sub);">${window.escapeHtml(c.email)}</div>` : ''}
        </td>
        <td style="text-align:center; font-weight:600;">
          <span title="Pedidos nos últimos 90 dias">${res.pedidos90d || 0}</span>
          <span style="color:var(--admin-text-sub); font-weight:400;"> / ${res.visitas}</span>
        </td>
        <td style="text-align:right; font-weight:600; color:var(--success);">${ctxCli.formatarMoeda(res.totalGasto)}</td>
        <td style="text-align:center;">${contaTdHtml}</td>
        <td style="font-size:12px; color:var(--admin-text-dim);">${ctxCli.formatarDataHora(res.ultimaVisita)}</td>
        <td style="text-align:center;">${zapBadge}</td>
        <td style="text-align:center; white-space:nowrap;">
          <div style="display:flex; justify-content:center; gap:4px;">
            <button aria-label="Conta de ${window.escapeHtml(c.nome)}" class="btn btn--ghost btn--small btn-conta-cliente" data-id="${c.id}" title="Gerenciar Conta Corrente e Extrato" style="color:#5B9BD5;">💳 Conta</button>
            <button aria-label="Ficha de ${window.escapeHtml(c.nome)}" class="btn btn--ghost btn--small btn-ver-ficha" data-id="${c.id}" title="Ver Ficha 360 e Tags do Cliente">👁️ Ficha</button>
            <button aria-label="Editar ${window.escapeHtml(c.nome)}" class="btn btn--ghost btn--small btn-editar-cliente" data-id="${c.id}" title="Editar dados">✏️</button>
            <button aria-label="Mesclar ${window.escapeHtml(c.nome)}" class="btn btn--ghost btn--small btn-mesclar-cliente" data-id="${c.id}" title="Mesclar duplicado">🔗</button>
            ${!c.anonimizado ? `<button aria-label="Anonimizar ${window.escapeHtml(c.nome)}" class="btn btn--ghost btn--small btn-anonimizar-cliente" data-id="${c.id}" title="Anonimizar dados (LGPD)" style="color:var(--danger);">🗑️</button>` : ''}
          </div>
        </td>
      `;

      tbody.appendChild(tr);
    });

    // Checkboxes de seleção em lote
    tbody.querySelectorAll('.chk-cliente-row').forEach(chk => {
      chk.addEventListener('change', () => {
        const cid = chk.dataset.id;
        if (chk.checked) ctxCli.getSelectedClienteIds().add(cid);
        else ctxCli.getSelectedClienteIds().delete(cid);
        atualizarBarraBatch();
      });
    });

    // Eventos nas ações da tabela
    tbody.querySelectorAll('.btn-conta-cliente').forEach(btn => {
      btn.addEventListener('click', () => ctxCli.abrirModalConta?.(btn.dataset.id));
    });
    tbody.querySelectorAll('.btn-ver-ficha').forEach(btn => {
      btn.addEventListener('click', () => ctxCli.abrirFicha?.(btn.dataset.id));
    });
    tbody.querySelectorAll('.btn-editar-cliente').forEach(btn => {
      btn.addEventListener('click', () => {
        const cliente = ctxCli.getClientesCache().find(x => x.id === btn.dataset.id);
        if (cliente) abrirModalForm(cliente);
      });
    });
    tbody.querySelectorAll('.btn-mesclar-cliente').forEach(btn => {
      btn.addEventListener('click', () => {
        const cliente = ctxCli.getClientesCache().find(x => x.id === btn.dataset.id);
        if (cliente) ctxCli.abrirModalMesclar?.(cliente);
      });
    });
    tbody.querySelectorAll('.btn-anonimizar-cliente').forEach(btn => {
      btn.addEventListener('click', () => {
        const cliente = ctxCli.getClientesCache().find(x => x.id === btn.dataset.id);
        if (cliente) ctxCli.anonimizarCliente?.(cliente);
      });
    });

    atualizarBarraBatch();
  }

  // Seleção em lote: selecionar todos e aplicar/remover tag
  if (chkSelectAll) {
    chkSelectAll.addEventListener('change', () => {
      const visiveis = ctxCli.getClientesFiltrados();
      if (chkSelectAll.checked) {
        visiveis.forEach(c => ctxCli.getSelectedClienteIds().add(c.id));
      } else {
        visiveis.forEach(c => ctxCli.getSelectedClienteIds().delete(c.id));
      }
      renderTabela();
    });
  }

  async function manipularTagEmLote(acao) {
    const tagId = Number(batchTagSelect?.value);
    if (!tagId) {
      window.cafeteriaAdmin.toast('Aviso', 'Selecione uma tag primeiro.', 'warn');
      return;
    }
    const ids = Array.from(ctxCli.getSelectedClienteIds());
    if (!ids.length) return;

    const sb = window.getSupabase();
    try {
      if (acao === 'aplicar') {
        const rows = ids.map(cid => ({ cliente_id: cid, tag_id: tagId }));
        const { error } = await sb.from('cliente_tag_vinculos').upsert(rows, { onConflict: 'cliente_id,tag_id' });
        if (error) throw error;
        window.cafeteriaAdmin.toast('Sucesso', `Tag aplicada em ${ids.length} cliente(s)!`, 'success');
      } else {
        const { error } = await sb
          .from('cliente_tag_vinculos')
          .delete()
          .eq('tag_id', tagId)
          .in('cliente_id', ids);
        if (error) throw error;
        window.cafeteriaAdmin.toast('Sucesso', `Tag removida de ${ids.length} cliente(s)!`, 'success');
      }
      await ctxCli.loadData();
    } catch (err) {
      window.cafeteriaAdmin.toast('Erro', err.message || 'Falha ao atualizar tags em lote.', 'error');
    }
  }

  if (btnBatchAplicarTag) btnBatchAplicarTag.addEventListener('click', () => manipularTagEmLote('aplicar'));
  if (btnBatchRemoverTag) btnBatchRemoverTag.addEventListener('click', () => manipularTagEmLote('remover'));

  // Clique nos cartões de segmento para filtrar rapidamente
  document.querySelectorAll('.crm-seg-card').forEach(card => {
    card.addEventListener('click', () => {
      const filterSegmento = document.getElementById('filter-cliente-segmento');
      if (!filterSegmento) return;
      const seg = card.dataset.seg;
      filterSegmento.value = (filterSegmento.value === seg) ? '' : seg;
      renderTabela();
    });
  });

  // --- Modal Novo / Editar Cliente ---
  function abrirModalForm(cliente = null) {
    if (!modalClienteOverlay) return;
    formCliente.reset();

    if (cliente) {
      modalClienteTitle.textContent = 'Editar Cliente';
      formClienteId.value = cliente.id;
      formClienteNome.value = cliente.nome || '';
      formClienteTelefone.value = ctxCli.formatarTelefone(cliente.telefone);
      formClienteNascimento.value = cliente.data_nascimento || '';
      formClienteEmail.value = cliente.email || '';
      formClienteObs.value = cliente.observacoes || '';
      if (formClienteContaHabilitada) {
        formClienteContaHabilitada.checked = Boolean(cliente.conta_habilitada);
        if (boxContaConfig) boxContaConfig.style.display = cliente.conta_habilitada ? 'block' : 'none';
        if (formClienteLimiteCredito) formClienteLimiteCredito.value = cliente.limite_credito !== undefined ? Number(cliente.limite_credito).toFixed(2) : '0.00';
        if (formClienteDiaVencimento) formClienteDiaVencimento.value = cliente.dia_vencimento || '';
      }
      formClienteAceitaContato.checked = Boolean(cliente.aceita_contato);
      formClienteAtivo.checked = cliente.ativo !== false;
    } else {
      modalClienteTitle.textContent = 'Novo Cliente';
      formClienteId.value = '';
      if (formClienteContaHabilitada) {
        formClienteContaHabilitada.checked = false;
        if (boxContaConfig) boxContaConfig.style.display = 'none';
        if (formClienteLimiteCredito) formClienteLimiteCredito.value = '0.00';
        if (formClienteDiaVencimento) formClienteDiaVencimento.value = '';
      }
      formClienteAceitaContato.checked = true;
      formClienteAtivo.checked = true;
    }

    ctxCli.abrirOverlay(modalClienteOverlay);
    if (formClienteNome) formClienteNome.focus();
  }

  function fecharModalForm() {
    ctxCli.fecharOverlay(modalClienteOverlay);
  }

  if (formClienteContaHabilitada) {
    formClienteContaHabilitada.addEventListener('change', () => {
      if (boxContaConfig) {
        boxContaConfig.style.display = formClienteContaHabilitada.checked ? 'block' : 'none';
      }
    });
  }

  if (btnNovoCliente) btnNovoCliente.addEventListener('click', () => abrirModalForm());

  if (formCliente) {
    formCliente.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = formClienteId.value;
      const nome = formClienteNome.value.trim();
      const telefone = formClienteTelefone.value.trim();
      const email = formClienteEmail.value.trim();
      const dataNascimento = formClienteNascimento.value;
      const observacoes = formClienteObs.value.trim();
      const contaHabilitada = formClienteContaHabilitada ? formClienteContaHabilitada.checked : false;
      const limiteCredito = formClienteLimiteCredito ? (Number(formClienteLimiteCredito.value) || 0) : 0;
      const diaVencimento = formClienteDiaVencimento && formClienteDiaVencimento.value ? Number(formClienteDiaVencimento.value) : null;
      const aceitaContato = formClienteAceitaContato.checked;
      const ativo = formClienteAtivo.checked;

      if (!nome) {
        window.cafeteriaAdmin.toast('Erro', 'Informe o nome do cliente.', 'error');
        return;
      }
      if (!telefone || telefone.replace(/\D/g, '').length < 10) {
        window.cafeteriaAdmin.toast('Erro', 'Informe um telefone válido com DDD (mínimo 10 dígitos).', 'error');
        return;
      }

      const btnSalvar = document.getElementById('btn-salvar-cliente');
      if (btnSalvar) {
        btnSalvar.disabled = true;
        btnSalvar.textContent = 'Salvando...';
      }

      try {
        const dados = {
          nome,
          telefone,
          email: email || null,
          data_nascimento: dataNascimento || null,
          observacoes: observacoes || null,
          conta_habilitada: contaHabilitada,
          limite_credito: limiteCredito,
          dia_vencimento: diaVencimento,
          aceita_contato: aceitaContato,
          ativo
        };

        if (id) {
          await window.cafeteriaDB.clientes.update(id, dados);
          window.cafeteriaAdmin.toast('Sucesso', 'Cliente atualizado com sucesso!', 'success');
        } else {
          await window.cafeteriaDB.clientes.create(dados);
          window.cafeteriaAdmin.toast('Sucesso', 'Cliente cadastrado com sucesso!', 'success');
        }

        fecharModalForm();
        await ctxCli.loadData();
      } catch (err) {
        console.error('[Clientes] Erro ao salvar:', err);
        const msg = (err.message && err.message.includes('unique'))
          ? 'Este telefone já está cadastrado para outro cliente.'
          : (err.message || 'Erro ao salvar cliente.');
        window.cafeteriaAdmin.toast('Erro', msg, 'error');
      } finally {
        if (btnSalvar) {
          btnSalvar.disabled = false;
          btnSalvar.textContent = 'Salvar Cliente';
        }
      }
    });
  }


  ctxCli.renderTabela = renderTabela;
  ctxCli.abrirModalForm = abrirModalForm;
})();
