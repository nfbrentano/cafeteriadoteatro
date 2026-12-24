/**
 * CAF-000040 — Totem / Tablet de Autoatendimento no Balcão (js/totem.js)
 */
(function () {
  'use strict';

  const STORAGE_TOKEN_KEY = 'cafeteria_totem_token';
  const IDLE_TIMEOUT_MS = 60 * 1000;      // 60s -> Tela de descanso
  const CLEAR_CART_TIMEOUT_MS = 90 * 1000; // 90s -> Limpa carrinho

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

  let activeTotemTrapCleanup = null;

  function exibirModalA11y(modalEl, triggerEl, onEscapeClose) {
    if (!modalEl) return;
    modalEl._triggerEl = triggerEl || document.activeElement;
    modalEl.classList.remove('hidden');

    if (activeTotemTrapCleanup) {
      activeTotemTrapCleanup();
      activeTotemTrapCleanup = null;
    }

    const focusableSelector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (typeof onEscapeClose === 'function') {
          onEscapeClose();
        }
        return;
      }
      if (e.key !== 'Tab') return;

      const focusables = Array.from(modalEl.querySelectorAll(focusableSelector)).filter(el => el.offsetParent !== null || el.offsetWidth > 0 || el.offsetHeight > 0 || el.getAttribute('tabindex') !== '-1');
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === first || !modalEl.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last || !modalEl.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    modalEl.addEventListener('keydown', handleKeyDown);
    activeTotemTrapCleanup = () => modalEl.removeEventListener('keydown', handleKeyDown);

    setTimeout(() => {
      const focusable = modalEl.querySelector('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
      if (focusable) {
        focusable.focus();
      } else {
        modalEl.focus();
      }
    }, 30);
  }

  function ocultarModalA11y(modalEl) {
    if (!modalEl) return;
    modalEl.classList.add('hidden');
    if (activeTotemTrapCleanup) {
      activeTotemTrapCleanup();
      activeTotemTrapCleanup = null;
    }
    if (modalEl._triggerEl && typeof modalEl._triggerEl.focus === 'function') {
      try {
        modalEl._triggerEl.focus();
      } catch (_) {}
    }
    modalEl._triggerEl = null;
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

  // ── 3. CONTROLE DE INATIVIDADE (60s descanso / 90s limpa carrinho) ──
  function registrarToqueAtividade() {
    clearTimeout(idleTimer);
    clearTimeout(clearCartTimer);

    idleTimer = setTimeout(() => {
      mostrarTelaDescanso();
    }, IDLE_TIMEOUT_MS);

    clearCartTimer = setTimeout(() => {
      if (carrinho.length > 0) {
        limparCarrinhoSilencioso();
      }
      resetarAcessibilidadeTotem();
      fecharTodosModais();
      mostrarTelaDescanso();
    }, CLEAR_CART_TIMEOUT_MS);
  }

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

    if (!promocoesAtivas || promocoesAtivas.length === 0) {
      idlePromoContainer?.classList.add('hidden');
      return;
    }

    idlePromoContainer?.classList.remove('hidden');
    const exibirSlide = () => {
      const promo = promocoesAtivas[promoCarouselIndex % promocoesAtivas.length];
      promoCarouselIndex++;
      if (!promo) return;
      const prod = produtos.find((p) => p.id === promo.produto_id);
      const titulo = promo.titulo || (prod ? prod.nome : 'Promoção do Dia');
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
    if (promocoesAtivas.length > 1) {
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
  async function carregarDadosCardapio() {
    if (!window.cafeteriaSupabase) return;
    try {
      const hojeDiaSemana = new Date().getDay();
      const [
        { data: cats },
        { data: prods },
        { data: adics },
        { data: vincs },
        { data: promos },
        { data: sugs },
        { data: faixas },
        { data: precos }
      ] = await Promise.all([
        window.cafeteriaSupabase.from('categorias').select('*').eq('ativo', true).order('ordem'),
        window.cafeteriaSupabase.from('produtos').select('*').eq('ativo', true).eq('disponivel', true).order('ordem'),
        window.cafeteriaSupabase.from('adicionais').select('*').eq('ativo', true).order('nome'),
        window.cafeteriaSupabase.from('v_adicionais_produto').select('produto_id, adicional_id'),
        window.cafeteriaSupabase.from('promocoes').select('*').eq('ativo', true),
        window.cafeteriaSupabase.from('sugestoes_regras').select('*').eq('ativo', true).order('ordem'),
        window.cafeteriaSupabase.from('faixas_horario').select('*').order('ordem'),
        window.cafeteriaSupabase.from('produto_precos_faixa').select('*')
      ]);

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

      initBuscaTotem();
      renderizarCategorias();
      renderizarProdutos();

      if (!totemDaypartTimerId) {
        totemDaypartTimerId = setInterval(() => {
          renderizarCategorias();
          renderizarProdutos();
        }, 60000);
      }
    } catch (err) {
      console.error('Erro ao carregar dados do totem:', err);
    }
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
        renderizarProdutos();
      });
    }

    if (btnLimpar && !btnLimpar.dataset.bound) {
      btnLimpar.dataset.bound = 'true';
      btnLimpar.addEventListener('click', () => {
        if (input) input.value = '';
        termoBuscaTotem = '';
        btnLimpar.style.display = 'none';
        renderizarProdutos();
        if (input) input.focus();
      });
    }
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
      const active = c.id === categoriaAtivaId ? 'is-active' : '';
      const isSelected = c.id === categoriaAtivaId ? 'true' : 'false';
      const icone = c.icone || '☕';
      return `
        <button type="button" class="totem-cat-btn ${active}" data-cat-id="${esc(c.id)}" role="tab" aria-selected="${isSelected}">
          <span aria-hidden="true">${esc(icone)}</span>
          <span>${esc(c.nome)}</span>
        </button>
      `;
    }).join('');

    categoriesBar.querySelectorAll('.totem-cat-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        categoriaAtivaId = btn.getAttribute('data-cat-id');
        renderizarCategorias();
        renderizarProdutos();
      });
    });
  }

  function obterPromoProduto(prod) {
    return promocoesAtivas.find((pr) => pr.produto_id === prod.id || (pr.categoria_id && pr.categoria_id === prod.categoria_id));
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

    if (lista.length === 0) {
      productsGrid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:48px; color:var(--totem-text-sub); font-size:1.2rem;">Nenhum produto disponível nesta categoria no momento.</div>`;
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
      const precoFmt = fmtMoeda(p.preco);
      const a11yLabel = isEsgotado
        ? `${p.nome}, ${precoFmt}, esgotado`
        : `Escolher ${p.nome}, ${precoFmt}`;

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
              <span class="totem-product-card__price">${precoFmt}</span>
              <button type="button" class="totem-btn-add" ${isEsgotado ? 'disabled' : ''} aria-label="${esc(a11yLabel)}">
                ${isEsgotado ? 'Esgotado' : '+ Escolher'}
              </button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    applyTotemLogoFallback(productsGrid, 'img.totem-product-card__img');

    productsGrid.querySelectorAll('.totem-product-card').forEach((card) => {
      const prodId = card.getAttribute('data-prod-id');
      const prod = produtos.find((x) => x.id === prodId);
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

  // ── 6. PERSONALIZAÇÃO DO ITEM ──
  function obterAdicionaisPermitidos(prod) {
    if (!prod || !prod.permite_adicionais) return [];
    const idsPermitidos = vinculosAdicionais
      .filter((v) => v.produto_id === prod.id)
      .map((v) => v.adicional_id);
    return adicionais.filter((a) => idsPermitidos.includes(a.id));
  }

  function fecharModalItem() {
    ocultarModalA11y(modalItem);
    itemEmEdicao = null;
  }

  function abrirModalPersonalizarItem(prod, triggerEl) {
    if (window.cafeteriaMenuAnalytics && prod) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
        canal: 'totem',
        tipoEvento: 'view_item',
        produtoId: prod.id,
        produtoNome: prod.nome,
        valor: prod.preco
      });
    }

    const adicsPermitidos = obterAdicionaisPermitidos(prod);
    const isMeioAMeio = prod.tipo_montagem === 'meio_a_meio';

    itemEmEdicao = {
      produto: prod,
      quantidade: 1,
      adicionaisIds: [],
      sabores: [],
      observacoes: ''
    };

    itemModalTitle.textContent = prod.nome;

    let saboresHtml = '';
    if (isMeioAMeio) {
      const opcoesSabores = produtos.filter((p) => p.id !== prod.id && p.categoria_id === prod.categoria_id);
      const opts = opcoesSabores.map((s) => `<option value="${esc(s.id)}">${esc(s.nome)} (${fmtMoeda(s.preco * 0.5)})</option>`).join('');
      saboresHtml = `
        <div style="margin-bottom:18px;">
          <label style="font-weight:800; display:block; margin-bottom:8px;">Escolha os 2 sabores (Meio a Meio):</label>
          <select id="totem-sabor-1" style="width:100%; height:64px; border-radius:14px; border:2px solid var(--totem-border); padding:0 14px; font-size:1.05rem; font-weight:700; margin-bottom:10px;">
            ${opts}
          </select>
          <select id="totem-sabor-2" style="width:100%; height:64px; border-radius:14px; border:2px solid var(--totem-border); padding:0 14px; font-size:1.05rem; font-weight:700;">
            ${opts}
          </select>
        </div>
      `;
    }

    let adicsHtml = '';
    if (adicsPermitidos.length > 0) {
      adicsHtml = `
        <div style="margin-bottom:18px;">
          <label style="font-weight:800; display:block; margin-bottom:10px; font-size:1.08rem;">Deseja acrescentar algum adicional?</label>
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

    itemModalBody.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; background:var(--totem-surface-alt); padding:16px; border-radius:16px; margin-bottom:18px;">
        <div>
          <div style="font-weight:800; font-size:1.25rem;">${fmtMoeda(prod.preco)}</div>
          <div style="font-size:0.92rem; color:var(--totem-text-sub);">${esc(prod.descricao || '')}</div>
        </div>
        <div style="display:flex; align-items:center; gap:12px;">
          <button type="button" id="totem-item-qty-minus" class="totem-btn totem-btn--ghost totem-qty-btn" aria-label="Diminuir quantidade de ${esc(prod.nome)}">−</button>
          <span id="totem-item-qty-val" style="font-size:1.6rem; font-weight:900; min-width:36px; text-align:center;" aria-live="polite">1</span>
          <button type="button" id="totem-item-qty-plus" class="totem-btn totem-btn--ghost totem-qty-btn" aria-label="Aumentar quantidade de ${esc(prod.nome)}">+</button>
        </div>
      </div>
      ${alergHtml}
      ${saboresHtml}
      ${adicsHtml}
      <div>
        <label for="totem-item-obs" style="font-weight:800; display:block; margin-bottom:8px;">Observação (opcional):</label>
        <input type="text" id="totem-item-obs" maxlength="100" placeholder="Ex: Sem açúcar, bem quente, sem cebola..." style="width:100%; height:64px; border-radius:14px; border:2px solid var(--totem-border); padding:0 16px; font-size:1.05rem;" />
      </div>
    `;

    const qtyLbl = document.getElementById('totem-item-qty-val');
    document.getElementById('totem-item-qty-minus')?.addEventListener('click', () => {
      if (itemEmEdicao.quantidade > 1) {
        itemEmEdicao.quantidade--;
        qtyLbl.textContent = String(itemEmEdicao.quantidade);
      }
    });
    document.getElementById('totem-item-qty-plus')?.addEventListener('click', () => {
      if (itemEmEdicao.quantidade < 20) {
        itemEmEdicao.quantidade++;
        qtyLbl.textContent = String(itemEmEdicao.quantidade);
      }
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
      });
    });

    exibirModalA11y(modalItem, triggerEl, () => fecharModalItem());
  }

  btnCloseItemModal?.addEventListener('click', fecharModalItem);
  btnCancelItemModal?.addEventListener('click', fecharModalItem);

  btnConfirmItemModal?.addEventListener('click', () => {
    if (!itemEmEdicao) return;
    const prod = itemEmEdicao.produto;
    const obsInput = document.getElementById('totem-item-obs');
    itemEmEdicao.observacoes = (obsInput?.value || '').trim();

    if (prod.tipo_montagem === 'meio_a_meio') {
      const s1 = document.getElementById('totem-sabor-1')?.value;
      const s2 = document.getElementById('totem-sabor-2')?.value;
      if (s1 && s2) {
        itemEmEdicao.sabores = [
          { lado: '1', produto_id: s1 },
          { lado: '2', produto_id: s2 }
        ];
      }
    }

    const adicsObjs = itemEmEdicao.adicionaisIds
      .map((id) => adicionais.find((a) => a.id === id))
      .filter(Boolean);

    const precoAdics = adicsObjs.reduce((acc, a) => acc + Number(a.preco || 0), 0);
    let precoBase = Number(prod.preco || 0);
    if (prod.tipo_montagem === 'meio_a_meio' && itemEmEdicao.sabores.length === 2) {
      const p1 = Number(produtos.find((p) => p.id === itemEmEdicao.sabores[0].produto_id)?.preco || 0);
      const p2 = Number(produtos.find((p) => p.id === itemEmEdicao.sabores[1].produto_id)?.preco || 0);
      precoBase = (p1 * 0.5) + (p2 * 0.5);
    }

    if (carrinho.length === 0) {
      carrinhoIniciadoEm = new Date().toISOString();
    }
    carrinho.push({
      produto: prod,
      quantidade: itemEmEdicao.quantidade,
      adicionais: adicsObjs,
      sabores: itemEmEdicao.sabores,
      observacoes: itemEmEdicao.observacoes,
      precoUnitario: precoBase + precoAdics
    });

    if (window.cafeteriaMenuAnalytics && prod) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
        canal: 'totem',
        tipoEvento: 'add_to_cart',
        produtoId: prod.id,
        produtoNome: prod.nome,
        valor: (precoBase + precoAdics) * itemEmEdicao.quantidade
      });
    }

    fecharModalItem();
    itemEmEdicao = null;
    atualizarBarraCarrinho();
    anunciarA11y(`${prod.nome} adicionado ao pedido.`);
  });

  // ── 7. CARRINHO E CÁLCULO DE TOTAL ──
  function calcularTotalCarrinho() {
    return carrinho.reduce((acc, item) => acc + (item.precoUnitario * item.quantidade), 0);
  }

  function atualizarBarraCarrinho() {
    const qtdTotal = carrinho.reduce((acc, item) => acc + item.quantidade, 0);
    const valorTotal = calcularTotalCarrinho();

    if (cartCountEl) cartCountEl.textContent = String(qtdTotal);
    if (cartTotalEl) cartTotalEl.textContent = fmtMoeda(valorTotal);

    if (btnVerSacola) {
      btnVerSacola.setAttribute('aria-label', `Ver sacola, ${qtdTotal} ${qtdTotal === 1 ? 'item' : 'itens'}, total ${fmtMoeda(valorTotal)}`);
    }

    const vazio = carrinho.length === 0;
    if (btnLimpar) btnLimpar.disabled = vazio;
    if (btnAvancar) btnAvancar.disabled = vazio;
  }

  function limparCarrinhoSilencioso() {
    carrinho = [];
    carrinhoIniciadoEm = null;
    jaMostrouSugestoesNoCiclo = false;
    reservandoParaIntervaloTotem = false;
    const btnReservar = document.getElementById('btn-totem-reservar-intervalo');
    if (btnReservar) {
      btnReservar.innerHTML = '⚡ Reservar p/ o Intervalo';
      btnReservar.style.background = '#fff';
      btnReservar.style.color = '#6b21a8';
    }
    if (inputNome) inputNome.value = '';
    atualizarBarraCarrinho();
  }

  btnLimpar?.addEventListener('click', () => {
    limparCarrinhoSilencioso();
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
  btnVerSacola?.addEventListener('click', avancarFluxoPedido);

  function abrirModalSugestoes(itensSugeridos, frase, triggerEl = null) {
    window.SugestoesUtils?.registrarEventoExibicao?.('totem', itensSugeridos);
    if (sugestoesFrase) sugestoesFrase.textContent = frase;
    sugestoesList.innerHTML = itensSugeridos.map((p) => {
      const img = p.imagem_data || p.imagem || 'assets/images/logo-cafeteria-do-teatro.webp';
      return `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:14px; background:var(--totem-surface-alt); border:2px solid var(--totem-border); border-radius:18px; padding:12px 16px;">
          <div style="display:flex; align-items:center; gap:14px;">
            <img src="${esc(img)}" alt="${esc(p.nome)}" style="width:72px; height:72px; border-radius:14px; object-fit:cover;" />
            <div>
              <div style="font-weight:800; font-size:1.15rem;">${esc(p.nome)}</div>
              <div style="font-weight:800; color:var(--totem-primary); font-size:1.1rem;">+ ${fmtMoeda(p.preco)}</div>
            </div>
          </div>
          <button type="button" class="totem-btn totem-btn--accent btn-add-sugestao-rapida" data-prod-id="${esc(p.id)}" aria-label="Adicionar sugestão ${esc(p.nome)} por mais ${fmtMoeda(p.preco)}">
            + Adicionar
          </button>
        </div>
      `;
    }).join('');

    applyTotemLogoFallback(sugestoesList, 'img');

    sugestoesList.querySelectorAll('.btn-add-sugestao-rapida').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prodId = btn.getAttribute('data-prod-id');
        const prod = produtos.find((x) => x.id === prodId);
        if (prod) {
          if (carrinho.length === 0) {
      carrinhoIniciadoEm = new Date().toISOString();
    }
    carrinho.push({
            produto: prod,
            quantidade: 1,
            adicionais: [],
            sabores: [],
            observacoes: '',
            precoUnitario: Number(prod.preco || 0)
          });
          atualizarBarraCarrinho();
          window.SugestoesUtils?.registrarEventoAceite?.('totem', prod.id, prod._regraId);
          btn.textContent = '✓ Adicionado';
          btn.setAttribute('aria-label', `${prod.nome} adicionado`);
          btn.disabled = true;
          anunciarA11y(`${prod.nome} adicionado ao pedido.`);
        }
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
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
        canal: 'totem',
        tipoEvento: 'begin_checkout'
      });
    }

    renderizarListaCheckout();

    if (window.cafeteriaCashback) {
      try {
        const sb = window.cafeteriaSupabase || window.supabaseClient;
        const promptEl = document.getElementById('totem-cashback-prompt');
        if (promptEl) {
          (async () => {
            try {
              const cfg = await (window.cafeteriaCashback.loadCashbackConfig 
                ? window.cafeteriaCashback.loadCashbackConfig(sb) 
                : Promise.resolve(null));
              if (window.cafeteriaCashback.isCashbackActive(cfg)) {
                const prompt = window.cafeteriaCashback.getCashbackPrompt(cfg);
                if (prompt) {
                  promptEl.textContent = prompt;
                  promptEl.style.display = 'block';
                  return;
                }
              }
              promptEl.style.display = 'none';
            } catch (_) {
              promptEl.style.display = 'none';
            }
          })();
        }
      } catch (_) {}
    }

    exibirModalA11y(modalCheckout, triggerEl, () => fecharModalCheckout());
    setTimeout(() => inputNome?.focus(), 150);
  }

  function fecharModalCheckout() {
    ocultarModalA11y(modalCheckout);
  }

  function renderizarListaCheckout() {
    if (!checkoutItemsList) return;
    if (carrinho.length === 0) {
      fecharModalCheckout();
      return;
    }

    checkoutItemsList.innerHTML = carrinho.map((item, idx) => {
      const adicsTxt = item.adicionais.length > 0
        ? `<div style="font-size:0.85rem; color:var(--totem-text-sub);">+ ${item.adicionais.map((a) => esc(a.nome)).join(', ')}</div>`
        : '';
      const obsTxt = item.observacoes
        ? `<div style="font-size:0.85rem; color:#B45309;">Obs: ${esc(item.observacoes)}</div>`
        : '';
      return `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; background:#FFF; padding:10px 14px; border-radius:12px; border:1px solid var(--totem-border);">
          <div>
            <div style="font-weight:800;">${item.quantidade}x ${esc(item.produto.nome)}</div>
            ${adicsTxt}
            ${obsTxt}
          </div>
          <div style="display:flex; align-items:center; gap:10px;">
            <strong style="font-size:1.05rem;">${fmtMoeda(item.precoUnitario * item.quantidade)}</strong>
            <button type="button" class="btn-rm-checkout-item" data-idx="${idx}" aria-label="Remover ${esc(item.produto.nome)} da sacola">✕</button>
          </div>
        </div>
      `;
    }).join('');

    checkoutItemsList.querySelectorAll('.btn-rm-checkout-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        const itemRemovido = carrinho[idx];
        carrinho.splice(idx, 1);
        atualizarBarraCarrinho();
        renderizarListaCheckout();
        if (itemRemovido) {
          anunciarA11y(`${itemRemovido.produto?.nome || 'Item'} removido do pedido.`);
        }
      });
    });

    const subtotal = calcularTotalCarrinho();
    if (totemCupomAplicado) {
      const check = window.couponValidator ? window.couponValidator.validateCouponLocally(totemCupomAplicado, subtotal) : { valid: false };
      if (!check.valid) {
        totemCupomAplicado = null;
        if (totemCupomFeedback) {
          totemCupomFeedback.textContent = `⚠️ ${check.message}`;
          totemCupomFeedback.style.color = '#B45309';
          totemCupomFeedback.style.display = 'block';
        }
      } else {
        totemCupomAplicado.desconto_calculado = check.desconto_calculado;
      }
    }

    if (checkoutTotalLbl) {
      if (totemCupomAplicado && totemCupomAplicado.desconto_calculado > 0) {
        const finalVal = Math.max(0, subtotal - totemCupomAplicado.desconto_calculado);
        checkoutTotalLbl.innerHTML = `<span style="font-size:0.95rem; text-decoration:line-through; color:#94A3B8; margin-right:6px;">${fmtMoeda(subtotal)}</span> ${fmtMoeda(finalVal)} <span style="font-size:0.85rem; color:#15803D; font-weight:700;">(-${fmtMoeda(totemCupomAplicado.desconto_calculado)})</span>`;
      } else {
        checkoutTotalLbl.textContent = fmtMoeda(subtotal);
      }
    }
  }

  btnTotemAplicarCupom?.addEventListener('click', async () => {
    const code = (totemInputCupom?.value || '').trim();
    if (!code) {
      if (totemCupomFeedback) {
        totemCupomFeedback.textContent = 'Informe o código do cupom.';
        totemCupomFeedback.style.color = '#DC2626';
        totemCupomFeedback.style.display = 'block';
      }
      anunciarA11y('Informe o código do cupom.', true);
      return;
    }

    const subtotal = calcularTotalCarrinho();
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
      if (totemCupomFeedback) {
        totemCupomFeedback.textContent = `🎉 ${res.message} (- ${fmtMoeda(res.desconto_calculado)})`;
        totemCupomFeedback.style.color = '#15803D';
        totemCupomFeedback.style.display = 'block';
      }
      anunciarA11y(`Cupom aplicado com sucesso: ${res.message}`);
    } else {
      totemCupomAplicado = null;
      const msgErro = res ? res.message : 'Cupom inválido.';
      if (totemCupomFeedback) {
        totemCupomFeedback.textContent = `❌ ${msgErro}`;
        totemCupomFeedback.style.color = '#DC2626';
        totemCupomFeedback.style.display = 'block';
      }
      anunciarA11y(`Erro ao aplicar cupom: ${msgErro}`, true);
    }
    renderizarListaCheckout();
  });

  btnComerAqui?.addEventListener('click', () => {
    paraViagem = false;
    btnComerAqui.classList.add('is-selected');
    btnComerAqui.setAttribute('aria-checked', 'true');
    btnParaViagem.classList.remove('is-selected');
    btnParaViagem.setAttribute('aria-checked', 'false');
  });

  btnParaViagem?.addEventListener('click', () => {
    paraViagem = true;
    btnParaViagem.classList.add('is-selected');
    btnParaViagem.setAttribute('aria-checked', 'true');
    btnComerAqui.classList.remove('is-selected');
    btnComerAqui.setAttribute('aria-checked', 'false');
  });

  document.querySelectorAll('#totem-pagamento-choices .totem-choice-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#totem-pagamento-choices .totem-choice-btn').forEach((b) => {
        b.classList.remove('is-selected');
        b.setAttribute('aria-checked', 'false');
      });
      btn.classList.add('is-selected');
      btn.setAttribute('aria-checked', 'true');
      formaPagamentoEscolhida = btn.getAttribute('data-forma') || 'pix';
    });
  });

  btnCloseCheckout?.addEventListener('click', fecharModalCheckout);
  btnBackCheckout?.addEventListener('click', fecharModalCheckout);

  btnEnviarPedido?.addEventListener('click', async () => {
    const nome = (inputNome?.value || '').trim();
    if (nome.length < 2) {
      inputNome?.focus();
      inputNome.style.borderColor = '#DC2626';
      anunciarA11y('Por favor informe seu nome com pelo menos 2 letras.', true);
      return;
    }
    inputNome.style.borderColor = '';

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
        if (carrinho.length === 0) carrinhoIniciadoEm = null;
        anunciarA11y(`Itens indisponíveis removidos do carrinho: ${nomes}.`, true);
        renderizarCategorias();
        renderizarProdutos();
        return;
      }
    }

    btnEnviarPedido.disabled = true;
    const originalTxt = btnEnviarPedido.innerHTML;
    btnEnviarPedido.innerHTML = '⏳ Gerando sua senha...';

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
        itens: carrinho.map((item) => ({
          produto_id: item.produto.id,
          quantidade: item.quantidade,
          adicionais: item.adicionais.map((a) => a.id),
          sabores: item.sabores,
          observacoes: item.observacoes
        }))
      };

      const idempotencyKey = (window.crypto && window.crypto.randomUUID)
        ? window.crypto.randomUUID()
        : null;

      const { data, error } = await window.cafeteriaSupabase.rpc('criar_pedido_totem', {
        p_token: totemToken,
        p_payload: payload,
        p_idempotency_key: idempotencyKey
      });

      if (error) throw error;

      reservandoParaIntervaloTotem = false;
      const btnReservar = document.getElementById('btn-totem-reservar-intervalo');
      if (btnReservar) {
        btnReservar.innerHTML = '⚡ Reservar p/ o Intervalo';
        btnReservar.style.background = '#fff';
        btnReservar.style.color = '#6b21a8';
      }

      const novoPedidoId = data?.pedido_id || data?.id;
      if (totemCupomAplicado && totemCupomAplicado.campanha_id && window.couponValidator && novoPedidoId) {
        try {
          await window.couponValidator.registerCouponUsage(window.cafeteriaSupabase, totemCupomAplicado.campanha_id, novoPedidoId);
        } catch (couponErr) {
          console.warn('[Totem] Falha ao registrar uso de cupom:', couponErr);
        }
      }
      totemCupomAplicado = null;
      if (totemInputCupom) totemInputCupom.value = '';
      if (totemCupomFeedback) totemCupomFeedback.style.display = 'none';

      ultimoPedidoGerado = {
        pedido_id: data.pedido_id,
        status: data.status,
        numero_pedido: data.numero_pedido || data.pedido_id,
        total: Number(data.total || calcularTotalCarrinho()),
        cliente_nome: nome,
        para_viagem: paraViagem,
        forma_pagamento: formaPagamentoEscolhida,
        itens: [...carrinho]
      };

      fecharModalCheckout();

      if (window.cafeteriaMenuAnalytics) {
        window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
          canal: 'totem',
          tipoEvento: 'purchase',
          valor: ultimoPedidoGerado.total
        });
      }

      await exibirTelaSenhaFinal(ultimoPedidoGerado);
      limparCarrinhoSilencioso();
    } catch (err) {
      const msg = String(err.message || err);
      if (msg.includes('TOTEM_REVOGADO')) {
        localStorage.removeItem(STORAGE_TOKEN_KEY);
        totemToken = '';
        fecharModalCheckout();
        exibirTelaPareamento(true);
      } else {
        exibirModalErroTotem('Não foi possível registrar o pedido: ' + msg);
      }
    } finally {
      btnEnviarPedido.disabled = false;
      btnEnviarPedido.innerHTML = originalTxt;
    }
  });

  function exibirModalErroTotem(mensagem) {
    let modal = document.getElementById('totem-modal-erro');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'totem-modal-erro';
      modal.className = 'modal-overlay';
      modal.setAttribute('role', 'alertdialog');
      modal.setAttribute('aria-modal', 'true');
      modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;z-index:9999;padding:1.5rem;';
      modal.innerHTML = `
        <div class="modal-card" style="background:#fff;color:#2c1e16;border-radius:16px;max-width:480px;width:100%;padding:2rem;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.4);">
          <div style="font-size:3rem;margin-bottom:0.75rem;">⚠️</div>
          <h3 style="margin:0 0 0.75rem;font-size:1.4rem;">Ops! Algo deu errado</h3>
          <p id="totem-modal-erro-msg" style="margin:0 0 1.5rem;font-size:1.1rem;line-height:1.45;color:#555;"></p>
          <button type="button" id="totem-modal-erro-ok" class="btn-primary" aria-label="Tentar novamente e fechar aviso de erro">Tentar Novamente</button>
        </div>
      `;
      document.body.appendChild(modal);
    }
    const msgEl = modal.querySelector('#totem-modal-erro-msg');
    const btnOk = modal.querySelector('#totem-modal-erro-ok');
    if (btnOk) {
      btnOk.style.minHeight = '56px';
      btnOk.style.width = '100%';
    }
    if (msgEl) msgEl.textContent = mensagem;
    const fechar = () => {
      ocultarModalA11y(modal);
      modal.style.display = 'none';
    };
    if (btnOk) btnOk.onclick = fechar;
    modal.onclick = (e) => {
      if (e.target === modal) fechar();
    };
    modal.style.display = 'flex';
    exibirModalA11y(modal, null, fechar);
    anunciarA11y(`Erro: ${mensagem}`, true);
  }
  window.totemExibirModalErro = exibirModalErroTotem;

  // ── 10. TELA FINAL DE SENHA (15s AUTO-RESET OU AGUARDANDO PIX) ──
  let totemPixMonitor = null;
  let ultimoTotemPixPayload = null;

  async function iniciarFluxoPixTotem(pedido) {
    if (!window.cafeteriaPix || !successPixBox || !successPixQr) return;
    if (totemPixMonitor) {
      totemPixMonitor.stop();
      totemPixMonitor = null;
    }

    const badgeEl = document.getElementById('totem-pix-status-badge');
    const timerEl = document.getElementById('totem-pix-timer');
    const fallbackEl = document.getElementById('totem-pix-fallback-aviso');
    const expiradoBox = document.getElementById('totem-pix-expirado-box');
    const pagoBox = document.getElementById('totem-pix-pago-box');

    if (badgeEl) {
      badgeEl.textContent = 'Aguardando Pagamento';
      badgeEl.className = 'totem-pix-badge totem-pix-badge--pendente';
    }
    if (timerEl) timerEl.textContent = '--:--';
    if (fallbackEl) fallbackEl.classList.add('hidden');
    if (expiradoBox) expiradoBox.classList.add('hidden');
    if (pagoBox) pagoBox.classList.add('hidden');
    successPixBox.classList.remove('hidden');

    try {
      const cobranca = await window.cafeteriaPix.criarCobrancaDinamica({
        pedidoId: pedido.pedido_id,
        valor: pedido.total,
        canal: 'totem',
        descricao: `Totem #${pedido.numero_pedido}`,
        timeoutMs: 4500
      });

      if (!cobranca.ok) {
        successPixBox.classList.add('hidden');
        return;
      }

      ultimoTotemPixPayload = cobranca.payload;
      successPixQr.innerHTML = window.cafeteriaPix.gerarQrSvg(cobranca.payload, 3, 1);

      if (cobranca.fallback && fallbackEl) {
        fallbackEl.classList.remove('hidden');
      }

      if (cobranca.modo === 'dinamico') {
        totemPixMonitor = window.cafeteriaPix.monitorarCobrancaPix({
          txid: cobranca.txid,
          pedidoId: pedido.pedido_id,
          expiraEm: cobranca.expiraEm,
          onTick: ({ restanteSegundos }) => {
            if (timerEl) {
              timerEl.textContent = window.cafeteriaPix.formatarContagemRegressiva(restanteSegundos);
            }
          },
          onPago: () => {
            if (badgeEl) {
              badgeEl.textContent = 'Pago com Sucesso! ✅';
              badgeEl.className = 'totem-pix-badge totem-pix-badge--pago';
            }
            if (pagoBox) pagoBox.classList.remove('hidden');
            if (timerEl) timerEl.textContent = '00:00';
            if (successTotalLbl) {
              successTotalLbl.textContent = `Pagamento Pix Confirmado: ${fmtMoeda(pedido.total)}`;
            }
          },
          onExpirada: () => {
            if (badgeEl) {
              badgeEl.textContent = 'Pix Expirado ⚠️';
              badgeEl.className = 'totem-pix-badge totem-pix-badge--expirado';
            }
            if (expiradoBox) expiradoBox.classList.remove('hidden');
          }
        });
      }
    } catch (e) {
      console.warn('Erro ao gerar Pix no Totem:', e);
      successPixBox.classList.add('hidden');
    }
  }

  document.getElementById('btn-totem-copiar-pix')?.addEventListener('click', function () {
    if (ultimoTotemPixPayload && window.cafeteriaPix) {
      window.cafeteriaPix.copiarCodigoPix(ultimoTotemPixPayload, this);
    }
  });

  document.getElementById('btn-totem-regenerar-pix')?.addEventListener('click', () => {
    if (ultimoPedidoGerado) {
      iniciarFluxoPixTotem(ultimoPedidoGerado);
    }
  });

  async function exibirTelaSenhaFinal(pedido) {
    if (successClienteLbl) {
      successClienteLbl.textContent = `${pedido.cliente_nome}, seu pedido foi enviado! (${pedido.para_viagem ? 'Para Viagem' : 'Comer Aqui'})`;
    }
    if (successSenhaLbl) {
      successSenhaLbl.textContent = `#${pedido.numero_pedido}`;
    }
    if (successTotalLbl) {
      successTotalLbl.textContent = `Total a pagar no caixa: ${fmtMoeda(pedido.total)}`;
    }

    if (pedido.forma_pagamento === 'pix' && window.cafeteriaPix) {
      await iniciarFluxoPixTotem(pedido);
    } else {
      if (totemPixMonitor) {
        totemPixMonitor.stop();
        totemPixMonitor = null;
      }
      successPixBox?.classList.add('hidden');
    }

    exibirModalA11y(successScreen, null, () => {});
    anunciarA11y(`Pedido registrado com sucesso! Sua senha é número #${pedido.numero_pedido}.`, true);

    const successBg = document.getElementById('totem-success-bg-layer');
    const printBtn = document.getElementById('btn-totem-print-senha');
    const semImpressao = !printBtn || printBtn.style.display === 'none' || printBtn.classList.contains('hidden') || printBtn.hidden;
    if (semImpressao) {
      successScreen.classList.add('has-single-action');
      aplicarAnimacaoFundo(successBg);
    } else {
      successScreen.classList.remove('has-single-action');
    }

    let segundos = 15;
    if (successCountdownLbl) successCountdownLbl.textContent = String(segundos);
    clearInterval(successCountdownInterval);
    successCountdownInterval = setInterval(() => {
      segundos--;
      if (successCountdownLbl) successCountdownLbl.textContent = String(Math.max(0, segundos));
      if (segundos <= 0) {
        clearInterval(successCountdownInterval);
        if (totemPixMonitor) {
          totemPixMonitor.stop();
          totemPixMonitor = null;
        }
        limparAnimacaoFundo(successBg);
        ocultarModalA11y(successScreen);
        resetarAcessibilidadeTotem();
        mostrarTelaDescanso();
      }
    }, 1000);
  }

  btnNovoPedido?.addEventListener('click', () => {
    clearInterval(successCountdownInterval);
    if (totemPixMonitor) {
      totemPixMonitor.stop();
      totemPixMonitor = null;
    }
    const successBg = document.getElementById('totem-success-bg-layer');
    limparAnimacaoFundo(successBg);
    ocultarModalA11y(successScreen);
    resetarAcessibilidadeTotem();
    registrarToqueAtividade();
  });

  btnPrintSenha?.addEventListener('click', () => {
    if (!ultimoPedidoGerado) return;
    const win = window.open('', '_blank', 'width=340,height=480');
    if (!win) return;
    win.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <title>Senha #${ultimoPedidoGerado.numero_pedido}</title>
        <style>
          @page { size: 80mm auto; margin: 2mm; }
          body { font-family: monospace; text-align: center; margin: 0; padding: 8px; }
          .senha { font-size: 42px; font-weight: bold; margin: 10px 0; }
        </style>
      </head>
      <body>
        <div><strong>CAFETERIA DO TEATRO</strong></div>
        <div>SENHA DE AUTOATENDIMENTO</div>
        <div class="senha">#${ultimoPedidoGerado.numero_pedido}</div>
        <div>Cliente: ${esc(ultimoPedidoGerado.cliente_nome)}</div>
        <div>${ultimoPedidoGerado.para_viagem ? 'PARA VIAGEM' : 'CONSUMO LOCAL'}</div>
        <hr/>
        <div><strong>Total a pagar no caixa: ${fmtMoeda(ultimoPedidoGerado.total)}</strong></div>
        <div style="margin-top:8px; font-size:11px;">Dirija-se ao caixa para pagamento e acompanhe sua senha na TV!</div>
        <script>window.onload = function(){ window.print(); setTimeout(function(){ window.close(); }, 400); };<\/script>
      </body>
      </html>
    `);
    win.document.close();
  });

  function fecharTodosModais() {
    ocultarModalA11y(modalItem);
    ocultarModalA11y(modalSugestoes);
    ocultarModalA11y(modalCheckout);
    const errModal = document.getElementById('totem-modal-erro');
    if (errModal) ocultarModalA11y(errModal);
  }

  // ── 11. INICIALIZAÇÃO ──
  async function verificarVisibilidadeCupom() {
    let cupomAtivo = false;
    if (typeof window !== 'undefined' && typeof window.CONFIG_CUPOM_PEDIDOS_PUBLICOS_ATIVO === 'boolean') {
      cupomAtivo = window.CONFIG_CUPOM_PEDIDOS_PUBLICOS_ATIVO;
    } else {
      const client = window.cafeteriaSupabase || window.supabaseClient;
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
    await verificarVisibilidadeCupom();
    const ok = await validarSessao();
    if (ok) {
      if (window.cafeteriaMenuAnalytics) {
        window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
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
