/**
 * js/admin/settings-operacao.js
 * Configurações Fiscais (NFC-e), Pedido Online, Modo Espetáculo e Cashback (CAF-000137)
 */
export function initConfigOperacao(admin) {
  const escHtml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;");
  // --- CAF-000124: MÓDULO FISCAL & NFC-E ---
  const inputNfceAtiva = document.getElementById('config-nfce-ativa');
  const selectNfceModo = document.getElementById('config-nfce-modo');
  const selectNfceAmbiente = document.getElementById('config-nfce-ambiente');
  const selectNfceProvedor = document.getElementById('config-nfce-provedor');
  const inputNfceSerie = document.getElementById('config-nfce-serie');
  const inputNfceProximoNumero = document.getElementById('config-nfce-proximo-numero');
  const inputNfceCnpj = document.getElementById('config-nfce-cnpj');
  const inputNfceRazaoSocial = document.getElementById('config-nfce-razao-social');
  const inputNfceIe = document.getElementById('config-nfce-ie');
  const btnSalvarNfce = document.getElementById('btn-salvar-config-nfce');

  const inputNfceFiltroMes = document.getElementById('config-nfce-filtro-mes');
  const selectNfceFiltroStatus = document.getElementById('config-nfce-filtro-status');
  const btnAtualizarNfceLista = document.getElementById('btn-atualizar-nfce-lista');
  const tbodyNfce = document.getElementById('config-nfce-tbody');

  const lblResumoAutorizadas = document.getElementById('nfce-resumo-autorizadas');
  const lblResumoValor = document.getElementById('nfce-resumo-valor');
  const lblResumoCanceladas = document.getElementById('nfce-resumo-canceladas');
  const lblResumoRejeitadas = document.getElementById('nfce-resumo-rejeitadas');
  const lblResumoContingencia = document.getElementById('nfce-resumo-contingencia');

  async function carregarConfigNfce() {
    if (!window.cafeteriaSupabase) return;
    try {
      const { data: rows } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .select('chave, valor')
        .in('chave', [
          'nfce_ativa', 'nfce_modo_emissao', 'nfce_ambiente', 'nfce_provedor',
          'nfce_serie', 'nfce_proximo_numero', 'nfce_emitente_cnpj',
          'nfce_emitente_razao_social', 'nfce_emitente_ie'
        ]);

      (rows || []).forEach(r => {
        const valStr = typeof r.valor === 'string' ? r.valor : (r.valor !== null && r.valor !== undefined ? String(r.valor).replace(/^"|"$/g, '') : '');
        if (r.chave === 'nfce_ativa' && inputNfceAtiva) inputNfceAtiva.checked = r.valor === true || r.valor === 'true';
        if (r.chave === 'nfce_modo_emissao' && selectNfceModo) selectNfceModo.value = valStr || 'sob_demanda';
        if (r.chave === 'nfce_ambiente' && selectNfceAmbiente) selectNfceAmbiente.value = valStr || 'homologacao';
        if (r.chave === 'nfce_provedor' && selectNfceProvedor) selectNfceProvedor.value = valStr || 'sandbox';
        if (r.chave === 'nfce_serie' && inputNfceSerie) inputNfceSerie.value = valStr || '1';
        if (r.chave === 'nfce_proximo_numero' && inputNfceProximoNumero) inputNfceProximoNumero.value = valStr || '1';
        if (r.chave === 'nfce_emitente_cnpj' && inputNfceCnpj) inputNfceCnpj.value = valStr || '00.000.000/0001-91';
        if (r.chave === 'nfce_emitente_razao_social' && inputNfceRazaoSocial) inputNfceRazaoSocial.value = valStr || 'Cafeteria do Teatro Ltda';
        if (r.chave === 'nfce_emitente_ie' && inputNfceIe) inputNfceIe.value = valStr || '123456789';
      });
    } catch (err) {
      console.warn('Erro ao carregar configurações fiscais:', err);
    }
  }

  async function carregarListaNotasFiscais() {
    if (!tbodyNfce || !window.cafeteriaDB?.nfce) return;
    const mesAtual = inputNfceFiltroMes?.value || new Date().toISOString().slice(0, 7);
    const statusFiltro = selectNfceFiltroStatus?.value || null;

    try {
      tbodyNfce.innerHTML = '<tr><td colspan="7" class="text-center">Carregando notas fiscais...</td></tr>';
      const { notas = [], resumo = {} } = await window.cafeteriaDB.nfce.listarNotas({
        anoMes: mesAtual,
        status: statusFiltro
      });

      if (lblResumoAutorizadas) lblResumoAutorizadas.textContent = resumo.total_autorizadas || 0;
      if (lblResumoValor) {
        lblResumoValor.textContent = Number(resumo.valor_total_autorizado || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      }
      if (lblResumoCanceladas) lblResumoCanceladas.textContent = resumo.total_canceladas || 0;
      if (lblResumoRejeitadas) lblResumoRejeitadas.textContent = resumo.total_rejeitadas || 0;
      if (lblResumoContingencia) lblResumoContingencia.textContent = resumo.total_contingencia || 0;

      if (!notas.length) {
        tbodyNfce.innerHTML = '<tr><td colspan="7" class="text-center">Nenhuma nota fiscal emitida no período.</td></tr>';
        return;
      }

      tbodyNfce.innerHTML = notas.map(n => {
        const numSerie = `${n.numero} / ${n.serie}`;
        const dataFmt = new Date(n.created_at).toLocaleString('pt-BR');
        const totalFmt = Number(n.valor_total || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const docConsumidor = n.consumidor_cpf_cnpj || 'Não informado';
        const statusBadge = n.status === 'autorizada'
          ? '<span class="status-badge status-badge--success">Autorizada</span>'
          : n.status === 'cancelada'
          ? '<span class="status-badge status-badge--danger">Cancelada</span>'
          : n.status === 'rejeitada'
          ? '<span class="status-badge status-badge--warning">Rejeitada</span>'
          : '<span class="status-badge status-badge--neutral">Contingência</span>';

        const canCancel = n.status === 'autorizada';
        const canRetry = n.status === 'rejeitada' || n.status === 'contingencia';

        return `
          <tr data-nota-id="${n.id}">
            <td><strong>${escHtml(numSerie)}</strong></td>
            <td><small>${escHtml(dataFmt)}</small></td>
            <td>Mesa ${escHtml(n.mesa_codigo || '-')}</td>
            <td><small>${escHtml(docConsumidor)}</small></td>
            <td><strong>${totalFmt}</strong></td>
            <td>${statusBadge}</td>
            <td style="white-space: nowrap;">
              <button type="button" class="btn btn--secondary btn--sm btn-imprimir-danfe" data-id="${n.id}" title="Imprimir DANFE NFC-e">🖨️ DANFE</button>
              ${canCancel ? `<button type="button" class="btn btn--ghost btn--sm btn-cancelar-nota text-danger" data-id="${n.id}" title="Cancelar Nota">🚫 Cancelar</button>` : ''}
              ${canRetry ? `<button type="button" class="btn btn--outline-dark btn--sm btn-reenviar-nota" data-fechamento="${n.fechamento_id || ''}" title="Reenviar Nota">🔄 Reenviar</button>` : ''}
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      console.error('Erro ao listar notas fiscais:', err);
      tbodyNfce.innerHTML = '<tr><td colspan="7" class="text-center" style="color:#dc2626;">Erro ao carregar relatório fiscal.</td></tr>';
    }
  }

  btnSalvarNfce?.addEventListener('click', async () => {
    const textoOriginal = btnSalvarNfce.textContent;
    btnSalvarNfce.disabled = true;
    btnSalvarNfce.textContent = 'Salvando...';
    try {
      const payload = [
        { chave: 'nfce_ativa', valor: inputNfceAtiva?.checked ?? true, updated_at: new Date().toISOString() },
        { chave: 'nfce_modo_emissao', valor: selectNfceModo?.value || 'sob_demanda', updated_at: new Date().toISOString() },
        { chave: 'nfce_ambiente', valor: selectNfceAmbiente?.value || 'homologacao', updated_at: new Date().toISOString() },
        { chave: 'nfce_provedor', valor: selectNfceProvedor?.value || 'sandbox', updated_at: new Date().toISOString() },
        { chave: 'nfce_serie', valor: parseInt(inputNfceSerie?.value, 10) || 1, updated_at: new Date().toISOString() },
        { chave: 'nfce_proximo_numero', valor: parseInt(inputNfceProximoNumero?.value, 10) || 1, updated_at: new Date().toISOString() },
        { chave: 'nfce_emitente_cnpj', valor: (inputNfceCnpj?.value || '').trim(), updated_at: new Date().toISOString() },
        { chave: 'nfce_emitente_razao_social', valor: (inputNfceRazaoSocial?.value || '').trim(), updated_at: new Date().toISOString() },
        { chave: 'nfce_emitente_ie', valor: (inputNfceIe?.value || '').trim(), updated_at: new Date().toISOString() }
      ];

      const { error } = await window.cafeteriaSupabase.from('configuracoes_sistema').upsert(payload);
      if (error) throw error;
      admin.toast('Sucesso', 'Configurações fiscais salvas com sucesso!', 'success');
    } catch (err) {
      console.error('Erro ao salvar configurações fiscais:', err);
      admin.toast('Erro', 'Não foi possível salvar configurações fiscais: ' + (err.message || ''), 'error');
    } finally {
      btnSalvarNfce.disabled = false;
      btnSalvarNfce.textContent = textoOriginal;
    }
  });

  btnAtualizarNfceLista?.addEventListener('click', carregarListaNotasFiscais);
  selectNfceFiltroStatus?.addEventListener('change', carregarListaNotasFiscais);
  inputNfceFiltroMes?.addEventListener('change', carregarListaNotasFiscais);

  tbodyNfce?.addEventListener('click', async (e) => {
    const btnPrint = e.target.closest('.btn-imprimir-danfe');
    if (btnPrint) {
      const notaId = btnPrint.dataset.id;
      const { notas = [] } = await window.cafeteriaDB.nfce.listarNotas({
        anoMes: inputNfceFiltroMes?.value || new Date().toISOString().slice(0, 7)
      });
      const nota = notas.find(n => n.id === notaId);
      if (nota && window.cafeteriaPrint?.printDanfeNfce) {
        window.cafeteriaPrint.printDanfeNfce(nota, {
          razao_social: inputNfceRazaoSocial?.value,
          cnpj: inputNfceCnpj?.value,
          ie: inputNfceIe?.value
        });
      }
      return;
    }

    const btnCancel = e.target.closest('.btn-cancelar-nota');
    if (btnCancel) {
      const notaId = btnCancel.dataset.id;
      const motivo = prompt('Informe a justificativa do cancelamento da NFC-e (mínimo 15 caracteres):');
      if (!motivo) return;
      if (motivo.trim().length < 15) {
        alert('A justificativa deve conter no mínimo 15 caracteres conforme exigência fiscal.');
        return;
      }
      const pin = prompt('Informe o PIN de supervisor/gerente:') || null;
      try {
        await window.cafeteriaDB.nfce.cancelarNfce({ notaId, motivo: motivo.trim(), pin });
        admin.toast('Sucesso', 'NFC-e cancelada com sucesso!', 'success');
        carregarListaNotasFiscais();
      } catch (cancelErr) {
        alert('Falha ao cancelar: ' + (cancelErr.message || 'Erro desconhecido'));
      }
      return;
    }

    const btnRetry = e.target.closest('.btn-reenviar-nota');
    if (btnRetry) {
      const fechamentoId = btnRetry.dataset.fechamento;
      if (!fechamentoId) return;
      btnRetry.disabled = true;
      try {
        const res = await window.cafeteriaDB.nfce.emitirNfce({ fechamentoId });
        if (res?.sucesso) {
          admin.toast('Sucesso', 'NFC-e autorizada com sucesso!', 'success');
          carregarListaNotasFiscais();
        } else {
          alert('Erro na reemissão: ' + (res?.motivo || res?.erro || 'Tente novamente'));
        }
      } catch (retryErr) {
        alert('Erro ao reenviar: ' + retryErr.message);
      } finally {
        btnRetry.disabled = false;
      }
    }
  });

  if (inputNfceFiltroMes && !inputNfceFiltroMes.value) {
    inputNfceFiltroMes.value = new Date().toISOString().slice(0, 7);
  }
  carregarConfigNfce();
  carregarListaNotasFiscais();

  // --- CAF-000038: PEDIDO ONLINE PARA RETIRADA & ENCOMENDAS ---
  const toggleOnlineAtivo = document.getElementById('config-pedido-online-ativo');
  const inputOnlineTempo = document.getElementById('config-pedido-online-tempo');
  const inputOnlineLimite = document.getElementById('config-pedido-online-limite');
  const inputOnlineKds = document.getElementById('config-pedido-online-kds');
  const btnSalvarOnline = document.getElementById('btn-salvar-config-online');
  const btnCompartilharCardapio = document.getElementById('btn-compartilhar-cardapio-online');
  const shareBoxOnline = document.getElementById('config-online-qr-share-box');

  async function carregarConfigOnline() {
    if (!window.cafeteriaSupabase) return;
    try {
      const { data } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .select('chave, valor')
        .in('chave', ['pedido_online_ativo', 'pedido_online_tempo_estimado_min', 'pedido_online_limite_janela', 'pedido_online_antecedencia_kds_min']);
      (data || []).forEach((r) => {
        if (r.chave === 'pedido_online_ativo' && toggleOnlineAtivo) {
          toggleOnlineAtivo.checked = !(r.valor === false || r.valor === 'false');
        }
        if (r.chave === 'pedido_online_tempo_estimado_min' && inputOnlineTempo) {
          inputOnlineTempo.value = parseInt(r.valor, 10) || 15;
        }
        if (r.chave === 'pedido_online_limite_janela' && inputOnlineLimite) {
          inputOnlineLimite.value = parseInt(r.valor, 10) || 5;
        }
        if (r.chave === 'pedido_online_antecedencia_kds_min' && inputOnlineKds) {
          inputOnlineKds.value = parseInt(r.valor, 10) || 20;
        }
      });
    } catch (e) {
      console.warn('Erro ao carregar configurações de pedido online:', e);
    }
  }
  carregarConfigOnline();

  btnSalvarOnline?.addEventListener('click', async () => {
    if (!window.cafeteriaSupabase) return;
    const textoOriginal = btnSalvarOnline.textContent;
    btnSalvarOnline.disabled = true;
    btnSalvarOnline.textContent = 'Salvando...';
    try {
      const payload = [
        { chave: 'pedido_online_ativo', valor: Boolean(toggleOnlineAtivo?.checked), updated_at: new Date().toISOString() },
        { chave: 'pedido_online_tempo_estimado_min', valor: Math.max(5, parseInt(inputOnlineTempo?.value, 10) || 15), updated_at: new Date().toISOString() },
        { chave: 'pedido_online_limite_janela', valor: Math.max(1, parseInt(inputOnlineLimite?.value, 10) || 5), updated_at: new Date().toISOString() },
        { chave: 'pedido_online_antecedencia_kds_min', valor: Math.max(5, parseInt(inputOnlineKds?.value, 10) || 20), updated_at: new Date().toISOString() }
      ];
      const { error } = await window.cafeteriaSupabase.from('configuracoes_sistema').upsert(payload);
      if (error) throw error;
      admin.toast('Sucesso', 'Configurações de pedido online salvas!', 'success');
    } catch (err) {
      console.error('Erro ao salvar configurações online:', err);
      admin.toast('Erro', 'Falha ao salvar configurações online.', 'error');
    } finally {
      btnSalvarOnline.disabled = false;
      btnSalvarOnline.textContent = textoOriginal;
    }
  });

  btnCompartilharCardapio?.addEventListener('click', () => {
    if (!shareBoxOnline) return;
    const urlCardapio = `${window.location.origin}/cardapio.html`;
    let svgQr = '';
    if (typeof qrcode === 'function') {
      try {
        const qr = qrcode(0, 'M');
        qr.addData(urlCardapio);
        qr.make();
        svgQr = qr.createSvgTag(4, 2);
      } catch (e) {}
    }
    shareBoxOnline.style.display = 'block';
    shareBoxOnline.innerHTML = `
      <div style="font-weight:700; margin-bottom:8px;">📲 Link & QR Code para Bio do Instagram, WhatsApp e Cartaz</div>
      ${svgQr ? `<div style="display:inline-block; background:#fff; padding:10px; border-radius:8px; margin-bottom:10px;">${svgQr}</div>` : ''}
      <div style="display:flex; gap:8px; justify-content:center; align-items:center; flex-wrap:wrap;">
        <input type="text" class="field__input" value="${urlCardapio}" readonly style="max-width:340px; text-align:center;" id="input-share-url-cardapio" />
        <button type="button" class="btn btn--primary" id="btn-copy-url-cardapio">📋 Copiar Link</button>
      </div>
    `;
    document.getElementById('btn-copy-url-cardapio')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(urlCardapio);
        admin.toast('Copiado!', 'Link do cardápio copiado para a área de transferência.', 'success');
      } catch (e) {
        document.getElementById('input-share-url-cardapio')?.select();
        document.execCommand('copy');
        admin.toast('Copiado!', 'Link do cardápio copiado.', 'success');
      }
    });
  });

  // --- CAF-000062: MODO DIA DE ESPETÁCULO (TEATRO UNIVATES) ---
  const toggleEspetaculoAtivo = document.getElementById('toggle-espetaculo-ativo');
  const inputEspetaculoNome = document.getElementById('config-espetaculo-nome');
  const inputEspetaculoData = document.getElementById('config-espetaculo-data');
  const inputEspetaculoHorario = document.getElementById('config-espetaculo-horario');
  const btnSalvarEspetaculo = document.getElementById('btn-salvar-config-espetaculo');

  async function carregarConfigEspetaculo() {
    if (!window.cafeteriaSupabase) return;
    try {
      const { data } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .select('chave, valor')
        .in('chave', ['espetaculo_ativo', 'espetaculo_nome', 'espetaculo_data', 'espetaculo_horario_intervalo']);
      (data || []).forEach((r) => {
        const val = typeof r.valor === 'string' ? r.valor.replace(/^"|"$/g, '') : r.valor;
        if (r.chave === 'espetaculo_ativo' && toggleEspetaculoAtivo) {
          toggleEspetaculoAtivo.checked = Boolean(val === true || val === 'true');
        }
        if (r.chave === 'espetaculo_nome' && inputEspetaculoNome) {
          inputEspetaculoNome.value = val || '';
        }
        if (r.chave === 'espetaculo_data' && inputEspetaculoData) {
          inputEspetaculoData.value = val || '';
        }
        if (r.chave === 'espetaculo_horario_intervalo' && inputEspetaculoHorario) {
          inputEspetaculoHorario.value = val || '21:00';
        }
      });
    } catch (e) {
      console.warn('[Settings] Erro ao carregar config espetaculo:', e);
    }
  }

  btnSalvarEspetaculo?.addEventListener('click', async () => {
    const textoOriginal = btnSalvarEspetaculo.textContent;
    btnSalvarEspetaculo.disabled = true;
    btnSalvarEspetaculo.textContent = 'Salvando...';
    try {
      const payload = [
        { chave: 'espetaculo_ativo', valor: Boolean(toggleEspetaculoAtivo?.checked), updated_at: new Date().toISOString() },
        { chave: 'espetaculo_nome', valor: (inputEspetaculoNome?.value || '').trim(), updated_at: new Date().toISOString() },
        { chave: 'espetaculo_data', valor: (inputEspetaculoData?.value || '').trim(), updated_at: new Date().toISOString() },
        { chave: 'espetaculo_horario_intervalo', valor: (inputEspetaculoHorario?.value || '21:00').trim(), updated_at: new Date().toISOString() }
      ];
      const { error } = await window.cafeteriaSupabase.from('configuracoes_sistema').upsert(payload);
      if (error) throw error;
      admin.toast('Sucesso', 'Configurações do Modo Espetáculo salvas!', 'success');
    } catch (err) {
      console.error('Erro ao salvar modo espetaculo:', err);
      admin.toast('Erro', 'Não foi possível salvar o Modo Espetáculo.', 'error');
    } finally {
      btnSalvarEspetaculo.disabled = false;
      btnSalvarEspetaculo.textContent = textoOriginal;
    }
  });

  carregarConfigEspetaculo();

  // --- CAF-000063: FIDELIDADE & CASHBACK AUTOMÁTICO ---
  const toggleCashbackAtivo = document.getElementById('toggle-cashback-ativo');
  const inputCashbackPerc = document.getElementById('config-cashback-percentual');
  const inputCashbackMin = document.getElementById('config-cashback-minimo');
  const btnSalvarCashback = document.getElementById('btn-salvar-config-cashback');

  async function carregarConfigCashback() {
    if (!window.cafeteriaSupabase) return;
    try {
      const { data } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .select('chave, valor')
        .in('chave', ['cashback_ativo', 'cashback_percentual_padrao', 'cashback_valor_minimo_pedido']);
      (data || []).forEach((r) => {
        const val = typeof r.valor === 'string' ? r.valor.replace(/^"|"$/g, '') : r.valor;
        if (r.chave === 'cashback_ativo' && toggleCashbackAtivo) {
          toggleCashbackAtivo.checked = Boolean(val === true || val === 'true');
        }
        if (r.chave === 'cashback_percentual_padrao' && inputCashbackPerc) {
          inputCashbackPerc.value = val !== undefined && val !== null ? val : '5';
        }
        if (r.chave === 'cashback_valor_minimo_pedido' && inputCashbackMin) {
          inputCashbackMin.value = val !== undefined && val !== null ? val : '0';
        }
      });
    } catch (e) {
      console.warn('[Settings] Erro ao carregar config cashback:', e);
    }
  }

  btnSalvarCashback?.addEventListener('click', async () => {
    const textoOriginal = btnSalvarCashback.textContent;
    btnSalvarCashback.disabled = true;
    btnSalvarCashback.textContent = 'Salvando...';
    try {
      const payload = [
        { chave: 'cashback_ativo', valor: Boolean(toggleCashbackAtivo?.checked), updated_at: new Date().toISOString() },
        { chave: 'cashback_percentual_padrao', valor: Number(inputCashbackPerc?.value || 5), updated_at: new Date().toISOString() },
        { chave: 'cashback_valor_minimo_pedido', valor: Number(inputCashbackMin?.value || 0), updated_at: new Date().toISOString() }
      ];
      const { error } = await window.cafeteriaSupabase.from('configuracoes_sistema').upsert(payload);
      if (error) throw error;
      admin.toast('Sucesso', 'Configurações de Fidelidade & Cashback salvas!', 'success');
    } catch (err) {
      console.error('Erro ao salvar cashback:', err);
      admin.toast('Erro', 'Não foi possível salvar o Fidelidade & Cashback.', 'error');
    } finally {
      btnSalvarCashback.disabled = false;
      btnSalvarCashback.textContent = textoOriginal;
    }
  });

  carregarConfigCashback();

}
