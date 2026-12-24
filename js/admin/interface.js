/**
 * js/admin/interface.js
 * CAF-000167 — Comportamentos de interface compartilhados pelas abas do Admin:
 * controle único de modais (fechar, descarte, foco), validação por campo,
 * botão ocupado durante a gravação e rótulos das listas em cartão.
 * Carregado logo após js/admin/main.js.
 */
(function () {
  'use strict';

  const admin = window.cafeteriaAdmin;
  if (!admin) return;

  const SEL_ABERTOS = '.modal-overlay.open, .confirm-overlay.open';
  const SEL_FOCAVEIS = 'a[href], button, input, select, textarea, [tabindex]';
  const DIALOGOS_DE_RESPOSTA = { 'confirm-overlay': 'confirm-cancel', 'admin-prompt-overlay': 'admin-prompt-cancel' };

  const pilha = [];
  const estados = new Map();
  let ultimoAcionado = null;
  let alvoPointerDown = null;
  let perguntandoDescarte = false;

  const porId = id => document.getElementById(id);
  const estaAberto = el => !!el && el.classList.contains('open');

  function topo() {
    for (let i = pilha.length - 1; i >= 0; i--) {
      const el = porId(pilha[i]);
      if (estaAberto(el)) return el;
    }
    const abertos = document.querySelectorAll(SEL_ABERTOS);
    return abertos.length ? abertos[abertos.length - 1] : null;
  }

  // ── Alterações não salvas ───────────────────────────────────────────
  function fotografar(overlay) {
    const campos = Array.from(overlay.querySelectorAll('input, select, textarea'))
      .filter(c => !['button', 'submit', 'reset', 'search'].includes(c.type) && !c.closest('[data-ignora-descarte]'))
      .map(c => {
        const chave = c.id || c.name || c.value;
        if (c.type === 'checkbox' || c.type === 'radio') return `${chave}=${c.checked}`;
        if (c.type === 'file') return `${chave}=${c.files ? c.files.length : 0}`;
        return `${chave}=${c.value}`;
      });
    const extras = Array.from(overlay.querySelectorAll('[data-dirty-track]'))
      .map(el => el.textContent.replace(/\s+/g, ' ').trim());
    return JSON.stringify([campos, extras]);
  }

  function temAlteracoes(overlay) {
    const estado = estados.get(overlay.id);
    if (!estado || overlay.hasAttribute('data-sem-rascunho')) return false;
    return fotografar(overlay) !== estado.base;
  }

  function marcarFormularioLimpo(overlayId) {
    const overlay = porId(overlayId);
    const estado = estados.get(overlayId);
    if (overlay && estado) estado.base = fotografar(overlay);
  }

  // Antes da primeira ação do usuário, o que o próprio sistema preencheu
  // (listas carregadas depois da abertura) faz parte do estado inicial.
  function registrarInteracao(alvo) {
    const overlay = alvo?.closest?.('.modal-overlay');
    const estado = overlay && estados.get(overlay.id);
    if (!estado || estado.interagiu) return;
    if (!estado.digitou) estado.base = fotografar(overlay);
    estado.interagiu = true;
  }

  // ── Foco ────────────────────────────────────────────────────────────
  function visivel(el, limite) {
    for (let no = el; no && no !== limite; no = no.parentElement) {
      if (no.hidden || no.classList.contains('hidden') || no.classList.contains('adm-hidden')) return false;
      if (no.style.display === 'none') return false;
      if (window.getComputedStyle && window.getComputedStyle(no).display === 'none') return false;
    }
    return true;
  }

  function focaveis(overlay) {
    return Array.from(overlay.querySelectorAll(SEL_FOCAVEIS)).filter(el =>
      !el.disabled && el.getAttribute('tabindex') !== '-1' && el.type !== 'hidden' && visivel(el, overlay));
  }

  function focarDentro(overlay) {
    if (!estaAberto(overlay) || overlay.contains(document.activeElement)) return;
    const preferido = DIALOGOS_DE_RESPOSTA[overlay.id] && overlay.querySelector('#' + DIALOGOS_DE_RESPOSTA[overlay.id]);
    const alvo = preferido || focaveis(overlay)[0];
    alvo?.focus();
  }

  function devolverFoco(abridor) {
    if (!abridor) return;
    if (abridor.isConnected) {
      abridor.focus?.();
      return;
    }
    // A lista foi redesenhada: procura o botão equivalente
    const { action, id } = abridor.dataset || {};
    if (abridor.id) porId(abridor.id)?.focus();
    else if (action && id) document.querySelector(`[data-action="${action}"][data-id="${id}"]`)?.focus();
  }

  // ── Abrir e fechar ──────────────────────────────────────────────────
  function openModal(overlayId) {
    const overlay = porId(overlayId);
    if (!overlay) return;
    const jaAberto = estaAberto(overlay);
    const ativo = document.activeElement;
    let abridor = ultimoAcionado?.isConnected && !overlay.contains(ultimoAcionado) ? ultimoAcionado : null;
    if (!abridor && ativo && ativo !== document.body && !overlay.contains(ativo)) abridor = ativo;

    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
    if (jaAberto) return;

    pilha.push(overlayId);
    limparErros(overlay);
    const estado = { abridor, base: fotografar(overlay), interagiu: false, digitou: false, pronto: false };
    estados.set(overlayId, estado);
    setTimeout(() => {
      if (estados.get(overlayId) !== estado) return;
      if (!estado.interagiu) estado.base = fotografar(overlay);
      estado.pronto = true;
      focarDentro(overlay);
    }, 0);
  }

  function closeModal(overlayId) {
    const overlay = porId(overlayId);
    if (!overlay) return;
    const estavaAberto = estaAberto(overlay);
    overlay.classList.remove('open');
    const i = pilha.lastIndexOf(overlayId);
    if (i >= 0) pilha.splice(i, 1);
    document.body.style.overflow = document.querySelector(SEL_ABERTOS) ? 'hidden' : '';
    if (!estavaAberto) return;

    const estado = estados.get(overlayId);
    estados.delete(overlayId);
    overlay.dispatchEvent(new CustomEvent('admin:modal-fechado'));
    devolverFoco(estado?.abridor);
  }

  /** Fechamento pedido pelo usuário (✕, Cancelar, Esc ou fundo). */
  async function solicitarFechamento(overlayId) {
    const overlay = porId(overlayId);
    if (!estaAberto(overlay) || perguntandoDescarte) return false;

    if (temAlteracoes(overlay) && porId('confirm-overlay')) {
      perguntandoDescarte = true;
      let descartar = false;
      try {
        descartar = await admin.confirm({
          icon: '📝',
          title: 'Descartar alterações?',
          msg: 'O que foi preenchido e não foi salvo será perdido.',
          okLabel: 'Descartar',
          cancelLabel: 'Continuar editando'
        });
      } finally {
        perguntandoDescarte = false;
      }
      if (!descartar) return false;
    }
    admin.closeModal(overlayId);
    return true;
  }

  function fecharPeloUsuario(overlay) {
    const botaoResposta = DIALOGOS_DE_RESPOSTA[overlay.id];
    if (botaoResposta) porId(botaoResposta)?.click();
    else solicitarFechamento(overlay.id);
  }

  /** Fecha o modal do topo como se o usuário tivesse pedido. */
  function fecharModalDoTopo() {
    const overlay = topo();
    if (overlay) fecharPeloUsuario(overlay);
    return !!overlay;
  }

  // ── Eventos globais ─────────────────────────────────────────────────
  document.addEventListener('pointerdown', e => {
    alvoPointerDown = e.target;
    registrarInteracao(e.target);
  }, true);

  document.addEventListener('click', e => {
    const acionado = e.target.closest?.('button, a, [data-action], [tabindex]');
    if (acionado && !acionado.closest(SEL_ABERTOS)) ultimoAcionado = acionado;
  }, true);

  ['input', 'change'].forEach(tipo => document.addEventListener(tipo, e => {
    const overlay = e.target.closest?.('.modal-overlay');
    const estado = overlay && estados.get(overlay.id);
    if (estado?.pronto) estado.digitou = true;
  }, true));

  document.addEventListener('click', e => {
    const botaoFechar = e.target.closest?.('[data-modal-close]');
    if (botaoFechar) {
      e.preventDefault();
      const overlay = botaoFechar.closest('.modal-overlay');
      if (overlay) solicitarFechamento(overlay.id);
      return;
    }
    // Clique no fundo (ignora arraste de seleção iniciado dentro do modal)
    const alvo = e.target;
    const inicio = alvoPointerDown;
    alvoPointerDown = null;
    if (!alvo.matches?.(SEL_ABERTOS) || (inicio && inicio !== alvo)) return;
    if (alvo.id === 'admin-prompt-overlay') return; // o próprio diálogo trata o fundo
    fecharPeloUsuario(alvo);
  });

  document.addEventListener('keydown', e => {
    const overlay = topo();
    if (!overlay) return;
    registrarInteracao(e.target);

    if (e.key === 'Escape') {
      e.preventDefault();
      fecharPeloUsuario(overlay);
      return;
    }
    if (e.key !== 'Tab') return;

    const lista = focaveis(overlay);
    if (!lista.length) return;
    const primeiro = lista[0];
    const ultimo = lista[lista.length - 1];
    const ativo = document.activeElement;
    if (!overlay.contains(ativo)) {
      e.preventDefault();
      (e.shiftKey ? ultimo : primeiro).focus();
    } else if (e.shiftKey && ativo === primeiro) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && ativo === ultimo) {
      e.preventDefault();
      primeiro.focus();
    }
  });

  // ── Validação por campo ─────────────────────────────────────────────
  function marcarErro(campo, erroId, mensagem) {
    let aviso = erroId ? porId(erroId) : null;
    if (!aviso) {
      aviso = document.createElement('span');
      aviso.id = erroId || `err-${campo.id}`;
      aviso.className = 'field__error-msg';
      campo.insertAdjacentElement('afterend', aviso);
    }
    aviso.textContent = mensagem;
    aviso.classList.add('visible');
    campo.classList.add('field__input--error', 'error');
    campo.setAttribute('aria-invalid', 'true');
    campo.setAttribute('aria-describedby', aviso.id);

    const limpar = () => {
      limparCampo(campo);
      campo.removeEventListener('input', limpar);
      campo.removeEventListener('change', limpar);
    };
    campo.addEventListener('input', limpar);
    campo.addEventListener('change', limpar);
  }

  function limparCampo(campo) {
    const aviso = porId(campo.getAttribute('aria-describedby'));
    if (aviso) {
      aviso.textContent = '';
      aviso.classList.remove('visible');
    }
    campo.classList.remove('field__input--error', 'error');
    campo.removeAttribute('aria-invalid');
    campo.removeAttribute('aria-describedby');
  }

  function limparErros(raiz) {
    raiz.querySelectorAll('[aria-invalid="true"]').forEach(limparCampo);
    raiz.querySelectorAll('.field__error-msg.visible').forEach(a => a.classList.remove('visible'));
  }

  /**
   * @param {Array<{id: string, valido: boolean, mensagem: string, erro?: string}>} regras
   * @returns {boolean} true quando todos os campos são válidos
   */
  function validarCampos(regras) {
    let primeiro = null;
    regras.forEach(({ id, valido, mensagem, erro }) => {
      const campo = porId(id);
      if (!campo) return;
      limparCampo(campo);
      if (valido) return;
      marcarErro(campo, erro, mensagem);
      primeiro = primeiro || campo;
    });
    primeiro?.focus();
    return regras.every(r => r.valido);
  }

  // ── Botão ocupado durante a gravação ────────────────────────────────
  async function comBotaoOcupado(botao, tarefa, texto = 'Salvando...') {
    if (!botao) return tarefa();
    if (botao.dataset.ocupado) return undefined;
    const original = botao.innerHTML;
    botao.dataset.ocupado = 'true';
    botao.disabled = true;
    botao.setAttribute('aria-busy', 'true');
    botao.textContent = texto;
    try {
      return await tarefa();
    } finally {
      delete botao.dataset.ocupado;
      botao.disabled = false;
      botao.removeAttribute('aria-busy');
      botao.innerHTML = original;
    }
  }

  // ── Listas em cartão no celular ─────────────────────────────────────
  function rotularTabela(tabela) {
    const titulos = Array.from(tabela.querySelectorAll('thead th')).map(th => th.textContent.replace(/\s+/g, ' ').trim());
    tabela.querySelectorAll('tbody tr').forEach(tr => {
      Array.from(tr.children).forEach((td, i) => {
        if (td.hasAttribute('colspan') || !titulos[i]) return;
        td.setAttribute('data-label', titulos[i]);
      });
    });
  }

  function iniciarCartoes() {
    document.querySelectorAll('table[data-cards]').forEach(tabela => {
      if (tabela.dataset.cardsAtivo) return;
      tabela.dataset.cardsAtivo = 'true';
      rotularTabela(tabela);
      new MutationObserver(() => rotularTabela(tabela)).observe(tabela, { childList: true, subtree: true });
    });
  }

  Object.assign(admin, {
    openModal,
    closeModal,
    solicitarFechamento,
    fecharModalDoTopo,
    marcarFormularioLimpo,
    validarCampos,
    limparErros,
    comBotaoOcupado,
    iniciarCartoes
  });

  iniciarCartoes();
})();
