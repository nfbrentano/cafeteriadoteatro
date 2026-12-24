/**
 * js/admin/clientes-conta.js
 * Conta Corrente, Ficha 360 e Tags CRM de Clientes (CAF-000137)
 */
(function () {
  "use strict";
  const ctxCli = window.cafeteriaAdmin?._clientes;
  if (!ctxCli) return;

  let activeClienteConta = null;
  let activeExtratoData = null;
  let activeFichaClienteId = null;

  const modalContaOverlay = document.getElementById('modal-conta-cliente-overlay');
  const modalContaNome = document.getElementById('modal-conta-cliente-nome');
  const modalContaBadgeStatus = document.getElementById('modal-conta-badge-status');
  const modalContaSub = document.getElementById('modal-conta-cliente-sub');
  const contaSaldoAtual = document.getElementById('conta-saldo-atual');
  const contaSaldoTipo = document.getElementById('conta-saldo-tipo');
  const contaLimiteTotal = document.getElementById('conta-limite-total');
  const contaLimiteDisponivel = document.getElementById('conta-limite-disponivel');
  const contaDiaVencimento = document.getElementById('conta-dia-vencimento');
  const btnAbrirDeposito = document.getElementById('btn-abrir-deposito');
  const btnAbrirPagamento = document.getElementById('btn-abrir-pagamento');
  const btnWhatsappExtrato = document.getElementById('btn-whatsapp-extrato');
  const btnImprimirExtrato = document.getElementById('btn-imprimir-extrato');
  const boxLancamentoConta = document.getElementById('box-lancamento-conta');
  const lancamentoContaTitle = document.getElementById('lancamento-conta-title');
  const formLancamentoConta = document.getElementById('form-lancamento-conta');
  const lancamentoTipo = document.getElementById('lancamento-tipo');
  const lancamentoValor = document.getElementById('lancamento-valor');
  const lancamentoForma = document.getElementById('lancamento-forma');
  const lancamentoMotivo = document.getElementById('lancamento-motivo');
  const btnCancelarLancamento = document.getElementById('btn-cancelar-lancamento');
  const tbodyExtratoConta = document.getElementById('tbody-extrato-conta');
  const contaTotalMovimentos = document.getElementById('conta-total-movimentos');

  // Modal Ficha 360
  const modalFichaOverlay = document.getElementById('modal-ficha-cliente-overlay');
  const modalFichaNome = document.getElementById('modal-ficha-cliente-nome');
  const modalFichaContato = document.getElementById('modal-ficha-cliente-contato');
  const modalFichaBadgeWhatsapp = document.getElementById('modal-ficha-badge-whatsapp');
  const modalFichaBtnWhatsapp = document.getElementById('modal-ficha-btn-whatsapp');
  const fichaTotalGasto = document.getElementById('ficha-total-gasto');
  const fichaTotalVisitas = document.getElementById('ficha-total-visitas');
  const fichaTicketMedio = document.getElementById('ficha-ticket-medio');
  const fichaUltimaVisita = document.getElementById('ficha-ultima-visita');
  const fichaBoxObs = document.getElementById('ficha-box-obs');
  const fichaTextoObs = document.getElementById('ficha-texto-obs');
  const fichaSegmentoBadge = document.getElementById('ficha-segmento-badge');
  const fichaTagsContainer = document.getElementById('ficha-tags-container');
  const fichaSelectNovaTag = document.getElementById('ficha-select-nova-tag');
  const btnFichaAddTag = document.getElementById('btn-ficha-add-tag');
  const btnFichaOptoutLgpd = document.getElementById('btn-ficha-optout-lgpd');
  const fichaTbodyTopProdutos = document.getElementById('ficha-tbody-top-produtos');
  const fichaTbodyPedidos = document.getElementById('ficha-tbody-pedidos');

  const btnCrmTags = document.getElementById('btn-crm-tags');
  const modalCrmTagsOverlay = document.getElementById('modal-crm-tags-overlay');
  const formCriarTagCrm = document.getElementById('form-criar-tag-crm');


  async function abrirModalConta(clienteId) {
    if (!modalContaOverlay) return;
    activeClienteConta = clienteId;
    if (boxLancamentoConta) boxLancamentoConta.style.display = 'none';
    if (formLancamentoConta) formLancamentoConta.reset();

    if (modalContaNome) modalContaNome.textContent = 'Carregando conta...';
    if (modalContaBadgeStatus) modalContaBadgeStatus.innerHTML = '';
    if (modalContaSub) modalContaSub.textContent = '';
    if (contaSaldoAtual) contaSaldoAtual.textContent = '...';
    if (contaLimiteTotal) contaLimiteTotal.textContent = '...';
    if (contaLimiteDisponivel) contaLimiteDisponivel.textContent = '...';
    if (contaDiaVencimento) contaDiaVencimento.textContent = '...';
    if (tbodyExtratoConta) tbodyExtratoConta.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:15px; color:#94a3b8;">Carregando extrato...</td></tr>';

    ctxCli.abrirOverlay(modalContaOverlay);

    try {
      const data = await window.cafeteriaDB.clientes.getExtrato(clienteId);
      activeExtratoData = data;

      if (modalContaNome) modalContaNome.textContent = `Conta Corrente — ${data.cliente_nome}`;
      if (modalContaSub) modalContaSub.textContent = `Telefone: ${ctxCli.formatarTelefone(data.cliente_telefone)}`;

      const statusBadge = data.conta_habilitada
        ? '<span class="badge" style="background:#dcfce7; color:#15803d; font-size:11px; padding:2px 8px; border-radius:12px;">Habilitada ✅</span>'
        : '<span class="badge" style="background:#fee2e2; color:#991b1b; font-size:11px; padding:2px 8px; border-radius:12px;">Desabilitada ⚠️</span>';
      if (modalContaBadgeStatus) modalContaBadgeStatus.innerHTML = statusBadge;

      const saldo = Number(data.saldo) || 0;
      const limite = Number(data.limite_credito) || 0;
      const limiteDisp = Number(data.limite_disponivel) || 0;

      if (contaSaldoAtual) {
        contaSaldoAtual.textContent = (saldo > 0 ? '+ ' : '') + ctxCli.formatarMoeda(saldo);
        if (saldo > 0) {
          contaSaldoAtual.style.color = '#15803d';
          if (contaSaldoTipo) contaSaldoTipo.textContent = 'Créditos pré-pagos disponíveis';
        } else if (saldo < 0) {
          contaSaldoAtual.style.color = '#b91c1c';
          if (contaSaldoTipo) contaSaldoTipo.textContent = 'Débito / Fiado a pagar';
        } else {
          contaSaldoAtual.style.color = '#1e293b';
          if (contaSaldoTipo) contaSaldoTipo.textContent = 'Sem débitos ou créditos';
        }
      }

      if (contaLimiteTotal) contaLimiteTotal.textContent = ctxCli.formatarMoeda(limite);
      if (contaLimiteDisponivel) contaLimiteDisponivel.textContent = ctxCli.formatarMoeda(limiteDisp);
      if (contaDiaVencimento) contaDiaVencimento.textContent = data.dia_vencimento ? `Dia ${data.dia_vencimento}` : 'Não fixado';

      renderExtratoTabela(data.movimentos || []);
    } catch (err) {
      console.error('[Conta Extrato] Erro:', err);
      window.cafeteriaAdmin.toast('Erro', 'Falha ao carregar extrato: ' + (err.message || 'tente novamente'), 'error');
    }
  }

  function renderExtratoTabela(movimentos) {
    if (!tbodyExtratoConta) return;
    tbodyExtratoConta.innerHTML = '';
    if (contaTotalMovimentos) contaTotalMovimentos.textContent = `${movimentos.length} registro(s)`;

    if (movimentos.length === 0) {
      tbodyExtratoConta.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:15px; color:#94a3b8;">Nenhuma movimentação registrada para esta conta.</td></tr>';
      return;
    }

    movimentos.forEach(m => {
      const tr = document.createElement('tr');
      const val = Number(m.valor) || 0;
      const valStr = (val > 0 ? '+ ' : '') + ctxCli.formatarMoeda(val);
      const valColor = val > 0 ? '#15803d' : '#b91c1c';

      const tipoBadges = {
        consumo: '<span class="badge" style="background:#fee2e2; color:#991b1b; font-size:10px;">Consumo</span>',
        pagamento: '<span class="badge" style="background:#dcfce7; color:#15803d; font-size:10px;">Pagamento</span>',
        deposito: '<span class="badge" style="background:#e0f2fe; color:#0369a1; font-size:10px;">Depósito</span>',
        estorno: '<span class="badge" style="background:#fef3c7; color:#92400e; font-size:10px;">Estorno</span>',
        ajuste: '<span class="badge" style="background:#f1f5f9; color:#475569; font-size:10px;">Ajuste</span>'
      };

      const ref = m.pedido_id ? `Pedido #${m.pedido_id}` : (m.forma_pagamento ? m.forma_pagamento.toUpperCase() : '-');

      tr.innerHTML = `
        <td style="font-size:11px; color:#475569;">${ctxCli.formatarDataHora(m.created_at)}</td>
        <td>${tipoBadges[m.tipo] || m.tipo}</td>
        <td style="text-align:right; font-weight:700; color:${valColor};">${valStr}</td>
        <td style="font-size:11px;">${window.escapeHtml(ref)}</td>
        <td style="font-size:11px; color:#334155;">${window.escapeHtml(m.motivo || '-')}</td>
        <td style="font-size:11px; color:#64748b;">${window.escapeHtml(m.criado_por_nome || 'Sistema')}</td>
      `;
      tbodyExtratoConta.appendChild(tr);
    });
  }

  if (btnAbrirDeposito) {
    btnAbrirDeposito.addEventListener('click', () => {
      if (boxLancamentoConta) boxLancamentoConta.style.display = 'block';
      if (lancamentoTipo) lancamentoTipo.value = 'deposito';
      if (lancamentoContaTitle) lancamentoContaTitle.textContent = '➕ Adicionar Créditos Pré-pagos (Depósito)';
      if (lancamentoValor) {
        lancamentoValor.value = '';
        lancamentoValor.focus();
      }
      if (lancamentoMotivo) lancamentoMotivo.value = 'Depósito de créditos pré-pagos';
    });
  }

  if (btnAbrirPagamento) {
    btnAbrirPagamento.addEventListener('click', () => {
      if (boxLancamentoConta) boxLancamentoConta.style.display = 'block';
      if (lancamentoTipo) lancamentoTipo.value = 'pagamento';
      if (lancamentoContaTitle) lancamentoContaTitle.textContent = '💵 Receber Pagamento de Conta (Quitar Fiado)';
      if (lancamentoValor) {
        lancamentoValor.value = '';
        lancamentoValor.focus();
      }
      if (lancamentoMotivo) lancamentoMotivo.value = 'Quitação parcial / total de fiado';
    });
  }

  if (btnCancelarLancamento) {
    btnCancelarLancamento.addEventListener('click', () => {
      if (boxLancamentoConta) boxLancamentoConta.style.display = 'none';
    });
  }

  if (formLancamentoConta) {
    formLancamentoConta.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!activeClienteConta) return;

      const tipo = lancamentoTipo.value;
      const valor = Number(lancamentoValor.value);
      const forma = lancamentoForma.value;
      const motivo = lancamentoMotivo.value.trim();

      if (!valor || valor <= 0) {
        window.cafeteriaAdmin.toast('Erro', 'Informe um valor válido maior que zero.', 'error');
        return;
      }

      const btnConfirmar = document.getElementById('btn-confirmar-lancamento');
      if (btnConfirmar) {
        btnConfirmar.disabled = true;
        btnConfirmar.textContent = 'Salvando...';
      }

      try {
        await window.cafeteriaDB.clientes.lancarMovimento({
          clienteId: activeClienteConta,
          tipo,
          valor,
          formaPagamento: forma,
          motivo
        });

        window.cafeteriaAdmin.toast('Sucesso', `${tipo === 'deposito' ? 'Créditos adicionados' : 'Pagamento registrado'} com sucesso!`, 'success');
        if (boxLancamentoConta) boxLancamentoConta.style.display = 'none';
        if (formLancamentoConta) formLancamentoConta.reset();
        await abrirModalConta(activeClienteConta);
        window.cafeteriaAdmin?.marcarFormularioLimpo?.('modal-conta-cliente-overlay');
        await ctxCli.loadData();
      } catch (err) {
        console.error('[Lançar Movimento] Erro:', err);
        window.cafeteriaAdmin.toast('Erro', 'Falha ao registrar movimento: ' + (err.message || 'tente novamente'), 'error');
      } finally {
        if (btnConfirmar) {
          btnConfirmar.disabled = false;
          btnConfirmar.textContent = 'Confirmar Lançamento';
        }
      }
    });
  }

  if (btnWhatsappExtrato) {
    btnWhatsappExtrato.addEventListener('click', () => {
      if (!activeExtratoData) return;
      const tel = (activeExtratoData.cliente_telefone || '').replace(/\D/g, '');
      if (!tel || tel.length < 10) {
        window.cafeteriaAdmin.toast('Aviso', 'Cliente não possui telefone válido para WhatsApp.', 'warn');
        return;
      }
      const numDestino = tel.startsWith('55') ? tel : `55${tel}`;
      const saldo = Number(activeExtratoData.saldo) || 0;
      const statusTxt = saldo > 0
        ? `Você possui *${ctxCli.formatarMoeda(saldo)}* em créditos disponíveis.`
        : (saldo < 0 ? `Seu saldo em aberto é de *${ctxCli.formatarMoeda(Math.abs(saldo))}* (a pagar).` : `Seu saldo atual é de *R$ 0,00*.`);

      const msg = encodeURIComponent(
        `Olá, ${activeExtratoData.cliente_nome}! Segue o resumo da sua conta corrente na Cafeteria do Teatro:\n\n` +
        `💳 *Status da Conta:* ${statusTxt}\n` +
        (activeExtratoData.limite_credito > 0 ? `📊 *Limite Total:* ${ctxCli.formatarMoeda(activeExtratoData.limite_credito)}\n` : '') +
        (activeExtratoData.dia_vencimento ? `📅 *Vencimento:* dia ${activeExtratoData.dia_vencimento}\n\n` : '\n') +
        `Agradecemos pela preferência! Qualquer dúvida estamos à disposição. ☕🎭`
      );
      window.open(`https://wa.me/${numDestino}?text=${msg}`, '_blank');
    });
  }

  if (btnImprimirExtrato) {
    btnImprimirExtrato.addEventListener('click', () => {
      if (!activeExtratoData) return;
      const win = window.open('', '_blank', 'width=700,height=800');
      if (!win) {
        window.cafeteriaAdmin.toast('Erro', 'Pop-up bloqueado pelo navegador.', 'error');
        return;
      }
      const saldo = Number(activeExtratoData.saldo) || 0;
      const rowsHtml = (activeExtratoData.movimentos || []).map(m => {
        const val = Number(m.valor) || 0;
        return `
          <tr>
            <td style="padding:6px; border-bottom:1px solid #ddd;">${ctxCli.formatarDataHora(m.created_at)}</td>
            <td style="padding:6px; border-bottom:1px solid #ddd; text-transform:uppercase;">${m.tipo}</td>
            <td style="padding:6px; border-bottom:1px solid #ddd; text-align:right; font-weight:bold; color:${val > 0 ? 'green' : 'red'};">${(val > 0 ? '+' : '')}${ctxCli.formatarMoeda(val)}</td>
            <td style="padding:6px; border-bottom:1px solid #ddd;">${m.pedido_id ? `Pedido #${m.pedido_id}` : (m.forma_pagamento || '-')}</td>
            <td style="padding:6px; border-bottom:1px solid #ddd;">${m.motivo || '-'}</td>
          </tr>
        `;
      }).join('');

      win.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>Extrato de Conta - ${activeExtratoData.cliente_nome}</title>
          <style>
            body { font-family: sans-serif; padding: 20px; color: #1e293b; font-size: 13px; }
            h2 { margin: 0 0 4px 0; color: #0f172a; }
            .header-info { margin-bottom: 20px; border-bottom: 2px solid #334155; padding-bottom: 10px; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; }
            th { text-align: left; padding: 8px 6px; background: #f1f5f9; border-bottom: 2px solid #cbd5e1; }
          </style>
        </head>
        <body>
          <div class="header-info">
            <h2>Cafeteria do Teatro — Extrato de Conta Corrente</h2>
            <div><strong>Cliente:</strong> ${activeExtratoData.cliente_nome} | <strong>Telefone:</strong> ${ctxCli.formatarTelefone(activeExtratoData.cliente_telefone)}</div>
            <div style="margin-top:6px;"><strong>Saldo Atual:</strong> ${(saldo > 0 ? '+' : '')}${ctxCli.formatarMoeda(saldo)} | <strong>Limite:</strong> ${ctxCli.formatarMoeda(activeExtratoData.limite_credito)}</div>
            <div><strong>Emissão:</strong> ${new Date().toLocaleString('pt-BR')}</div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Data/Hora</th>
                <th>Tipo</th>
                <th style="text-align:right;">Valor</th>
                <th>Ref / Forma</th>
                <th>Motivo</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml || '<tr><td colspan="5" style="text-align:center; padding:15px;">Nenhum movimento registrado.</td></tr>'}
            </tbody>
          </table>
          <script>window.print();<\/script>
        </body>
        </html>
      `);
      win.document.close();
    });
  }

  // --- Modal Ficha 360 do Cliente ---
  function renderTagsNaFicha(clienteId) {
    if (!fichaTagsContainer) return;
    const tagSet = ctxCli.getTagVinculosMap().get(clienteId) || new Set();
    const tags = Array.from(tagSet)
      .map(tid => ctxCli.getTagsCache().find(t => Number(t.id) === Number(tid)))
      .filter(Boolean);

    if (!tags.length) {
      fichaTagsContainer.innerHTML = '<span style="font-size:12px; color:#94a3b8;">Nenhuma tag vinculada a este cliente.</span>';
      return;
    }

    fichaTagsContainer.innerHTML = tags.map(t => ctxCli.renderTagChip(t, true, clienteId)).join('');
    fichaTagsContainer.querySelectorAll('.btn-rm-tag-ficha').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sb = window.getSupabase();
        const tagId = Number(btn.dataset.tag);
        await sb.from('cliente_tag_vinculos').delete().eq('cliente_id', clienteId).eq('tag_id', tagId);
        await ctxCli.loadData();
        renderTagsNaFicha(clienteId);
      });
    });
  }

  async function abrirFicha(clienteId) {
    if (!modalFichaOverlay) return;
    activeFichaClienteId = clienteId;

    modalFichaNome.textContent = 'Carregando...';
    modalFichaContato.textContent = '';
    modalFichaBadgeWhatsapp.innerHTML = '';
    if (modalFichaBtnWhatsapp) modalFichaBtnWhatsapp.style.display = 'none';
    fichaTotalGasto.textContent = '...';
    fichaTotalVisitas.textContent = '...';
    fichaTicketMedio.textContent = '...';
    fichaUltimaVisita.textContent = '...';
    fichaBoxObs.style.display = 'none';
    fichaTbodyTopProdutos.innerHTML = '<tr><td colspan="3" style="text-align:center; padding:10px;">Carregando...</td></tr>';
    fichaTbodyPedidos.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:10px;">Carregando...</td></tr>';

    const resRfv = ctxCli.getPedidosResumoMap().get(clienteId) || { segmento: 'Perdido' };
    if (fichaSegmentoBadge) fichaSegmentoBadge.innerHTML = ctxCli.renderSegmentoBadge(resRfv.segmento);
    renderTagsNaFicha(clienteId);

    ctxCli.abrirOverlay(modalFichaOverlay);

    try {
      const ficha = await window.cafeteriaDB.clientes.getFicha(clienteId);
      if (!ficha || !ficha.cliente) {
        window.cafeteriaAdmin.toast('Erro', 'Não foi possível carregar a ficha do cliente.', 'error');
        fecharFicha();
        return;
      }

      const c = ficha.cliente;
      const res = ficha.resumo || {};
      const topProdutos = ficha.top_produtos || [];
      const pedidos = ficha.ultimos_pedidos || [];

      modalFichaNome.textContent = c.nome;
      const telFmt = ctxCli.formatarTelefone(c.telefone);
      const emailTxt = c.email || 'Sem e-mail';
      const nascTxt = c.data_nascimento ? ` | Nasc: ${ctxCli.formatarData(c.data_nascimento)}` : '';
      modalFichaContato.textContent = `Telefone: ${telFmt} | E-mail: ${emailTxt}${nascTxt}`;

      if (btnFichaOptoutLgpd) {
        btnFichaOptoutLgpd.style.display = c.aceita_contato ? 'inline-flex' : 'none';
      }

      if (c.aceita_contato) {
        modalFichaBadgeWhatsapp.innerHTML = `<span class="badge" style="background:#dcfce7; color:#15803d; font-size:12px; padding:3px 8px; border-radius:12px;">Autoriza WhatsApp (LGPD)</span>`;
        if (modalFichaBtnWhatsapp && c.telefone) {
          const rawTel = c.telefone.replace(/\D/g, '');
          modalFichaBtnWhatsapp.href = `https://wa.me/55${rawTel.replace(/^55/, '')}?text=${encodeURIComponent(`Olá, ${c.nome}! Entramos em contato da Cafeteria do Teatro.`)}`;
          modalFichaBtnWhatsapp.style.display = 'inline-flex';
        }
      } else {
        modalFichaBadgeWhatsapp.innerHTML = `<span class="badge" style="background:#f1f5f9; color:#64748b; font-size:12px; padding:3px 8px; border-radius:12px;">Não autoriza WhatsApp (Opt-out LGPD)</span>`;
        if (modalFichaBtnWhatsapp) modalFichaBtnWhatsapp.style.display = 'none';
      }

      fichaTotalGasto.textContent = ctxCli.formatarMoeda(res.total_gasto);
      fichaTotalVisitas.textContent = res.total_visitas || 0;
      fichaTicketMedio.textContent = ctxCli.formatarMoeda(res.ticket_medio);
      fichaUltimaVisita.textContent = ctxCli.formatarDataHora(res.ultima_visita);

      if (c.observacoes) {
        fichaTextoObs.textContent = c.observacoes;
        fichaBoxObs.style.display = 'block';
      } else {
        fichaBoxObs.style.display = 'none';
      }

      fichaTbodyTopProdutos.innerHTML = '';
      if (topProdutos.length === 0) {
        fichaTbodyTopProdutos.innerHTML = '<tr><td colspan="3" style="text-align:center; padding:12px; color:#64748b;">Nenhum produto consumido até o momento.</td></tr>';
      } else {
        topProdutos.forEach(p => {
          const tr = document.createElement('tr');
          tr.innerHTML = `
            <td><strong>${window.escapeHtml(p.nome_produto)}</strong></td>
            <td style="text-align:center; font-weight:600;">${p.quantidade_total}x</td>
            <td style="text-align:right; font-weight:600; color:#15803d;">${ctxCli.formatarMoeda(p.valor_total)}</td>
          `;
          fichaTbodyTopProdutos.appendChild(tr);
        });
      }

      fichaTbodyPedidos.innerHTML = '';
      if (pedidos.length === 0) {
        fichaTbodyPedidos.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:12px; color:#64748b;">Nenhum pedido registrado para este cliente.</td></tr>';
      } else {
        pedidos.forEach(p => {
          const tr = document.createElement('tr');
          const localStr = p.para_viagem ? '🥡 Viagem' : (p.mesa_codigo ? `Mesa ${p.mesa_codigo}` : 'Balcão');
          const statusBadge = `<span class="badge" style="font-size:11px;">${window.escapeHtml(p.status || 'concluido')}</span>`;

          tr.innerHTML = `
            <td><strong>#${p.numero_pedido || p.id}</strong></td>
            <td style="font-size:12px; color:#475569;">${ctxCli.formatarDataHora(p.created_at)}</td>
            <td>${localStr}</td>
            <td style="font-size:12px; max-width:260px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${window.escapeHtml(p.itens_resumo || '')}">
              ${window.escapeHtml(p.itens_resumo || '-')}
            </td>
            <td style="text-align:right; font-weight:bold; color:#15803d;">${ctxCli.formatarMoeda(p.total)}</td>
            <td style="text-align:center;">${statusBadge}</td>
          `;
          fichaTbodyPedidos.appendChild(tr);
        });
      }
    } catch (err) {
      console.error('[Clientes Ficha] Erro:', err);
      window.cafeteriaAdmin.toast('Erro', 'Falha ao buscar ficha: ' + (err.message || 'tente novamente'), 'error');
    }
  }

  if (btnFichaAddTag) {
    btnFichaAddTag.addEventListener('click', async () => {
      if (!activeFichaClienteId) return;
      const tagId = Number(fichaSelectNovaTag?.value);
      if (!tagId) return;
      const sb = window.getSupabase();
      await sb.from('cliente_tag_vinculos').upsert({ cliente_id: activeFichaClienteId, tag_id: tagId }, { onConflict: 'cliente_id,tag_id' });
      fichaSelectNovaTag.value = '';
      await ctxCli.loadData();
      renderTagsNaFicha(activeFichaClienteId);
    });
  }

  if (btnFichaOptoutLgpd) {
    btnFichaOptoutLgpd.addEventListener('click', async () => {
      if (!activeFichaClienteId) return;
      try {
        await window.cafeteriaDB.clientes.update(activeFichaClienteId, { aceita_contato: false });
        window.cafeteriaAdmin.toast('LGPD', 'Opt-out registrado: este cliente não receberá mais campanhas.', 'info');
        await ctxCli.loadData();
        await abrirFicha(activeFichaClienteId);
      } catch (e) {
        window.cafeteriaAdmin.toast('Erro', 'Não foi possível atualizar o consentimento.', 'error');
      }
    });
  }

  function fecharFicha() {
    ctxCli.fecharOverlay(modalFichaOverlay);
  }


  // --- Modal Tags & Regras RFV (CAF-000041) ---
  function renderListaTagsModal() {
    const container = document.getElementById('crm-lista-tags-existentes');
    if (!container) return;
    if (!ctxCli.getTagsCache().length) {
      container.innerHTML = '<span style="font-size:12px; color:#64748b;">Nenhuma tag cadastrada.</span>';
      return;
    }
    container.innerHTML = ctxCli.getTagsCache().map(t => `
      <span style="display:inline-flex;align-items:center;gap:6px;background:${t.cor}22;color:${t.cor};border:1px solid ${t.cor}66;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600;">
        ${window.escapeHtml(t.nome)}
        <button type="button" class="btn-del-tag-crm" data-id="${t.id}" style="background:none;border:none;color:inherit;cursor:pointer;font-weight:bold;">✕</button>
      </span>
    `).join('');

    container.querySelectorAll('.btn-del-tag-crm').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sb = window.getSupabase();
        await sb.from('cliente_tags').delete().eq('id', Number(btn.dataset.id));
        await ctxCli.loadData();
        renderListaTagsModal();
      });
    });
  }

  if (btnCrmTags) {
    btnCrmTags.addEventListener('click', () => {
      const elAtivo = document.getElementById('cfg-crm-dias-ativo');
      const elPerdido = document.getElementById('cfg-crm-dias-perdido');
      const elFiel = document.getElementById('cfg-crm-pedidos-fiel');
      const elSpam = document.getElementById('cfg-crm-antispam');
      if (elAtivo) elAtivo.value = ctxCli.getCrmConfig().dias_ativo;
      if (elPerdido) elPerdido.value = ctxCli.getCrmConfig().dias_perdido;
      if (elFiel) elFiel.value = ctxCli.getCrmConfig().pedidos_fiel_90d;
      if (elSpam) elSpam.value = ctxCli.getCrmConfig().antispam_dias;
      renderListaTagsModal();
      ctxCli.abrirOverlay(modalCrmTagsOverlay);
    });
  }



  if (formCriarTagCrm) {
    formCriarTagCrm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = document.getElementById('crm-nova-tag-nome')?.value.trim();
      const cor = document.getElementById('crm-nova-tag-cor')?.value || '#c9973a';
      if (!nome) return;
      const sb = window.getSupabase();
      const { error } = await sb.from('cliente_tags').insert({ nome, cor });
      if (error) {
        window.cafeteriaAdmin.toast('Erro', error.message || 'Erro ao criar tag.', 'error');
        return;
      }
      document.getElementById('crm-nova-tag-nome').value = '';
      await ctxCli.loadData();
      renderListaTagsModal();
      window.cafeteriaAdmin.toast('Sucesso', `Tag "${nome}" criada!`, 'success');
    });
  }

  const btnSalvarRegrasRfv = document.getElementById('btn-salvar-regras-rfv');
  if (btnSalvarRegrasRfv) {
    btnSalvarRegrasRfv.addEventListener('click', async () => {
      const diasAtivo = Math.max(1, parseInt(document.getElementById('cfg-crm-dias-ativo')?.value, 10) || 30);
      const diasPerdido = Math.max(diasAtivo + 1, parseInt(document.getElementById('cfg-crm-dias-perdido')?.value, 10) || 90);
      const pedidosFiel = Math.max(2, parseInt(document.getElementById('cfg-crm-pedidos-fiel')?.value, 10) || 4);
      const diasSpam = Math.max(1, parseInt(document.getElementById('cfg-crm-antispam')?.value, 10) || 7);

      const sb = window.getSupabase();
      const resposta = await sb.from('configuracoes_sistema').upsert([
        { chave: 'crm_dias_ativo', valor: diasAtivo },
        { chave: 'crm_dias_perdido', valor: diasPerdido },
        { chave: 'crm_pedidos_fiel_90d', valor: pedidosFiel },
        { chave: 'crm_antispam_dias', valor: diasSpam }
      ], { onConflict: 'chave' });
      if (resposta?.error) {
        window.cafeteriaAdmin.toast('Erro', 'Falha ao salvar os limites RFV: ' + resposta.error.message, 'error');
        return;
      }

      await ctxCli.loadData();
      window.cafeteriaAdmin?.marcarFormularioLimpo?.('modal-crm-tags-overlay');
      window.cafeteriaAdmin.toast('Sucesso', 'Limites RFV atualizados e base reclassificada!', 'success');
    });
  }


  ctxCli.abrirModalConta = abrirModalConta;
  ctxCli.abrirFicha = abrirFicha;
})();
