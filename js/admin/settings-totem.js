/**
 * js/admin/settings-totem.js
 * Configurações de Totem de Autoatendimento e Sugestões (CAF-000137)
 */
export function initConfigTotem(admin) {
  // --- CAF-000040: TOTEM DE AUTOATENDIMENTO NO BALCÃO ---
  const btnGerarTotem = document.getElementById('btn-gerar-pareamento-totem');
  const boxCodigoTotem = document.getElementById('totem-codigo-gerado-box');
  const tbodyTotens = document.getElementById('totens-table-body');
  const inputTotemExpiracao = document.getElementById('config-totem-expiracao');
  const inputTotemAvisoTitulo = document.getElementById('config-totem-aviso-titulo');
  const inputTotemAvisoSub = document.getElementById('config-totem-aviso-sub');
  const selTotemAnimacaoCatalogo = document.getElementById('config-totem-animacao-catalogo');
  const inputTotemMidiaFile = document.getElementById('input-totem-midia-file');
  const btnPublicarTotemMidia = document.getElementById('btn-publicar-totem-midia');
  const btnRemoverTotemMidia = document.getElementById('btn-remover-totem-midia');
  const totemMidiaStatus = document.getElementById('totem-midia-status');
  const btnSalvarConfigTotem = document.getElementById('btn-salvar-config-totem');
  const selTotemSugCategoria = document.getElementById('totem-sug-categoria');
  const selTotemSugProduto = document.getElementById('totem-sug-produto');
  const selTotemSugCanal = document.getElementById('totem-sug-canal');
  const inputTotemSugFrase = document.getElementById('totem-sug-frase');
  const btnAddTotemSugestao = document.getElementById('btn-add-totem-sugestao');
  const tbodyTotemSugestoes = document.getElementById('totem-sugestoes-tbody');
  const btnRecarregarMetricasSug = document.getElementById('btn-recarregar-metricas-sug');
  const boxMetricasSugConteudo = document.getElementById('metricas-sugestoes-conteudo');

  let totemAnimacaoConfigAtual = { tipo: 'catalogo', id: 'nenhuma' };

  async function carregarConfigTotem() {
    if (!window.cafeteriaSupabase) return;
    try {
      const { data } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .select('chave, valor')
        .in('chave', ['totem_expiracao_pagamento_min', 'totem_aviso_teatro_titulo', 'totem_aviso_teatro_subtitulo', 'totem_animacao_fundo']);
      (data || []).forEach((r) => {
        if (r.chave === 'totem_expiracao_pagamento_min' && inputTotemExpiracao) {
          inputTotemExpiracao.value = parseInt(r.valor, 10) || 15;
        }
        if (r.chave === 'totem_aviso_teatro_titulo' && inputTotemAvisoTitulo) {
          inputTotemAvisoTitulo.value = String(r.valor ?? '').replace(/^"|"$/g, '') || '🎭 Hoje no Teatro Univates';
        }
        if (r.chave === 'totem_aviso_teatro_subtitulo' && inputTotemAvisoSub) {
          inputTotemAvisoSub.value = String(r.valor ?? '').replace(/^"|"$/g, '') || '';
        }
        if (r.chave === 'totem_animacao_fundo') {
          try {
            totemAnimacaoConfigAtual = typeof r.valor === 'string' ? JSON.parse(r.valor) : (r.valor || { tipo: 'catalogo', id: 'nenhuma' });
          } catch (_) {
            totemAnimacaoConfigAtual = { tipo: 'catalogo', id: 'nenhuma' };
          }
          if (totemAnimacaoConfigAtual.tipo === 'midia' && totemAnimacaoConfigAtual.url) {
            if (selTotemAnimacaoCatalogo) selTotemAnimacaoCatalogo.value = 'nenhuma';
            if (btnRemoverTotemMidia) btnRemoverTotemMidia.style.display = 'inline-flex';
            if (totemMidiaStatus) totemMidiaStatus.textContent = 'Mídia ativa: ' + totemAnimacaoConfigAtual.url.split('/').pop();
          } else {
            if (selTotemAnimacaoCatalogo) selTotemAnimacaoCatalogo.value = totemAnimacaoConfigAtual.id || 'nenhuma';
            if (btnRemoverTotemMidia) btnRemoverTotemMidia.style.display = 'none';
            if (totemMidiaStatus) totemMidiaStatus.textContent = 'Usando animação do catálogo.';
          }
        }
      });
    } catch (e) {
      console.warn('Erro ao carregar opções do totem:', e);
    }
  }
  carregarConfigTotem();

  btnSalvarConfigTotem?.addEventListener('click', async () => {
    if (!window.cafeteriaSupabase) return;
    const textoOriginal = btnSalvarConfigTotem.textContent;
    btnSalvarConfigTotem.disabled = true;
    btnSalvarConfigTotem.textContent = 'Salvando...';
    try {
      const animId = selTotemAnimacaoCatalogo?.value || 'nenhuma';
      if (totemAnimacaoConfigAtual.tipo !== 'midia' || animId !== 'nenhuma') {
        totemAnimacaoConfigAtual = { tipo: 'catalogo', id: animId };
      }
      const payload = [
        { chave: 'totem_expiracao_pagamento_min', valor: Math.max(5, parseInt(inputTotemExpiracao?.value, 10) || 15), updated_at: new Date().toISOString() },
        { chave: 'totem_aviso_teatro_titulo', valor: (inputTotemAvisoTitulo?.value || '🎭 Hoje no Teatro Univates').trim(), updated_at: new Date().toISOString() },
        { chave: 'totem_aviso_teatro_subtitulo', valor: (inputTotemAvisoSub?.value || '').trim(), updated_at: new Date().toISOString() },
        { chave: 'totem_animacao_fundo', valor: totemAnimacaoConfigAtual, updated_at: new Date().toISOString() }
      ];
      const { error } = await window.cafeteriaSupabase.from('configuracoes_sistema').upsert(payload);
      if (error) throw error;
      admin.toast('Sucesso', 'Opções do Totem salvas!', 'success');
      carregarConfigTotem();
    } catch (err) {
      console.error('Erro ao salvar opções do totem:', err);
      admin.toast('Erro', 'Não foi possível salvar opções do Totem.', 'error');
    } finally {
      btnSalvarConfigTotem.disabled = false;
      btnSalvarConfigTotem.textContent = textoOriginal;
    }
  });

  function validarArquivoAnimacaoTotem(file) {
    if (!file) return { valido: false, erro: 'Nenhum arquivo fornecido.' };
    const nameLower = (file.name || '').toLowerCase();
    const isMp4 = nameLower.endsWith('.mp4') && file.type === 'video/mp4';
    const isGif = nameLower.endsWith('.gif') && file.type === 'image/gif';

    if (!isMp4 && !isGif) {
      return { valido: false, erro: 'Formato recusado. Apenas arquivos .mp4 ou .gif legítimos são permitidos.' };
    }

    const MAX_MP4_BYTES = 15 * 1024 * 1024; // 15 MB
    const MAX_GIF_BYTES = 8 * 1024 * 1024;  // 8 MB

    if (isMp4 && file.size > MAX_MP4_BYTES) {
      return { valido: false, erro: 'Arquivo MP4 excede o limite máximo permitido de 15 MB.' };
    }
    if (isGif && file.size > MAX_GIF_BYTES) {
      return { valido: false, erro: 'Arquivo GIF excede o limite máximo permitido de 8 MB.' };
    }

    return { valido: true, tipo: isMp4 ? 'video/mp4' : 'image/gif' };
  }
  window.validarArquivoAnimacaoTotem = validarArquivoAnimacaoTotem;

  // Publicar animação própria (GIF ou MP4) - CAF-000103 (RF19, CA24, CA25)
  btnPublicarTotemMidia?.addEventListener('click', async () => {
    const file = inputTotemMidiaFile?.files?.[0];
    if (!file) {
      admin.toast('Atenção', 'Selecione um arquivo MP4 ou GIF antes de publicar.', 'warning');
      return;
    }

    const validacao = validarArquivoAnimacaoTotem(file);
    if (!validacao.valido) {
      admin.toast('Erro', validacao.erro, 'error');
      return;
    }

    const isMp4 = validacao.tipo === 'video/mp4';

    btnPublicarTotemMidia.disabled = true;
    try {
      const ext = isMp4 ? 'mp4' : 'gif';
      const path = `totem/fundo-${Date.now()}.${ext}`;
      let publicUrl = null;

      if (window.cafeteriaDB?.assets?.upload) {
        publicUrl = await window.cafeteriaDB.assets.upload(file, path);
      } else if (window.cafeteriaSupabase?.storage) {
        const { data, error } = await window.cafeteriaSupabase.storage
          .from('site-assets')
          .upload(path, file, { cacheControl: '3600', upsert: true });
        if (error) throw error;
        const { data: pubData } = window.cafeteriaSupabase.storage.from('site-assets').getPublicUrl(data.path);
        publicUrl = pubData?.publicUrl;
      }

      if (!publicUrl) throw new Error('Não foi possível obter a URL pública do arquivo enviado.');

      totemAnimacaoConfigAtual = {
        tipo: 'midia',
        url: publicUrl,
        mime: isMp4 ? 'video/mp4' : 'image/gif'
      };

      const { error: saveErr } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .upsert([{ chave: 'totem_animacao_fundo', valor: totemAnimacaoConfigAtual, updated_at: new Date().toISOString() }]);
      if (saveErr) throw saveErr;

      admin.toast('Sucesso', 'Animação própria do Totem publicada!', 'success');
      if (inputTotemMidiaFile) inputTotemMidiaFile.value = '';
      carregarConfigTotem();
    } catch (err) {
      console.error('Erro ao publicar animação do totem:', err);
      admin.toast('Erro', 'Falha ao enviar arquivo de animação: ' + (err.message || err), 'error');
    } finally {
      btnPublicarTotemMidia.disabled = false;
    }
  });

  btnRemoverTotemMidia?.addEventListener('click', async () => {
    const ok = await admin.confirm({
      title: 'Remover mídia?',
      msg: 'Deseja remover a mídia personalizada e voltar à animação do catálogo?',
      okLabel: 'Remover'
    });
    if (!ok) return;
    totemAnimacaoConfigAtual = { tipo: 'catalogo', id: 'nenhuma' };
    try {
      const { error } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .upsert([{ chave: 'totem_animacao_fundo', valor: totemAnimacaoConfigAtual, updated_at: new Date().toISOString() }]);
      if (error) throw error;
      admin.toast('Sucesso', 'Mídia personalizada removida!', 'success');
      carregarConfigTotem();
    } catch (e) {
      admin.toast('Erro', 'Não foi possível remover mídia.', 'error');
    }
  });

  async function carregarSelectsSugestoesTotem() {
    if (!window.cafeteriaSupabase) return;
    try {
      const [{ data: cats }, { data: prods }] = await Promise.all([
        window.cafeteriaSupabase.from('categorias').select('id, nome').eq('ativo', true).order('ordem'),
        window.cafeteriaSupabase.from('produtos').select('id, nome, preco').eq('ativo', true).order('nome')
      ]);
      if (selTotemSugCategoria && cats) {
        selTotemSugCategoria.innerHTML = `<option value="">Qualquer categoria no carrinho</option>` +
          cats.map((c) => `<option value="${c.id}">${window.escapeHtml ? window.escapeHtml(c.nome) : c.nome}</option>`).join('');
      }
      if (selTotemSugProduto && prods) {
        selTotemSugProduto.innerHTML = `<option value="">Selecione um produto...</option>` +
          prods.map((p) => `<option value="${p.id}">${window.escapeHtml ? window.escapeHtml(p.nome) : p.nome} (R$ ${Number(p.preco || 0).toFixed(2).replace('.', ',')})</option>`).join('');
      }
    } catch (e) {}
  }

  async function carregarSugestoesTotem() {
    if (!tbodyTotemSugestoes || !window.cafeteriaSupabase) return;
    try {
      const { data, error } = await window.cafeteriaSupabase
        .from('sugestoes_regras')
        .select('id, gatilho_categoria_id, produto_sugerido_id, frase_destaque, canal, prioridade, categorias(nome), produtos!sugestoes_regras_produto_sugerido_id_fkey(nome, preco)')
        .eq('ativo', true)
        .order('ordem');
      if (error) throw error;
      if (!data || data.length === 0) {
        tbodyTotemSugestoes.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-sec);">Nenhuma sugestão personalizada cadastrada.</td></tr>';
        return;
      }
      tbodyTotemSugestoes.innerHTML = data.map((s) => {
        const catNome = s.categorias?.nome || 'Qualquer item no carrinho';
        const prodNome = s.produtos?.nome || s.produto_sugerido_id;
        const prodPreco = s.produtos?.preco ? ` (R$ ${Number(s.produtos.preco).toFixed(2).replace('.', ',')})` : '';
        const canalNome = s.canal ? s.canal.toUpperCase() : 'TODOS';
        return `
          <tr>
            <td>${window.escapeHtml ? window.escapeHtml(catNome) : catNome}</td>
            <td><strong>${window.escapeHtml ? window.escapeHtml(prodNome) : prodNome}</strong>${prodPreco}</td>
            <td><span style="font-size:11px; font-weight:700; background:#f1f5f9; padding:2px 6px; border-radius:4px;">${canalNome}</span></td>
            <td>${window.escapeHtml ? window.escapeHtml(s.frase_destaque || '') : (s.frase_destaque || '')}</td>
            <td>
              <button type="button" class="btn btn--danger btn--sm btn-del-totem-sug" data-id="${s.id}">Excluir</button>
            </td>
          </tr>
        `;
      }).join('');

      tbodyTotemSugestoes.querySelectorAll('.btn-del-totem-sug').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          await window.cafeteriaSupabase.from('sugestoes_regras').delete().eq('id', id);
          carregarSugestoesTotem();
        });
      });
    } catch (e) {
      tbodyTotemSugestoes.innerHTML = '<tr><td colspan="5" class="text-center text-muted">Execute a migration CAF-000150 para configurar sugestões.</td></tr>';
    }
  }

  async function carregarMetricasSugestoes() {
    if (!boxMetricasSugConteudo || !window.cafeteriaSupabase) return;
    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('get_metricas_sugestoes');
      if (error) throw error;
      if (!data || data.length === 0) {
        boxMetricasSugConteudo.innerHTML = '<em>Nenhuma exibição ou aceite registrado nos últimos 30 dias.</em>';
        return;
      }
      boxMetricasSugConteudo.innerHTML = `
        <div class="adm-metricas-sug-grid">
          ${data.map(m => `
            <div class="adm-metricas-sug-card">
              <div class="adm-metricas-sug-card-name">${window.escapeHtml ? window.escapeHtml(m.produto_nome) : m.produto_nome} (${(m.canal || 'geral').toUpperCase()})</div>
              <div class="adm-metricas-sug-card-stats">
                ${m.total_exibicoes} exibidas · ${m.total_aceites} aceitas
              </div>
              <div class="adm-metricas-sug-card-taxa">
                ${m.taxa_aceitacao}% aceitação
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } catch (err) {
      boxMetricasSugConteudo.innerHTML = '<em>Sem dados ou métricas ainda.</em>';
    }
  }

  carregarSelectsSugestoesTotem();
  carregarSugestoesTotem();
  carregarMetricasSugestoes();
  btnRecarregarMetricasSug?.addEventListener('click', carregarMetricasSugestoes);

  btnAddTotemSugestao?.addEventListener('click', async () => {
    const prodId = selTotemSugProduto?.value;
    if (!prodId) {
      admin.toast('Atenção', 'Selecione o produto a ser sugerido.', 'error');
      return;
    }
    const catId = selTotemSugCategoria?.value || null;
    const canal = selTotemSugCanal?.value || 'todos';
    const frase = (inputTotemSugFrase?.value || 'Que tal acompanhar seu pedido?').trim();
    try {
      const { error } = await window.cafeteriaSupabase.from('sugestoes_regras').insert([{
        gatilho_categoria_id: catId,
        produto_sugerido_id: prodId,
        canal: canal,
        frase_destaque: frase,
        ativo: true
      }]);
      if (error) throw error;
      admin.toast('Sucesso', 'Sugestão de complemento adicionada!', 'success');
      carregarSugestoesTotem();
    } catch (err) {
      console.error('Erro ao adicionar sugestão totem:', err);
      admin.toast('Erro', 'Não foi possível adicionar a sugestão.', 'error');
    }
  });

  async function carregarTotens() {
    if (!tbodyTotens || !window.cafeteriaSupabase) return;
    try {
      const { data, error } = await window.cafeteriaSupabase
        .from('totens')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      if (!data || data.length === 0) {
        tbodyTotens.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-sec);">Nenhum totem pareado ainda.</td></tr>';
        return;
      }
      tbodyTotens.innerHTML = data.map((t) => {
        const ultimoStr = t.ultimo_acesso
          ? new Date(t.ultimo_acesso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
          : 'Nunca acessou';
        return `
        <tr>
          <td style="font-weight:600;">${window.escapeHtml ? window.escapeHtml(t.nome) : t.nome}</td>
          <td><code>${t.codigo_pareamento || 'Pareado'}</code></td>
          <td style="font-size:0.82rem; color:var(--text-sec);">${ultimoStr}</td>
          <td>
            <span class="status-pill ${t.ativo ? 'status-pill--ativo' : 'status-pill--inativo'}">
              ${t.ativo ? (t.pareado_em ? 'Pareado & Ativo' : 'Aguardando Tablet') : 'Revogado'}
            </span>
          </td>
          <td>
            ${t.ativo ? `<button type="button" class="btn btn--danger btn--sm btn-revogar-totem" data-id="${t.id}">Revogar</button>` : '—'}
          </td>
        </tr>
      `;
      }).join('');

      tbodyTotens.querySelectorAll('.btn-revogar-totem').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          const ok = await admin.confirm({
            title: 'Revogar Totem?',
            msg: 'Deseja revogar o acesso deste Totem? O tablet será desativado imediatamente.',
            okLabel: 'Revogar'
          });
          if (!ok) return;
          const { error: revErr } = await window.cafeteriaSupabase
            .from('totens')
            .update({ ativo: false, updated_at: new Date().toISOString() })
            .eq('id', id);
          if (!revErr) {
            admin.toast('Revogado', 'Acesso do totem revogado com sucesso.', 'info');
            carregarTotens();
          }
        });
      });
    } catch (err) {
      tbodyTotens.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-sec);">Execute a migration CAF-000040 para gerenciar totens.</td></tr>';
    }
  }
  carregarTotens();

  btnGerarTotem?.addEventListener('click', async () => {
    const nome = await admin.prompt({
      title: 'Parear Novo Totem',
      msg: 'Informe o nome deste Totem / Tablet (ex: Totem Balcão 01):',
      defaultValue: 'Totem Balcão 01',
      options: ['Totem Balcão 01', 'Totem Entrada 01', 'Totem Foyer Teatro']
    });
    if (!nome) return;
    const codigo = String(Math.floor(100000 + Math.random() * 900000));
    try {
      const { error } = await window.cafeteriaSupabase
        .from('totens')
        .insert([{
          nome: nome.trim(),
          codigo_pareamento: codigo,
          modo_operacao: 'pagamento',
          ativo: true
        }]);
      if (error) throw error;
      if (boxCodigoTotem) {
        boxCodigoTotem.style.display = 'block';
        boxCodigoTotem.innerHTML = `
          <strong>✅ Código de Pareamento Gerado: <span style="font-size:1.3rem; letter-spacing:2px;">${codigo}</span></strong><br>
          Abra <code>${window.location.origin}/totem.html</code> no tablet do balcão e digite este código para parear o dispositivo.
        `;
      }
      carregarTotens();
    } catch (err) {
      console.error('Erro ao criar totem:', err);
      admin.toast('Erro', 'Não foi possível gerar o código do totem.', 'error');
    }
  });
}
