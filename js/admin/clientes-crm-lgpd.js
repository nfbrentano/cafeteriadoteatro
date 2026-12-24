/**
 * js/admin/clientes-crm-lgpd.js
 * Campanhas WhatsApp, Solicitações LGPD, Mesclagem e Anonimização (CAF-000137)
 */
(function () {
  "use strict";
  const ctxCli = window.cafeteriaAdmin?._clientes;
  if (!ctxCli) return;

  let activeCampanha = null;
  let activeCampanhaEnviosSet = new Set();

  const btnSolicitacoesLgpd = document.getElementById("btn-solicitacoes-lgpd");
  const modalLgpdOverlay = document.getElementById("modal-lgpd-titulares-overlay");
  const listaLgpdSolicitacoes = document.getElementById("lista-lgpd-solicitacoes");
  const btnCrmCampanhas = document.getElementById("btn-crm-campanhas");
  const modalCrmCampanhasOverlay = document.getElementById("modal-crm-campanhas-overlay");
  const modalMesclarOverlay = document.getElementById("modal-mesclar-cliente-overlay");
  const btnConfirmarMesclar = document.getElementById("btn-confirmar-mesclar");
  const mesclarOrigemNome = document.getElementById("mesclar-origem-nome");
  const mesclarOrigemId = document.getElementById("mesclar-origem-id");
  const mesclarDestinoSelect = document.getElementById("mesclar-destino-id");

  function interpolarMensagemCampanha(template, cliente, res, cupom) {
    const primeiroNome = String(cliente.nome || 'Cliente').trim().split(/\s+/)[0];
    const prodFav = res.produtoFavorito || 'café especial';
    return String(template || '')
      .replace(/\{primeiro_nome\}/gi, primeiroNome)
      .replace(/\{produto_favorito\}/gi, prodFav)
      .replace(/\{cupom\}/gi, cupom || '');
  }

  function calcularDestinatariosCampanha(filtros) {
    let semConsentimento = 0;
    let bloqueadosAntispam = 0;
    const elegiveis = [];

    ctxCli.getClientesCache().forEach(c => {
      if (c.ativo === false || c.anonimizado) return;
      const res = ctxCli.getPedidosResumoMap().get(c.id) || { segmento: 'Perdido', produtosCompradosIds: [] };

      if (filtros.segmento && res.segmento !== filtros.segmento) return;
      if (filtros.tagId) {
        const tSet = ctxCli.getTagVinculosMap().get(c.id);
        if (!tSet || !tSet.has(Number(filtros.tagId))) return;
      }
      if (filtros.produtoId) {
        const prods = Array.isArray(res.produtosCompradosIds) ? res.produtosCompradosIds : [];
        if (!prods.includes(filtros.produtoId)) return;
      }

      // LGPD: Só clientes com aceita_contato = true entram na campanha
      if (!c.aceita_contato || !c.telefone) {
        semConsentimento++;
        return;
      }

      // Anti-spam: limite de 1 campanha a cada X dias (exceto se já enviado nesta mesma campanha ativa)
      if (res.bloqueadoAntispam && !(activeCampanha && activeCampanhaEnviosSet.has(c.id))) {
        bloqueadosAntispam++;
        return;
      }

      elegiveis.push({ cliente: c, res });
    });

    return { elegiveis, semConsentimento, bloqueadosAntispam };
  }

  function atualizarPreviaElegiveisCampanha() {
    const elResumo = document.getElementById('camp-resumo-elegiveis');
    if (!elResumo) return;
    const filtros = {
      segmento: document.getElementById('camp-segmento')?.value || '',
      tagId: document.getElementById('camp-tag')?.value || '',
      produtoId: document.getElementById('camp-produto')?.value || ''
    };
    const { elegiveis, semConsentimento, bloqueadosAntispam } = calcularDestinatariosCampanha(filtros);
    elResumo.innerHTML = `✅ <strong>${elegiveis.length}</strong> destinatário(s) elegível(is) com consentimento LGPD · <span style="color:#64748b;">(${semConsentimento} ocultados sem opt-in LGPD, ${bloqueadosAntispam} protegidos pelo anti-spam de ${ctxCli.getCrmConfig().antispam_dias}d)</span>`;
  }

  async function renderizarListaDisparoCampanha(campanha) {
    activeCampanha = campanha;
    const box = document.getElementById('camp-disparo-box');
    const titulo = document.getElementById('camp-disparo-titulo');
    const sub = document.getElementById('camp-disparo-sub');
    const tbodyDest = document.getElementById('camp-destinatarios-tbody');
    if (!box || !tbodyDest) return;

    const sb = window.getSupabase();
    activeCampanhaEnviosSet.clear();
    if (sb && campanha.id) {
      const { data: envios } = await window.cafeteriaDB.buscarEmLotes(() => sb
        .from('campanha_envios')
        .select('cliente_id', { count: 'exact' })
        .eq('campanha_id', campanha.id)
        .order('cliente_id', { ascending: true }));
      if (Array.isArray(envios)) {
        envios.forEach(e => activeCampanhaEnviosSet.add(e.cliente_id));
      }
    }

    const { elegiveis } = calcularDestinatariosCampanha({
      segmento: campanha.segmento_filtro || '',
      tagId: campanha.tag_id_filtro || '',
      produtoId: campanha.produto_id_filtro || ''
    });

    box.style.display = 'block';
    if (titulo) titulo.textContent = `Disparo da Campanha: ${campanha.nome}`;
    if (sub) sub.textContent = `${elegiveis.length} cliente(s) na lista`;

    if (!elegiveis.length) {
      tbodyDest.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:14px; color:#64748b;">Nenhum cliente elegível para este filtro no momento.</td></tr>';
      return;
    }

    tbodyDest.innerHTML = elegiveis.map(({ cliente, res }) => {
      const msg = interpolarMensagemCampanha(campanha.mensagem_template, cliente, res, campanha.cupom_codigo);
      const jaEnviado = activeCampanhaEnviosSet.has(cliente.id);
      const fone = String(cliente.telefone || '').replace(/\D/g, '');
      const waLink = `https://wa.me/55${fone.replace(/^55/, '')}?text=${encodeURIComponent(msg)}`;

      return `
        <tr>
          <td>
            <strong>${window.escapeHtml(cliente.nome)}</strong>
            <div style="font-size:11px; color:#64748b;">${ctxCli.formatarTelefone(cliente.telefone)}</div>
          </td>
          <td>${ctxCli.renderSegmentoBadge(res.segmento)}</td>
          <td style="font-size:12px;">${window.escapeHtml(res.produtoFavorito || '—')}</td>
          <td style="font-size:12px; color:#334155; max-width:260px;">${window.escapeHtml(msg)}</td>
          <td style="text-align:center;">
            <a href="${waLink}" target="_blank" rel="noopener noreferrer"
               class="btn ${jaEnviado ? 'btn--ghost' : 'btn--primary'} btn--sm btn-disparar-wa-campanha"
               data-cliente-id="${cliente.id}"
               data-fone="${fone}"
               data-msg="${window.escapeHtml(msg)}"
               style="padding:4px 10px; font-size:12px; text-decoration:none;">
              ${jaEnviado ? '✅ Enviado (Reenviar)' : '💬 Enviar WhatsApp'}
            </a>
          </td>
        </tr>
      `;
    }).join('');

    tbodyDest.querySelectorAll('.btn-disparar-wa-campanha').forEach(btn => {
      btn.addEventListener('click', async () => {
        const clienteId = btn.dataset.clienteId;
        const sbClient = window.getSupabase();
        if (sbClient && campanha.id) {
          await sbClient.from('campanha_envios').upsert({
            campanha_id: campanha.id,
            cliente_id: clienteId,
            telefone_enviado: btn.dataset.fone,
            mensagem_enviada: btn.dataset.msg
          }, { onConflict: 'campanha_id,cliente_id' });
        }
        btn.textContent = '✅ Enviado';
        btn.classList.remove('btn--primary');
        btn.classList.add('btn--ghost');
        carregarHistoricoCampanhas();
      });
    });
  }

  async function carregarHistoricoCampanhas() {
    const tbodyHist = document.getElementById('camp-historico-tbody');
    if (!tbodyHist) return;
    const sb = window.getSupabase();
    if (!sb) return;

    try {
      const { data, error } = await sb
        .from('v_campanhas_conversao')
        .select('*')
        .order('created_at', { ascending: false });

      if (error || !Array.isArray(data) || !data.length) {
        tbodyHist.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:14px; color:#64748b;">Nenhuma campanha registrada ainda.</td></tr>';
        return;
      }

      tbodyHist.innerHTML = data.map(cp => {
        const filtroDesc = [
          cp.segmento_filtro ? `Seg: ${cp.segmento_filtro}` : 'Todos',
          cp.cupom_codigo ? `Cupom: ${cp.cupom_codigo}` : null
        ].filter(Boolean).join(' · ');

        return `
          <tr>
            <td><strong>${window.escapeHtml(cp.nome)}</strong></td>
            <td style="font-size:12px;">${ctxCli.formatarData(cp.created_at)}</td>
            <td style="font-size:12px; color:#475569;">${window.escapeHtml(filtroDesc)}</td>
            <td style="text-align:center; font-weight:600;">${cp.total_enviados || 0}</td>
            <td style="text-align:center; font-weight:700; color:#2563eb;">${cp.clientes_converteram_7d || 0}</td>
            <td style="text-align:right; font-weight:700; color:#15803d;">${ctxCli.formatarMoeda(cp.faturamento_gerado_7d)}</td>
            <td style="text-align:center;">
              <button type="button" class="btn btn--ghost btn--sm btn-abrir-campanha-hist" data-id="${cp.campanha_id}" style="padding:3px 8px; font-size:11px;">
                📋 Ver Lista
              </button>
            </td>
          </tr>
        `;
      }).join('');

      tbodyHist.querySelectorAll('.btn-abrir-campanha-hist').forEach(btn => {
        btn.addEventListener('click', () => {
          const item = data.find(d => String(d.campanha_id) === String(btn.dataset.id));
          if (item) {
            renderizarListaDisparoCampanha({
              id: item.campanha_id,
              nome: item.nome,
              segmento_filtro: item.segmento_filtro,
              tag_id_filtro: item.tag_id_filtro,
              produto_id_filtro: item.produto_id_filtro,
              cupom_codigo: item.cupom_codigo,
              mensagem_template: item.mensagem_template
            });
          }
        });
      });
    } catch (e) {
      // ignora se a view ainda não foi criada
    }
  }

  if (btnCrmCampanhas) {
    btnCrmCampanhas.addEventListener('click', () => {
      atualizarPreviaElegiveisCampanha();
      carregarHistoricoCampanhas();
      ctxCli.abrirOverlay(modalCrmCampanhasOverlay);
    });
  }

  // --- Solicitações de Titulares LGPD (CAF-000132) ---
  async function carregarSolicitacoesLgpd() {
    if (!listaLgpdSolicitacoes) return;
    listaLgpdSolicitacoes.innerHTML = '<p style="color:#64748b; font-size:13px;">Carregando solicitações...</p>';
    try {
      if (!window.cafeteriaDB?.titular?.listar) {
        listaLgpdSolicitacoes.innerHTML = '<p style="color:#ef4444; font-size:13px;">Serviço de titulares não disponível.</p>';
        return;
      }
      const lista = await window.cafeteriaDB.titular.listar();
      if (!lista || lista.length === 0) {
        listaLgpdSolicitacoes.innerHTML = '<p style="color:#64748b; font-size:13px; text-align:center; padding:20px;">Nenhuma solicitação de titular registrada.</p>';
        return;
      }
      listaLgpdSolicitacoes.innerHTML = '';
      lista.forEach(s => {
        const card = document.createElement('div');
        card.style.cssText = 'border:1px solid #e2e8f0; border-radius:8px; padding:14px; background:#fff; display:flex; flex-direction:column; gap:8px;';
        const tipoLabel = s.tipo === 'copia_dados' ? '📄 Cópia dos Dados (JSON)' : '🗑️ Exclusão e Anonimização';
        const statusColor = s.status === 'concluido' ? '#16a34a' : s.status === 'rejeitado' ? '#dc2626' : '#d97706';

        card.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <strong style="color:#0f172a; font-size:14px;">${s.protocolo}</strong>
              <span style="display:inline-block; margin-left:8px; padding:2px 8px; border-radius:12px; font-size:11px; font-weight:700; color:#fff; background:${statusColor};">
                ${s.status.toUpperCase()}
              </span>
            </div>
            <span style="font-size:12px; color:#64748b;">${new Date(s.created_at).toLocaleString('pt-BR')}</span>
          </div>
          <div style="font-size:13px; color:#334155;">
            <div><strong>Titular:</strong> ${s.nome || 'Não informado'} · <strong>WhatsApp:</strong> ${s.telefone || 'Não informado'}</div>
            <div><strong>Tipo:</strong> ${tipoLabel}</div>
            ${s.motivo ? `<div><strong>Motivo:</strong> ${s.motivo}</div>` : ''}
            ${s.resposta_admin ? `<div style="color:#64748b; font-style:italic; margin-top:4px;">Resposta: ${s.resposta_admin}</div>` : ''}
          </div>
          ${s.status === 'pendente' || s.status === 'em_analise' ? `
            <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:6px; flex-wrap:wrap;">
              <button class="btn btn--secondary btn--sm btn-lgpd-export" data-id="${s.id}" data-proto="${s.protocolo}">📥 Exportar Dados</button>
              <button class="btn btn--danger btn--sm btn-lgpd-anon" data-id="${s.id}" data-tel="${s.telefone}">🗑️ Anonimizar</button>
              <button class="btn btn--ghost btn--sm btn-lgpd-rej" data-id="${s.id}">✕ Rejeitar</button>
            </div>
          ` : ''}
        `;
        listaLgpdSolicitacoes.appendChild(card);
      });

      listaLgpdSolicitacoes.querySelectorAll('.btn-lgpd-export').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          const proto = btn.getAttribute('data-proto');
          btn.disabled = true;
          try {
            const res = await window.cafeteriaDB.titular.processar(Number(id), 'exportar');
            if (res && res.dados) {
              const blob = new Blob([JSON.stringify(res.dados, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `titular_${proto}_dados.json`;
              a.click();
              URL.revokeObjectURL(url);
            }
            window.cafeteriaAdmin?.toast ? window.cafeteriaAdmin.toast('Sucesso', 'Relatório compilado e baixado!', 'success') : null;
            carregarSolicitacoesLgpd();
          } catch (e) {
            window.cafeteriaAdmin?.toast ? window.cafeteriaAdmin.toast('Erro', e.message, 'error') : null;
          } finally {
            btn.disabled = false;
          }
        });
      });

      listaLgpdSolicitacoes.querySelectorAll('.btn-lgpd-anon').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (!confirm('Deseja realmente anonimizar os dados cadastrais deste cliente? Esta ação é irreversível conforme a LGPD.')) return;
          btn.disabled = true;
          try {
            await window.cafeteriaDB.titular.processar(Number(id), 'anonimizar');
            window.cafeteriaAdmin?.toast ? window.cafeteriaAdmin.toast('Sucesso', 'Cliente anonimizado com sucesso!', 'success') : null;
            carregarSolicitacoesLgpd();
            await ctxCli.loadData();
          } catch (e) {
            window.cafeteriaAdmin?.toast ? window.cafeteriaAdmin.toast('Erro', e.message, 'error') : null;
          } finally {
            btn.disabled = false;
          }
        });
      });

      listaLgpdSolicitacoes.querySelectorAll('.btn-lgpd-rej').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          const motivo = prompt('Informe o motivo da rejeição da solicitação:');
          if (motivo === null) return;
          btn.disabled = true;
          try {
            await window.cafeteriaDB.titular.processar(Number(id), 'rejeitar', motivo);
            window.cafeteriaAdmin?.toast ? window.cafeteriaAdmin.toast('Sucesso', 'Solicitação rejeitada.', 'info') : null;
            carregarSolicitacoesLgpd();
          } catch (e) {
            window.cafeteriaAdmin?.toast ? window.cafeteriaAdmin.toast('Erro', e.message, 'error') : null;
          } finally {
            btn.disabled = false;
          }
        });
      });
    } catch (err) {
      console.error('[ClientesAdmin][LGPD]', err);
      listaLgpdSolicitacoes.innerHTML = '<p style="color:#ef4444; font-size:13px;">Erro ao carregar solicitações de titulares.</p>';
    }
  }

  if (btnSolicitacoesLgpd) {
    btnSolicitacoesLgpd.addEventListener('click', () => {
      carregarSolicitacoesLgpd();
      ctxCli.abrirOverlay(modalLgpdOverlay);
    });
  }


  ['camp-segmento', 'camp-tag', 'camp-produto'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', atualizarPreviaElegiveisCampanha);
  });

  const btnCriarCampanha = document.getElementById('btn-salvar-criar-campanha');
  if (btnCriarCampanha) {
    btnCriarCampanha.addEventListener('click', async () => {
      const nome = document.getElementById('camp-nome')?.value.trim();
      const segmento = document.getElementById('camp-segmento')?.value || null;
      const tagId = document.getElementById('camp-tag')?.value ? Number(document.getElementById('camp-tag').value) : null;
      const prodId = document.getElementById('camp-produto')?.value || null;
      const cupom = document.getElementById('camp-cupom')?.value.trim() || null;
      const tipoDesconto = document.getElementById('camp-tipo-desconto')?.value || 'percentual';
      const valorDesconto = Math.max(0, parseFloat(document.getElementById('camp-valor-desconto')?.value) || 0);
      const minPedido = Math.max(0, parseFloat(document.getElementById('camp-minimo-desconto')?.value) || 0);
      const msgTemplate = document.getElementById('camp-mensagem')?.value.trim();

      if (!nome || !msgTemplate) {
        window.cafeteriaAdmin.toast('Atenção', 'Informe o nome da campanha e a mensagem do WhatsApp.', 'warn');
        return;
      }

      const sb = window.getSupabase();
      let novaCampanha = {
        id: null,
        nome,
        segmento_filtro: segmento,
        tag_id_filtro: tagId,
        produto_id_filtro: prodId,
        cupom_codigo: cupom,
        tipo_desconto: tipoDesconto,
        valor_desconto: valorDesconto,
        valor_minimo_pedido: minPedido,
        ativa: true,
        mensagem_template: msgTemplate
      };

      if (sb) {
        const { data, error } = await sb
          .from('campanhas')
          .insert({
            nome,
            segmento_filtro: segmento,
            tag_id_filtro: tagId,
            produto_id_filtro: prodId,
            cupom_codigo: cupom,
            tipo_desconto: tipoDesconto,
            valor_desconto: valorDesconto,
            valor_minimo_pedido: minPedido,
            ativa: true,
            mensagem_template: msgTemplate
          })
          .select('*')
          .single();

        if (!error && data) novaCampanha = data;
      }

      await renderizarListaDisparoCampanha(novaCampanha);
      await carregarHistoricoCampanhas();
      window.cafeteriaAdmin?.marcarFormularioLimpo?.('modal-crm-campanhas-overlay');
      window.cafeteriaAdmin.toast('Campanha Pronta', 'Clique em "Enviar WhatsApp" em cada cliente para disparar a mensagem.', 'success');
    });
  }

  // --- Modal Mesclar Duplicados ---
  function abrirModalMesclar(clienteOrigem) {
    if (!modalMesclarOverlay) return;
    mesclarOrigemId.value = clienteOrigem.id;
    mesclarOrigemNome.textContent = `${clienteOrigem.nome} (${ctxCli.formatarTelefone(clienteOrigem.telefone)})`;

    mesclarDestinoSelect.innerHTML = '<option value="">Selecione um cliente principal...</option>';
    ctxCli.getClientesCache()
      .filter(c => c.id !== clienteOrigem.id && c.ativo && !c.anonimizado)
      .forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = `${c.nome} - ${ctxCli.formatarTelefone(c.telefone)}`;
        mesclarDestinoSelect.appendChild(opt);
      });

    ctxCli.abrirOverlay(modalMesclarOverlay);
  }

  function fecharModalMesclar() {
    ctxCli.fecharOverlay(modalMesclarOverlay);
  }


  if (btnConfirmarMesclar) {
    btnConfirmarMesclar.addEventListener('click', async () => {
      const origemId = mesclarOrigemId.value;
      const destinoId = mesclarDestinoSelect.value;

      if (!destinoId) {
        window.cafeteriaAdmin.toast('Atenção', 'Selecione o cliente de destino para receber os pedidos.', 'warn');
        return;
      }

      btnConfirmarMesclar.disabled = true;
      try {
        const res = await window.cafeteriaDB.clientes.mesclar(origemId, destinoId);
        window.cafeteriaAdmin.toast('Sucesso', `Clientes mesclados! ${res.pedidos_migrados || 0} pedido(s) transferidos.`, 'success');
        fecharModalMesclar();
        await ctxCli.loadData();
      } catch (err) {
        console.error('[Clientes Mesclar] Erro:', err);
        window.cafeteriaAdmin.toast('Erro', 'Falha ao mesclar clientes: ' + (err.message || 'tente novamente'), 'error');
      } finally {
        btnConfirmarMesclar.disabled = false;
      }
    });
  }

  // --- Anonimizar Cliente (LGPD) ---
  async function anonimizarCliente(cliente) {
    const ok = await window.cafeteriaAdmin.confirm({
      icon: '🛡️',
      title: 'Anonimizar Dados do Cliente (LGPD)',
      msg: `Deseja anonimizar permanentemente os dados de "${cliente.nome}"? O nome, telefone e email serão apagados para conformidade com a LGPD. Os pedidos serão mantidos sem identificação para garantir a integridade dos relatórios financeiros. Esta ação é irreversível.`,
      okLabel: 'Sim, Anonimizar Dados',
      okClass: 'btn--danger'
    });

    if (!ok) return;

    try {
      await window.cafeteriaDB.clientes.anonimizar(cliente.id);
      window.cafeteriaAdmin.toast('Sucesso', 'Dados do cliente anonimizados com sucesso em conformidade com a LGPD.', 'success');
      await ctxCli.loadData();
    } catch (err) {
      console.error('[Clientes Anonimizar] Erro:', err);
      window.cafeteriaAdmin.toast('Erro', 'Falha ao anonimizar: ' + (err.message || 'tente novamente'), 'error');
    }
  }

  ctxCli.abrirModalMesclar = abrirModalMesclar;
  ctxCli.anonimizarCliente = anonimizarCliente;
})();
