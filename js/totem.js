/**
 * CAF-000040 — Totem / Tablet de Autoatendimento no Balcão (js/totem.js)
 */
(function () {
  'use strict';

  const STORAGE_TOKEN_KEY = 'cafeteria_totem_token';
  const IDLE_TIMEOUT_MS = 60 * 1000;      // 60s -> Tela de descanso
  const CLEAR_CART_TIMEOUT_MS = 90 * 1000; // 90s -> Limpa carrinho
  // CAF-000168: com itens, o descanso dá lugar a um aviso que dura até o limite de limpeza
  const AVISO_INATIVIDADE_SEG = (CLEAR_CART_TIMEOUT_MS - IDLE_TIMEOUT_MS) / 1000;
  const SENHA_CAIXA_SEG = 15;
  const SENHA_PIX_SEG = 90;
  const SENHA_MAIS_TEMPO_SEG = 60;
  const SENHA_PAGO_SEG = 10;
  const ENVIO_TIMEOUT_MS = 20 * 1000;
  const RECARREGAR_CARDAPIO_MS = 10 * 1000;
  const TOAST_MS = 3000;
  const DESFAZER_MS = 5000;
  const QTD_MAXIMA = 20;

  let totemToken = localStorage.getItem(STORAGE_TOKEN_KEY) || '';
  let totemInfo = {
    nome: 'Totem Balcão',
    avisoTitulo: '🎭 Hoje no Teatro Univates',
    avisoSubtitulo: 'Garanta seu café e lanche sem fila antes do espetáculo começar!',
    animacaoFundo: { tipo: 'catalogo', id: 'nenhuma' }
  };

  // CAF-000103: Animação e mídia de fundo configurável (RF18, RF19, CA21, CA22, CA24, CA26)
  function sanitizarUrlMidia(url) {
    if (!url) return null;
    const urlStr = String(url).trim();
    const hasScript = /<|javascript:|data:|vbscript:/i.test(urlStr);
    if (hasScript) return null;
    const isHttp = /^https?:\/\//i.test(urlStr);
    const isRelative = !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(urlStr);
    if (!isHttp && !isRelative) return null;
    return urlStr;
  }
  window.sanitizarUrlMidia = sanitizarUrlMidia;

  function aplicarAnimacaoFundo(containerEl) {
    if (!containerEl) return;
    containerEl.className = 'totem-bg-layer';
    const oldMedia = containerEl.querySelector('.totem-bg-media');
    if (oldMedia) oldMedia.remove();

    // Respeito a preferência de movimento reduzido (CAF-000125 / CA07)
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const config = totemInfo.animacaoFundo || { tipo: 'catalogo', id: 'nenhuma' };
    if (config.tipo === 'catalogo') {
      const id = config.id || 'nenhuma';
      if (id === 'cortina') containerEl.classList.add('totem-anim--cortina');
      else if (id === 'vapor') containerEl.classList.add('totem-anim--vapor');
      else if (id === 'graos') containerEl.classList.add('totem-anim--graos');
    } else if (config.tipo === 'midia' && config.url) {
      // Validação de segurança (CA26): URL do Storage do projeto ou relativa, sem HTML/JS
      const urlStr = sanitizarUrlMidia(config.url);
      if (!urlStr) return;

      if (config.mime === 'video/mp4') {
        const video = document.createElement('video');
        video.className = 'totem-bg-media';
        video.autoplay = true;
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.onerror = () => { video.remove(); };
        video.src = urlStr; // Atribuição por propriedade DOM, nunca innerHTML (CA26)
        containerEl.appendChild(video);
      } else if (config.mime === 'image/gif') {
        const img = document.createElement('img');
        img.className = 'totem-bg-media';
        img.alt = 'Animação de fundo do Totem';
        img.onerror = () => { img.remove(); };
        img.src = urlStr; // Atribuição por propriedade DOM, nunca innerHTML (CA26)
        containerEl.appendChild(img);
      }
    }
  }

  function limparAnimacaoFundo(containerEl) {
    if (!containerEl) return;
    containerEl.className = 'totem-bg-layer';
    const oldMedia = containerEl.querySelector('.totem-bg-media');
    if (oldMedia) {
      if (oldMedia.pause) oldMedia.pause();
      oldMedia.src = '';
      oldMedia.remove();
    }
  }

  window.aplicarAnimacaoFundo = function(containerElOrCatalogo, configOverride) {
    let containerEl = containerElOrCatalogo;
    let config = configOverride;
    if (typeof containerElOrCatalogo === 'string') {
      containerEl = document.getElementById('totem-bg-animation') || document.querySelector('.totem-bg-layer');
      if (['nenhuma', 'cortina', 'vapor', 'graos'].includes(containerElOrCatalogo)) {
        config = { tipo: 'catalogo', id: containerElOrCatalogo };
      } else {
        const isMp4 = containerElOrCatalogo.toLowerCase().endsWith('.mp4');
        config = {
          tipo: 'midia',
          url: containerElOrCatalogo,
          mime: isMp4 ? 'video/mp4' : 'image/gif'
        };
      }
    }
    if (config) totemInfo.animacaoFundo = config;
    aplicarAnimacaoFundo(containerEl);
  };

  window.limparAnimacaoFundo = function(containerEl) {
    const el = containerEl || document.getElementById('totem-bg-animation') || document.querySelector('.totem-bg-layer');
    limparAnimacaoFundo(el);
  };

  let categorias = [];
  let produtos = [];
  let adicionais = [];
  let vinculosAdicionais = [];
  let promocoesAtivas = [];
  let sugestoesConfig = [];
  let faixasHorario = [];
  let precosFaixa = [];
  let gruposOpcoes = []; // CAF-000143
  let seletorOpcoes = null;

  let categoriaAtivaId = null;
  let carrinho = [];
  let carrinhoIniciadoEm = null;
  let totemDaypartTimerId = null;
  let jaMostrouSugestoesNoCiclo = false;
  let itemEmEdicao = null;
  let paraViagem = false;
  let formaPagamentoEscolhida = 'pix';
  let ultimoPedidoGerado = null;
  let totemCupomAplicado = null;

  // CAF-000168
  let promosDoDia = [];
  let precosPromo = new Map(); // produto_id -> { de, por }
  let simulacao = null;        // { assinatura, data }
  let simulacaoFalhou = false;
  let simulacaoSeq = 0;
  let itemSimSeq = 0;
  let chaveEnvio = null;       // { assinatura, chave, nome, paraViagem, forma }
  let enviando = false;
  let cardapioCarregado = false;
  let recarregarTimer = null;
  let toastTimer = null;
  let desfazer = null;         // { item, idx, timer }
  let senhaFim = 0;
  let pixPendente = false;
  let pixExpiraEm = null;
  let pixGeracao = 0;
  let avisoInterval = null;

  let idleTimer = null;
  let clearCartTimer = null;
  let promoCarouselInterval = null;
  let promoCarouselIndex = 0;
  let successCountdownInterval = null;

  // Elementos DOM
  const offlineOverlay = document.getElementById('totem-offline-overlay');
  const pairingScreen = document.getElementById('totem-pairing-screen');
  const pairingTitle = document.getElementById('totem-pairing-title');
  const pairingDesc = document.getElementById('totem-pairing-desc');
  const pairingInput = document.getElementById('totem-pairing-code-input');
  const pairingError = document.getElementById('totem-pairing-error');
  const btnPairSubmit = document.getElementById('btn-totem-pair-submit');

  let espetaculoTotemConfig = null;
  let reservandoParaIntervaloTotem = false;
  let termoBuscaTotem = '';

  const idleScreen = document.getElementById('totem-idle-screen');
  const idleTeatroTitulo = document.getElementById('totem-idle-teatro-titulo');
  const idleTeatroSub = document.getElementById('totem-idle-teatro-sub');
  const idlePromoContainer = document.getElementById('totem-idle-promo-container');

  const categoriesBar = document.getElementById('totem-categories-bar');
  const productsGrid = document.getElementById('totem-products-grid');
  const cartCountEl = document.getElementById('totem-cart-count');
  const cartTotalEl = document.getElementById('totem-cart-total');
  const btnLimpar = document.getElementById('btn-totem-limpar');
  const btnAvancar = document.getElementById('btn-totem-avancar');
  const btnVerSacola = document.getElementById('btn-totem-ver-sacola');

  const modalItem = document.getElementById('totem-modal-item');
  const itemModalTitle = document.getElementById('totem-item-modal-title');
  const itemModalBody = document.getElementById('totem-item-modal-body');
  const btnCloseItemModal = document.getElementById('btn-close-item-modal');
  const btnCancelItemModal = document.getElementById('btn-cancel-item-modal');
  const btnConfirmItemModal = document.getElementById('btn-confirm-item-modal');

  const modalSugestoes = document.getElementById('totem-modal-sugestoes');
  const sugestoesList = document.getElementById('totem-sugestoes-list');
  const sugestoesFrase = document.getElementById('totem-sugestoes-frase');
  const btnCloseSugestoes = document.getElementById('btn-close-sugestoes-modal');
  const btnPularSugestoes = document.getElementById('btn-pular-sugestoes');

  const modalCheckout = document.getElementById('totem-modal-checkout');
  const btnCloseCheckout = document.getElementById('btn-close-checkout-modal');
  const btnBackCheckout = document.getElementById('btn-back-checkout-modal');
  const btnComerAqui = document.getElementById('btn-totem-comer-aqui');
  const btnParaViagem = document.getElementById('btn-totem-para-viagem');
  const inputNome = document.getElementById('totem-input-nome');
  const checkoutItemsList = document.getElementById('totem-checkout-items-list');
  const checkoutTotalLbl = document.getElementById('totem-checkout-total-lbl');
  const totemInputCupom = document.getElementById('totem-input-cupom');
  const btnTotemAplicarCupom = document.getElementById('btn-totem-aplicar-cupom');
  const totemCupomFeedback = document.getElementById('totem-cupom-feedback');
  const btnEnviarPedido = document.getElementById('btn-totem-enviar-pedido');

  const successScreen = document.getElementById('totem-success-screen');
  const successClienteLbl = document.getElementById('totem-success-cliente-lbl');
  const successSenhaLbl = document.getElementById('totem-success-senha');
  const successTotalLbl = document.getElementById('totem-success-total');
  const successPixBox = document.getElementById('totem-success-pix-box');
  const successPixQr = document.getElementById('totem-success-pix-qr');
  const successCountdownLbl = document.getElementById('totem-success-countdown');
  const btnPrintSenha = document.getElementById('btn-totem-print-senha');
  const btnNovoPedido = document.getElementById('btn-totem-novo-pedido');
  const btnMaisTempo = document.getElementById('btn-totem-mais-tempo');
  const successAcaoLbl = document.getElementById('totem-success-acao-lbl');
  const successInstrucao = document.getElementById('totem-success-instrucao');
  const successTv = document.getElementById('totem-success-tv');
  const inputNomeErro = document.getElementById('totem-nome-erro');
  const modalPedido = document.getElementById('totem-modal-pedido');
  const modalRecomecar = document.getElementById('totem-modal-recomecar');
  const modalInatividade = document.getElementById('totem-modal-inatividade');
  const modalPrivacidade = document.getElementById('totem-modal-privacidade');
  const toastEl = document.getElementById('totem-toast');
  const itemFaltaEl = document.getElementById('totem-item-falta');

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtMoeda(val) {
    return 'R$ ' + Number(val || 0).toFixed(2).replace('.', ',');
  }

  function arredondar(val) {
    return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
  }

  function precoRiscadoHtml(de, por) {
    return `<s class="totem-preco-de">${fmtMoeda(de)}</s> <span class="totem-preco-por">${fmtMoeda(por)}</span>`;
  }

  // ── 1. CONECTIVIDADE ──
  function atualizarStatusRede() {
    if (!navigator.onLine) {
      offlineOverlay?.classList.remove('hidden');
    } else {
      offlineOverlay?.classList.add('hidden');
    }
  }
  window.addEventListener('online', atualizarStatusRede);
  window.addEventListener('offline', atualizarStatusRede);

  // ── 2. ACESSIBILIDADE & TELA CHEIA (WCAG 2.1 AA / CAF-000125) ──
  function anunciarA11y(mensagem, assertivo = false) {
    const el = document.getElementById(assertivo ? 'totem-live-alert' : 'totem-live-announcer');
    if (!el) return;
    el.textContent = '';
    setTimeout(() => {
      el.textContent = mensagem;
    }, 50);
  }
  window.anunciarTotemA11y = anunciarA11y;

  function resetarAcessibilidadeTotem() {
    document.body.classList.remove('totem-font-large', 'totem-high-contrast');
    const btn = document.getElementById('btn-totem-font-toggle');
    if (btn) {
      btn.classList.remove('is-active');
      btn.setAttribute('aria-pressed', 'false');
    }
  }

  const btnFontToggle = document.getElementById('btn-totem-font-toggle');
  btnFontToggle?.addEventListener('click', function () {
    const isLarge = document.body.classList.toggle('totem-font-large');
    const isContrast = document.body.classList.toggle('totem-high-contrast');
    const ativo = isLarge || isContrast;
    this.classList.toggle('is-active', ativo);
    this.setAttribute('aria-pressed', ativo ? 'true' : 'false');
    anunciarA11y(ativo ? 'Modo texto maior e alto contraste ativado' : 'Modo texto maior e alto contraste desativado');
  });

  const SELETOR_FOCO = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function focaveis(modalEl) {
    return Array.from(modalEl.querySelectorAll(SELETOR_FOCO)).filter((el) => !el.closest('.hidden:not(.totem-modal-backdrop)'));
  }

  function exibirModalA11y(modalEl, triggerEl, onEscapeClose) {
    if (!modalEl) return;
    modalEl._triggerEl = triggerEl || document.activeElement;
    modalEl.classList.remove('hidden');
    if (modalEl._trap) modalEl.removeEventListener('keydown', modalEl._trap);

    modalEl._trap = function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof onEscapeClose === 'function') onEscapeClose();
        return;
      }
      if (e.key !== 'Tab') return;

      const lista = focaveis(modalEl);
      if (lista.length === 0) {
        e.preventDefault();
        return;
      }
      const first = lista[0];
      const last = lista[lista.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === first || !modalEl.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !modalEl.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };
    modalEl.addEventListener('keydown', modalEl._trap);

    setTimeout(() => {
      if (modalEl.classList.contains('hidden')) return;
      const alvo = focaveis(modalEl)[0];
      if (alvo) alvo.focus();
      else modalEl.focus();
    }, 30);
  }

  function ocultarModalA11y(modalEl) {
    if (!modalEl) return;
    const estavaAberto = !modalEl.classList.contains('hidden');
    modalEl.classList.add('hidden');
    if (modalEl._trap) {
      modalEl.removeEventListener('keydown', modalEl._trap);
      modalEl._trap = null;
    }
    let gatilho = modalEl._triggerEl;
    modalEl._triggerEl = null;
    if (!estavaAberto || !gatilho) return;
    // O card pode ter sido redesenhado enquanto o diálogo estava aberto
    const prodId = gatilho.getAttribute && gatilho.getAttribute('data-prod-id');
    if (prodId && !document.body.contains(gatilho)) {
      gatilho = productsGrid?.querySelector(`[data-prod-id="${prodId}"]`);
    }
    try {
      gatilho?.focus?.();
    } catch (_) {}
  }

  document.getElementById('btn-totem-fullscreen')?.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  // Bloqueio básico de menu de contexto em modo quiosque
  window.addEventListener('contextmenu', (e) => e.preventDefault());

  // ── 3. CONTROLE DE INATIVIDADE E FIM DE ATENDIMENTO (CAF-000168 / RF05) ──
  function aberto(el) {
    return Boolean(el) && !el.classList.contains('hidden');
  }

  function registrarToqueAtividade() {
    // Com o aviso aberto, só os botões dele decidem
    if (aberto(modalInatividade)) return;
    clearTimeout(idleTimer);
    clearTimeout(clearCartTimer);
    idleTimer = setTimeout(aoFicarInativo, IDLE_TIMEOUT_MS);
  }

  function aoFicarInativo() {
    // A tela da senha tem o próprio tempo; envio em andamento não é abandono
    if (aberto(successScreen) || aberto(pairingScreen) || enviando) {
      registrarToqueAtividade();
      return;
    }
    if (carrinho.length === 0) {
      encerrarAtendimento();
      mostrarTelaDescanso();
      return;
    }
    abrirAvisoInatividade();
  }

  function abrirAvisoInatividade() {
    if (!modalInatividade) return;
    let restam = AVISO_INATIVIDADE_SEG;
    const lbl = document.getElementById('totem-inatividade-contagem');
    if (lbl) lbl.textContent = String(restam);
    clearInterval(avisoInterval);
    avisoInterval = setInterval(() => {
      restam = Math.max(0, restam - 1);
      if (lbl) lbl.textContent = String(restam);
    }, 1000);
    clearCartTimer = setTimeout(() => {
      fecharAvisoInatividade();
      encerrarAtendimento();
      mostrarTelaDescanso();
    }, CLEAR_CART_TIMEOUT_MS - IDLE_TIMEOUT_MS);
    exibirModalA11y(modalInatividade, null, continuarPedido);
    anunciarA11y(`Você ainda está aí? O pedido será apagado em ${restam} segundos.`, true);
  }

  function fecharAvisoInatividade() {
    clearInterval(avisoInterval);
    clearTimeout(clearCartTimer);
    ocultarModalA11y(modalInatividade);
  }

  function continuarPedido() {
    fecharAvisoInatividade();
    registrarToqueAtividade();
  }

  function encerrarAtendimento() {
    limparCarrinhoSilencioso();
    resetarAcessibilidadeTotem();
    fecharTodosModais();
  }

  document.getElementById('btn-totem-inatividade-continuar')?.addEventListener('click', continuarPedido);
  document.getElementById('btn-totem-inatividade-limpar')?.addEventListener('click', () => {
    fecharAvisoInatividade();
    encerrarAtendimento();
    registrarToqueAtividade();
  });

  ['pointerdown', 'keydown', 'touchstart'].forEach((evt) => {
    window.addEventListener(evt, () => {
      if (!idleScreen.classList.contains('hidden')) {
        sairTelaDescanso();
      }
      registrarToqueAtividade();
    }, { passive: true });
  });

  function mostrarTelaDescanso() {
    if (!pairingScreen.classList.contains('hidden')) return;
    if (!successScreen.classList.contains('hidden')) return;
    idleScreen.classList.remove('hidden');
    renderizarCarrosselDescanso();
    const idleBg = document.getElementById('totem-idle-bg-layer');
    aplicarAnimacaoFundo(idleBg);
  }

  function sairTelaDescanso() {
    idleScreen.classList.add('hidden');
    const idleBg = document.getElementById('totem-idle-bg-layer');
    limparAnimacaoFundo(idleBg);
  }

  function renderizarCarrosselDescanso() {
    if (idleTeatroTitulo) idleTeatroTitulo.textContent = totemInfo.avisoTitulo || '🎭 Hoje no Teatro Univates';
    if (idleTeatroSub) idleTeatroSub.textContent = totemInfo.avisoSubtitulo || 'Garanta seu café e lanche sem fila antes do espetáculo começar!';

    const promos = promosDoDia.length > 0 ? promosDoDia : promocoesAtivas;
    if (!promos || promos.length === 0) {
      idlePromoContainer?.classList.add('hidden');
      return;
    }

    idlePromoContainer?.classList.remove('hidden');
    const exibirSlide = () => {
      const promo = promos[promoCarouselIndex % promos.length];
      promoCarouselIndex++;
      if (!promo) return;
      const prod = produtos.find((p) => p.id === promo.produto_id);
      const titulo = promo.titulo || promo.nome || (prod ? prod.nome : 'Promoção do Dia');
      const desc = promo.descricao || (prod ? prod.descricao : 'Aproveite no autoatendimento!');
      idlePromoContainer.innerHTML = `
        <div style="display:inline-block; background:#DC2626; color:#FFF; font-weight:800; padding:6px 14px; border-radius:999px; font-size:0.9rem; margin-bottom:10px;">
          🏷️ PROMOÇÃO DO DIA
        </div>
        <h3 style="margin:0 0 6px; font-size:1.55rem; color:var(--totem-primary);">${esc(titulo)}</h3>
        <p style="margin:0; font-size:1.05rem; color:var(--totem-text-sub);">${esc(desc)}</p>
      `;
    };
    exibirSlide();
    clearInterval(promoCarouselInterval);
    if (promos.length > 1) {
      promoCarouselInterval = setInterval(exibirSlide, 5000);
    }
  }

  // ── 4. PAREAMENTO E SESSÃO DO TOTEM ──
  function exibirTelaPareamento(motivoRevogado = false) {
    pairingScreen.classList.remove('hidden');
    idleScreen.classList.add('hidden');
    if (motivoRevogado) {
      pairingTitle.textContent = '🔒 Totem Desativado';
      pairingDesc.innerHTML = 'O acesso deste totem foi revogado no painel administrativo. Gere um novo código de pareamento no Admin para reativá-lo.';
    } else {
      pairingTitle.textContent = 'Ativar Totem de Balcão';
      pairingDesc.innerHTML = 'No painel Admin (Configurações → Totem), clique em <strong>+ Parear Novo Tablet</strong> e digite o código de 6 dígitos abaixo:';
    }
  }

  async function validarSessao() {
    if (!totemToken) {
      exibirTelaPareamento(false);
      return false;
    }
    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('validar_sessao_totem', {
        p_token: totemToken
      });
      if (error) throw error;
      if (!data || !data.valido) {
        localStorage.removeItem(STORAGE_TOKEN_KEY);
        totemToken = '';
        exibirTelaPareamento(data?.motivo === 'TOTEM_REVOGADO');
        return false;
      }
      totemInfo.nome = data.nome || 'Totem Balcão';
      totemInfo.avisoTitulo = data.aviso_titulo || totemInfo.avisoTitulo;
      totemInfo.avisoSubtitulo = data.aviso_subtitulo || totemInfo.avisoSubtitulo;
      if (data.animacao_fundo) {
        totemInfo.animacaoFundo = typeof data.animacao_fundo === 'string'
          ? JSON.parse(data.animacao_fundo)
          : data.animacao_fundo;
      }
      const lbl = document.getElementById('totem-device-label');
      if (lbl) lbl.textContent = `${totemInfo.nome} · Faça seu pedido aqui e pague no caixa`;
      pairingScreen.classList.add('hidden');
      return true;
    } catch (err) {
      console.warn('Falha ao validar sessão do totem:', err);
      return true; // Mantém operando se for oscilação momentânea
    }
  }

  btnPairSubmit?.addEventListener('click', async () => {
    const codigo = (pairingInput?.value || '').trim();
    if (codigo.length < 4) {
      pairingError.textContent = 'Digite o código de 6 dígitos gerado no Admin.';
      pairingError.classList.remove('hidden');
      return;
    }
    pairingError.classList.add('hidden');
    btnPairSubmit.disabled = true;
    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('parear_totem', {
        p_codigo: codigo
      });
      if (error) throw error;
      if (!data || !data.token) throw new Error('Resposta inválida do servidor.');

      totemToken = data.token;
      localStorage.setItem(STORAGE_TOKEN_KEY, totemToken);
      pairingInput.value = '';
      await validarSessao();
      mostrarCarregando();
      await carregarDadosCardapio();
      mostrarTelaDescanso();
    } catch (err) {
      pairingError.textContent = err.message || 'Código inválido ou expirado.';
      pairingError.classList.remove('hidden');
    } finally {
      btnPairSubmit.disabled = false;
    }
  });

  // ── 5. CARREGAMENTO DO CARDÁPIO E SUGESTÕES ──
  function mostrarCarregando() {
    if (cardapioCarregado || !productsGrid) return;
    productsGrid.innerHTML = `
      <div class="totem-estado" role="status">
        <div class="totem-spinner" aria-hidden="true"></div>
        <p>Carregando o cardápio…</p>
      </div>`;
  }

  function mostrarFalhaCardapio() {
    if (!productsGrid) return;
    productsGrid.innerHTML = `
      <div class="totem-estado" role="alert">
        <p><strong>Não conseguimos carregar o cardápio</strong></p>
        <p>Vamos tentar de novo em instantes. Se preferir, peça no caixa.</p>
        <button type="button" class="totem-btn totem-btn--primary" id="btn-totem-recarregar">Tentar novamente</button>
      </div>`;
    document.getElementById('btn-totem-recarregar')?.addEventListener('click', () => {
      mostrarCarregando();
      carregarDadosCardapio();
    });
  }

  async function carregarDadosCardapio() {
    clearTimeout(recarregarTimer);
    try {
      if (!window.cafeteriaSupabase) throw new Error('Cliente de dados indisponível.');
      const hojeDiaSemana = new Date().getDay();
      const respostas = await Promise.all([
        window.cafeteriaSupabase.from('categorias').select('*').eq('ativo', true).order('ordem'),
        window.cafeteriaSupabase.from('produtos').select('*').eq('ativo', true).eq('disponivel', true).order('ordem'),
        window.cafeteriaSupabase.from('adicionais').select('*').eq('ativo', true).order('nome'),
        window.cafeteriaSupabase.from('v_adicionais_produto').select('produto_id, adicional_id'),
        window.cafeteriaSupabase.from('promocoes').select('*').eq('ativo', true),
        window.cafeteriaSupabase.from('sugestoes_regras').select('*').eq('ativo', true).order('ordem'),
        window.cafeteriaSupabase.from('faixas_horario').select('*').order('ordem'),
        window.cafeteriaSupabase.from('produto_precos_faixa').select('*'),
        window.cafeteriaSupabase.from('produto_opcao_grupos').select('*, opcoes:produto_opcoes(*)').order('ordem')
      ]);
      // Sem categorias, produtos ou adicionais o pedido sairia errado; o resto é opcional
      const falha = respostas.slice(0, 4).find((r) => r.error);
      if (falha) throw falha.error;
      const [
        { data: cats },
        { data: prods },
        { data: adics },
        { data: vincs },
        { data: promos },
        { data: sugs },
        { data: faixas },
        { data: precos },
        { data: grupos, error: erroGrupos }
      ] = respostas;
      if (!erroGrupos) gruposOpcoes = grupos || [];

      categorias = (cats || []).filter((c) => c.id !== 'todos');
      // Exclui produtos exclusivos de encomenda agendada (CAF-000038)
      produtos = (prods || []).filter((p) => !p.apenas_encomenda);
      adicionais = adics || [];
      vinculosAdicionais = vincs || [];
      sugestoesConfig = sugs || [];
      faixasHorario = faixas || [];
      precosFaixa = precos || [];

      const agora = new Date();
      promocoesAtivas = (promos || []).filter((pr) => {
        if (Array.isArray(pr.dias_semana) && pr.dias_semana.length > 0 && !pr.dias_semana.includes(hojeDiaSemana)) {
          return false;
        }
        if (pr.data_inicio && new Date(pr.data_inicio) > agora) return false;
        if (pr.data_fim && new Date(pr.data_fim + 'T23:59:59') < agora) return false;
        return true;
      });

      if (!categoriaAtivaId && categorias.length > 0) {
        categoriaAtivaId = categorias[0].id;
      }

      // Configuração de Espetáculo (CAF-000084 / RF03)
      try {
        const { data: configs } = await window.cafeteriaSupabase
          .from('configuracoes_sistema')
          .select('chave, valor')
          .like('chave', 'espetaculo_%');
        const cfg = {};
        (configs || []).forEach(r => {
          const val = typeof r.valor === 'string' ? r.valor.replace(/^"|"$/g, '') : r.valor;
          cfg[r.chave] = val;
        });
        espetaculoTotemConfig = cfg;
        atualizarBannerEspetaculoTotem();
      } catch (e) {
        console.warn('Erro ao carregar espetáculo no totem:', e);
      }

      cardapioCarregado = true;
      initBuscaTotem();
      renderizarCategorias();
      renderizarProdutos();
      atualizarPromocoesCardapio();

      if (!totemDaypartTimerId) {
        totemDaypartTimerId = setInterval(() => {
          renderizarCategorias();
          renderizarProdutos();
          atualizarPromocoesCardapio();
          if (carrinho.length > 0) atualizarSimulacao();
        }, 60000);
      }
    } catch (err) {
      console.error('Erro ao carregar dados do totem:', err);
      initBuscaTotem();
      // Com o cardápio já na tela, mantém o que há; sem ele, avisa e tenta de novo
      if (!cardapioCarregado) {
        mostrarFalhaCardapio();
        recarregarTimer = setTimeout(carregarDadosCardapio, RECARREGAR_CARDAPIO_MS);
      }
    }
  }

  // ── PREÇOS E PROMOÇÕES CALCULADOS NO SERVIDOR (CAF-000168 / RF03) ──
  async function simularNoServidor(itens, extra = {}) {
    if (!window.cafeteriaSupabase || !totemToken) return null;
    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('simular_pedido_totem', {
        p_token: totemToken,
        p_payload: {
          itens,
          is_intervalo: Boolean(reservandoParaIntervaloTotem),
          carrinho_iniciado_em: carrinhoIniciadoEm,
          ...extra
        }
      });
      if (error || !data || !Array.isArray(data.itens)) return null;
      return data;
    } catch (_) {
      return null;
    }
  }

  async function atualizarPromocoesCardapio() {
    const vigentes = obterCatalogoVigenteTotem().produtos.slice(0, 500);
    if (vigentes.length === 0) return;
    const data = await simularNoServidor(vigentes.map((p) => ({ produto_id: p.id, quantidade: 1 })));
    if (!data) return;

    const novos = new Map();
    data.itens.forEach((linha) => {
      const desc = (data.descontos || []).find((d) => d.item_index === linha.index);
      if (desc && Number(desc.desconto) > 0) {
        const de = Number(linha.preco_unitario);
        novos.set(linha.produto_id, { de, por: arredondar(de - Number(desc.desconto)) });
      }
    });
    const promos = Array.isArray(data.promocoes_do_dia) ? data.promocoes_do_dia : [];
    const mudou = JSON.stringify([[...novos], promos]) !== JSON.stringify([[...precosPromo], promosDoDia]);
    precosPromo = novos;
    promosDoDia = promos;
    if (mudou) renderizarProdutos();
  }

  function atualizarBannerEspetaculoTotem() {
    const banner = document.getElementById('totem-banner-espetaculo');
    const tit = document.getElementById('totem-banner-espetaculo-titulo');
    const desc = document.getElementById('totem-banner-espetaculo-desc');
    const btn = document.getElementById('btn-totem-reservar-intervalo');

    if (!banner) return;

    const theaterHelper = window.TheaterMode || window.theaterMode;
    const isActive = theaterHelper && typeof theaterHelper.isTheaterModeActive === 'function'
      ? theaterHelper.isTheaterModeActive(espetaculoTotemConfig)
      : false;

    if (isActive) {
      const info = (theaterHelper && typeof theaterHelper.getTheaterIntervalInfo === 'function')
        ? theaterHelper.getTheaterIntervalInfo(espetaculoTotemConfig)
        : { nome: espetaculoTotemConfig?.espetaculo_nome || 'Espetáculo', horario: espetaculoTotemConfig?.espetaculo_horario_intervalo || '21:00' };

      if (tit) tit.textContent = `🎭 Hoje no Teatro Univates: ${info.nome}!`;
      if (desc) desc.textContent = `Peça agora e retire sem fila no intervalo das ${info.horario}.`;
      banner.classList.remove('hidden');

      if (btn && !btn.dataset.bound) {
        btn.dataset.bound = 'true';
        btn.addEventListener('click', () => {
          reservandoParaIntervaloTotem = !reservandoParaIntervaloTotem;
          if (reservandoParaIntervaloTotem) {
            btn.innerHTML = '✓ Reservado p/ Intervalo';
            btn.style.background = '#22c55e';
            btn.style.color = '#fff';
          } else {
            btn.innerHTML = '⚡ Reservar p/ o Intervalo';
            btn.style.background = '#fff';
            btn.style.color = '#6b21a8';
          }
          renderizarCategorias();
          renderizarProdutos();
          atualizarPromocoesCardapio();
          carrinhoMudou();
        });
      }
    } else {
      banner.classList.add('hidden');
    }
  }

  function initBuscaTotem() {
    const input = document.getElementById('totem-input-busca');
    const btnLimpar = document.getElementById('btn-totem-limpar-busca');

    if (input && !input.dataset.bound) {
      input.dataset.bound = 'true';
      input.addEventListener('input', () => {
        termoBuscaTotem = (input.value || '').trim();
        if (btnLimpar) btnLimpar.style.display = termoBuscaTotem ? 'flex' : 'none';
        renderizarCategorias();
        renderizarProdutos();
      });
    }

    if (btnLimpar && !btnLimpar.dataset.bound) {
      btnLimpar.dataset.bound = 'true';
      btnLimpar.addEventListener('click', () => {
        limparBusca();
        renderizarCategorias();
        renderizarProdutos();
        input?.focus();
      });
    }
  }

  function limparBusca() {
    const input = document.getElementById('totem-input-busca');
    const btnLimparBusca = document.getElementById('btn-totem-limpar-busca');
    if (input) input.value = '';
    termoBuscaTotem = '';
    if (btnLimparBusca) btnLimparBusca.style.display = 'none';
  }

  function obterCatalogoVigenteTotem() {
    if (!window.FaixasHorario || typeof window.FaixasHorario.filtrarCatalogoVigente !== 'function') {
      return { categorias, produtos, intervaloExpressoAtivo: false };
    }
    return window.FaixasHorario.filtrarCatalogoVigente(categorias, produtos, {
      faixas: faixasHorario,
      precosFaixa,
      espetaculoConfig: espetaculoTotemConfig,
      isIntervalo: Boolean(reservandoParaIntervaloTotem),
      canal: 'totem'
    });
  }

  function renderizarCategorias() {
    if (!categoriesBar) return;
    const { categorias: catsVisiveis } = obterCatalogoVigenteTotem();
    if (catsVisiveis.length > 0 && !catsVisiveis.some((c) => c.id === categoriaAtivaId)) {
      categoriaAtivaId = catsVisiveis[0].id;
    }
    categoriesBar.innerHTML = catsVisiveis.map((c) => {
      // Com busca, a lista é de todas as categorias: nenhuma fica destacada
      const marcada = c.id === categoriaAtivaId && !termoBuscaTotem;
      const active = marcada ? 'is-active' : '';
      const isSelected = marcada ? 'true' : 'false';
      const icone = c.icone || '☕';
      return `
        <button type="button" class="totem-cat-btn ${active}" data-cat-id="${esc(c.id)}" aria-pressed="${isSelected}">
          <span aria-hidden="true">${esc(icone)}</span>
          <span>${esc(c.nome)}</span>
        </button>
      `;
    }).join('');

    categoriesBar.querySelectorAll('.totem-cat-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        categoriaAtivaId = btn.getAttribute('data-cat-id');
        limparBusca();
        renderizarCategorias();
        renderizarProdutos();
      });
    });
  }

  function obterPromoProduto(prod) {
    const casa = (pr) => pr.produto_id === prod.id || (pr.categoria_id && pr.categoria_id === prod.categoria_id);
    return promosDoDia.find(casa) || promocoesAtivas.find(casa);
  }

  function obterProdutoVigente(prodId) {
    return obterCatalogoVigenteTotem().produtos.find((p) => p.id === prodId) || produtos.find((p) => p.id === prodId);
  }

  function applyTotemLogoFallback(container, selector) {
    if (!container) return;
    container.querySelectorAll(selector).forEach((imgEl) => {
      imgEl.addEventListener('error', () => {
        imgEl.src = 'assets/images/logo-cafeteria-do-teatro.webp';
      }, { once: true });
    });
  }

  function renderizarProdutos() {
    if (!productsGrid) return;
    const { produtos: prodsVigentes, intervaloExpressoAtivo } = obterCatalogoVigenteTotem();
    let lista = categoriaAtivaId
      ? prodsVigentes.filter((p) => p.categoria_id === categoriaAtivaId)
      : prodsVigentes;

    if (termoBuscaTotem) {
      if (window.SmartSearch && typeof window.SmartSearch.filterProducts === 'function') {
        lista = window.SmartSearch.filterProducts(prodsVigentes, termoBuscaTotem);
      } else {
        const q = termoBuscaTotem.toLowerCase();
        lista = prodsVigentes.filter((p) => p.nome.toLowerCase().includes(q) || (p.descricao && p.descricao.toLowerCase().includes(q)));
      }
    }

    const avisoTotemId = 'totem-aviso-expresso';
    let avisoTotem = document.getElementById(avisoTotemId);
    if (intervaloExpressoAtivo) {
      if (!avisoTotem && productsGrid.parentElement) {
        avisoTotem = document.createElement('div');
        avisoTotem.id = avisoTotemId;
        avisoTotem.style.cssText = 'background:#4c1d95;color:#fff;text-align:center;padding:8px 14px;border-radius:10px;margin-bottom:12px;font-weight:700;font-size:14px;';
        avisoTotem.textContent = '⚡ Cardápio do intervalo — exibindo apenas itens expressos.';
        productsGrid.parentElement.insertBefore(avisoTotem, productsGrid);
      }
    } else if (avisoTotem) {
      avisoTotem.remove();
    }

    if (!cardapioCarregado) return;

    if (lista.length === 0 && termoBuscaTotem) {
      productsGrid.innerHTML = `
        <div class="totem-estado" role="status">
          <p>Nada encontrado para '${esc(termoBuscaTotem)}'</p>
          <button type="button" class="totem-btn totem-btn--ghost" id="btn-totem-limpar-busca-vazio">Limpar busca</button>
        </div>`;
      document.getElementById('btn-totem-limpar-busca-vazio')?.addEventListener('click', () => {
        limparBusca();
        renderizarCategorias();
        renderizarProdutos();
      });
      return;
    }

    if (lista.length === 0) {
      productsGrid.innerHTML = '<div class="totem-estado">Nenhum produto disponível nesta categoria no momento.</div>';
      return;
    }

    productsGrid.innerHTML = lista.map((p) => {
      const img = p.imagem_data || p.imagem || 'assets/images/logo-cafeteria-do-teatro.webp';
      const promo = obterPromoProduto(p);
      const isEsgotado = p.disponivel === false || p.esgotado;
      let promoBadge = '';
      if (promo) {
        if (promo.tipo === 'percentual') promoBadge = `<div class="totem-product-card__promo">-${promo.percentual}% OFF</div>`;
        else if (promo.tipo === 'compre_leve') promoBadge = `<div class="totem-product-card__promo">Leve ${promo.qtd_leva} Pague ${promo.qtd_compra}</div>`;
        else if (promo.tipo === 'segunda_unidade') promoBadge = `<div class="totem-product-card__promo">2ª un. -${promo.percentual}%</div>`;
      }
      let esgotadoBadge = isEsgotado ? `<div class="totem-product-card__promo" style="background:#64748b; color:#fff;">Esgotado</div>` : '';
      const oferta = precosPromo.get(p.id);
      const precoFmt = fmtMoeda(p.preco);
      const precoHtml = oferta ? precoRiscadoHtml(oferta.de, oferta.por) : precoFmt;
      const precoFalado = oferta ? `de ${fmtMoeda(oferta.de)} por ${fmtMoeda(oferta.por)}` : precoFmt;
      const a11yLabel = isEsgotado
        ? `${p.nome}, ${precoFmt}, esgotado`
        : `Escolher ${p.nome}, ${precoFalado}`;

      let selosHtml = '';
      if (window.AlergenicosUtils && p.alergenicos && p.alergenicos.length > 0) {
        selosHtml = window.AlergenicosUtils.renderSelosHtml(p.alergenicos, { modoResumido: true, escapeFn: esc });
      }

      return `
        <article class="totem-product-card ${isEsgotado ? 'is-esgotado' : ''}" data-prod-id="${esc(p.id)}" role="button" tabindex="0" aria-label="${esc(a11yLabel)}" ${isEsgotado ? 'aria-disabled="true"' : ''}>
          <div class="totem-product-card__img-wrap">
            ${promoBadge}
            ${esgotadoBadge}
            <img src="${esc(img)}" alt="${esc(p.nome)}" class="totem-product-card__img" loading="lazy" />
          </div>
          <div class="totem-product-card__body">
            <h3 class="totem-product-card__title">${esc(p.nome)}</h3>
            <p class="totem-product-card__desc">${esc(p.descricao || '')}</p>
            ${selosHtml}
            <div class="totem-product-card__footer">
              <span class="totem-product-card__price">${precoHtml}</span>
              <span class="totem-btn-add${isEsgotado ? ' is-disabled' : ''}" aria-hidden="true">
                ${isEsgotado ? 'Esgotado' : '+ Escolher'}
              </span>
            </div>
          </div>
        </article>
      `;
    }).join('');

    applyTotemLogoFallback(productsGrid, 'img.totem-product-card__img');

    productsGrid.querySelectorAll('.totem-product-card').forEach((card) => {
      const prodId = card.getAttribute('data-prod-id');
      // Preço da faixa de horário vigente, como o servidor cobra
      const prod = obterProdutoVigente(prodId);
      const isEsgotado = prod && (prod.disponivel === false || prod.esgotado);

      const acionar = () => {
        if (prod && !isEsgotado) abrirModalPersonalizarItem(prod, card);
      };

      card.addEventListener('click', acionar);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          acionar();
        }
      });
    });
  }

  // ── 6. PERSONALIZAÇÃO DO ITEM (CAF-000168 / RF07) ──
  function obterAdicionaisPermitidos(prod) {
    if (!prod || !prod.permite_adicionais) return [];
    const idsPermitidos = vinculosAdicionais
      .filter((v) => v.produto_id === prod.id)
      .map((v) => v.adicional_id);
    return adicionais.filter((a) => idsPermitidos.includes(a.id));
  }

  // CAF-000143: grupos de opções do produto
  function gruposDe(prod) {
    return window.OpcoesProduto?.gruposDoProduto(gruposOpcoes, prod) || [];
  }

  function temEscolhas(prod) {
    return prod.tipo_montagem === 'meio_a_meio' || obterAdicionaisPermitidos(prod).length > 0 || gruposDe(prod).length > 0;
  }

  function montarOpcoesDoItem(grupos, selecao = null) {
    const container = document.getElementById('totem-item-opcoes');
    if (!container || !window.OpcoesProduto) return;
    seletorOpcoes = window.OpcoesProduto.montarSeletor(container, {
      grupos,
      selecao,
      escapeFn: esc,
      onChange: atualizarBotaoItem
    });
  }

  // Disponibilidade conferida no servidor quando o seletor abre (CA13)
  async function atualizarGruposDoItem(prod, grupos) {
    const antes = JSON.stringify(grupos);
    const lidos = await window.OpcoesProduto?.carregarGrupos(window.cafeteriaSupabase, prod.id);
    if (!lidos) return;
    gruposOpcoes = gruposOpcoes.filter((g) => g.produto_id !== prod.id).concat(lidos);
    if (itemEmEdicao?.produto !== prod) return;
    const atuais = gruposDe(prod);
    if (JSON.stringify(atuais) === antes) return;
    const escolhidas = (seletorOpcoes?.estado().opcoes || []).map((o) => o.id);
    montarOpcoesDoItem(atuais, window.OpcoesProduto.conferirOpcoes(atuais, escolhidas).ids);
    atualizarBotaoItem();
  }

  function obterSabores(prod) {
    return produtos.filter((p) =>
      p.id !== prod.id &&
      p.categoria_id === prod.categoria_id &&
      p.tipo_montagem !== 'meio_a_meio' &&
      p.tipo_montagem !== 'combo' &&
      !p.esgotado &&
      p.disponivel !== false);
  }

  // Cada metade é arredondada como no servidor
  function metade(preco) {
    return Math.round(Number(preco || 0) * 50 + 1e-6) / 100;
  }

  function saboresEscolhidos() {
    const s1 = document.getElementById('totem-sabor-1')?.value;
    const s2 = document.getElementById('totem-sabor-2')?.value;
    return [s1 || '', s2 || ''];
  }

  function precoUnitarioEdicao() {
    const prod = itemEmEdicao.produto;
    let base = Number(prod.preco || 0);
    if (prod.tipo_montagem === 'meio_a_meio' && itemEmEdicao.sabores.length === 2) {
      base = itemEmEdicao.sabores.reduce(
        (acc, s) => acc + metade(produtos.find((p) => p.id === s.produto_id)?.preco), 0);
    }
    const extras = itemEmEdicao.adicionaisIds.reduce(
      (acc, id) => acc + Number(adicionais.find((a) => a.id === id)?.preco || 0), 0);
    return arredondar(base + extras + (seletorOpcoes?.estado().acrescimoCents || 0) / 100);
  }

  async function atualizarBotaoItem() {
    if (!itemEmEdicao || !btnConfirmItemModal) return;
    const prod = itemEmEdicao.produto;
    const seq = ++itemSimSeq;

    if (prod.tipo_montagem === 'meio_a_meio') {
      const [s1, s2] = saboresEscolhidos();
      itemEmEdicao.sabores = s1 && s2
        ? [{ lado: '1', produto_id: s1 }, { lado: '2', produto_id: s2 }]
        : [];
      if (itemEmEdicao.sabores.length !== 2) {
        const faltam = [!s1 && '1º sabor', !s2 && '2º sabor'].filter(Boolean).join(' e ');
        btnConfirmItemModal.disabled = true;
        btnConfirmItemModal.textContent = 'Escolha os 2 sabores';
        if (itemFaltaEl) {
          itemFaltaEl.textContent = obterSabores(prod).length === 0
            ? 'Sem sabores disponíveis agora. Peça no caixa.'
            : `Falta escolher: ${faltam}`;
          itemFaltaEl.classList.remove('hidden');
        }
        return;
      }
    }

    const pendente = seletorOpcoes?.estado().pendente;
    if (pendente) {
      btnConfirmItemModal.disabled = true;
      btnConfirmItemModal.textContent = `Escolha: ${pendente}`;
      if (itemFaltaEl) {
        itemFaltaEl.textContent = `Falta escolher: ${pendente}`;
        itemFaltaEl.classList.remove('hidden');
      }
      return;
    }

    btnConfirmItemModal.disabled = false;
    itemFaltaEl?.classList.add('hidden');
    const unitario = precoUnitarioEdicao();
    btnConfirmItemModal.textContent = `Adicionar · ${fmtMoeda(unitario * itemEmEdicao.quantidade)}`;

    if (!obterPromoProduto(prod)) return;
    const data = await simularNoServidor([{
      produto_id: prod.id,
      quantidade: itemEmEdicao.quantidade,
      adicionais: itemEmEdicao.adicionaisIds,
      sabores: itemEmEdicao.sabores,
      ...opcoesDoPayload(seletorOpcoes?.estado().opcoes)
    }]);
    if (data && seq === itemSimSeq && itemEmEdicao) {
      btnConfirmItemModal.textContent = `Adicionar · ${fmtMoeda(data.total)}`;
    }
  }

  let aoFecharItem = null;

  function fecharModalItem(adicionado = false) {
    ocultarModalA11y(modalItem);
    itemEmEdicao = null;
    seletorOpcoes = null;
    itemSimSeq++;
    const retorno = aoFecharItem;
    aoFecharItem = null;
    if (retorno) retorno(adicionado);
  }

  function abrirModalPersonalizarItem(prod, triggerEl, aoFechar = null) {
    if (window.cafeteriaMenuAnalytics && prod) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
        canal: 'totem',
        tipoEvento: 'view_item',
        produtoId: prod.id,
        produtoNome: prod.nome,
        valor: prod.preco
      });
    }

    const adicsPermitidos = obterAdicionaisPermitidos(prod);
    aoFecharItem = aoFechar;

    itemEmEdicao = {
      produto: prod,
      quantidade: 1,
      adicionaisIds: [],
      sabores: [],
      observacoes: ''
    };

    itemModalTitle.textContent = prod.nome;

    let saboresHtml = '';
    if (prod.tipo_montagem === 'meio_a_meio') {
      const opts = obterSabores(prod)
        .map((s) => `<option value="${esc(s.id)}">${esc(s.nome)} (${fmtMoeda(metade(s.preco))})</option>`).join('');
      saboresHtml = `
        <fieldset class="totem-sabores">
          <legend>Escolha os 2 sabores (Meio a Meio):</legend>
          <label for="totem-sabor-1">1º sabor</label>
          <select id="totem-sabor-1" class="totem-select"><option value="">Escolha o 1º sabor</option>${opts}</select>
          <label for="totem-sabor-2">2º sabor</label>
          <select id="totem-sabor-2" class="totem-select"><option value="">Escolha o 2º sabor</option>${opts}</select>
        </fieldset>
      `;
    }

    let adicsHtml = '';
    if (adicsPermitidos.length > 0) {
      adicsHtml = `
        <div style="margin-bottom:18px;" role="group" aria-label="Adicionais">
          <p style="font-weight:800; margin:0 0 10px; font-size:1.08rem;">Deseja acrescentar algum adicional?</p>
          <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:10px;">
            ${adicsPermitidos.map((a) => `
              <button type="button" class="totem-choice-btn totem-adic-toggle" data-adic-id="${esc(a.id)}" role="checkbox" aria-checked="false">
                <span>${esc(a.nome)}</span>
                <strong style="color:var(--totem-accent);">+ ${fmtMoeda(a.preco)}</strong>
              </button>
            `).join('')}
          </div>
        </div>
      `;
    }

    let alergHtml = '';
    const isRevisado = window.AlergenicosUtils ? window.AlergenicosUtils.isProdutoRevisado(prod) : true;
    if (!isRevisado) {
      alergHtml = `
        <div class="alerg-aviso-nao-revisado" role="status" style="margin-bottom:14px;">
          <span aria-hidden="true">⚠️</span>
          <span>Informação de alergênicos não disponível. Pergunte ao atendente.</span>
        </div>
      `;
    } else if (window.AlergenicosUtils) {
      const selos = window.AlergenicosUtils.renderSelosHtml(prod.alergenicos || [], { escapeFn: esc });
      const aviso = window.AlergenicosUtils.renderAvisoContaminacaoHtml(prod.contaminacao_cruzada_aviso, { escapeFn: esc });
      alergHtml = `
        <div id="totem-modal-selos" style="margin-bottom:8px;">${selos}</div>
        <div id="totem-modal-aviso" style="margin-bottom:14px;">${aviso}</div>
      `;
    }

    const oferta = precosPromo.get(prod.id);
    const grupos = gruposDe(prod);
    seletorOpcoes = null;
    itemModalBody.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; background:var(--totem-surface-alt); padding:16px; border-radius:16px; margin-bottom:18px;">
        <div>
          <div style="font-weight:800; font-size:1.25rem;">${oferta ? precoRiscadoHtml(oferta.de, oferta.por) : fmtMoeda(prod.preco)}</div>
          <div style="font-size:0.92rem; color:var(--totem-text-sub);">${esc(prod.descricao || '')}</div>
        </div>
        <div style="display:flex; align-items:center; gap:12px;">
          <button type="button" id="totem-item-qty-minus" class="totem-btn totem-btn--ghost totem-qty-btn" disabled aria-label="Diminuir quantidade de ${esc(prod.nome)}">−</button>
          <span id="totem-item-qty-val" style="font-size:1.6rem; font-weight:900; min-width:36px; text-align:center;" aria-live="polite">1</span>
          <button type="button" id="totem-item-qty-plus" class="totem-btn totem-btn--ghost totem-qty-btn" aria-label="Aumentar quantidade de ${esc(prod.nome)}">+</button>
        </div>
      </div>
      ${alergHtml}
      ${saboresHtml}
      ${grupos.length > 0 ? '<div id="totem-item-opcoes"></div>' : ''}
      ${adicsHtml}
      <div>
        <label for="totem-item-obs" style="font-weight:800; display:block; margin-bottom:8px;">Observação (opcional):</label>
        <input type="text" id="totem-item-obs" maxlength="100" placeholder="Ex: Sem açúcar, bem quente, sem cebola..." style="width:100%; height:64px; border-radius:14px; border:2px solid var(--totem-border); padding:0 16px; font-size:1.05rem;" />
      </div>
    `;

    const qtyLbl = document.getElementById('totem-item-qty-val');
    const btnMenos = document.getElementById('totem-item-qty-minus');
    const btnMais = document.getElementById('totem-item-qty-plus');
    const mudarQtd = (delta) => {
      itemEmEdicao.quantidade = Math.min(QTD_MAXIMA, Math.max(1, itemEmEdicao.quantidade + delta));
      qtyLbl.textContent = String(itemEmEdicao.quantidade);
      btnMenos.disabled = itemEmEdicao.quantidade <= 1;
      btnMais.disabled = itemEmEdicao.quantidade >= QTD_MAXIMA;
      atualizarBotaoItem();
    };
    btnMenos?.addEventListener('click', () => mudarQtd(-1));
    btnMais?.addEventListener('click', () => mudarQtd(1));

    itemModalBody.querySelectorAll('.totem-select').forEach((sel) => {
      sel.addEventListener('change', atualizarBotaoItem);
    });

    itemModalBody.querySelectorAll('.totem-adic-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-adic-id');
        const selected = btn.classList.toggle('is-selected');
        btn.setAttribute('aria-checked', selected ? 'true' : 'false');
        if (itemEmEdicao.adicionaisIds.includes(id)) {
          itemEmEdicao.adicionaisIds = itemEmEdicao.adicionaisIds.filter((x) => x !== id);
        } else {
          itemEmEdicao.adicionaisIds.push(id);
        }
        atualizarBotaoItem();
      });
    });

    montarOpcoesDoItem(grupos);
    atualizarBotaoItem();
    exibirModalA11y(modalItem, triggerEl, () => fecharModalItem());
    if (grupos.length > 0) atualizarGruposDoItem(prod, grupos);
  }

  btnCloseItemModal?.addEventListener('click', () => fecharModalItem());
  btnCancelItemModal?.addEventListener('click', () => fecharModalItem());

  btnConfirmItemModal?.addEventListener('click', () => {
    if (!itemEmEdicao) return;
    const prod = itemEmEdicao.produto;
    if (prod.tipo_montagem === 'meio_a_meio' && itemEmEdicao.sabores.length !== 2) return;
    const escolha = seletorOpcoes?.estado();
    if (escolha?.pendente) return;
    const obsInput = document.getElementById('totem-item-obs');
    itemEmEdicao.observacoes = (obsInput?.value || '').trim();

    adicionarAoCarrinho({
      produto: prod,
      quantidade: itemEmEdicao.quantidade,
      adicionais: itemEmEdicao.adicionaisIds.map((id) => adicionais.find((a) => a.id === id)).filter(Boolean),
      sabores: itemEmEdicao.sabores,
      ...(escolha?.opcoes.length ? { opcoes: escolha.opcoes } : {}),
      observacoes: itemEmEdicao.observacoes,
      precoUnitario: precoUnitarioEdicao()
    });
    fecharModalItem(true);
  });

  // ── 7. CARRINHO, TOTAL E "MEU PEDIDO" (CAF-000168 / RF03, RF06) ──
  function adicionarAoCarrinho(item) {
    if (carrinho.length === 0) {
      carrinhoIniciadoEm = new Date().toISOString();
    }
    carrinho.push(item);

    if (window.cafeteriaMenuAnalytics) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
        canal: 'totem',
        tipoEvento: 'add_to_cart',
        produtoId: item.produto.id,
        produtoNome: item.produto.nome,
        valor: item.precoUnitario * item.quantidade
      });
    }

    carrinhoMudou();
    mostrarToast(`${item.quantidade}x ${item.produto.nome} adicionado`);
    anunciarA11y(`${item.produto.nome} adicionado ao pedido.`);
  }

  function mostrarToast(texto) {
    if (!toastEl) return;
    clearTimeout(toastTimer);
    toastEl.textContent = texto;
    toastEl.classList.remove('hidden');
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), TOAST_MS);
  }

  function opcoesDoPayload(opcoes) {
    return opcoes?.length ? { opcoes: opcoes.map((o) => o.id) } : {};
  }

  function itensPayload() {
    return carrinho.map((item) => ({
      produto_id: item.produto.id,
      quantidade: item.quantidade,
      adicionais: item.adicionais.map((a) => a.id),
      sabores: item.sabores,
      ...opcoesDoPayload(item.opcoes),
      observacoes: item.observacoes
    }));
  }

  // O que define "o mesmo carrinho": itens, cupom e reserva
  function assinaturaCarrinho() {
    return JSON.stringify({
      itens: itensPayload(),
      cupom: totemCupomAplicado?.cupom_codigo || null,
      intervalo: Boolean(reservandoParaIntervaloTotem)
    });
  }

  function calcularTotalCarrinho() {
    return arredondar(carrinho.reduce((acc, item) => acc + (item.precoUnitario * item.quantidade), 0));
  }

  function simulacaoValida() {
    return simulacao && simulacao.assinatura === assinaturaCarrinho() ? simulacao.data : null;
  }

  // Sem a resposta do servidor, mostra o total sem promoções: nunca menor que o cobrado
  function resumoCarrinho() {
    const sim = simulacaoValida();
    if (sim) {
      return {
        bruto: Number(sim.subtotal_bruto),
        descontos: sim.descontos || [],
        descontoCupom: Number(sim.desconto_cupom || 0),
        total: Number(sim.total),
        linhas: sim.itens
      };
    }
    const bruto = calcularTotalCarrinho();
    let descontoCupom = 0;
    if (totemCupomAplicado && window.couponValidator) {
      const check = window.couponValidator.validateCouponLocally(totemCupomAplicado, bruto);
      if (check.valid) descontoCupom = Number(check.desconto_calculado || 0);
    }
    return { bruto, descontos: [], descontoCupom, total: arredondar(Math.max(0, bruto - descontoCupom)), linhas: null };
  }

  function carrinhoMudou() {
    if (carrinho.length === 0) carrinhoIniciadoEm = null;
    renderizarResumos();
    atualizarSimulacao();
  }

  async function atualizarSimulacao() {
    const seq = ++simulacaoSeq;
    if (carrinho.length === 0) {
      simulacao = null;
      simulacaoFalhou = false;
      renderizarResumos();
      return;
    }
    const assinatura = assinaturaCarrinho();
    const data = await simularNoServidor(itensPayload(), {
      cupom_codigo: totemCupomAplicado?.cupom_codigo || null
    });
    if (seq !== simulacaoSeq) return;
    simulacao = data ? { assinatura, data } : null;
    simulacaoFalhou = !data;
    if (data && totemCupomAplicado && data.cupom) {
      if (data.cupom.valido) {
        totemCupomAplicado.desconto_calculado = Number(data.desconto_cupom || 0);
      } else {
        // O mínimo do cupom vale sobre o total já com promoções
        totemCupomAplicado = null;
        mostrarFeedbackCupom(`⚠️ ${data.cupom.mensagem}`, '#B45309');
        atualizarSimulacao();
        return;
      }
    }
    renderizarResumos();
  }

  function renderizarResumos() {
    atualizarBarraCarrinho();
    if (aberto(modalCheckout)) renderizarListaCheckout();
    if (aberto(modalPedido)) renderizarMeuPedido();
  }

  function atualizarBarraCarrinho() {
    const qtdTotal = carrinho.reduce((acc, item) => acc + item.quantidade, 0);
    const valorTotal = resumoCarrinho().total;

    if (cartCountEl) cartCountEl.textContent = String(qtdTotal);
    if (cartTotalEl) cartTotalEl.textContent = fmtMoeda(valorTotal);

    if (btnVerSacola) {
      btnVerSacola.setAttribute('aria-label', `Ver meu pedido, ${qtdTotal} ${qtdTotal === 1 ? 'item' : 'itens'}, total ${fmtMoeda(valorTotal)}`);
    }

    const vazio = carrinho.length === 0;
    if (btnLimpar) btnLimpar.disabled = vazio;
    if (btnAvancar) btnAvancar.disabled = vazio;
  }

  function detalhesItemHtml(item) {
    const linhas = [];
    if (item.sabores?.length) {
      const nomes = item.sabores.map((s) => '½ ' + esc(produtos.find((p) => p.id === s.produto_id)?.nome || ''));
      linhas.push(`<div class="totem-linha__det">${nomes.join(' · ')}</div>`);
    }
    if (item.opcoes?.length) {
      linhas.push(`<div class="totem-linha__det">${item.opcoes.map((o) => esc(o.nome)).join(' · ')}</div>`);
    }
    if (item.adicionais.length > 0) {
      linhas.push(`<div class="totem-linha__det">+ ${item.adicionais.map((a) => esc(a.nome)).join(', ')}</div>`);
    }
    if (item.observacoes) {
      linhas.push(`<div class="totem-linha__obs">Obs: ${esc(item.observacoes)}</div>`);
    }
    return linhas.join('');
  }

  function precoLinha(item, idx, resumo) {
    const linha = resumo.linhas?.[idx];
    return linha ? Number(linha.total) : item.precoUnitario * item.quantidade;
  }

  function descontosHtml(resumo) {
    const promos = resumo.descontos.map((d) => `
      <div class="totem-desconto"><span>Promoção: ${esc(d.nome || 'desconto')}</span><strong>− ${fmtMoeda(d.desconto)}</strong></div>`);
    if (resumo.descontoCupom > 0) {
      promos.push(`<div class="totem-desconto"><span>Cupom</span><strong>− ${fmtMoeda(resumo.descontoCupom)}</strong></div>`);
    }
    if (simulacaoFalhou && carrinho.length > 0) {
      promos.push('<div class="totem-aviso-promo">Promoções são aplicadas ao confirmar</div>');
    }
    return promos.join('');
  }

  function totalHtml(resumo) {
    return resumo.bruto > resumo.total
      ? precoRiscadoHtml(resumo.bruto, resumo.total)
      : fmtMoeda(resumo.total);
  }

  function descartarDesfazer() {
    if (desfazer) clearTimeout(desfazer.timer);
    desfazer = null;
    document.querySelectorAll('.totem-desfazer').forEach((el) => {
      el.classList.add('hidden');
      el.innerHTML = '';
    });
  }

  function renderizarDesfazer() {
    document.querySelectorAll('.totem-desfazer').forEach((el) => {
      if (!desfazer) {
        el.classList.add('hidden');
        el.innerHTML = '';
        return;
      }
      el.classList.remove('hidden');
      if (el.dataset.item === desfazer.item.produto.id && el.firstElementChild) return;
      el.dataset.item = desfazer.item.produto.id;
      el.innerHTML = `
        <span>${esc(desfazer.item.produto.nome)} removido</span>
        <button type="button" class="totem-btn totem-btn--accent totem-btn-desfazer">Desfazer</button>`;
      el.querySelector('button').addEventListener('click', () => {
        if (!desfazer) return;
        const { item, idx } = desfazer;
        descartarDesfazer();
        if (carrinho.length === 0) carrinhoIniciadoEm = new Date().toISOString();
        carrinho.splice(Math.min(idx, carrinho.length), 0, item);
        carrinhoMudou();
        anunciarA11y(`${item.produto.nome} voltou ao pedido.`);
      });
    });
  }

  function removerItem(idx) {
    const item = carrinho[idx];
    if (!item || enviando) return;
    descartarDesfazer();
    carrinho.splice(idx, 1);
    desfazer = { item, idx, timer: setTimeout(descartarDesfazer, DESFAZER_MS) };
    anunciarA11y(`${item.produto.nome} removido do pedido.`);
    // Sem itens, o "Desfazer" continua à mão em "Meu pedido"
    if (carrinho.length === 0 && aberto(modalCheckout)) {
      fecharModalCheckout();
      abrirMeuPedido(btnVerSacola);
    }
    carrinhoMudou();
    renderizarDesfazer();
  }

  function alterarQuantidade(idx, delta) {
    const item = carrinho[idx];
    if (!item) return;
    item.quantidade = Math.min(QTD_MAXIMA, Math.max(1, item.quantidade + delta));
    carrinhoMudou();
    anunciarA11y(`${item.produto.nome}: quantidade ${item.quantidade}.`);
  }

  function renderizarMeuPedido() {
    const lista = document.getElementById('totem-pedido-items');
    if (!lista) return;
    const resumo = resumoCarrinho();
    const focado = document.activeElement?.closest?.('#totem-pedido-items [data-acao]');
    const foco = focado ? [focado.dataset.acao, focado.dataset.idx] : null;

    lista.innerHTML = carrinho.length === 0
      ? '<p class="totem-vazio">Seu pedido está vazio.</p>'
      : carrinho.map((item, idx) => `
        <div class="totem-linha">
          <div class="totem-linha__info">
            <div class="totem-linha__nome">${esc(item.produto.nome)}</div>
            ${detalhesItemHtml(item)}
          </div>
          <div class="totem-linha__acoes">
            <button type="button" class="totem-btn totem-btn--ghost totem-qty-btn" data-acao="menos" data-idx="${idx}" ${item.quantidade <= 1 ? 'disabled' : ''} aria-label="Diminuir quantidade de ${esc(item.produto.nome)}">−</button>
            <span class="totem-linha__qtd">${item.quantidade}</span>
            <button type="button" class="totem-btn totem-btn--ghost totem-qty-btn" data-acao="mais" data-idx="${idx}" ${item.quantidade >= QTD_MAXIMA ? 'disabled' : ''} aria-label="Aumentar quantidade de ${esc(item.produto.nome)}">+</button>
            <strong class="totem-linha__preco">${fmtMoeda(precoLinha(item, idx, resumo))}</strong>
            <button type="button" class="totem-btn-remover" data-acao="remover" data-idx="${idx}" aria-label="Remover ${esc(item.produto.nome)} do pedido">Remover</button>
          </div>
        </div>
      `).join('');

    lista.querySelectorAll('[data-acao]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        if (btn.dataset.acao === 'remover') removerItem(idx);
        else alterarQuantidade(idx, btn.dataset.acao === 'mais' ? 1 : -1);
      });
    });
    if (foco) lista.querySelector(`[data-acao="${foco[0]}"][data-idx="${foco[1]}"]:not([disabled])`)?.focus();

    document.getElementById('totem-pedido-descontos').innerHTML = descontosHtml(resumo);
    document.getElementById('totem-pedido-total').innerHTML = totalHtml(resumo);
    const btnFinalizar = document.getElementById('btn-totem-pedido-finalizar');
    if (btnFinalizar) btnFinalizar.disabled = carrinho.length === 0;
  }

  function abrirMeuPedido(triggerEl) {
    exibirModalA11y(modalPedido, triggerEl, () => fecharMeuPedido());
    renderizarMeuPedido();
    renderizarDesfazer();
  }

  function fecharMeuPedido() {
    ocultarModalA11y(modalPedido);
  }

  btnVerSacola?.addEventListener('click', () => {
    if (carrinho.length > 0) abrirMeuPedido(btnVerSacola);
  });
  document.getElementById('btn-close-pedido-modal')?.addEventListener('click', fecharMeuPedido);
  document.getElementById('btn-totem-pedido-voltar')?.addEventListener('click', fecharMeuPedido);
  document.getElementById('btn-totem-pedido-finalizar')?.addEventListener('click', () => {
    fecharMeuPedido();
    avancarFluxoPedido();
  });

  // Limpeza única dos dados do atendimento (CA17)
  function limparCarrinhoSilencioso() {
    carrinho = [];
    carrinhoIniciadoEm = null;
    jaMostrouSugestoesNoCiclo = false;
    itemEmEdicao = null;
    aoFecharItem = null;
    ultimoPedidoGerado = null;
    chaveEnvio = null;
    simulacao = null;
    simulacaoFalhou = false;
    simulacaoSeq++;
    itemSimSeq++;
    descartarDesfazer();
    clearTimeout(toastTimer);
    toastEl?.classList.add('hidden');
    resetarReservaIntervalo();

    if (inputNome) inputNome.value = '';
    mostrarErroNome(false);
    totemCupomAplicado = null;
    if (totemInputCupom) totemInputCupom.value = '';
    if (totemCupomFeedback) {
      totemCupomFeedback.textContent = '';
      totemCupomFeedback.style.display = 'none';
    }
    escolherConsumo(false);
    escolherPagamento('pix');

    limparBusca();
    categoriaAtivaId = categorias[0]?.id || null;
    renderizarCategorias();
    renderizarProdutos();
    const area = document.querySelector('.totem-products-area');
    if (area) area.scrollTop = 0;

    atualizarBarraCarrinho();
  }

  function resetarReservaIntervalo() {
    const estavaReservando = reservandoParaIntervaloTotem;
    reservandoParaIntervaloTotem = false;
    const btnReservar = document.getElementById('btn-totem-reservar-intervalo');
    if (btnReservar) {
      btnReservar.innerHTML = '⚡ Reservar p/ o Intervalo';
      btnReservar.style.background = '#fff';
      btnReservar.style.color = '#6b21a8';
    }
    if (estavaReservando) atualizarPromocoesCardapio();
  }

  // "Recomeçar" pede confirmação (CA18). Mantém "Texto maior": é o mesmo cliente.
  function fecharRecomecar() {
    ocultarModalA11y(modalRecomecar);
  }
  btnLimpar?.addEventListener('click', () => {
    if (carrinho.length === 0) return;
    exibirModalA11y(modalRecomecar, btnLimpar, fecharRecomecar);
  });
  document.getElementById('btn-totem-recomecar-voltar')?.addEventListener('click', fecharRecomecar);
  document.getElementById('btn-totem-recomecar-confirmar')?.addEventListener('click', () => {
    fecharTodosModais();
    limparCarrinhoSilencioso();
    anunciarA11y('Pedido apagado.');
  });

  // ── 8. SUGESTÕES DE COMPLEMENTO (ATÉ 3 POR PEDIDO) ──
  function obterSugestoesParaCarrinho() {
    if (window.SugestoesUtils && typeof window.SugestoesUtils.obterSugestoesCarrinho === 'function') {
      const res = window.SugestoesUtils.obterSugestoesCarrinho({
        carrinho,
        regras: sugestoesConfig,
        produtos,
        canal: 'totem',
        limite: 3,
        filtrosAlergias: (window.AlergenicosUtils && typeof window.AlergenicosUtils.getFiltroAlergiasSalvo === 'function')
          ? window.AlergenicosUtils.getFiltroAlergiasSalvo()
          : []
      });
      return { itens: res.itens, frase: res.frase, regraId: res.regraId };
    }

    const idsNoCarrinho = new Set(carrinho.map((i) => i.produto.id));
    const catsNoCarrinho = new Set(carrinho.map((i) => i.produto.categoria_id));

    const sugeridos = [];
    let fraseCustom = 'Separamos algumas sugestões deliciosas que combinam com sua escolha:';

    // 1. Sugestões configuradas no Admin (sugestoes_regras)
    for (const regra of sugestoesConfig) {
      if (sugeridos.length >= 3) break;
      if (regra.canal && regra.canal !== 'todos' && regra.canal !== 'totem') continue;
      const bateCategoria = !regra.gatilho_categoria_id || catsNoCarrinho.has(regra.gatilho_categoria_id);
      const bateProduto = !regra.gatilho_produto_id || idsNoCarrinho.has(regra.gatilho_produto_id);
      if (bateCategoria && bateProduto && !idsNoCarrinho.has(regra.produto_sugerido_id)) {
        const prod = produtos.find((p) => p.id === regra.produto_sugerido_id);
        if (prod && !sugeridos.some((s) => s.id === prod.id)) {
          sugeridos.push(prod);
          if (regra.frase_destaque) fraseCustom = regra.frase_destaque;
        }
      }
    }

    // 2. Fallback inteligente: sugere itens populares ou de outras categorias (ex: salgados/doces quando tem café)
    if (sugeridos.length < 3) {
      const candidatos = produtos.filter((p) => !idsNoCarrinho.has(p.id) && !sugeridos.some((s) => s.id === p.id));
      const outraCat = candidatos.filter((p) => !catsNoCarrinho.has(p.categoria_id));
      const pool = outraCat.length > 0 ? outraCat : candidatos;
      for (const p of pool) {
        if (sugeridos.length >= 3) break;
        sugeridos.push(p);
      }
    }

    return { itens: sugeridos.slice(0, 3), frase: fraseCustom };
  }

  function avancarFluxoPedido(e) {
    if (carrinho.length === 0) return;
    const trigger = e?.currentTarget || btnAvancar || btnVerSacola;

    if (!jaMostrouSugestoesNoCiclo) {
      const { itens, frase } = obterSugestoesParaCarrinho();
      if (itens.length > 0) {
        jaMostrouSugestoesNoCiclo = true;
        abrirModalSugestoes(itens, frase, trigger);
        return;
      }
    }
    abrirModalCheckout(trigger);
  }

  btnAvancar?.addEventListener('click', avancarFluxoPedido);

  function abrirModalSugestoes(itensSugeridos, frase, triggerEl = null) {
    window.SugestoesUtils?.registrarEventoExibicao?.('totem', itensSugeridos);
    if (sugestoesFrase) sugestoesFrase.textContent = frase;
    sugestoesList.innerHTML = itensSugeridos.map((p) => {
      const img = p.imagem_data || p.imagem || 'assets/images/logo-cafeteria-do-teatro.webp';
      const vigente = obterProdutoVigente(p.id) || p;
      const oferta = precosPromo.get(p.id);
      const preco = oferta ? oferta.por : vigente.preco;
      return `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:14px; background:var(--totem-surface-alt); border:2px solid var(--totem-border); border-radius:18px; padding:12px 16px;">
          <div style="display:flex; align-items:center; gap:14px;">
            <img src="${esc(img)}" alt="${esc(p.nome)}" style="width:72px; height:72px; border-radius:14px; object-fit:cover;" />
            <div>
              <div style="font-weight:800; font-size:1.15rem;">${esc(p.nome)}</div>
              <div style="font-weight:800; color:var(--totem-primary); font-size:1.1rem;">+ ${oferta ? precoRiscadoHtml(oferta.de, oferta.por) : fmtMoeda(preco)}</div>
            </div>
          </div>
          <button type="button" class="totem-btn totem-btn--accent btn-add-sugestao-rapida" data-prod-id="${esc(p.id)}" aria-label="Adicionar sugestão ${esc(p.nome)} por mais ${fmtMoeda(preco)}">
            + Adicionar
          </button>
        </div>
      `;
    }).join('');

    applyTotemLogoFallback(sugestoesList, 'img');

    sugestoesList.querySelectorAll('.btn-add-sugestao-rapida').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prodId = btn.getAttribute('data-prod-id');
        const prod = obterProdutoVigente(prodId);
        if (!prod) return;
        const marcar = () => {
          window.SugestoesUtils?.registrarEventoAceite?.('totem', prod.id, itensSugeridos.find((i) => i.id === prod.id)?._regraId);
          btn.textContent = '✓ Adicionado';
          btn.setAttribute('aria-label', `${prod.nome} adicionado`);
          btn.disabled = true;
        };

        // Com sabores ou adicionais, nada entra antes da confirmação (CA25)
        if (temEscolhas(prod)) {
          fecharModalSugestoes();
          abrirModalPersonalizarItem(prod, null, (adicionado) => {
            exibirModalA11y(modalSugestoes, triggerEl, () => fecharModalSugestoes());
            if (adicionado) marcar();
          });
          return;
        }

        adicionarAoCarrinho({
          produto: prod,
          quantidade: 1,
          adicionais: [],
          sabores: [],
          observacoes: '',
          precoUnitario: Number(prod.preco || 0)
        });
        marcar();
      });
    });

    exibirModalA11y(modalSugestoes, triggerEl, () => fecharModalSugestoes());
  }

  function fecharModalSugestoes() {
    ocultarModalA11y(modalSugestoes);
  }

  btnCloseSugestoes?.addEventListener('click', fecharModalSugestoes);
  btnPularSugestoes?.addEventListener('click', () => {
    fecharModalSugestoes();
    abrirModalCheckout();
  });

  // ── 9. CHECKOUT E ENVIO DO PEDIDO ──
  function abrirModalCheckout(triggerEl = null) {
    if (window.cafeteriaMenuAnalytics && carrinho.length > 0) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
        canal: 'totem',
        tipoEvento: 'begin_checkout'
      });
    }

    // Sem foco automático no nome (CA12) e sem convite a dado que não tem campo (CA14)
    mostrarErroNome(false);
    exibirModalA11y(modalCheckout, triggerEl, () => fecharModalCheckout());
    renderizarListaCheckout();
    renderizarDesfazer();
    atualizarSimulacao();
  }

  function fecharModalCheckout() {
    if (enviando) return;
    ocultarModalA11y(modalCheckout);
  }

  function renderizarListaCheckout() {
    if (!checkoutItemsList) return;
    if (carrinho.length === 0) {
      fecharModalCheckout();
      return;
    }
    const resumo = resumoCarrinho();

    checkoutItemsList.innerHTML = carrinho.map((item, idx) => `
      <div class="totem-linha">
        <div class="totem-linha__info">
          <div class="totem-linha__nome">${item.quantidade}x ${esc(item.produto.nome)}</div>
          ${detalhesItemHtml(item)}
        </div>
        <div class="totem-linha__acoes">
          <strong class="totem-linha__preco">${fmtMoeda(precoLinha(item, idx, resumo))}</strong>
          <button type="button" class="btn-rm-checkout-item" data-idx="${idx}" aria-label="Remover ${esc(item.produto.nome)} do pedido">✕</button>
        </div>
      </div>
    `).join('');

    checkoutItemsList.querySelectorAll('.btn-rm-checkout-item').forEach((btn) => {
      btn.addEventListener('click', () => removerItem(Number(btn.getAttribute('data-idx'))));
    });

    const descontosEl = document.getElementById('totem-checkout-descontos');
    if (descontosEl) descontosEl.innerHTML = descontosHtml(resumo);
    if (checkoutTotalLbl) checkoutTotalLbl.innerHTML = totalHtml(resumo);
  }

  function mostrarFeedbackCupom(texto, cor) {
    if (!totemCupomFeedback) return;
    totemCupomFeedback.textContent = texto;
    totemCupomFeedback.style.color = cor;
    totemCupomFeedback.style.display = 'block';
  }

  btnTotemAplicarCupom?.addEventListener('click', async () => {
    const code = (totemInputCupom?.value || '').trim();
    if (!code) {
      mostrarFeedbackCupom('Informe o código do cupom.', '#DC2626');
      anunciarA11y('Informe o código do cupom.', true);
      return;
    }

    const sim = simulacaoValida();
    const subtotal = sim ? Number(sim.subtotal) : calcularTotalCarrinho();
    const validator = window.couponValidator;
    const sb = window.cafeteriaSupabase;

    let res = null;
    if (validator && sb) {
      res = await validator.validateCouponWithSupabase(sb, code, subtotal);
    } else {
      res = { valid: false, message: 'Validador de cupons não disponível.' };
    }

    if (res && res.valid) {
      totemCupomAplicado = res;
      mostrarFeedbackCupom(`🎉 ${res.message} (- ${fmtMoeda(res.desconto_calculado)})`, '#15803D');
      anunciarA11y(`Cupom aplicado com sucesso: ${res.message}`);
    } else {
      totemCupomAplicado = null;
      const msgErro = res ? res.message : 'Cupom inválido.';
      mostrarFeedbackCupom(`❌ ${msgErro}`, '#DC2626');
      anunciarA11y(`Erro ao aplicar cupom: ${msgErro}`, true);
    }
    carrinhoMudou();
  });

  function removerCupom() {
    totemCupomAplicado = null;
    if (totemInputCupom) totemInputCupom.value = '';
    if (totemCupomFeedback) totemCupomFeedback.style.display = 'none';
    carrinhoMudou();
  }

  function escolherConsumo(viagem) {
    paraViagem = viagem;
    [[btnComerAqui, !viagem], [btnParaViagem, viagem]].forEach(([btn, marcado]) => {
      btn?.classList.toggle('is-selected', marcado);
      btn?.setAttribute('aria-checked', marcado ? 'true' : 'false');
    });
  }

  function escolherPagamento(forma) {
    formaPagamentoEscolhida = forma;
    document.querySelectorAll('#totem-pagamento-choices .totem-choice-btn').forEach((b) => {
      const marcado = b.getAttribute('data-forma') === forma;
      b.classList.toggle('is-selected', marcado);
      b.setAttribute('aria-checked', marcado ? 'true' : 'false');
    });
  }

  btnComerAqui?.addEventListener('click', () => escolherConsumo(false));
  btnParaViagem?.addEventListener('click', () => escolherConsumo(true));

  document.querySelectorAll('#totem-pagamento-choices .totem-choice-btn').forEach((btn) => {
    btn.addEventListener('click', () => escolherPagamento(btn.getAttribute('data-forma') || 'pix'));
  });

  btnCloseCheckout?.addEventListener('click', fecharModalCheckout);
  btnBackCheckout?.addEventListener('click', fecharModalCheckout);

  function nomeValido() {
    return (inputNome?.value || '').trim().length >= 2;
  }

  function mostrarErroNome(mostrar) {
    inputNomeErro?.classList.toggle('hidden', !mostrar);
    if (!inputNome) return;
    inputNome.style.borderColor = mostrar ? '#DC2626' : '';
    if (mostrar) inputNome.setAttribute('aria-invalid', 'true');
    else inputNome.removeAttribute('aria-invalid');
  }

  function exigirNome() {
    mostrarErroNome(true);
    inputNome?.scrollIntoView?.({ block: 'center' });
    inputNome?.focus();
    anunciarA11y('Digite seu primeiro nome', true);
  }

  inputNome?.addEventListener('input', () => {
    if (nomeValido()) mostrarErroNome(false);
  });

  function novaChave() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    if (!window.crypto?.getRandomValues) return null;
    return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
      (Number(c) ^ (window.crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));
  }

  function comPrazo(promessa, ms) {
    let timer = null;
    const prazo = new Promise((_, rejeitar) => {
      timer = setTimeout(() => rejeitar(new Error('Tempo de envio esgotado.')), ms);
    });
    return Promise.race([promessa, prazo]).finally(() => clearTimeout(timer));
  }

  function travarCheckout(travar) {
    [btnEnviarPedido, btnCloseCheckout, btnBackCheckout].forEach((btn) => {
      if (btn) btn.disabled = travar;
    });
  }

  btnEnviarPedido?.addEventListener('click', async () => {
    if (enviando || carrinho.length === 0) return;
    if (!nomeValido()) {
      exigirNome();
      return;
    }
    mostrarErroNome(false);
    const nome = inputNome.value.trim();

    if (!navigator.onLine) {
      atualizarStatusRede();
      return;
    }

    if (window.FaixasHorario && typeof window.FaixasHorario.validarCarrinhoNaVirada === 'function') {
      const agora = new Date();
      const inicioCart = carrinhoIniciadoEm ? new Date(carrinhoIniciadoEm) : null;
      const dentroTolerancia = inicioCart && (agora - inicioCart) <= (2 * 60 * 1000) && inicioCart <= agora;
      const validacao = window.FaixasHorario.validarCarrinhoNaVirada(carrinho, categorias, produtos, {
        faixas: faixasHorario,
        precosFaixa,
        momento: dentroTolerancia ? inicioCart : agora,
        espetaculoConfig: espetaculoTotemConfig,
        isIntervalo: Boolean(reservandoParaIntervaloTotem),
        canal: 'totem'
      });
      if (!validacao.valido) {
        const idsRemover = new Set(validacao.itensIndisponiveis.map((i) => String(i.produto_id)));
        const nomes = validacao.itensIndisponiveis.map((i) => i.nome).join(', ');
        carrinho = carrinho.filter((it) => !idsRemover.has(String(it.produto?.id || it.produto_id)));
        renderizarCategorias();
        renderizarProdutos();
        carrinhoMudou();
        exibirModalErroTotem(`Saiu do cardápio deste horário e foi retirado do pedido: ${nomes}.`, {
          titulo: 'Seu pedido mudou',
          voltarRotulo: 'Voltar ao pedido'
        });
        return;
      }
    }

    enviando = true;
    travarCheckout(true);
    const originalTxt = btnEnviarPedido.innerHTML;
    btnEnviarPedido.innerHTML = '⏳ Enviando seu pedido…';
    let pedido = null;
    let falha = null;

    try {
      let retiradaEmIso = null;
      const theaterHelper = window.TheaterMode || window.theaterMode;
      if (reservandoParaIntervaloTotem && espetaculoTotemConfig && theaterHelper?.calculateIntervalRetiradaEm) {
        retiradaEmIso = theaterHelper.calculateIntervalRetiradaEm(espetaculoTotemConfig);
      }

      const payload = {
        cliente_nome: nome,
        para_viagem: paraViagem,
        forma_pagamento: formaPagamentoEscolhida,
        cupom_codigo: totemCupomAplicado?.cupom_codigo || null,
        campanha_id: totemCupomAplicado?.campanha_id || null,
        desconto_cupom: totemCupomAplicado?.desconto_calculado || 0,
        is_intervalo: Boolean(reservandoParaIntervaloTotem),
        carrinho_iniciado_em: carrinhoIniciadoEm,
        retirada_em: retiradaEmIso,
        espetaculo_nome: (reservandoParaIntervaloTotem && espetaculoTotemConfig) ? (espetaculoTotemConfig.nome || espetaculoTotemConfig.espetaculo_nome) : null,
        horario_retirada: (reservandoParaIntervaloTotem && espetaculoTotemConfig) ? (espetaculoTotemConfig.horario_intervalo || espetaculoTotemConfig.espetaculo_horario_intervalo) : null,
        itens: itensPayload()
      };

      // Mesmo carrinho = mesma chave: o servidor devolve o pedido já gravado (CA08)
      const assinatura = assinaturaCarrinho();
      if (!chaveEnvio || chaveEnvio.assinatura !== assinatura) {
        chaveEnvio = { assinatura, chave: novaChave(), nome, paraViagem, forma: formaPagamentoEscolhida };
      }
      const totalPrevisto = resumoCarrinho().total;

      const { data, error } = await comPrazo(window.cafeteriaSupabase.rpc('criar_pedido_totem', {
        p_token: totemToken,
        p_payload: payload,
        p_idempotency_key: chaveEnvio.chave
      }), ENVIO_TIMEOUT_MS);

      if (error) throw error;

      const novoPedidoId = data?.pedido_id || data?.id;
      if (totemCupomAplicado && totemCupomAplicado.campanha_id && window.couponValidator && novoPedidoId) {
        // Sem aguardar: a senha não pode esperar por isto
        Promise.resolve(window.couponValidator.registerCouponUsage(window.cafeteriaSupabase, totemCupomAplicado.campanha_id, novoPedidoId))
          .catch((couponErr) => console.warn('[Totem] Falha ao registrar uso de cupom:', couponErr));
      }

      // Reenvio de pedido já gravado mostra os dados da primeira tentativa
      const origem = data.idempotente ? chaveEnvio : { nome, paraViagem, forma: formaPagamentoEscolhida };
      pedido = {
        pedido_id: data.pedido_id,
        status: data.status,
        numero_pedido: data.numero_pedido || data.pedido_id,
        total: Number(data.total ?? totalPrevisto),
        cliente_nome: origem.nome,
        para_viagem: origem.paraViagem,
        forma_pagamento: origem.forma,
        itens: [...carrinho]
      };
    } catch (err) {
      falha = err;
    } finally {
      enviando = false;
      travarCheckout(false);
      btnEnviarPedido.innerHTML = originalTxt;
    }

    if (falha) {
      tratarErroEnvio(falha);
      return;
    }

    fecharTodosModais();

    if (window.cafeteriaMenuAnalytics) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
        canal: 'totem',
        tipoEvento: 'purchase',
        valor: pedido.total
      });
    }

    limparCarrinhoSilencioso();
    ultimoPedidoGerado = pedido;
    exibirTelaSenhaFinal(pedido);
  });

  // ── ERROS EM LINGUAGEM DO CLIENTE (CAF-000168 / RF09) ──
  function identificarItensAfetados(msg) {
    const nomes = (lista) => [...new Set(lista.map((i) => i.produto.nome))].join(', ');
    let m = msg.match(/Produto indisponível no momento: (.+)$/);
    if (m) {
      const itens = carrinho.filter((i) => i.produto.id === m[1].trim());
      return { itens, texto: itens.length ? `"${nomes(itens)}" acabou.` : 'Um item do seu pedido acabou.' };
    }
    m = msg.match(/Sabor esgotado: (.+)$/);
    if (m) {
      const id = m[1].trim();
      const itens = carrinho.filter((i) => i.sabores?.some((s) => s.produto_id === id));
      const sabor = produtos.find((p) => p.id === id)?.nome;
      return { itens, texto: sabor ? `O sabor "${sabor}" acabou.` : 'Um dos sabores escolhidos acabou.' };
    }
    // CAF-000143: opção esgotada, removida ou grupo que mudou depois de o item entrar
    if (/^(Grupo "|A opção "|Uma opção )/.test(msg)) {
      const itens = carrinho.filter((i) => msg.includes(`"${i.produto.nome}"`)
        || i.opcoes?.some((o) => msg.includes(`"${o.nome}" do grupo "${o.grupo_nome}"`)));
      return { itens, texto: msg };
    }
    m = msg.match(/^Adicional .+ não permitido para (.+)$/);
    if (m) {
      const itens = carrinho.filter((i) => i.produto.nome === m[1].trim());
      return { itens, texto: `Um adicional de "${m[1].trim()}" não está mais disponível.` };
    }
    if (/Item disponível das|cardápio expresso|indisponível neste horário|precisa de 2 sabores/.test(msg)) {
      const itens = carrinho.filter((i) => msg.includes(i.produto.nome));
      return { itens, texto: msg };
    }
    return null;
  }

  function tratarErroEnvio(err) {
    const msg = String(err?.message || err);

    if (msg.includes('TOTEM_REVOGADO')) {
      localStorage.removeItem(STORAGE_TOKEN_KEY);
      totemToken = '';
      fecharTodosModais();
      exibirTelaPareamento(true);
      return;
    }
    if (/informe seu primeiro nome/i.test(msg)) {
      exigirNome();
      return;
    }
    if (/^Cupom inválido ou expirado/i.test(msg)) {
      const detalhe = msg.split(': ').slice(1).join(': ');
      exibirModalErroTotem(`Não foi possível usar o cupom. ${detalhe}`.trim(), {
        titulo: 'Cupom não aceito',
        acaoRotulo: 'Remover cupom',
        acao: removerCupom,
        voltarRotulo: 'Voltar ao pedido'
      });
      return;
    }
    if (/fora do horário de funcionamento/i.test(msg)) {
      exibirModalErroTotem(msg, { voltarRotulo: 'Voltar ao pedido' });
      return;
    }

    const afetado = identificarItensAfetados(msg);
    if (afetado) {
      carregarDadosCardapio();
      const podeRemover = afetado.itens.length > 0;
      exibirModalErroTotem(afetado.texto, {
        titulo: 'Seu pedido precisa de um ajuste',
        acaoRotulo: podeRemover ? 'Remover do pedido' : null,
        acao: () => {
          carrinho = carrinho.filter((i) => !afetado.itens.includes(i));
          carrinhoMudou();
          if (carrinho.length === 0) fecharModalCheckout();
        },
        voltarRotulo: 'Voltar ao pedido'
      });
      return;
    }

    // O texto técnico vai só para o registro de erros
    console.warn('[Totem] Falha ao enviar pedido:', msg);
    window.ErrorReporter?.reportError?.(err, { origem: 'totem.enviar_pedido' });
    exibirModalErroTotem('Não foi possível enviar. Tente de novo ou peça no caixa', {
      voltarRotulo: 'Voltar ao pedido'
    });
  }

  function exibirModalErroTotem(mensagem, opcoes = {}) {
    let modal = document.getElementById('totem-modal-erro');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'totem-modal-erro';
      modal.className = 'totem-modal-backdrop totem-modal-erro hidden';
      modal.setAttribute('role', 'alertdialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'totem-modal-erro-titulo');
      modal.setAttribute('aria-describedby', 'totem-modal-erro-msg');
      modal.innerHTML = `
        <div class="totem-modal totem-modal--aviso">
          <div class="totem-aviso__icone" aria-hidden="true">⚠️</div>
          <h3 id="totem-modal-erro-titulo"></h3>
          <p id="totem-modal-erro-msg"></p>
          <div class="totem-aviso__acoes">
            <button type="button" id="totem-modal-erro-acao" class="totem-btn totem-btn--primary hidden"></button>
            <button type="button" id="totem-modal-erro-ok" class="totem-btn totem-btn--ghost"></button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }
    const btnOk = modal.querySelector('#totem-modal-erro-ok');
    const btnAcao = modal.querySelector('#totem-modal-erro-acao');
    btnOk.style.minHeight = '56px';
    btnOk.textContent = opcoes.voltarRotulo || 'Tentar Novamente';
    modal.querySelector('#totem-modal-erro-titulo').textContent = opcoes.titulo || 'Ops! Algo deu errado';
    modal.querySelector('#totem-modal-erro-msg').textContent = mensagem;

    const fechar = () => ocultarModalA11y(modal);
    btnOk.onclick = fechar;
    btnAcao.classList.toggle('hidden', !opcoes.acaoRotulo);
    btnAcao.textContent = opcoes.acaoRotulo || '';
    btnAcao.onclick = () => {
      fechar();
      opcoes.acao?.();
    };
    exibirModalA11y(modal, null, fechar);
    anunciarA11y(`Erro: ${mensagem}`, true);
  }
  window.totemExibirModalErro = exibirModalErroTotem;

  // ── 10. TELA FINAL DE SENHA (CAF-000168 / RF01, RF02) ──
  let totemPixMonitor = null;
  let ultimoTotemPixPayload = null;

  const pix = {
    status: document.getElementById('totem-pix-status-texto'),
    timer: document.getElementById('totem-pix-timer'),
    timerWrap: document.getElementById('totem-pix-timer-wrap'),
    badge: document.getElementById('totem-pix-status-badge'),
    fallback: document.getElementById('totem-pix-fallback-aviso'),
    expirado: document.getElementById('totem-pix-expirado-box'),
    pago: document.getElementById('totem-pix-pago-box'),
    copiar: document.getElementById('btn-totem-copiar-pix')
  };

  function pararMonitorPix() {
    pixGeracao++;
    if (totemPixMonitor) {
      totemPixMonitor.stop();
      totemPixMonitor = null;
    }
  }

  function textosSenha(modo, pedido) {
    const textos = {
      caixa: {
        instrucao: 'Guarde sua senha abaixo e <strong>dirija-se ao caixa</strong> para realizar o pagamento:',
        total: `Total a pagar no caixa: ${fmtMoeda(pedido.total)}`,
        tv: '📺 Após pagar no caixa, acompanhe sua senha na <strong>TV de Retirada</strong>!'
      },
      pix: {
        instrucao: '<strong>Pague agora com o PIX</strong> pelo QR Code abaixo. Se preferir, informe a senha no caixa.',
        total: `Total do PIX: ${fmtMoeda(pedido.total)}`,
        tv: '📺 Depois de pagar, acompanhe sua senha na <strong>TV de Retirada</strong>!'
      },
      pago: {
        instrucao: '<strong>Pagamento confirmado!</strong> Guarde sua senha.',
        total: `Pagamento Pix Confirmado: ${fmtMoeda(pedido.total)}`,
        tv: '📺 Acompanhe sua senha na <strong>TV de Retirada</strong>!'
      }
    }[modo];
    if (successInstrucao) successInstrucao.innerHTML = textos.instrucao;
    if (successTotalLbl) successTotalLbl.textContent = textos.total;
    if (successTv) successTv.innerHTML = textos.tv;
  }

  function atualizarContagemSenha() {
    const restam = Math.max(0, Math.ceil((senhaFim - Date.now()) / 1000));
    if (successCountdownLbl) successCountdownLbl.textContent = String(restam);
    if (btnMaisTempo) {
      btnMaisTempo.disabled = Boolean(pixExpiraEm) && senhaFim >= pixExpiraEm;
    }
    if (restam <= 0) encerrarTelaSenha(true);
  }

  function iniciarContagemSenha(segundos, { pendente = false } = {}) {
    pixPendente = pendente;
    senhaFim = Date.now() + segundos * 1000;
    if (successAcaoLbl) successAcaoLbl.textContent = pendente || pixExpiraEm ? 'Concluir' : 'Novo Pedido';
    btnMaisTempo?.classList.toggle('hidden', !pendente);
    clearInterval(successCountdownInterval);
    successCountdownInterval = setInterval(atualizarContagemSenha, 1000);
    atualizarContagemSenha();
  }

  // A contagem nunca passa da validade da cobrança
  function estenderSenha(novoFim) {
    senhaFim = pixExpiraEm ? Math.min(novoFim, Math.max(pixExpiraEm, senhaFim)) : novoFim;
    atualizarContagemSenha();
  }

  btnMaisTempo?.addEventListener('click', () => {
    estenderSenha(senhaFim + SENHA_MAIS_TEMPO_SEG * 1000);
    anunciarA11y('Mais 60 segundos.');
  });

  // Toque na tela reinicia os 90 s enquanto o Pix está pendente
  successScreen?.addEventListener('pointerdown', (e) => {
    if (!pixPendente || e.target.closest?.('#btn-totem-mais-tempo, #btn-totem-novo-pedido')) return;
    estenderSenha(Math.max(senhaFim, Date.now() + SENHA_PIX_SEG * 1000));
  });

  async function iniciarFluxoPixTotem(pedido) {
    pararMonitorPix();
    const geracao = pixGeracao;
    ultimoTotemPixPayload = null;
    pixExpiraEm = null;

    textosSenha('pix', pedido);
    if (pix.status) pix.status.textContent = 'Gerando QR Code…';
    pix.badge?.setAttribute('data-estado', 'gerando');
    pix.timerWrap?.classList.add('hidden');
    if (pix.timer) pix.timer.textContent = '--:--';
    [pix.fallback, pix.expirado, pix.pago, pix.copiar].forEach((el) => el?.classList.add('hidden'));
    successPixQr.innerHTML = '';
    successPixQr.classList.remove('hidden');
    successPixBox.classList.remove('hidden');
    iniciarContagemSenha(SENHA_PIX_SEG, { pendente: true });

    const semPix = () => {
      successPixBox.classList.add('hidden');
      textosSenha('caixa', pedido);
      iniciarContagemSenha(SENHA_CAIXA_SEG);
    };

    try {
      const cobranca = await window.cafeteriaPix.criarCobrancaDinamica({
        pedidoId: pedido.pedido_id,
        valor: pedido.total,
        canal: 'totem',
        descricao: `Totem #${pedido.numero_pedido}`,
        timeoutMs: 4500
      });
      // O cliente já saiu desta tela
      if (geracao !== pixGeracao) return;
      if (!cobranca.ok) {
        semPix();
        return;
      }

      ultimoTotemPixPayload = cobranca.payload;
      successPixQr.innerHTML = window.cafeteriaPix.gerarQrSvg(cobranca.payload, 3, 1);
      pix.copiar?.classList.remove('hidden');
      if (pix.status) pix.status.textContent = 'Escaneie o QR Code PIX abaixo';
      pix.badge?.setAttribute('data-estado', 'pendente');
      if (cobranca.fallback) pix.fallback?.classList.remove('hidden');

      if (cobranca.modo === 'dinamico') {
        const validade = new Date(cobranca.expiraEm || '').getTime();
        pixExpiraEm = Number.isFinite(validade) ? validade : null;
        pix.timerWrap?.classList.remove('hidden');
        totemPixMonitor = window.cafeteriaPix.monitorarCobrancaPix({
          txid: cobranca.txid,
          pedidoId: pedido.pedido_id,
          expiraEm: cobranca.expiraEm,
          onTick: ({ restanteSegundos }) => {
            if (pix.timer) {
              pix.timer.textContent = window.cafeteriaPix.formatarContagemRegressiva(restanteSegundos);
            }
          },
          onPago: () => {
            if (geracao !== pixGeracao) return;
            pixExpiraEm = null;
            if (pix.status) pix.status.textContent = 'Pago com Sucesso! ✅';
            pix.badge?.setAttribute('data-estado', 'pago');
            pix.timerWrap?.classList.add('hidden');
            successPixQr.classList.add('hidden');
            pix.copiar?.classList.add('hidden');
            pix.pago?.classList.remove('hidden');
            textosSenha('pago', pedido);
            iniciarContagemSenha(SENHA_PAGO_SEG);
            if (successAcaoLbl) successAcaoLbl.textContent = 'Concluir';
            anunciarA11y('Pagamento Pix confirmado.', true);
          },
          onExpirada: () => {
            if (geracao !== pixGeracao) return;
            pixExpiraEm = null;
            if (pix.status) pix.status.textContent = 'Pix Expirado ⚠️';
            pix.badge?.setAttribute('data-estado', 'expirado');
            pix.timerWrap?.classList.add('hidden');
            successPixQr.classList.add('hidden');
            pix.copiar?.classList.add('hidden');
            pix.expirado?.classList.remove('hidden');
            iniciarContagemSenha(SENHA_PIX_SEG, { pendente: true });
          }
        });
      }
    } catch (e) {
      console.warn('Erro ao gerar Pix no Totem:', e);
      if (geracao === pixGeracao) semPix();
    }
  }

  pix.copiar?.addEventListener('click', function () {
    if (ultimoTotemPixPayload && window.cafeteriaPix) {
      window.cafeteriaPix.copiarCodigoPix(ultimoTotemPixPayload, this);
    }
  });

  document.getElementById('btn-totem-regenerar-pix')?.addEventListener('click', () => {
    if (ultimoPedidoGerado) {
      iniciarFluxoPixTotem(ultimoPedidoGerado);
    }
  });

  // Abre a senha na hora; o QR Code carrega dentro dela (CA06)
  function exibirTelaSenhaFinal(pedido) {
    if (successClienteLbl) {
      successClienteLbl.textContent = `${pedido.cliente_nome}, seu pedido foi enviado! (${pedido.para_viagem ? 'Para Viagem' : 'Comer Aqui'})`;
    }
    if (successSenhaLbl) {
      successSenhaLbl.textContent = `#${pedido.numero_pedido}`;
    }

    exibirModalA11y(successScreen, null, () => {});
    anunciarA11y(`Pedido registrado com sucesso! Sua senha é número #${pedido.numero_pedido}.`, true);

    const successBg = document.getElementById('totem-success-bg-layer');
    const semImpressao = !btnPrintSenha || btnPrintSenha.style.display === 'none' || btnPrintSenha.classList.contains('hidden') || btnPrintSenha.hidden;
    successScreen.classList.toggle('has-single-action', Boolean(semImpressao));
    if (semImpressao) aplicarAnimacaoFundo(successBg);

    if (pedido.forma_pagamento === 'pix' && window.cafeteriaPix && successPixBox && successPixQr) {
      iniciarFluxoPixTotem(pedido);
    } else {
      pararMonitorPix();
      pixExpiraEm = null;
      successPixBox?.classList.add('hidden');
      textosSenha('caixa', pedido);
      iniciarContagemSenha(SENHA_CAIXA_SEG);
    }
  }

  function encerrarTelaSenha(porTempo) {
    clearInterval(successCountdownInterval);
    pararMonitorPix();
    pixPendente = false;
    pixExpiraEm = null;
    ultimoPedidoGerado = null;
    limparAnimacaoFundo(document.getElementById('totem-success-bg-layer'));
    ocultarModalA11y(successScreen);
    resetarAcessibilidadeTotem();
    if (porTempo) mostrarTelaDescanso();
    registrarToqueAtividade();
  }

  btnNovoPedido?.addEventListener('click', () => encerrarTelaSenha(false));

  // Impressão na própria página: sem janela nova nem script inline (CA33)
  btnPrintSenha?.addEventListener('click', () => {
    const area = document.getElementById('totem-print-area');
    if (!ultimoPedidoGerado || !area) return;
    area.innerHTML = `
      <div><strong>CAFETERIA DO TEATRO</strong></div>
      <div>SENHA DE AUTOATENDIMENTO</div>
      <div class="totem-print-senha">#${esc(ultimoPedidoGerado.numero_pedido)}</div>
      <div>Cliente: ${esc(ultimoPedidoGerado.cliente_nome)}</div>
      <div>${ultimoPedidoGerado.para_viagem ? 'PARA VIAGEM' : 'CONSUMO LOCAL'}</div>
      <hr />
      <div><strong>Total: ${fmtMoeda(ultimoPedidoGerado.total)}</strong></div>
      <div class="totem-print-rodape">Acompanhe sua senha na TV de Retirada!</div>
    `;
    window.print();
  });

  function fecharTodosModais() {
    fecharAvisoInatividade();
    [modalItem, modalSugestoes, modalPedido, modalRecomecar, modalPrivacidade, modalCheckout,
      document.getElementById('totem-modal-erro')].forEach(ocultarModalA11y);
    aoFecharItem = null;
  }

  // ── PRIVACIDADE DENTRO DO TOTEM (CA31) ──
  const btnPrivacidade = document.getElementById('btn-totem-privacidade');
  let privacidadeCarregada = false;

  async function carregarTextoPrivacidade() {
    const destino = document.getElementById('totem-privacidade-texto');
    const fonte = btnPrivacidade?.getAttribute('data-fonte');
    if (privacidadeCarregada || !destino || !fonte || typeof DOMParser === 'undefined') return;
    try {
      const resposta = await fetch(fonte);
      if (!resposta.ok) return;
      const doc = new DOMParser().parseFromString(await resposta.text(), 'text/html');
      const secoes = Array.from(doc.querySelectorAll('.privacidade-section'))
        .filter((secao) => secao.id !== 'gerenciar-cookies');
      if (secoes.length === 0) return;
      secoes.forEach((secao) => {
        secao.querySelectorAll('.canal-titular-card, script, form, button').forEach((el) => el.remove());
        // Nenhum link leva o Totem para fora
        secao.querySelectorAll('a').forEach((a) => a.replaceWith(a.textContent));
      });
      destino.replaceChildren(...secoes.map((secao) => document.importNode(secao, true)));
      privacidadeCarregada = true;
    } catch (_) {
      // Fica o resumo que já está na tela
    }
  }

  function fecharPrivacidade() {
    ocultarModalA11y(modalPrivacidade);
  }
  btnPrivacidade?.addEventListener('click', () => {
    exibirModalA11y(modalPrivacidade, btnPrivacidade, fecharPrivacidade);
    carregarTextoPrivacidade();
  });
  document.getElementById('btn-close-privacidade-modal')?.addEventListener('click', fecharPrivacidade);
  document.getElementById('btn-totem-privacidade-voltar')?.addEventListener('click', fecharPrivacidade);

  // ── 11. INICIALIZAÇÃO ──
  async function verificarVisibilidadeCupom() {
    let cupomAtivo = false;
    if (typeof window !== 'undefined' && typeof window.CONFIG_CUPOM_PEDIDOS_PUBLICOS_ATIVO === 'boolean') {
      cupomAtivo = window.CONFIG_CUPOM_PEDIDOS_PUBLICOS_ATIVO;
    } else {
      const client = window.getSupabase();
      if (client) {
        try {
          const { data: cfg } = await client
            .from('configuracoes_sistema')
            .select('valor')
            .eq('chave', 'cupom_pedidos_publicos_ativo')
            .maybeSingle();
          if (cfg && cfg.valor !== null && cfg.valor !== undefined) {
            cupomAtivo = cfg.valor === true || cfg.valor === 'true' || cfg.valor?.ativo === true;
          } else {
            const { data: st } = await client
              .from('site_settings')
              .select('value')
              .eq('key', 'cupom_pedidos_publicos_ativo')
              .maybeSingle();
            if (st && st.value !== null && st.value !== undefined) {
              cupomAtivo = st.value === true || st.value === 'true';
            }
          }
        } catch (_) {}
      }
    }

    if (!cupomAtivo) {
      const el = document.getElementById('totem-cupom-container');
      if (el) el.remove();
    }
  }

  async function init() {
    atualizarStatusRede();
    if (totemToken) mostrarCarregando();
    await verificarVisibilidadeCupom();
    const ok = await validarSessao();
    if (ok) {
      if (window.cafeteriaMenuAnalytics) {
        window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
          canal: 'totem',
          tipoEvento: 'sessao_cardapio'
        });
      }

      await carregarDadosCardapio();
      registrarToqueAtividade();
    }
    // Heartbeat a cada 60s para validar se o token não foi revogado e expirar pedidos antigos
    setInterval(() => {
      if (totemToken && navigator.onLine) {
        validarSessao();
      }
    }, 60000);

    // CAF-000064: Manter tela do totem sempre ligada
    if (window.WakeLockUtil) {
      window.WakeLockUtil.setupAutoWakeLock({ defaultActive: true });
    } else {
      window.addEventListener('load', () => {
        window.WakeLockUtil?.setupAutoWakeLock({ defaultActive: true });
      });
    }
  }

  init();
})();
