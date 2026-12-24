/**
 * js/admin/settings-pagamentos.js
 * Configurações de PIX (BR Code EMV) e Taxas de Pagamento (CAF-000137)
 */
export function initConfigPagamentos(admin) {
  // --- CAF-000039 / CAF-000123: PIX QR CODE (BR CODE EMV) E TAXAS DE PAGAMENTO ---
  const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inputPixChave = document.getElementById('config-pix-chave');
  const selectPixTipo = document.getElementById('config-pix-tipo');
  const avisoPixTipo = document.getElementById('config-pix-aviso-tipo');
  const inputPixRecebedor = document.getElementById('config-pix-recebedor');
  const inputPixCidade = document.getElementById('config-pix-cidade');
  const togglePixImprimir = document.getElementById('config-pix-imprimir-conta');
  const inputPixDinamicoAtivo = document.getElementById('config-pix-dinamico-ativo');
  const selectPixPspProvedor = document.getElementById('config-pix-psp-provedor');
  const selectPixExigirKds = document.getElementById('config-pix-exigir-kds');
  const inputPixExpiracaoTotem = document.getElementById('config-pix-expiracao-totem');
  const inputPixExpiracaoOnline = document.getElementById('config-pix-expiracao-online');
  const btnSalvarPix = document.getElementById('btn-salvar-config-pix');
  const btnTestarPix = document.getElementById('btn-testar-qr-pix');
  const previewPixBox = document.getElementById('config-pix-teste-preview');

  const btnAtualizarPixConferencia = document.getElementById('btn-atualizar-pix-conferencia');
  const tbodyPixConferencia = document.getElementById('config-pix-conferencia-tbody');

  const tbodyTaxas = document.getElementById('config-taxas-pagamento-tbody');
  const btnSalvarTaxas = document.getElementById('btn-salvar-taxas-pagamento');

  async function carregarCobrancasPixConferencia() {
    if (!tbodyPixConferencia || !window.cafeteriaSupabase) return;
    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('listar_cobrancas_pix_conferencia');
      if (error) throw error;
      if (!data || data.length === 0) {
        tbodyPixConferencia.innerHTML = '<tr><td colspan="6" class="text-center">Nenhuma divergência ou pendência de conferência.</td></tr>';
        return;
      }
      tbodyPixConferencia.innerHTML = data.map((c) => {
        const isExpirado = c.status === 'expirada';
        const badgeClass = isExpirado ? 'adm-pix-badge-exp' : 'adm-pix-badge-div';
        const statusDesc = isExpirado ? 'Expirada' : (c.motivo_divergencia || 'Divergente');
        const cobradoFmt = Number(c.valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const pagoFmt = c.valor_pago ? Number(c.valor_pago).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '-';
        const refPedido = c.numero_pedido ? `#${c.numero_pedido}` : (c.mesa_codigo ? `Mesa ${c.mesa_codigo}` : '-');

        return `
          <tr>
            <td><code>${escHtml(c.txid || '-')}</code></td>
            <td><strong>${escHtml(c.canal || '-')}</strong> (${escHtml(refPedido)})</td>
            <td>${cobradoFmt}</td>
            <td>${pagoFmt}</td>
            <td><span class="${badgeClass}">${escHtml(statusDesc)}</span></td>
            <td>
              <button type="button" class="btn btn--secondary btn--sm btn-resolver-pix" data-id="${c.id}">
                Resolver / Baixar
              </button>
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      console.warn('Erro ao listar cobranças para conferência:', err);
      tbodyPixConferencia.innerHTML = '<tr><td colspan="6" class="text-center" style="color:#dc2626;">Erro ao carregar lista de conferência.</td></tr>';
    }
  }

  btnAtualizarPixConferencia?.addEventListener('click', carregarCobrancasPixConferencia);

  tbodyPixConferencia?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.btn-resolver-pix');
    if (!btn) return;
    const cobrancaId = btn.dataset.id;
    if (!cobrancaId) return;

    const obs = prompt('Observação da conferência manual (ex: Comprovante verificado no app bancário):', 'Conferido no extrato bancário');
    if (obs === null) return;

    btn.disabled = true;
    try {
      const { error } = await window.cafeteriaSupabase.rpc('resolver_cobranca_pix_conferencia', {
        p_cobranca_id: cobrancaId,
        p_acao: 'aprovar',
        p_observacao: obs
      });
      if (error) throw error;
      admin.toast('Sucesso', 'Cobrança Pix resolvida com sucesso!', 'success');
      carregarCobrancasPixConferencia();
    } catch (err) {
      console.error('Erro ao resolver cobrança Pix:', err);
      admin.toast('Erro', 'Não foi possível resolver cobrança: ' + (err.message || ''), 'error');
      btn.disabled = false;
    }
  });

  // CAF-000142: chave salva antes do tipo existir pede confirmação; o QR não muda até lá
  function atualizarAvisoTipoPix(chaveSalva, tipoSalvo) {
    if (!avisoPixTipo) return;
    const pendente = Boolean(chaveSalva) && !tipoSalvo;
    avisoPixTipo.hidden = !pendente;
    if (!pendente) {
      avisoPixTipo.textContent = '';
      return;
    }
    const emUso = window.cafeteriaPix?.normalizarChavePix(chaveSalva) || chaveSalva;
    avisoPixTipo.textContent = `⚠️ Confirme o tipo da chave Pix e salve. Até lá o QR Code continua usando: ${emUso}. Confira se é a chave certa.`;
  }

  async function carregarConfigPixETaxas() {
    if (!window.cafeteriaSupabase) return;
    try {
      const { data: pixRows, error: pixErro } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .select('chave, valor')
        .in('chave', [
          'pix_chave', 'pix_tipo_chave', 'pix_nome_recebedor', 'pix_cidade', 'pix_imprimir_na_conta',
          'pix_dinamico_ativo', 'pix_psp_provedor', 'pix_exigir_pagamento_kds',
          'pix_expiracao_totem_min', 'pix_expiracao_online_min'
        ]);

      (pixRows || []).forEach((r) => {
        const valStr = typeof r.valor === 'string' ? r.valor : (r.valor !== null && r.valor !== undefined ? String(r.valor).replace(/^"|"$/g, '') : '');
        if (r.chave === 'pix_chave' && inputPixChave) inputPixChave.value = valStr;
        if (r.chave === 'pix_tipo_chave' && selectPixTipo) selectPixTipo.value = valStr;
        if (r.chave === 'pix_nome_recebedor' && inputPixRecebedor) inputPixRecebedor.value = valStr || 'CAFETERIA DO TEATRO';
        if (r.chave === 'pix_cidade' && inputPixCidade) inputPixCidade.value = valStr || 'LAJEADO';
        if (r.chave === 'pix_imprimir_na_conta' && togglePixImprimir) {
          togglePixImprimir.checked = r.valor === true || r.valor === 'true';
        }
        if (r.chave === 'pix_dinamico_ativo' && inputPixDinamicoAtivo) {
          inputPixDinamicoAtivo.checked = r.valor === true || r.valor === 'true';
        }
        if (r.chave === 'pix_psp_provedor' && selectPixPspProvedor) {
          selectPixPspProvedor.value = valStr || 'sandbox';
        }
        if (r.chave === 'pix_exigir_pagamento_kds' && selectPixExigirKds) {
          selectPixExigirKds.value = valStr || 'sempre';
        }
        if (r.chave === 'pix_expiracao_totem_min' && inputPixExpiracaoTotem) {
          inputPixExpiracaoTotem.value = valStr || '10';
        }
        if (r.chave === 'pix_expiracao_online_min' && inputPixExpiracaoOnline) {
          inputPixExpiracaoOnline.value = valStr || '30';
        }
      });
      if (!pixErro) atualizarAvisoTipoPix((inputPixChave?.value || '').trim(), selectPixTipo?.value || '');
    } catch (err) {
      console.warn('Erro ao carregar configurações Pix:', err);
    }

    carregarCobrancasPixConferencia();

    if (tbodyTaxas) {
      try {
        const { data: taxasRows, error } = await window.cafeteriaSupabase
          .from('formas_pagamento_taxas')
          .select('*')
          .order('forma', { ascending: true });
        if (error) throw error;

        const lista = taxasRows && taxasRows.length > 0 ? taxasRows : [
          { forma: 'dinheiro', nome: 'Dinheiro', taxa_percentual: 0, taxa_fixa: 0, prazo_recebimento_dias: 0, ativo: true },
          { forma: 'pix', nome: 'Pix', taxa_percentual: 0, taxa_fixa: 0, prazo_recebimento_dias: 0, ativo: true },
          { forma: 'cartao_debito', nome: 'Cartão de Débito', taxa_percentual: 1.39, taxa_fixa: 0, prazo_recebimento_dias: 1, ativo: true },
          { forma: 'cartao_credito', nome: 'Cartão de Crédito', taxa_percentual: 3.19, taxa_fixa: 0, prazo_recebimento_dias: 30, ativo: true },
          { forma: 'outros', nome: 'Outros / Vale', taxa_percentual: 0, taxa_fixa: 0, prazo_recebimento_dias: 0, ativo: true }
        ];

        tbodyTaxas.innerHTML = lista.map((t) => `
          <tr data-forma="${t.forma || t.codigo}" data-codigo="${t.forma || t.codigo}">
            <td style="font-weight:600;">${t.nome || t.forma || t.codigo}</td>
            <td>
              <input type="number" class="field__input taxa-perc-input" step="0.01" min="0" max="100" value="${Number(t.taxa_percentual || 0).toFixed(2)}" style="max-width:110px;" />
            </td>
            <td>
              <input type="number" class="field__input taxa-fixa-input" step="0.01" min="0" value="${Number(t.taxa_fixa || 0).toFixed(2)}" style="max-width:110px;" />
            </td>
            <td>
              <input type="number" class="field__input taxa-prazo-input" step="1" min="0" value="${parseInt(t.prazo_recebimento_dias || 0, 10)}" style="max-width:95px;" />
            </td>
            <td style="text-align:center;">
              <input type="checkbox" class="taxa-ativo-input" ${t.ativo !== false ? 'checked' : ''} />
            </td>
          </tr>
        `).join('');
      } catch (err) {
        console.warn('Erro ao carregar formas_pagamento_taxas:', err);
        tbodyTaxas.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#dc2626;">Erro ao carregar taxas de pagamento. Execute a migration CAF-000039.</td></tr>';
      }
    }
  }

  carregarConfigPixETaxas();

  btnSalvarPix?.addEventListener('click', async () => {
    const chave = (inputPixChave?.value || '').trim();
    const tipoChave = chave ? (selectPixTipo?.value || '') : '';
    const recebedor = (inputPixRecebedor?.value || 'CAFETERIA DO TEATRO').trim().slice(0, 25);
    const cidade = (inputPixCidade?.value || '').trim().slice(0, 15) || 'LAJEADO';

    if (chave) {
      const conferida = window.cafeteriaPix?.validarChavePix(chave, tipoChave)
        || { ok: false, erro: 'Módulo Pix (pix-brcode.js) não carregado.' };
      if (!conferida.ok) {
        admin.toast('Chave Pix não salva', conferida.erro, 'error');
        (tipoChave ? inputPixChave : selectPixTipo)?.focus();
        return;
      }
    }
    const imprimir = Boolean(togglePixImprimir?.checked);
    const dinamicoAtivo = Boolean(inputPixDinamicoAtivo?.checked);
    const pspProvedor = selectPixPspProvedor?.value || 'sandbox';
    const exigirKds = selectPixExigirKds?.value || 'sempre';
    const expTotem = parseInt(inputPixExpiracaoTotem?.value || '10', 10);
    const expOnline = parseInt(inputPixExpiracaoOnline?.value || '30', 10);

    const textoOriginal = btnSalvarPix.textContent;
    btnSalvarPix.disabled = true;
    btnSalvarPix.textContent = 'Salvando...';
    try {
      const payload = [
        { chave: 'pix_chave', valor: chave, updated_at: new Date().toISOString() },
        { chave: 'pix_tipo_chave', valor: tipoChave, updated_at: new Date().toISOString() },
        { chave: 'pix_nome_recebedor', valor: recebedor, updated_at: new Date().toISOString() },
        { chave: 'pix_cidade', valor: cidade, updated_at: new Date().toISOString() },
        { chave: 'pix_imprimir_na_conta', valor: imprimir, updated_at: new Date().toISOString() },
        { chave: 'pix_dinamico_ativo', valor: dinamicoAtivo, updated_at: new Date().toISOString() },
        { chave: 'pix_psp_provedor', valor: pspProvedor, updated_at: new Date().toISOString() },
        { chave: 'pix_exigir_pagamento_kds', valor: exigirKds, updated_at: new Date().toISOString() },
        { chave: 'pix_expiracao_totem_min', valor: expTotem, updated_at: new Date().toISOString() },
        { chave: 'pix_expiracao_online_min', valor: expOnline, updated_at: new Date().toISOString() }
      ];
      const { error } = await window.cafeteriaSupabase.from('configuracoes_sistema').upsert(payload);
      if (error) throw error;

      if (window.cafeteriaPix) {
        try {
          if (typeof window.cafeteriaPix.obterConfigPix === 'function') {
            await window.cafeteriaPix.obterConfigPix(true);
          } else if (typeof window.cafeteriaPix.getPixConfig === 'function') {
            await window.cafeteriaPix.getPixConfig(true);
          }
        } catch (cacheErr) {
          console.warn('Aviso ao renovar cache Pix:', cacheErr);
        }
      }
      atualizarAvisoTipoPix(chave, tipoChave);
      admin.toast('Sucesso', 'Configurações Pix salvas com sucesso!', 'success');
    } catch (err) {
      console.error('Erro ao salvar configurações Pix:', err);
      admin.toast('Erro', 'Não foi possível salvar configurações Pix.', 'error');
    } finally {
      btnSalvarPix.disabled = false;
      btnSalvarPix.textContent = textoOriginal;
    }
  });

  // A pré-visualização mostra o que está no formulário; ao editar, deixa de valer
  [inputPixChave, selectPixTipo, inputPixRecebedor, inputPixCidade].forEach((campo) => {
    campo?.addEventListener('input', () => {
      if (previewPixBox) previewPixBox.style.display = 'none';
    });
  });

  btnTestarPix?.addEventListener('click', () => {
    const chave = (inputPixChave?.value || '').trim();
    if (!chave) {
      admin.toast('Chave Pix vazia', 'Informe uma chave Pix para testar o QR Code.', 'error');
      return;
    }
    const tipo = selectPixTipo?.value || '';
    const recebedor = (inputPixRecebedor?.value || 'CAFETERIA DO TEATRO').trim();
    const cidade = (inputPixCidade?.value || '').trim() || 'LAJEADO';

    if (!window.cafeteriaPix) {
      admin.toast('Erro', 'Módulo Pix (pix-brcode.js) não carregado.', 'error');
      return;
    }

    const recusar = (mensagem) => {
      admin.toast('Erro no Pix', mensagem, 'error');
      if (previewPixBox) {
        previewPixBox.style.display = 'none';
        previewPixBox.innerHTML = '';
      }
    };

    const conferida = window.cafeteriaPix.validarChavePix(chave, tipo);
    if (!conferida.ok) {
      recusar(conferida.erro);
      return;
    }

    const res = window.cafeteriaPix.gerarPayloadPix({
      chave,
      tipo,
      recebedor,
      cidade,
      valor: 1.00,
      txid: 'TESTE01'
    });
    const lido = res?.ok ? window.cafeteriaPix.decodificarPayloadPix(res.payload) : null;
    if (!lido) {
      recusar(res?.erro || 'Chave Pix inválida ou erro na formatação.');
      return;
    }

    const brCode = res.payload;
    const svgHtml = window.cafeteriaPix.gerarQrSvg(brCode, 4);
    const linhas = [
      ['tipo', 'Tipo', window.cafeteriaPix.TIPOS_CHAVE_PIX[tipo]],
      ['chave', 'Chave', lido.chave],
      ['recebedor', 'Recebedor', lido.recebedor],
      ['cidade', 'Cidade', lido.cidade]
    ];

    if (previewPixBox) {
      previewPixBox.style.display = 'block';
      previewPixBox.innerHTML = `
        <div style="font-weight:700; margin-bottom:6px; color:#0f766e;">QR Code Pix de Teste (R$ 1,00)</div>
        <dl style="display:inline-grid; grid-template-columns:auto auto; gap:2px 10px; text-align:left; font-size:0.8rem; margin:0 0 8px;">
          ${linhas.map(([id, rotulo, valor]) => `<dt style="color:#64748b;">${rotulo}</dt><dd data-pix-campo="${id}" style="margin:0; font-weight:700;">${escHtml(valor)}</dd>`).join('')}
        </dl>
        <div></div>
        <div style="display:inline-block; background:#fff; padding:8px; border-radius:8px; border:1px solid #e2e8f0;">${svgHtml}</div>
        <div style="margin-top:8px; font-family:monospace; font-size:0.72rem; word-break:break-all; background:#fff; padding:8px; border-radius:6px; border:1px solid #cbd5e1;">${escHtml(brCode)}</div>
      `;
    }
  });

  btnSalvarTaxas?.addEventListener('click', async () => {
    if (!tbodyTaxas || !window.cafeteriaSupabase) return;
    const rows = Array.from(tbodyTaxas.querySelectorAll('tr[data-codigo]'));
    if (!rows.length) return;

    const textoOriginal = btnSalvarTaxas.textContent;
    btnSalvarTaxas.disabled = true;
    btnSalvarTaxas.textContent = 'Salvando...';
    try {
      for (const tr of rows) {
        const forma = tr.getAttribute('data-forma') || tr.getAttribute('data-codigo');
        const taxaPerc = Math.max(0, parseFloat(tr.querySelector('.taxa-perc-input')?.value) || 0);
        const taxaFixa = Math.max(0, parseFloat(tr.querySelector('.taxa-fixa-input')?.value) || 0);
        const prazo = Math.max(0, parseInt(tr.querySelector('.taxa-prazo-input')?.value, 10) || 0);
        const ativo = Boolean(tr.querySelector('.taxa-ativo-input')?.checked);

        const { error } = await window.cafeteriaSupabase
          .from('formas_pagamento_taxas')
          .update({
            taxa_percentual: taxaPerc,
            taxa_fixa: taxaFixa,
            prazo_recebimento_dias: prazo,
            ativo,
            updated_at: new Date().toISOString()
          })
          .eq('forma', forma);
        if (error) throw error;
      }
      admin.toast('Sucesso', 'Taxas de pagamento atualizadas! Valem apenas para novas vendas.', 'success');
    } catch (err) {
      console.error('Erro ao salvar taxas de pagamento:', err);
      admin.toast('Erro', 'Não foi possível salvar as taxas de pagamento.', 'error');
    } finally {
      btnSalvarTaxas.disabled = false;
      btnSalvarTaxas.textContent = textoOriginal;
    }
  });

}
