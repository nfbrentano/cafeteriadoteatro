/* =========================================================
   ADMIN/FAIXAS.JS — Gestão de Faixas de Horário (Dayparting)
   e Pré-visualização do Cardápio por Dia/Hora (CAF-000151 / RF07)
   ========================================================= */

(function () {
  'use strict';

  const DIAS_SEMANA_LABELS = [
    { val: 0, label: 'Dom' },
    { val: 1, label: 'Seg' },
    { val: 2, label: 'Ter' },
    { val: 3, label: 'Qua' },
    { val: 4, label: 'Qui' },
    { val: 5, label: 'Sex' },
    { val: 6, label: 'Sáb' }
  ];

  function getAdmin() {
    return window.cafeteriaAdmin;
  }

  function gerarPreviewCardapio(diaSemana, horaStr, options = {}) {
    const admin = getAdmin();
    const categorias = options.categorias || admin?.appData?.categorias || [];
    const produtos = options.produtos || admin?.appData?.produtos || [];
    const faixas = options.faixas || admin?.appData?.faixasHorario || [];
    const precosFaixa = options.precosFaixa || admin?.appData?.precosFaixa || [];
    const modoIntervalo = Boolean(options.modoIntervalo);

    const fh = window.FaixasHorario;
    if (!fh) return { categorias: [], produtos: [], intervaloExpressoAtivo: false };

    const mins = fh.parseTimeToMinutes(horaStr || '12:00');
    const spParts = {
      dow: Number(diaSemana),
      minutes: mins !== null ? mins : 720,
      dateStr: '2026-12-26',
      timeStr: horaStr || '12:00'
    };

    const catsAtivas = categorias.filter(c => c.ativo !== false).sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
    const prodsAtivos = produtos.filter(p => p.ativo !== false && p.disponivel !== false);

    return fh.filtrarCatalogoVigente(catsAtivas, prodsAtivos, {
      faixas,
      precosFaixa,
      spParts,
      isIntervalo: modoIntervalo,
      canal: 'cliente'
    });
  }

  function renderPreviewResultado() {
    const selDia = document.getElementById('faixas-preview-dia');
    const inpHora = document.getElementById('faixas-preview-hora');
    const cbIntervalo = document.getElementById('faixas-preview-intervalo');
    const container = document.getElementById('faixas-preview-resultado');
    if (!container || !selDia || !inpHora) return;

    const preview = gerarPreviewCardapio(
      parseInt(selDia.value, 10),
      inpHora.value || '21:00',
      { modoIntervalo: Boolean(cbIntervalo?.checked) }
    );

    if (preview.produtos.length === 0) {
      container.innerHTML = `<div class="hint" style="padding:12px;">Nenhum produto visível para o cliente neste dia/horário.</div>`;
      return;
    }

    container.innerHTML = preview.categorias.map(cat => {
      const prods = preview.produtos.filter(p => String(p.categoria_id || p.categoriaId) === String(cat.id));
      if (prods.length === 0) return '';
      const esc = window.escapeHtml || (s => String(s || ''));
      return `
        <div style="margin-bottom:10px;padding:10px;border:1px solid var(--admin-border2, #334155);border-radius:8px;">
          <div style="font-weight:700;margin-bottom:6px;">${esc(cat.icone || '')} ${esc(cat.nome)} ${cat.expresso ? '⚡' : ''}</div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            ${prods.map(p => `
              <span style="background:rgba(255,255,255,0.06);border:1px solid var(--admin-border2, #334155);padding:4px 10px;border-radius:999px;font-size:12px;">
                ${esc(p.nome)} — <strong>R$ ${Number(p.preco).toFixed(2).replace('.', ',')}</strong>${p.expresso ? ' ⚡' : ''}
              </span>
            `).join('')}
          </div>
        </div>
      `;
    }).join('');
  }

  function renderListaFaixas() {
    const admin = getAdmin();
    const listEl = document.getElementById('faixas-horario-list');
    if (!listEl) return;

    const faixas = admin?.appData?.faixasHorario || [];
    if (faixas.length === 0) {
      listEl.innerHTML = `<div class="hint" style="padding:8px 0;">Nenhuma faixa cadastrada. Sem faixas, todo o cardápio fica disponível o dia todo.</div>`;
      return;
    }

    const esc = window.escapeHtml || (s => String(s || ''));
    listEl.innerHTML = faixas.map(f => {
      const dias = (f.dias_semana || [])
        .map(d => DIAS_SEMANA_LABELS.find(x => x.val === Number(d))?.label || d)
        .join(', ');
      return `
        <div class="cat-item" style="margin-bottom:8px;">
          <div class="cat-item__info">
            <div class="cat-item__name">${esc(f.nome)}</div>
            <div class="cat-item__meta">${esc(String(f.hora_inicio).slice(0, 5))} às ${esc(String(f.hora_fim).slice(0, 5))} • ${esc(dias || 'Todos os dias')}</div>
          </div>
          ${f.ativo !== false ? '<span class="status-pill status-pill--ativo">Ativa</span>' : '<span class="status-pill status-pill--inativo">Inativa</span>'}
          <div class="cat-item__actions">
            <button type="button" class="btn btn--icon btn--danger" aria-label="Excluir faixa ${window.escapeHtml(f.nome)}" data-action="admin-delete-faixa" data-id="${f.id}">🗑️</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-action="admin-delete-faixa"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id || !window.cafeteriaDB?.faixasHorario?.remove) return;
        try {
          await window.cafeteriaDB.faixasHorario.remove(id);
          admin?.toast?.('Sucesso', 'Faixa removida.', 'success');
          await admin?.loadData?.();
        } catch (err) {
          console.error(err);
          admin?.toast?.('Erro', 'Não foi possível remover a faixa.', 'error');
        }
      });
    });
  }

  function bindEventsOnce() {
    const form = document.getElementById('form-nova-faixa-horario');
    if (form && !form.dataset.bound) {
      form.dataset.bound = 'true';
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const admin = getAdmin();
        const nome = document.getElementById('faixa-nome')?.value.trim();
        const hora_inicio = document.getElementById('faixa-hora-inicio')?.value;
        const hora_fim = document.getElementById('faixa-hora-fim')?.value;
        const dias_semana = Array.from(form.querySelectorAll('input[name="faixa-dia"]:checked'))
          .map(cb => parseInt(cb.value, 10));

        if (!nome || !hora_inicio || !hora_fim || dias_semana.length === 0) {
          admin?.toast?.('Erro', 'Informe nome, dias e horário da faixa.', 'error');
          return;
        }

        try {
          await window.cafeteriaDB.faixasHorario.upsert({
            nome,
            dias_semana,
            hora_inicio,
            hora_fim,
            ativo: true,
            ordem: (admin?.appData?.faixasHorario?.length || 0)
          });
          form.reset();
          form.querySelectorAll('input[name="faixa-dia"]').forEach(cb => { cb.checked = true; });
          admin?.toast?.('Sucesso', 'Faixa de horário salva.', 'success');
          await admin?.loadData?.();
        } catch (err) {
          console.error(err);
          admin?.toast?.('Erro', 'Falha ao salvar faixa de horário.', 'error');
        }
      });
    }

    ['faixas-preview-dia', 'faixas-preview-hora', 'faixas-preview-intervalo'].forEach(id => {
      const el = document.getElementById(id);
      if (el && !el.dataset.bound) {
        el.dataset.bound = 'true';
        el.addEventListener('change', renderPreviewResultado);
        el.addEventListener('input', renderPreviewResultado);
      }
    });
  }

  window.renderFaixasHorarioAdmin = function () {
    bindEventsOnce();
    renderListaFaixas();
    renderPreviewResultado();
  };

  window.gerarPreviewCardapioAdmin = gerarPreviewCardapio;
})();
