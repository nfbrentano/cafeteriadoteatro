/**
 * js/admin/settings-display.js
 * CAF-000145 — Gestão de Displays do Cliente (pareamento, revogação e destaques).
 */

const escapeHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

export function initConfigDisplay(admin) {
  const btnGerar = document.getElementById('btn-gerar-pareamento-display');
  const inputNome = document.getElementById('display-novo-nome');
  const boxCodigo = document.getElementById('display-codigo-gerado-box');
  const tbody = document.getElementById('displays-table-body');
  const listaDestaques = document.getElementById('display-destaques-selects');
  const btnSalvarDestaques = document.getElementById('btn-salvar-display-destaques');

  if (!btnGerar && !tbody && !btnSalvarDestaques) return;

  const sb = () => window.cafeteriaSupabase;

  async function carregarDisplays() {
    if (!tbody || !sb()) return;
    try {
      const { data, error } = await sb()
        .from('displays_cliente')
        .select('id, nome, ativo, pareado_em, ultimo_acesso, pdv_dispositivo, codigo_expira_em')
        .order('created_at', { ascending: false });
      if (error) throw error;

      const rows = data || [];
      if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="text-center">Nenhum display pareado ainda.</td></tr>';
        return;
      }

      tbody.innerHTML = rows
        .map((d) => {
          let status = 'Pendente';
          if (!d.ativo) status = 'Revogado';
          else if (d.pareado_em) status = 'Ativo';
          else if (d.codigo_expira_em && new Date(d.codigo_expira_em) < new Date()) status = 'Expirado';

          const vinculo = d.pdv_dispositivo ? 'Ligado ao PDV' : 'Livre';
          const acoes = d.ativo
            ? `<button type="button" class="btn btn--danger btn--sm" data-action="revogar-display" data-id="${escapeHtml(d.id)}">Revogar</button>`
            : `<button type="button" class="btn btn--ghost btn--sm" data-action="excluir-display" data-id="${escapeHtml(d.id)}">Excluir</button>`;

          return `
            <tr>
              <td>${escapeHtml(d.nome)}</td>
              <td>${status}</td>
              <td>${vinculo}</td>
              <td>${acoes}</td>
            </tr>`;
        })
        .join('');
    } catch (err) {
      console.warn('[Display Admin] Erro ao carregar displays:', err);
      tbody.innerHTML = '<tr><td colspan="4" class="text-center">Não foi possível carregar os displays.</td></tr>';
    }
  }

  async function carregarDestaques() {
    if (!listaDestaques || !sb()) return;
    try {
      const [cfgRes, prodRes] = await Promise.all([
        sb().from('configuracoes_sistema').select('valor').eq('chave', 'display_destaques').maybeSingle(),
        sb().from('produtos').select('id, nome').eq('ativo', true).order('nome', { ascending: true })
      ]);

      let selecionados = [];
      const raw = cfgRes.data?.valor;
      if (Array.isArray(raw)) selecionados = raw.slice(0, 3);
      else if (typeof raw === 'string') {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) selecionados = parsed.slice(0, 3);
        } catch {
          selecionados = [];
        }
      }

      const produtos = prodRes.data || [];
      listaDestaques.innerHTML = [0, 1, 2]
        .map((idx) => {
          const sel = String(selecionados[idx] ?? '');
          const opts = produtos
            .map((p) => {
              const selected = String(p.id) === sel ? ' selected' : '';
              return `<option value="${escapeHtml(p.id)}"${selected}>${escapeHtml(p.nome)}</option>`;
            })
            .join('');
          return `
            <div class="field">
              <label class="field__label" for="display-destaque-${idx}">Destaque ${idx + 1}</label>
              <select class="field__select display-destaque-select" id="display-destaque-${idx}">
                <option value="">Nenhum</option>
                ${opts}
              </select>
            </div>`;
        })
        .join('');
    } catch (err) {
      console.warn('[Display Admin] Erro ao carregar destaques:', err);
    }
  }

  btnGerar?.addEventListener('click', async () => {
    if (!sb()) return;
    const nome = (inputNome?.value || '').trim() || 'Display Balcão';
    btnGerar.disabled = true;
    try {
      const { data, error } = await sb().rpc('gerar_codigo_display', { p_nome: nome });
      if (error) throw error;
      if (boxCodigo) {
        boxCodigo.style.display = 'block';
        boxCodigo.innerHTML = `
          <strong>Código de pareamento: <span class="display-codigo-destaque">${escapeHtml(data?.codigo || '')}</span></strong><br>
          Abra <code>${escapeHtml(window.location.origin)}/display.html</code> e digite este código (expira em 10 min).
        `;
      }
      if (inputNome) inputNome.value = '';
      admin?.toast?.('Sucesso', 'Código de pareamento gerado.', 'success');
      await carregarDisplays();
    } catch (err) {
      admin?.toast?.('Erro', err?.message || 'Não foi possível gerar o código.', 'error');
    } finally {
      btnGerar.disabled = false;
    }
  });

  tbody?.addEventListener('click', async (e) => {
    const btnRevogar = e.target.closest('[data-action="revogar-display"]');
    if (btnRevogar) {
      const id = btnRevogar.getAttribute('data-id');
      try {
        const { error } = await sb()
          .from('displays_cliente')
          .update({
            ativo: false,
            pdv_dispositivo: null,
            token_hash: null,
            canal: null,
            updated_at: new Date().toISOString()
          })
          .eq('id', id);
        if (error) throw error;
        admin?.toast?.('Sucesso', 'Display revogado.', 'success');
        await carregarDisplays();
      } catch (err) {
        admin?.toast?.('Erro', err?.message || 'Falha ao revogar display.', 'error');
      }
      return;
    }

    const btnExcluir = e.target.closest('[data-action="excluir-display"]');
    if (btnExcluir) {
      const id = btnExcluir.getAttribute('data-id');
      try {
        const { error } = await sb().from('displays_cliente').delete().eq('id', id);
        if (error) throw error;
        admin?.toast?.('Sucesso', 'Display excluído.', 'success');
        await carregarDisplays();
      } catch (err) {
        admin?.toast?.('Erro', err?.message || 'Falha ao excluir display.', 'error');
      }
    }
  });

  btnSalvarDestaques?.addEventListener('click', async () => {
    if (!sb()) return;
    const ids = Array.from(document.querySelectorAll('.display-destaque-select'))
      .map((el) => el.value)
      .filter(Boolean)
      .slice(0, 3);
    btnSalvarDestaques.disabled = true;
    try {
      const { error } = await sb()
        .from('configuracoes_sistema')
        .upsert({
          chave: 'display_destaques',
          valor: ids,
          updated_at: new Date().toISOString()
        });
      if (error) throw error;
      admin?.toast?.('Sucesso', 'Destaques do display salvos.', 'success');
    } catch (err) {
      admin?.toast?.('Erro', err?.message || 'Falha ao salvar destaques.', 'error');
    } finally {
      btnSalvarDestaques.disabled = false;
    }
  });

  carregarDisplays();
  carregarDestaques();
}
