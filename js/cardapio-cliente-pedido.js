/**
 * js/cardapio-cliente-pedido.js
 * Autoatendimento na Mesa via QR Code (CAF-000037) +
 * Pedido Online para Retirada e Encomendas Agendadas (CAF-000038).
 */
(function () {
  'use strict';

  function escapeHtml(unsafe) {
    if (unsafe === null || unsafe === undefined) return '';
    return String(unsafe)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
  if (!window.escapeHtml) {
    window.escapeHtml = escapeHtml;
  }

  const urlParams = new URLSearchParams(window.location.search);
  const mesaCodigoParam = urlParams.get('mesa');
  const qrTokenParam = urlParams.get('t') || urlParams.get('token');
  const pedidoTokenUrl = urlParams.get('pedido') || urlParams.get('pedido_token');

  const isModoMesa = Boolean(mesaCodigoParam && qrTokenParam);
  let isModoOnline = false;

  let currentMesa = null;
  let allAdicionais = [];
  let allVinculosProduto = [];
  let allCategorias = [];
  let allProdutos = [];
  let allSugestoesRegras = [];
  let allCombos = [];
  let allFaixasHorario = [];
  let allPrecosFaixa = [];
  let carrinho = [];
  let carrinhoIniciadoEm = null;
  let cupomAplicado = null;
  let espetaculoHojeConfig = null;
  let reservandoParaIntervalo = false;
  let activePedidoToken = pedidoTokenUrl || localStorage.getItem('cafeteria_pedido_cliente_token');
  let trackingInterval = null;

  // Configurações online (CAF-000038 / CAF-000131)
  let onlineConfig = {
    ativo: true,
    tempoEstimadoMin: 15,
    limiteJanela: 5,
    businessHours: null,
    cupomAtivo: false
  };

  // Se acessou diretamente um link de acompanhamento (?pedido=TOKEN), adiciona noindex (SEO req CAF-000038)
  if (pedidoTokenUrl) {
    const metaNoIndex = document.createElement('meta');
    metaNoIndex.name = 'robots';
    metaNoIndex.content = 'noindex, nofollow';
    document.head.appendChild(metaNoIndex);
  }

  document.addEventListener('DOMContentLoaded', async () => {
    try {
      await inicializarAutoatendimento();
    } catch (err) {
      console.error('Erro ao inicializar pedidos no cardápio:', err);
    }
  });

  async function inicializarAutoatendimento() {
    if (!window.cafeteriaDB || !window.cafeteriaDB.mesas) {
      setTimeout(inicializarAutoatendimento, 300);
      return;
    }

    // CAF-000069: Registrar evento de abertura/sessão no cardápio
    if (window.cafeteriaMenuAnalytics) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
        canal: isModoMesa ? 'mesa' : (isModoOnline ? 'retirada' : 'vitrine'),
        tipoEvento: 'sessao_cardapio'
      });
    }

    if (isModoMesa) {
      const mesa = await window.cafeteriaDB.mesas.getByQrToken(qrTokenParam);
      if (!mesa || mesa.codigo.toUpperCase() !== mesaCodigoParam.toUpperCase()) {
        exibirAvisoInvalido('QR Code da mesa não reconhecido ou expirado. Você está no modo somente consulta.');
        return;
      }
      currentMesa = mesa;

      try {
        const { data: config } = await window.cafeteriaSupabase
          .from('configuracoes_sistema')
          .select('valor')
          .eq('chave', 'pedido_cliente_ativo')
          .maybeSingle();

        if (config && (config.valor === false || config.valor === 'false' || config.valor?.ativo === false)) {
          exibirAvisoInvalido('O autoatendimento por QR Code está temporariamente pausado pela equipe.');
          return;
        }
      } catch (e) {
        console.warn('Erro ao verificar status do autoatendimento:', e);
      }
    } else {
      // Modo Pedido Online para Retirada (CAF-000038)
      try {
        const { data: cfgRows } = await window.cafeteriaSupabase
          .from('configuracoes_sistema')
          .select('chave, valor')
          .in('chave', ['pedido_online_ativo', 'pedido_online_tempo_estimado_min', 'pedido_online_limite_janela']);

        (cfgRows || []).forEach((r) => {
          if (r.chave === 'pedido_online_ativo') {
            onlineConfig.ativo = !(r.valor === false || r.valor === 'false' || r.valor?.ativo === false);
          }
          if (r.chave === 'pedido_online_tempo_estimado_min') {
            onlineConfig.tempoEstimadoMin = parseInt(r.valor, 10) || 15;
          }
          if (r.chave === 'pedido_online_limite_janela') {
            onlineConfig.limiteJanela = parseInt(r.valor, 10) || 5;
          }
        });

        let bhData = null;
        if (window.cafeteriaDB?.hours?.get) {
          try {
            bhData = await window.cafeteriaDB.hours.get();
          } catch (_) { }
        }
        if (!bhData && window.cafeteriaSupabase) {
          const { data: bhRow } = await window.cafeteriaSupabase
            .from('business_hours')
            .select('*')
            .limit(1)
            .maybeSingle();
          bhData = bhRow;
        }
        if (bhData) {
          onlineConfig.businessHours = bhData;
        }
      } catch (e) {
        console.warn('Erro ao carregar configurações de pedido online:', e);
      }

      if (!onlineConfig.ativo) {
        return; // Pedido online desativado: cardápio funciona apenas para consulta
      }
      isModoOnline = true;
    }

    // Validação da visibilidade de cupons nos pedidos públicos (CAF-000131 / RF02 / CA03)
    if (typeof window !== 'undefined' && typeof window.CONFIG_CUPOM_PEDIDOS_PUBLICOS_ATIVO === 'boolean') {
      onlineConfig.cupomAtivo = window.CONFIG_CUPOM_PEDIDOS_PUBLICOS_ATIVO;
    } else if (window.cafeteriaSupabase) {
      try {
        const { data: cupomCfg } = await window.cafeteriaSupabase
          .from('configuracoes_sistema')
          .select('valor')
          .eq('chave', 'cupom_pedidos_publicos_ativo')
          .maybeSingle();
        if (cupomCfg && cupomCfg.valor !== null && cupomCfg.valor !== undefined) {
          onlineConfig.cupomAtivo = cupomCfg.valor === true || cupomCfg.valor === 'true' || cupomCfg.valor?.ativo === true;
        } else {
          const { data: cupomSetting } = await window.cafeteriaSupabase
            .from('site_settings')
            .select('value')
            .eq('key', 'cupom_pedidos_publicos_ativo')
            .maybeSingle();
          if (cupomSetting && cupomSetting.value !== null && cupomSetting.value !== undefined) {
            onlineConfig.cupomAtivo = cupomSetting.value === true || cupomSetting.value === 'true';
          }
        }
      } catch (_) { }
    }

    await carregarDadosApoio();
    carregarCarrinhoCache();
    injetarUIAutoatendimento();
    conectarBotoesProdutos();

    if (activePedidoToken) {
      iniciarTrackingPedido(activePedidoToken);
      if (pedidoTokenUrl) {
        abrirModalTracking();
      }
    }

    await verificarEspetaculoHoje();
  }

  async function verificarEspetaculoHoje() {
    if (!window.cafeteriaSupabase || !window.theaterMode) return;
    try {
      const { data } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .select('chave, valor')
        .in('chave', ['espetaculo_ativo', 'espetaculo_nome', 'espetaculo_data', 'espetaculo_horario_intervalo']);

      const cfg = {};
      (data || []).forEach(r => {
        const val = typeof r.valor === 'string' ? r.valor.replace(/^"|"$/g, '') : r.valor;
        cfg[r.chave] = val;
      });

      if (window.theaterMode.isTheaterModeActive(cfg)) {
        espetaculoHojeConfig = cfg;
        const info = window.theaterMode.getTheaterIntervalInfo(cfg);
        const banner = document.getElementById('banner-espetaculo-intervalo');
        const tit = document.getElementById('banner-espetaculo-titulo');
        const desc = document.getElementById('banner-espetaculo-desc');
        const btn = document.getElementById('btn-banner-reservar-intervalo');

        if (banner) {
          if (tit) tit.textContent = `🎭 Hoje no Teatro: ${info.nome}!`;
          if (desc) desc.textContent = `Garanta seu café e lanche para o intervalo das ${info.horario} sem fila.`;
          banner.classList.remove('hidden');

          btn?.addEventListener('click', () => {
            reservandoParaIntervalo = true;
            window.__cafeteriaReservandoIntervalo = true;
            window.reavaliarCardapioFaixas?.();
            if (carrinho.length > 0) {
              abrirModalCarrinho();
            } else {
              cardapioShowToast(`⚡ Modo Intervalo Ativado! Adicione itens à sua sacola e eles já serão agendados para o intervalo das ${info.horario}.`, 'info');
              window.scrollTo({ top: 400, behavior: 'smooth' });
            }
          });
        }
      }
    } catch (e) {
      console.warn('Erro ao verificar modo espetaculo:', e);
    }
  }

  function cardapioShowToast(mensagem, tipo = 'info') {
    let container = document.getElementById('cardapio-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'cardapio-toast-container';
      container.style.cssText = 'position:fixed;bottom:1.25rem;left:50%;transform:translateX(-50%);z-index:10000;display:flex;flex-direction:column;gap:0.5rem;width:min(92vw,420px);pointer-events:none;';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = `cardapio-toast toast-${tipo}`;
    toast.setAttribute('role', 'status');
    const bgMap = {
      error: '#991b1b',
      warning: '#92400e',
      success: '#065f46',
      info: '#2c1e16'
    };
    toast.style.cssText = `background:${bgMap[tipo] || bgMap.info};color:#fff;padding:0.85rem 1.1rem;border-radius:12px;font-size:0.95rem;font-weight:600;box-shadow:0 10px 25px rgba(0,0,0,0.3);pointer-events:auto;text-align:center;`;
    toast.textContent = mensagem;
    container.appendChild(toast);
    setTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 4000);
  }
  window.cardapioShowToast = cardapioShowToast;

  function anunciarCardapioA11y(mensagem, assertivo = false) {
    const el = document.getElementById(assertivo ? 'cardapio-live-alert' : 'cardapio-live-announcer');
    if (!el) return;
    el.textContent = '';
    setTimeout(() => {
      el.textContent = mensagem;
    }, 50);
  }
  window.anunciarCardapioA11y = anunciarCardapioA11y;

  let activeCardapioTrap = null;

  function gerenciarAberturaModal(modalEl, triggerEl, onEscapeClose) {
    if (!modalEl) return;
    modalEl._triggerEl = triggerEl || document.activeElement;
    modalEl.classList.remove('hidden');

    if (activeCardapioTrap) {
      activeCardapioTrap();
      activeCardapioTrap = null;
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
    activeCardapioTrap = () => modalEl.removeEventListener('keydown', handleKeyDown);

    setTimeout(() => {
      const focusable = modalEl.querySelector('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
      if (focusable) focusable.focus();
    }, 30);
  }

  function gerenciarFechamentoModal(modalEl) {
    if (!modalEl) return;
    modalEl.classList.add('hidden');
    if (activeCardapioTrap) {
      activeCardapioTrap();
      activeCardapioTrap = null;
    }
    if (modalEl._triggerEl && typeof modalEl._triggerEl.focus === 'function') {
      try {
        modalEl._triggerEl.focus();
      } catch (_) { }
    }
    modalEl._triggerEl = null;
  }

  function cardapioConfirmSheet({ titulo = 'Confirmar', mensagem = '', textoConfirmar = 'Confirmar', textoCancelar = 'Cancelar' } = {}) {
    return new Promise((resolve) => {
      const triggerEl = document.activeElement;
      let modal = document.getElementById('cardapio-modal-confirm');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'cardapio-modal-confirm';
        modal.className = 'modal-overlay hidden';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'cardapio-confirm-title');
        modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.65);display:flex;align-items:flex-end;justify-content:center;z-index:10001;padding:1rem;';
        modal.innerHTML = `
          <div class="modal-card" style="background:#fff;color:#2c1e16;border-radius:16px;max-width:440px;width:100%;padding:1.25rem;box-shadow:0 15px 35px rgba(0,0,0,0.3);">
            <h3 id="cardapio-confirm-title" style="margin:0 0 0.5rem;font-size:1.15rem;"></h3>
            <p id="cardapio-confirm-msg" style="margin:0 0 1.25rem;font-size:0.95rem;color:#555;"></p>
            <div style="display:flex;gap:0.75rem;justify-content:flex-end;">
              <button type="button" id="cardapio-confirm-cancel" style="min-height:48px;padding:0 1.1rem;border-radius:10px;border:1px solid #ccc;background:#f8fafc;font-weight:600;cursor:pointer;"></button>
              <button type="button" id="cardapio-confirm-ok" style="min-height:48px;padding:0 1.25rem;border-radius:10px;border:none;background:#8b4513;color:#fff;font-weight:700;cursor:pointer;"></button>
            </div>
          </div>
        `;
        document.body.appendChild(modal);
      }
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'cardapio-confirm-title');

      const titleEl = modal.querySelector('#cardapio-confirm-title');
      const msgEl = modal.querySelector('#cardapio-confirm-msg');
      const btnCancel = modal.querySelector('#cardapio-confirm-cancel');
      const btnOk = modal.querySelector('#cardapio-confirm-ok');

      titleEl.textContent = titulo;
      msgEl.textContent = mensagem;
      btnCancel.textContent = textoCancelar;
      btnOk.textContent = textoConfirmar;

      const close = (val) => {
        gerenciarFechamentoModal(modal);
        modal.style.display = 'none';
        if (triggerEl && typeof triggerEl.focus === 'function') {
          try { triggerEl.focus(); } catch (_) { }
        }
        resolve(val);
      };

      btnCancel.onclick = () => close(false);
      btnOk.onclick = () => close(true);
      modal.onclick = (e) => {
        if (e.target === modal) close(false);
      };

      gerenciarAberturaModal(modal, triggerEl, () => close(false));
      modal.style.display = 'flex';
      setTimeout(() => { btnCancel.focus(); }, 40);
    });
  }
  window.cardapioConfirmSheet = cardapioConfirmSheet;

  function getCacheKeyCarrinho() {
    return isModoMesa && currentMesa ? `cafeteria_carrinho_${currentMesa.codigo}` : 'cafeteria_carrinho_online_retirada';
  }

  function exibirAvisoInvalido(msg) {
    const banner = document.createElement('div');
    banner.style.cssText = 'position:sticky; top:0; z-index:9999; background:#fffbeb; color:#92400e; padding:10px 16px; font-size:13px; font-weight:600; text-align:center; border-bottom:1px solid #fef3c7;';
    banner.textContent = msg;
    document.body.prepend(banner);
  }

  async function carregarDadosApoio() {
    try {
      const [{ data: adic }, { data: vinc }, { data: cats }, { data: prods }, { data: sugs }, { data: cGrupos }, { data: faixas }, { data: precos }] = await Promise.all([
        window.cafeteriaSupabase.from('adicionais').select('*').eq('ativo', true).order('ordem'),
        window.cafeteriaSupabase.from('v_adicionais_produto').select('*'),
        window.cafeteriaSupabase.from('categorias').select('*').eq('ativo', true).order('ordem'),
        window.cafeteriaSupabase.from('produtos').select('*').eq('ativo', true),
        window.cafeteriaSupabase.from('sugestoes_regras').select('*').eq('ativo', true).order('ordem'),
        window.cafeteriaSupabase.from('combo_grupos').select('*, opcoes:combo_grupo_opcoes(*)'),
        window.cafeteriaSupabase.from('faixas_horario').select('*').order('ordem'),
        window.cafeteriaSupabase.from('produto_precos_faixa').select('*')
      ]);
      allAdicionais = adic || [];
      allVinculosProduto = vinc || [];
      allCategorias = cats || [];
      allProdutos = prods || [];
      allSugestoesRegras = sugs || [];
      allFaixasHorario = faixas || [];
      allPrecosFaixa = precos || [];
      const combosProds = (prods || []).filter(p => p.tipo_montagem === 'combo');
      allCombos = combosProds.map(cp => ({
        ...cp,
        grupos: (cGrupos || []).filter(g => g.produto_combo_id === cp.id)
      }));
    } catch (err) {
      console.warn('Erro ao carregar dados de apoio para pedidos:', err);
    }
  }

  function carregarCarrinhoCache() {
    try {
      const raw = localStorage.getItem(getCacheKeyCarrinho());
      if (raw) carrinho = JSON.parse(raw);
      if (carrinho.length > 0 && !carrinhoIniciadoEm) {
        carrinhoIniciadoEm = localStorage.getItem(getCacheKeyCarrinho() + '_inicio') || new Date().toISOString();
      }
    } catch (e) {
      carrinho = [];
    }
  }

  function salvarCarrinhoCache() {
    if (carrinho.length > 0 && !carrinhoIniciadoEm) {
      carrinhoIniciadoEm = new Date().toISOString();
    } else if (carrinho.length === 0) {
      carrinhoIniciadoEm = null;
    }
    try {
      localStorage.setItem(getCacheKeyCarrinho(), JSON.stringify(carrinho));
      if (carrinhoIniciadoEm) {
        localStorage.setItem(getCacheKeyCarrinho() + '_inicio', carrinhoIniciadoEm);
      } else {
        localStorage.removeItem(getCacheKeyCarrinho() + '_inicio');
      }
    } catch (e) { }
    atualizarBarraCarrinho();
  }

  function getMaxAntecedenciaCarrinhoHoras() {
    let maxH = 0;
    let temEncomenda = false;
    carrinho.forEach((it) => {
      const p = allProdutos.find((x) => String(x.id) === String(it.produto_id));
      if (p) {
        const h = parseInt(p.antecedencia_min_horas || 0, 10);
        if (h > maxH) maxH = h;
        if (p.apenas_encomenda) temEncomenda = true;
      }
    });
    return { maxHoras: maxH, temApenasEncomenda: temEncomenda };
  }

  function obterHorarioFuncionamentoDia(dateObj) {
    const bh = onlineConfig.businessHours;
    const day = window.datasSP ? window.datasSP.diaSemanaSP(dateObj) : dateObj.getDay(); // 0=Dom, 1..4=Seg-Qui, 5=Sex, 6=Sab
    if (!bh) {
      if (day === 0) return { fechado: true };
      return { fechado: false, abertura: '08:00', fechamento: '20:00' };
    }

    // Suporte ao formato antigo com objetos aninhados (se houver)
    if (bh.seg_qui && typeof bh.seg_qui === 'object') {
      let cfg = null;
      if (day === 0) cfg = bh.dom;
      else if (day === 6) cfg = bh.sab;
      else if (day === 5) cfg = bh.sex;
      else cfg = bh.seg_qui;

      if (!cfg || cfg.fechado) return { fechado: true };
      return {
        fechado: false,
        abertura: cfg.abertura || '08:00',
        fechamento: cfg.fechamento || '20:00'
      };
    }

    // Formato canônico da tabela business_hours (CAF-000131 / RF04)
    if (day === 0 || day === 6) {
      if (!bh.sab_dom_ativo) {
        return { fechado: true };
      }
      return {
        fechado: false,
        abertura: bh.sab_dom_abre || '08:00',
        fechamento: bh.sab_dom_fecha || '20:00'
      };
    }

    if (day === 5) {
      return {
        fechado: false,
        abertura: bh.sex_abre || '08:00',
        fechamento: bh.sex_fecha || '20:00'
      };
    }

    // Segunda a Quinta (1, 2, 3, 4)
    return {
      fechado: false,
      abertura: bh.seg_qui_abre || '08:00',
      fechamento: bh.seg_qui_fecha || '20:00'
    };
  }

  function isLojaAbertaAgora() {
    const agora = new Date();
    const hDia = obterHorarioFuncionamentoDia(agora);
    if (hDia.fechado) return false;
    const [abH, abM] = hDia.abertura.split(':').map(Number);
    const [feH, feM] = hDia.fechamento.split(':').map(Number);

    let minAtual;
    if (window.datasSP?.formatarHoraSP) {
      const [hSP, mSP] = window.datasSP.formatarHoraSP(agora, false).split(':').map(Number);
      minAtual = hSP * 60 + mSP;
    } else {
      minAtual = agora.getHours() * 60 + agora.getMinutes();
    }
    const minAb = abH * 60 + abM;
    const minFe = feH * 60 + feM;
    return minAtual >= minAb && minAtual <= (minFe - 15);
  }

  function injetarUIAutoatendimento() {
    // 1. Banner Superior
    const banner = document.createElement('div');
    banner.className = 'mesa-qr-banner';
    banner.id = 'mesa-qr-banner';

    if (isModoMesa) {
      banner.innerHTML = `
        <div class="mesa-qr-banner__info">
          <span class="mesa-qr-banner__badge">Mesa ${currentMesa.codigo}</span>
          <span class="mesa-qr-banner__text">Autoatendimento pelo celular</span>
        </div>
        <div class="mesa-qr-banner__actions">
          <button type="button" class="mesa-qr-btn-action" id="btn-chamar-atendente-topo" title="Chamar um atendente até a sua mesa">
            🙋 Chamar Atendente
          </button>
          <button type="button" class="mesa-qr-btn-action" id="btn-pedir-conta-topo" title="Pedir fechamento da conta">
            🧾 Pedir a Conta
          </button>
          <button type="button" class="mesa-qr-btn-action hidden" id="btn-ver-tracking-topo" style="background:#c59b27; color:#1c1008; border-color:#c59b27;">
            📱 Ver Pedido
          </button>
        </div>
      `;
    } else {
      banner.innerHTML = `
        <div class="mesa-qr-banner__info">
          <span class="mesa-qr-banner__badge" style="background:#c59b27; color:#1c1008;">🛍️ Retirada & Encomendas</span>
          <span class="mesa-qr-banner__text">Peça online e retire no balcão sem fila (~${onlineConfig.tempoEstimadoMin} min ou agendado)</span>
        </div>
        <div class="mesa-qr-banner__actions">
          <button type="button" class="mesa-qr-btn-action hidden" id="btn-ver-tracking-topo" style="background:#c59b27; color:#1c1008; border-color:#c59b27;">
            📱 Acompanhar Meu Pedido
          </button>
        </div>
      `;
    }
    document.body.prepend(banner);

    document.getElementById('btn-chamar-atendente-topo')?.addEventListener('click', () => dispararChamado('atendente'));
    document.getElementById('btn-pedir-conta-topo')?.addEventListener('click', () => dispararChamado('conta'));
    document.getElementById('btn-ver-tracking-topo')?.addEventListener('click', () => abrirModalTracking());

    // 2. Barra Flutuante do Carrinho
    const barra = document.createElement('div');
    barra.className = 'barra-carrinho-cliente hidden';
    barra.id = 'barra-carrinho-cliente';
    barra.innerHTML = `
      <div class="barra-carrinho-cliente__info">
        <span class="barra-carrinho-cliente__count" id="carrinho-count-lbl">0 itens</span>
        <span class="barra-carrinho-cliente__total" id="carrinho-total-lbl">R$ 0,00</span>
      </div>
      <button type="button" class="barra-carrinho-cliente__btn" id="btn-abrir-carrinho">
        <span>${isModoMesa ? 'Ver Pedido' : 'Finalizar Retirada'}</span>
        <span>→</span>
      </button>
    `;
    document.body.appendChild(barra);
    document.getElementById('btn-abrir-carrinho')?.addEventListener('click', abrirModalCarrinho);

    // 3. Modal de Customização de Item
    const modalCustomizar = document.createElement('div');
    modalCustomizar.className = 'modal-cliente-overlay hidden';
    modalCustomizar.id = 'modal-customizar-item';
    modalCustomizar.setAttribute('role', 'dialog');
    modalCustomizar.setAttribute('aria-modal', 'true');
    modalCustomizar.setAttribute('aria-labelledby', 'modal-cust-titulo');
    modalCustomizar.innerHTML = `
      <div class="modal-cliente-card">
        <div class="modal-cliente-header">
          <h3 id="modal-cust-titulo">Adicionar Item</h3>
          <button type="button" class="modal-cliente-close" id="modal-cust-close" aria-label="Fechar personalização">✕</button>
        </div>
        <div class="modal-cliente-body" id="modal-cust-body"></div>
        <div class="modal-cliente-footer">
          <div class="qty-control">
            <button type="button" id="btn-cust-qty-dec" aria-label="Diminuir quantidade">−</button>
            <span id="cust-qty-val" aria-live="polite">1</span>
            <button type="button" id="btn-cust-qty-inc" aria-label="Aumentar quantidade">+</button>
          </div>
          <button type="button" class="btn btn--primary" id="btn-cust-adicionar" style="flex:1; height:44px; font-weight:700;">
            Adicionar ao Pedido
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(modalCustomizar);
    document.getElementById('modal-cust-close')?.addEventListener('click', fecharModalCustomizar);

    // 4. Modal Carrinho
    const savedNome = escapeHtml(localStorage.getItem('cafeteria_cliente_nome') || '');
    const savedTel = escapeHtml(localStorage.getItem('cafeteria_cliente_telefone') || '');
    const mesaCodigoSafe = currentMesa && currentMesa.codigo ? escapeHtml(currentMesa.codigo) : '';

    const modalCarrinho = document.createElement('div');
    modalCarrinho.className = 'modal-cliente-overlay hidden';
    modalCarrinho.id = 'modal-carrinho-cliente';
    modalCarrinho.setAttribute('role', 'dialog');
    modalCarrinho.setAttribute('aria-modal', 'true');
    modalCarrinho.setAttribute('aria-labelledby', 'modal-carrinho-titulo');
    modalCarrinho.innerHTML = `
      <div class="modal-cliente-card">
        <div class="modal-cliente-header">
          <h3 id="modal-carrinho-titulo">${isModoMesa ? `Seu Pedido — Mesa ${mesaCodigoSafe}` : '🛍️ Pedido para Retirada no Balcão'}</h3>
          <button type="button" class="modal-cliente-close" id="modal-carrinho-close" aria-label="Fechar carrinho">✕</button>
        </div>
        <div class="modal-cliente-body">
          <div id="carrinho-itens-lista"></div>
          <div id="bloco-sugestoes-carrinho"></div>
          
          <div style="margin-top:16px; padding-top:16px; border-top:1px solid #cbd5e1;">
            <label style="display:block; font-size:13px; font-weight:700; color:#1e293b; margin-bottom:4px;">
              Seu Nome (para identificação) *
            </label>
            <input type="text" id="input-cliente-nome" class="form-control" value="${savedNome}" placeholder="Ex: Lucas, Mariana..." style="width:100%; padding:10px; font-size:14px; border:1px solid #cbd5e1; border-radius:8px; margin-bottom:12px;" required />
            <div id="box-cashback-fidelidade" style="display:none; font-size:12px; color:#15803d; background:#f0fdf4; border:1px solid #bbf7d0; padding:8px 10px; border-radius:6px; margin-bottom:12px; font-weight:600;"></div>

            ${isModoOnline ? `
              <label style="display:block; font-size:13px; font-weight:700; color:#1e293b; margin-bottom:4px;">
                Seu WhatsApp com DDD *
              </label>
              <input type="tel" id="input-cliente-telefone" class="form-control" value="${savedTel}" placeholder="Ex: (51) 99999-9999" style="width:100%; padding:10px; font-size:14px; border:1px solid #cbd5e1; border-radius:8px; margin-bottom:12px;" required />

              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px; margin-bottom:12px;">
                <label style="display:block; font-size:13px; font-weight:700; color:#1e293b; margin-bottom:8px;">
                  Horário para Retirada no Balcão *
                </label>
                <div style="display:flex; gap:8px; margin-bottom:10px;">
                  <label style="flex:1; display:flex; align-items:center; gap:6px; padding:8px 10px; border:1px solid #cbd5e1; border-radius:8px; background:#fff; cursor:pointer; font-size:13px; font-weight:600;" id="lbl-modo-imediato">
                    <input type="radio" name="modo_retirada_radio" value="imediato" checked />
                    <span>⚡ O quanto antes (~${onlineConfig.tempoEstimadoMin} min)</span>
                  </label>
                  <label style="flex:1; display:flex; align-items:center; gap:6px; padding:8px 10px; border:1px solid #cbd5e1; border-radius:8px; background:#fff; cursor:pointer; font-size:13px; font-weight:600;" id="lbl-modo-agendado">
                    <input type="radio" name="modo_retirada_radio" value="agendado" />
                    <span>📅 Agendar / Encomenda</span>
                  </label>
                </div>

                <div id="aviso-antecedencia-carrinho" style="display:none; font-size:12px; color:#b45309; background:#fffbeb; border:1px solid #fde68a; padding:6px 10px; border-radius:6px; margin-bottom:8px;"></div>

                <div id="box-agendamento-online" style="display:none; gap:8px; flex-wrap:wrap;">
                  <div style="flex:1; min-width:135px;">
                    <label style="font-size:12px; color:#475569; display:block; margin-bottom:3px;">Data da Retirada</label>
                    <input type="date" id="input-retirada-data" class="form-control" style="width:100%; padding:8px; font-size:13px; border:1px solid #cbd5e1; border-radius:6px;" />
                  </div>
                  <div style="flex:1; min-width:135px;">
                    <label style="font-size:12px; color:#475569; display:block; margin-bottom:3px;">Janela (15 min)</label>
                    <select id="select-retirada-hora" class="form-control" style="width:100%; padding:8px; font-size:13px; border:1px solid #cbd5e1; border-radius:6px;">
                      <option value="">Selecione a data...</option>
                    </select>
                  </div>
                </div>

                <div style="margin-top:10px; margin-bottom:12px;">
                  <label style="font-size:12px; font-weight:700; color:#475569; display:block; margin-bottom:6px;">Forma de Pagamento</label>
                  <div style="display:flex; gap:10px;">
                    <label style="flex:1; display:flex; align-items:center; gap:6px; padding:10px; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer; font-size:13px; background:#f8fafc;">
                      <input type="radio" name="forma-pagamento-online" value="pix" checked />
                      <span>⚡ Pix Online</span>
                    </label>
                    <label style="flex:1; display:flex; align-items:center; gap:6px; padding:10px; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer; font-size:13px; background:#f8fafc;">
                      <input type="radio" name="forma-pagamento-online" value="balcao" />
                      <span>🏬 Pagar no Balcão</span>
                    </label>
                  </div>
                </div>
              </div>

              <div class="pedido-online-aviso-privacidade" style="font-size:12px; color:#475569; margin-bottom:10px; line-height:1.4; background:#f1f5f9; padding:8px 10px; border-radius:6px;">
                ℹ️ Seus dados (nome e WhatsApp) são usados exclusivamente para confirmação, histórico e entrega do seu pedido, conforme nossa <a href="/privacidade.html" target="_blank" rel="noopener" style="color:#0284c7; text-decoration:underline;">Política de Privacidade</a>.
              </div>

              <label style="display:flex; align-items:flex-start; gap:8px; font-size:12px; color:#475569; margin-bottom:12px; cursor:pointer;">
                <input type="checkbox" id="check-marketing-online" style="margin-top:2px;" />
                <span>Quero receber novidades e promoções da Cafeteria do Teatro pelo WhatsApp (opcional).</span>
              </label>
            ` : ''}

            <label style="display:block; font-size:13px; font-weight:700; color:#1e293b; margin-bottom:4px;">
              Observações Gerais (opcional)
            </label>
            <input type="text" id="input-cliente-obs" class="form-control" placeholder="Ex: Guardanapos extras, adoçante..." style="width:100%; padding:10px; font-size:14px; border:1px solid #cbd5e1; border-radius:8px;" />
          </div>

          <div id="container-cupom-cliente" style="margin-top:14px; padding:10px; background:#f8fafc; border-radius:8px; border:1px dashed #cbd5e1;">
            <label style="display:block; font-size:12px; font-weight:700; color:#334155; margin-bottom:6px;">
              🎟️ Tem um cupom de desconto? (Opcional)
            </label>
            <div style="display:flex; gap:8px;">
              <input type="text" id="input-cupom-cliente" class="form-control" placeholder="CÓDIGO" style="flex:1; text-transform:uppercase; padding:6px 10px; font-size:13px; border:1px solid #cbd5e1; border-radius:6px;" />
              <button type="button" id="btn-aplicar-cupom-cliente" class="btn btn--secondary" style="padding:6px 14px; font-size:13px; font-weight:700; cursor:pointer;">Aplicar</button>
            </div>
            <div id="cupom-feedback-cliente" style="font-size:12px; margin-top:5px; font-weight:600; display:none;"></div>
          </div>

          <div style="margin-top:14px; padding:12px; background:#fff; border-radius:8px; border:1px solid #e2e8f0;">
            <div id="carrinho-desconto-row" style="display:none; justify-content:space-between; align-items:center; margin-bottom:6px; font-size:14px; color:#15803d; font-weight:600;">
              <span id="carrinho-desconto-lbl">Desconto Cupom:</span>
              <strong id="carrinho-modal-desconto-lbl">- R$ 0,00</strong>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span style="font-weight:700; color:#475569;">Total do Pedido:</span>
              <strong id="carrinho-modal-total-lbl" style="font-size:20px; color:#1c1008;">R$ 0,00</strong>
            </div>
          </div>
        </div>
        <div class="modal-cliente-footer">
          <button type="button" class="btn btn--primary" id="btn-enviar-pedido-cliente" style="width:100%; height:46px; font-size:15px; font-weight:700;">
            ${isModoMesa ? '🚀 Enviar Pedido para o Atendente' : '🛍️ Confirmar Pedido para Retirada'}
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(modalCarrinho);
    if (!onlineConfig.cupomAtivo) {
      document.getElementById('container-cupom-cliente')?.remove();
    }
    document.getElementById('modal-carrinho-close')?.addEventListener('click', fecharModalCarrinho);
    document.getElementById('btn-enviar-pedido-cliente')?.addEventListener('click', enviarPedidoFinal);

    document.getElementById('btn-aplicar-cupom-cliente')?.addEventListener('click', async () => {
      const code = (document.getElementById('input-cupom-cliente')?.value || '').trim();
      const fb = document.getElementById('cupom-feedback-cliente');
      if (!code) {
        if (fb) {
          fb.textContent = 'Informe o código do cupom.';
          fb.style.color = '#dc2626';
          fb.style.display = 'block';
        }
        return;
      }

      const subtotal = carrinho.reduce((sum, it) => sum + (it.quantidade * it.preco_unitario), 0);
      const validator = window.couponValidator;
      const sb = window.cafeteriaSupabase || window.supabaseClient;

      let res = null;
      if (validator && sb) {
        res = await validator.validateCouponWithSupabase(sb, code, subtotal);
      } else {
        res = { valid: false, message: 'Serviço de cupons temporariamente indisponível.' };
      }

      if (res && res.valid) {
        cupomAplicado = res;
        if (fb) {
          fb.textContent = `🎉 ${res.message} (- R$ ${res.desconto_calculado.toFixed(2).replace('.', ',')})`;
          fb.style.color = '#15803d';
          fb.style.display = 'block';
        }
      } else {
        cupomAplicado = null;
        if (fb) {
          fb.textContent = `❌ ${res ? res.message : 'Cupom inválido.'}`;
          fb.style.color = '#dc2626';
          fb.style.display = 'block';
        }
      }
      atualizarTotaisCarrinhoCliente();
    });

    if (isModoOnline) {
      document.querySelectorAll('input[name="modo_retirada_radio"]').forEach((r) => {
        r.addEventListener('change', atualizarModoRetiradaUI);
      });
      document.getElementById('input-retirada-data')?.addEventListener('change', carregarOpcoesJanelasData);
    }

    // 5. Modal Tracking do Pedido
    const modalTracking = document.createElement('div');
    modalTracking.className = 'modal-cliente-overlay hidden';
    modalTracking.id = 'modal-tracking-pedido';
    modalTracking.setAttribute('role', 'dialog');
    modalTracking.setAttribute('aria-modal', 'true');
    modalTracking.setAttribute('aria-labelledby', 'modal-tracking-titulo');
    modalTracking.innerHTML = `
      <div class="modal-cliente-card">
        <div class="modal-cliente-header">
          <h3 id="modal-tracking-titulo">Acompanhamento do Pedido</h3>
          <button type="button" class="modal-cliente-close" id="modal-tracking-close" aria-label="Fechar acompanhamento do pedido">✕</button>
        </div>
        <div class="modal-cliente-body" id="modal-tracking-body">
          <div class="status-tracker-box">
            <div id="tracking-status-badge" class="status-badge-live aguardando">
              <span class="pulsing-dot"></span>
              <span id="tracking-status-txt">Aguardando aprovação do atendente...</span>
            </div>
            <p id="tracking-status-desc" style="font-size:13px; color:#64748b; margin:0;">
              Seu pedido foi recebido no balcão e será confirmado em instantes.
            </p>
          </div>

          <div style="background:#fff; border-radius:10px; padding:14px; border:1px solid #e2e8f0; margin-bottom:14px;">
            <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
              <span style="font-size:13px; color:#64748b;">Identificação</span>
              <strong id="tracking-mesa-lbl">${isModoMesa ? currentMesa.codigo : 'Retirada no Balcão'}</strong>
            </div>
            <div id="tracking-retirada-row" style="display:none; justify-content:space-between; margin-bottom:8px;">
              <span style="font-size:13px; color:#64748b;">Horário Previsto</span>
              <strong id="tracking-retirada-lbl" style="color:#0f766e;">--:--</strong>
            </div>
            <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
              <span style="font-size:13px; color:#64748b;">Total</span>
              <strong id="tracking-total-lbl">R$ 0,00</strong>
            </div>
            <div id="tracking-itens-lista" style="font-size:13px; color:#334155; border-top:1px dashed #cbd5e1; padding-top:8px;"></div>
          </div>

          <!-- CAF-000123: Pagamento Pix Online com Confirmação Automática -->
          <div id="tracking-pix-box" style="display:none; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:10px; padding:12px; margin-bottom:14px; text-align:center;">
            <div style="font-size:12px; font-weight:700; color:#166534; margin-bottom:6px; display:flex; justify-content:space-between; align-items:center;">
              <span>⚡ Pagamento Pix Online</span>
              <span id="tracking-pix-timer" style="font-family:monospace; font-weight:700; color:#b45309;">--:--</span>
            </div>
            <div id="tracking-pix-qr" style="display:flex; justify-content:center; margin:8px 0; min-height:160px; align-items:center;"></div>
            <div id="tracking-pix-status" style="font-size:12px; font-weight:600; color:#15803d; margin-bottom:6px;">Aguardando pagamento...</div>
            <div id="tracking-pix-fallback-aviso" style="display:none; font-size:11px; color:#b45309; background:#fffbeb; padding:4px 8px; border-radius:4px; margin-bottom:6px;">Pix Chave Padrão (conferência no balcão).</div>
            <div style="display:flex; gap:6px; justify-content:center;">
              <button type="button" id="btn-tracking-copiar-pix" class="btn btn--outline-dark" style="font-size:12px; padding:6px 12px;">📋 Copiar Pix</button>
              <button type="button" id="btn-tracking-regenerar-pix" class="btn btn--outline-dark" style="display:none; font-size:12px; padding:6px 12px;">🔄 Gerar Novo</button>
            </div>
          </div>

          <!-- CAF-000147: Aviso de Pedido Pronto por Web Push (Opt-in LGPD) -->
          <div id="tracking-push-box" style="display:none; background:#f8fafc; border:1px solid #cbd5e1; border-radius:10px; padding:12px; margin-bottom:14px;">
            <div id="tracking-push-ios-aviso" style="display:none; font-size:13px; color:#334155;">
              📲 <strong>Adicione à Tela de Início para receber o aviso</strong> quando seu pedido ficar pronto.
            </div>
            <div id="tracking-push-controls" style="display:none;">
              <div style="display:flex; flex-direction:column; gap:8px;">
                <button type="button" id="btn-ativar-push-pedido" class="btn btn--primary" style="width:100%; font-size:13px; padding:9px 14px;">
                  🔔 Avisar quando ficar pronto
                </button>
                <button type="button" id="btn-cancelar-push-pedido" class="btn btn--outline-dark" style="display:none; width:100%; font-size:12px; padding:6px 12px;">
                  Cancelar aviso
                </button>
                <p id="tracking-push-consent" style="font-size:11px; color:#64748b; margin:0; line-height:1.35;">
                  Uso exclusivo para avisar sobre o preparo deste pedido (sem marketing). Você pode cancelar a qualquer momento.
                </p>
              </div>
            </div>
          </div>

          <!-- CAF-000042: Botão de Avaliação quando concluído/entregue -->
          <div id="tracking-avaliacao-cta" style="display:none; background:#fffbeb; border:1px solid #fde68a; border-radius:10px; padding:12px; text-align:center; margin-bottom:12px;">
            <div style="font-weight:700; color:#92400e; margin-bottom:6px;">⭐ O que achou do seu pedido?</div>
            <a id="link-avaliar-pedido" href="#" class="btn btn--primary" style="display:inline-block; padding:8px 16px; font-size:13px; text-decoration:none;">
              Avaliar Pedido e Atendimento
            </a>
          </div>
        </div>
        <div class="modal-cliente-footer">
          <button type="button" class="btn btn--outline-dark" id="btn-novo-pedido-tracking" style="flex:1;">
            Fazer Outro Pedido
          </button>
          <button type="button" class="btn btn--primary" id="btn-fechar-tracking" style="flex:1;">
            Entendido
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(modalTracking);
    document.getElementById('modal-tracking-close')?.addEventListener('click', () => {
      if (onlinePixMonitor) {
        onlinePixMonitor.stop();
        onlinePixMonitor = null;
      }
      modalTracking.classList.add('hidden');
    });
    document.getElementById('btn-fechar-tracking')?.addEventListener('click', () => {
      if (onlinePixMonitor) {
        onlinePixMonitor.stop();
        onlinePixMonitor = null;
      }
      modalTracking.classList.add('hidden');
    });
    document.getElementById('btn-novo-pedido-tracking')?.addEventListener('click', () => {
      if (onlinePixMonitor) {
        onlinePixMonitor.stop();
        onlinePixMonitor = null;
      }
      modalTracking.classList.add('hidden');
    });

    document.getElementById('btn-ativar-push-pedido')?.addEventListener('click', async () => {
      if (!activePedidoToken || !window.WebPushCliente) return;
      const btn = document.getElementById('btn-ativar-push-pedido');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Ativando aviso...';
      }
      try {
        const res = await window.WebPushCliente.ativarAvisoPushPedido({
          pedidoToken: activePedidoToken,
          supabaseClient: window.cafeteriaSupabase || window.supabaseClient,
          dbClientePedido: window.cafeteriaDB?.clientePedido
        });
        if (res && res.ok) {
          atualizarUiPushTracking(null, activePedidoToken);
          cardapioShowToast('Aviso ativado para este pedido!', 'success');
        } else if (res?.motivo === 'ios_sem_pwa') {
          atualizarUiPushTracking(null, activePedidoToken);
        } else if (res?.motivo === 'permissao_negada') {
          atualizarUiPushTracking(null, activePedidoToken);
          cardapioShowToast('Permissão de notificação não concedida. O acompanhamento segue ativo na tela.', 'info');
        } else {
          atualizarUiPushTracking(null, activePedidoToken);
          cardapioShowToast('Não foi possível ativar o aviso agora. O acompanhamento segue ativo na tela.', 'warning');
        }
      } catch (err) {
        console.warn('Erro ao ativar Web Push:', err);
        atualizarUiPushTracking(null, activePedidoToken);
        cardapioShowToast('Erro ao ativar aviso: ' + (err.message || 'Tente novamente'), 'error');
      }
    });

    document.getElementById('btn-cancelar-push-pedido')?.addEventListener('click', async () => {
      if (!activePedidoToken || !window.WebPushCliente) return;
      try {
        await window.WebPushCliente.desativarAvisoPushPedido({
          pedidoToken: activePedidoToken,
          supabaseClient: window.cafeteriaSupabase || window.supabaseClient,
          dbClientePedido: window.cafeteriaDB?.clientePedido
        });
        atualizarUiPushTracking(null, activePedidoToken);
        cardapioShowToast('Aviso de notificação cancelado.', 'info');
      } catch (err) {
        console.warn('Erro ao cancelar Web Push:', err);
        cardapioShowToast('Erro ao cancelar aviso: ' + (err.message || 'Tente novamente'), 'error');
      }
    });

    atualizarBarraCarrinho();
  }

  async function atualizarModoRetiradaUI() {
    if (!isModoOnline) return;
    const radioImediato = document.querySelector('input[name="modo_retirada_radio"][value="imediato"]');
    const radioAgendado = document.querySelector('input[name="modo_retirada_radio"][value="agendado"]');
    const boxAgendamento = document.getElementById('box-agendamento-online');
    const avisoBox = document.getElementById('aviso-antecedencia-carrinho');
    const dataInput = document.getElementById('input-retirada-data');
    if (!radioImediato || !radioAgendado || !boxAgendamento || !dataInput) return;

    const { maxHoras, temApenasEncomenda } = getMaxAntecedenciaCarrinhoHoras();
    const abertaAgora = isLojaAbertaAgora();

    if (temApenasEncomenda || maxHoras > 0 || !abertaAgora) {
      radioImediato.disabled = true;
      radioAgendado.checked = true;
      if (avisoBox) {
        avisoBox.style.display = 'block';
        if (temApenasEncomenda || maxHoras > 0) {
          avisoBox.textContent = `📅 Seu carrinho contém item sob encomenda que requer antecedência mínima de ${maxHoras || 24}h. Selecione data e horário.`;
        } else {
          avisoBox.textContent = '🕒 A cafeteria está fora do horário imediato no momento. Agende seu pedido para retirada!';
        }
      }
    } else {
      radioImediato.disabled = false;
      if (avisoBox) avisoBox.style.display = 'none';
    }

    const isAgendado = radioAgendado.checked;
    boxAgendamento.style.display = isAgendado ? 'flex' : 'none';

    if (isAgendado) {
      const minDate = new Date(Date.now() + maxHoras * 3600 * 1000);
      const yyyy = minDate.getFullYear();
      const mm = String(minDate.getMonth() + 1).padStart(2, '0');
      const dd = String(minDate.getDate()).padStart(2, '0');
      const minIso = `${yyyy}-${mm}-${dd}`;
      dataInput.min = minIso;
      if (!dataInput.value || dataInput.value < minIso) {
        dataInput.value = minIso;
      }
      await carregarOpcoesJanelasData();
    }
  }

  async function carregarOpcoesJanelasData() {
    const dataInput = document.getElementById('input-retirada-data');
    const selectHora = document.getElementById('select-retirada-hora');
    if (!dataInput || !selectHora || !dataInput.value) return;

    const dataIso = dataInput.value;
    selectHora.innerHTML = '<option value="">Carregando horários...</option>';

    const dataRef = new Date(`${dataIso}T12:00:00-03:00`);
    const hDia = obterHorarioFuncionamentoDia(dataRef);

    if (hDia.fechado) {
      selectHora.innerHTML = '<option value="">Fechado neste dia da semana</option>';
      return;
    }

    // Consulta ocupação de janelas no banco
    let ocupacao = {};
    let limite = onlineConfig.limiteJanela || 5;
    try {
      const res = await window.cafeteriaDB.clientePedido.consultarJanelasOnline(dataIso);
      if (res) {
        ocupacao = res.ocupacao || {};
        limite = res.limite_janela || limite;
      }
    } catch (e) {
      console.warn('Falha ao consultar ocupação de janelas:', e);
    }

    const { maxHoras } = getMaxAntecedenciaCarrinhoHoras();
    const minTimestamp = Date.now() + Math.max(15 * 60 * 1000, maxHoras * 3600 * 1000);

    const [abH, abM] = hDia.abertura.split(':').map(Number);
    const [feH, feM] = hDia.fechamento.split(':').map(Number);
    const startMin = abH * 60 + abM;
    const endMin = feH * 60 + feM - 15;

    const opcoes = [];
    for (let m = startMin; m <= endMin; m += 15) {
      const hh = String(Math.floor(m / 60)).padStart(2, '0');
      const mm = String(m % 60).padStart(2, '0');
      const slotStr = `${hh}:${mm}`;
      const slotTimestamp = new Date(`${dataIso}T${slotStr}:00-03:00`).getTime();
      if (slotTimestamp < minTimestamp) continue;

      const qtdOcupada = Number(ocupacao[slotStr] || 0);
      const lotado = qtdOcupada >= limite;
      opcoes.push({ slotStr, lotado, qtdOcupada });
    }

    if (opcoes.length === 0) {
      selectHora.innerHTML = '<option value="">Sem horários disponíveis nesta data (escolha outro dia)</option>';
      return;
    }

    selectHora.innerHTML = opcoes.map((o) =>
      `<option value="${o.slotStr}" ${o.lotado ? 'disabled' : ''}>${o.slotStr} ${o.lotado ? '(Horário lotado)' : ''}</option>`
    ).join('');
  }

  function conectarBotoesProdutos() {
    function injetarBotoes() {
      const cards = document.querySelectorAll('.produto-card, .combo-card');
      cards.forEach(card => {
        if (card.querySelector('.btn-pedir-item')) return;

        const isEsgotado = card.classList.contains('produto-esgotado');
        const nomeEl = card.querySelector('.produto-card__name, .combo-card__title');
        if (!nomeEl) return;
        const nome = nomeEl.textContent.trim();

        const produto = allProdutos.find(p => p.nome.trim().toLowerCase() === nome.toLowerCase());
        if (!produto) return;

        // Se está na mesa e o produto é "Só por encomenda", não oferece na mesa
        if (isModoMesa && produto.apenas_encomenda) {
          return;
        }

        // Badge de encomenda/antecedência
        if (produto.apenas_encomenda || Number(produto.antecedencia_min_horas || 0) > 0) {
          const h = Number(produto.antecedencia_min_horas || 24);
          const badgeEnc = document.createElement('div');
          badgeEnc.style.cssText = 'font-size:11px; font-weight:700; color:#b45309; background:#fffbeb; border:1px solid #fde68a; border-radius:4px; padding:2px 6px; display:inline-block; margin-top:4px;';
          badgeEnc.textContent = `📅 Encomenda (${h}h antecedência)`;
          nomeEl.parentElement?.appendChild(badgeEnc);
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-pedir-item';
        btn.innerHTML = isEsgotado ? 'Esgotado' : (produto.apenas_encomenda ? '📅 Encomendar' : '＋ Pedir');
        btn.disabled = isEsgotado;
        const precoFmt = `R$ ${Number(produto.preco || 0).toFixed(2).replace('.', ',')}`;
        btn.setAttribute('aria-label', isEsgotado ? `${produto.nome}, ${precoFmt}, esgotado` : `Pedir ${produto.nome}, ${precoFmt}`);

        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          abrirModalCustomizar(produto, btn);
        });

        if (!card.dataset.keyboardBound) {
          card.dataset.keyboardBound = 'true';
          card.addEventListener('keydown', (e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !isEsgotado) {
              e.preventDefault();
              abrirModalCustomizar(produto, card);
            }
          });
        }

        const footer = card.querySelector('.produto-card__footer, .combo-card__footer, .produto-card__body');
        if (footer) {
          footer.appendChild(btn);
        }
      });
    }

    injetarBotoes();
    const obs = new MutationObserver(injetarBotoes);
    const root = document.getElementById('cardapio-root');
    if (root) obs.observe(root, { childList: true, subtree: true });
  }

  let itemSendoCustomizado = null;
  let customizacaoState = {
    quantidade: 1,
    adicionaisSelecionados: [],
    saboresSelecionados: [],
    observacoes: ''
  };

  function abrirModalCustomizar(produto, triggerEl) {
    itemSendoCustomizado = produto;
    customizacaoState = {
      quantidade: 1,
      adicionaisSelecionados: [],
      saboresSelecionados: [],
      observacoes: ''
    };

    // CAF-000069: Registrar visualização de detalhes do produto
    if (window.cafeteriaMenuAnalytics && produto) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
        canal: isModoMesa ? 'mesa' : (isModoOnline ? 'retirada' : 'vitrine'),
        tipoEvento: 'view_item',
        produtoId: produto.id,
        produtoNome: produto.nome,
        valor: produto.preco
      });
    }

    const modal = document.getElementById('modal-customizar-item');
    const titulo = document.getElementById('modal-cust-titulo');
    const body = document.getElementById('modal-cust-body');
    const qtyVal = document.getElementById('cust-qty-val');

    titulo.textContent = produto.nome;
    qtyVal.textContent = '1';

    const permitidosIds = allVinculosProduto
      .filter(v => v.produto_id === produto.id)
      .map(v => v.adicional_id);

    const adicionaisDisponiveis = permitidosIds.length > 0
      ? allAdicionais.filter(a => permitidosIds.includes(a.id))
      : allAdicionais;

    let alergHtml = '';
    const isRevisado = window.AlergenicosUtils ? window.AlergenicosUtils.isProdutoRevisado(produto) : true;
    if (!isRevisado) {
      alergHtml = `
        <div class="alerg-aviso-nao-revisado" role="status" style="margin-bottom:12px;">
          <span aria-hidden="true">⚠️</span>
          <span>Informação de alergênicos não disponível. Pergunte ao atendente.</span>
        </div>
      `;
    } else if (window.AlergenicosUtils) {
      const selos = window.AlergenicosUtils.renderSelosHtml(produto.alergenicos || []);
      const aviso = window.AlergenicosUtils.renderAvisoContaminacaoHtml(produto.contaminacao_cruzada_aviso);
      alergHtml = `
        <div id="cust-modal-selos" style="margin-bottom:8px;">${selos}</div>
        <div id="cust-modal-aviso" style="margin-bottom:12px;">${aviso}</div>
      `;
    }

    let html = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <span style="font-size:14px; color:#64748b;">Preço base:</span>
        <strong style="font-size:18px; color:#1c1008;">R$ ${Number(produto.preco || 0).toFixed(2).replace('.', ',')}</strong>
      </div>
      <p style="font-size:13px; color:#475569; margin-bottom:12px;">${produto.descricao || ''}</p>
      ${alergHtml}
    `;

    if (produto.tipo_montagem === 'meio_a_meio') {
      const saboresDisponiveis = allProdutos.filter(p => p.categoria_id === produto.categoria_id && p.id !== produto.id && p.disponivel !== false);
      html += `
        <div style="margin-bottom:16px;">
          <label style="font-size:13px; font-weight:700; color:#1e293b; display:block; margin-bottom:6px;">Escolha o 1º Sabor (Metade):</label>
          <select id="cust-sabor-1" class="form-control" style="width:100%; padding:8px; border-radius:8px; border:1px solid #cbd5e1;">
            <option value="">Selecione...</option>
            ${saboresDisponiveis.map(s => `<option value="${s.id}">½ ${s.nome} (+ R$ ${(s.preco * 0.5).toFixed(2)})</option>`).join('')}
          </select>

          <label style="font-size:13px; font-weight:700; color:#1e293b; display:block; margin-top:10px; margin-bottom:6px;">Escolha o 2º Sabor (Metade):</label>
          <select id="cust-sabor-2" class="form-control" style="width:100%; padding:8px; border-radius:8px; border:1px solid #cbd5e1;">
            <option value="">Selecione...</option>
            ${saboresDisponiveis.map(s => `<option value="${s.id}">½ ${s.nome} (+ R$ ${(s.preco * 0.5).toFixed(2)})</option>`).join('')}
          </select>
        </div>
      `;
    }

    if (adicionaisDisponiveis.length > 0) {
      html += `
        <div style="margin-bottom:16px;">
          <label style="font-size:13px; font-weight:700; color:#1e293b; display:block; margin-bottom:6px;">Adicionais & Opcionais:</label>
          <div class="adicionais-list-cliente">
            ${adicionaisDisponiveis.map(a => `
              <label class="adicional-item-label">
                <span style="font-size:13px; font-weight:600; color:#334155;">
                  <input type="checkbox" value="${a.id}" data-preco="${a.preco}" class="cust-check-adic" />
                  &nbsp; ${a.nome}
                </span>
                <span style="font-size:13px; font-weight:700; color:#c59b27;">+ R$ ${Number(a.preco).toFixed(2).replace('.', ',')}</span>
              </label>
            `).join('')}
          </div>
        </div>
      `;
    }

    html += `
      <div style="margin-bottom:10px;">
        <label for="cust-obs" style="font-size:13px; font-weight:700; color:#1e293b; display:block; margin-bottom:4px;">Observações para o preparo:</label>
        <textarea id="cust-obs" class="form-control" placeholder="Ex: Sem açúcar, leite vegetal, gelo à parte..." style="width:100%; height:60px; padding:8px; font-size:13px; border-radius:8px; border:1px solid #cbd5e1;"></textarea>
      </div>
    `;

    body.innerHTML = html;

    body.querySelectorAll('.cust-check-adic').forEach(chk => {
      chk.addEventListener('change', recalcularPrecoBotaoCustomizar);
    });

    const obsInput = document.getElementById('cust-obs');
    if (obsInput) {
      obsInput.addEventListener('input', (e) => {
        customizacaoState.observacoes = e.target.value.trim();
      });
    }

    recalcularPrecoBotaoCustomizar();
    gerenciarAberturaModal(modal, triggerEl, () => fecharModalCustomizar());
  }

  function recalcularPrecoBotaoCustomizar() {
    if (!itemSendoCustomizado) return;
    let base = Number(itemSendoCustomizado.preco || 0);

    const s1 = document.getElementById('cust-sabor-1')?.value;
    const s2 = document.getElementById('cust-sabor-2')?.value;
    if (itemSendoCustomizado.tipo_montagem === 'meio_a_meio') {
      base = 0;
      if (s1) {
        const prodS1 = allProdutos.find(p => p.id === s1);
        if (prodS1) base += Number(prodS1.preco) * 0.5;
      }
      if (s2) {
        const prodS2 = allProdutos.find(p => p.id === s2);
        if (prodS2) base += Number(prodS2.preco) * 0.5;
      }
    }

    let adicionaisTotal = 0;
    document.querySelectorAll('.cust-check-adic:checked').forEach(chk => {
      adicionaisTotal += Number(chk.dataset.preco || 0);
    });

    const unitario = base + adicionaisTotal;
    const total = unitario * customizacaoState.quantidade;

    // Recalcula alergênicos combinados se adicionais forem marcados (CAF-000152 CA07)
    if (window.AlergenicosUtils && window.AlergenicosUtils.isProdutoRevisado(itemSendoCustomizado)) {
      const checks = document.querySelectorAll('.cust-check-adic:checked');
      const selecionados = Array.from(checks).map(chk => {
        const adic = allAdicionais.find(a => String(a.id) === String(chk.value));
        return adic || { id: chk.value };
      });
      const combinados = window.AlergenicosUtils.calcularAlergenicosCombinados(itemSendoCustomizado.alergenicos || [], selecionados);
      const selosEl = document.getElementById('cust-modal-selos');
      if (selosEl) {
        selosEl.innerHTML = window.AlergenicosUtils.renderSelosHtml(combinados);
      }
    }

    const btn = document.getElementById('btn-cust-adicionar');
    if (btn) {
      btn.textContent = `Adicionar • R$ ${total.toFixed(2).replace('.', ',')}`;
    }
  }

  document.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'btn-cust-qty-dec') {
      if (customizacaoState.quantidade > 1) {
        customizacaoState.quantidade--;
        document.getElementById('cust-qty-val').textContent = customizacaoState.quantidade;
        recalcularPrecoBotaoCustomizar();
      }
    } else if (e.target && e.target.id === 'btn-cust-qty-inc') {
      if (customizacaoState.quantidade < 10) {
        customizacaoState.quantidade++;
        document.getElementById('cust-qty-val').textContent = customizacaoState.quantidade;
        recalcularPrecoBotaoCustomizar();
      }
    } else if (e.target && e.target.id === 'btn-cust-adicionar') {
      adicionarItemCustomizadoAoCarrinho();
    }
  });

  function adicionarItemCustomizadoAoCarrinho() {
    if (!itemSendoCustomizado) return;

    let sabores = [];
    if (itemSendoCustomizado.tipo_montagem === 'meio_a_meio') {
      const s1 = document.getElementById('cust-sabor-1')?.value;
      const s2 = document.getElementById('cust-sabor-2')?.value;
      if (!s1 || !s2) {
        cardapioShowToast('Por favor, selecione os dois sabores para a montagem meio a meio.', 'warning');
        return;
      }
      sabores = [
        { lado: '1', produto_id: s1 },
        { lado: '2', produto_id: s2 }
      ];
    }

    const adicionais = [];
    document.querySelectorAll('.cust-check-adic:checked').forEach(chk => {
      adicionais.push(chk.value);
    });

    let precoBase = Number(itemSendoCustomizado.preco || 0);
    if (itemSendoCustomizado.tipo_montagem === 'meio_a_meio') {
      precoBase = 0;
      sabores.forEach(sb => {
        const p = allProdutos.find(x => x.id === sb.produto_id);
        if (p) precoBase += Number(p.preco) * 0.5;
      });
    }

    let precoUnitario = precoBase;
    adicionais.forEach(adicId => {
      const a = allAdicionais.find(x => x.id === adicId);
      if (a) precoUnitario += Number(a.preco || 0);
    });

    carrinho.push({
      produto_id: itemSendoCustomizado.id,
      nome: itemSendoCustomizado.nome,
      quantidade: customizacaoState.quantidade,
      preco_base: precoBase,
      preco_unitario: precoUnitario,
      adicionais: adicionais,
      sabores: sabores,
      observacoes: customizacaoState.observacoes
    });

    // CAF-000069: Registrar adição à sacola / carrinho
    if (window.cafeteriaMenuAnalytics && itemSendoCustomizado) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
        canal: isModoMesa ? 'mesa' : (isModoOnline ? 'retirada' : 'vitrine'),
        tipoEvento: 'add_to_cart',
        produtoId: itemSendoCustomizado.id,
        produtoNome: itemSendoCustomizado.nome,
        valor: precoUnitario * customizacaoState.quantidade
      });
    }

    salvarCarrinhoCache();
    anunciarCardapioA11y(`${itemSendoCustomizado.nome} adicionado ao pedido.`);
    fecharModalCustomizar();
  }

  function fecharModalCustomizar() {
    const modal = document.getElementById('modal-customizar-item');
    if (modal) gerenciarFechamentoModal(modal);
    itemSendoCustomizado = null;
  }

  function atualizarBarraCarrinho() {
    const barra = document.getElementById('barra-carrinho-cliente');
    const countLbl = document.getElementById('carrinho-count-lbl');
    const totalLbl = document.getElementById('carrinho-total-lbl');
    const btnAbrir = document.getElementById('btn-abrir-carrinho');
    if (!barra) return;

    const totalItens = carrinho.reduce((sum, it) => sum + it.quantidade, 0);
    const totalValor = carrinho.reduce((sum, it) => sum + (it.quantidade * it.preco_unitario), 0);

    if (totalItens > 0) {
      countLbl.textContent = `${totalItens} ${totalItens === 1 ? 'item' : 'itens'}`;
      totalLbl.textContent = `R$ ${totalValor.toFixed(2).replace('.', ',')}`;
      if (btnAbrir) {
        btnAbrir.setAttribute('aria-label', `${isModoMesa ? 'Ver Pedido' : 'Finalizar Retirada'}, ${totalItens} ${totalItens === 1 ? 'item' : 'itens'}, total R$ ${totalValor.toFixed(2).replace('.', ',')}`);
      }
      barra.classList.remove('hidden');
    } else {
      barra.classList.add('hidden');
    }
  }

  function atualizarTotaisCarrinhoCliente() {
    const totalLbl = document.getElementById('carrinho-modal-total-lbl');
    const descRow = document.getElementById('carrinho-desconto-row');
    const descLbl = document.getElementById('carrinho-modal-desconto-lbl');
    const descNomeLbl = document.getElementById('carrinho-desconto-lbl');
    const fb = document.getElementById('cupom-feedback-cliente');
    if (!totalLbl) return;

    const subtotal = carrinho.reduce((sum, it) => sum + (it.quantidade * it.preco_unitario), 0);

    if (cupomAplicado) {
      const check = window.couponValidator ? window.couponValidator.validateCouponLocally(cupomAplicado, subtotal) : { valid: false };
      if (!check.valid) {
        cupomAplicado = null;
        if (fb) {
          fb.textContent = `⚠️ ${check.message}`;
          fb.style.color = '#d97706';
          fb.style.display = 'block';
        }
      } else {
        cupomAplicado.desconto_calculado = check.desconto_calculado;
      }
    }

    if (cupomAplicado && cupomAplicado.desconto_calculado > 0) {
      if (descRow) descRow.style.display = 'flex';
      if (descNomeLbl) descNomeLbl.textContent = `Desconto (${cupomAplicado.cupom_codigo}):`;
      if (descLbl) descLbl.textContent = `- R$ ${cupomAplicado.desconto_calculado.toFixed(2).replace('.', ',')}`;
      const totalComDesconto = Math.max(0, subtotal - cupomAplicado.desconto_calculado);
      totalLbl.textContent = `R$ ${totalComDesconto.toFixed(2).replace('.', ',')}`;
    } else {
      if (descRow) descRow.style.display = 'none';
      totalLbl.textContent = `R$ ${subtotal.toFixed(2).replace('.', ',')}`;
    }
  }

  function abrirModalCarrinho(triggerEl) {
    const modal = document.getElementById('modal-carrinho-cliente');
    const lista = document.getElementById('carrinho-itens-lista');
    const totalLbl = document.getElementById('carrinho-modal-total-lbl');
    if (!modal || !lista) return;

    // CAF-000069: Registrar início de checkout / abertura do carrinho
    if (window.cafeteriaMenuAnalytics && carrinho.length > 0) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
        canal: isModoMesa ? 'mesa' : (isModoOnline ? 'retirada' : 'vitrine'),
        tipoEvento: 'begin_checkout'
      });
    }

    if (carrinho.length === 0) {
      lista.innerHTML = '<p style="text-align:center; color:#64748b; padding:20px;">Seu pedido está vazio.</p>';
      totalLbl.textContent = 'R$ 0,00';
      const descRow = document.getElementById('carrinho-desconto-row');
      if (descRow) descRow.style.display = 'none';
      cupomAplicado = null;
      gerenciarAberturaModal(modal, triggerEl, () => fecharModalCarrinho());
      return;
    }

    atualizarTotaisCarrinhoCliente();

    if (window.cafeteriaCashback) {
      (async () => {
        try {
          const sb = window.cafeteriaSupabase || window.supabaseClient;
          const config = await (window.cafeteriaCashback.loadCashbackConfig
            ? window.cafeteriaCashback.loadCashbackConfig(sb)
            : Promise.resolve(null));
          const box = document.getElementById('box-cashback-fidelidade');
          if (box) {
            if (window.cafeteriaCashback.isCashbackActive(config)) {
              const prompt = window.cafeteriaCashback.getCashbackPrompt(config);
              if (prompt) {
                box.textContent = prompt;
                box.style.display = 'block';
              } else {
                box.style.display = 'none';
              }
            } else {
              box.style.display = 'none';
            }
          }
        } catch (err) {
          console.warn('[Cardápio] Erro ao carregar cashback:', err);
        }
      })();
    }

    lista.innerHTML = carrinho.map((it, idx) => {
      const nomesAdic = (it.adicionais || []).map(id => {
        const a = allAdicionais.find(x => x.id === id);
        return a ? a.nome : id;
      }).join(', ');

      return `
        <div class="carrinho-item-row">
          <div class="carrinho-item-info">
            <h4>${it.quantidade}x ${escapeHtml(it.nome)}</h4>
            ${nomesAdic ? `<p class="carrinho-item-detalhes">+ ${escapeHtml(nomesAdic)}</p>` : ''}
            ${it.observacoes ? `<p class="carrinho-item-detalhes" style="font-style:italic;">Obs: ${escapeHtml(it.observacoes)}</p>` : ''}
          </div>
          <div class="carrinho-item-acoes">
            <strong style="font-size:14px; color:#1c1008;">R$ ${(it.quantidade * it.preco_unitario).toFixed(2).replace('.', ',')}</strong>
            <button type="button" class="btn-remover-item-carrinho" data-idx="${idx}" style="background:none; border:none; color:#dc2626; font-size:12px; cursor:pointer; padding:2px;">✕ Remover</button>
          </div>
        </div>
      `;
    }).join('');

    lista.querySelectorAll('.btn-remover-item-carrinho').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        carrinho.splice(idx, 1);
        salvarCarrinhoCache();
        anunciarCardapioA11y('Item removido do pedido.');
        abrirModalCarrinho();
      });
    });

    renderizarSugestoesCarrinhoModal();

    if (isModoOnline) {
      atualizarModoRetiradaUI();
    }

    gerenciarAberturaModal(modal, triggerEl, () => fecharModalCarrinho());
  }

  function fecharModalCarrinho() {
    const modal = document.getElementById('modal-carrinho-cliente');
    if (modal) gerenciarFechamentoModal(modal);
  }

  function renderizarSugestoesCarrinhoModal() {
    const bloco = document.getElementById('bloco-sugestoes-carrinho');
    if (!bloco) return;

    if (!carrinho || carrinho.length === 0 || !window.SugestoesUtils) {
      bloco.innerHTML = '';
      return;
    }

    if (window.SugestoesUtils.isSugestoesDismissed && window.SugestoesUtils.isSugestoesDismissed()) {
      bloco.innerHTML = '';
      return;
    }

    const canal = isModoMesa ? 'mesa' : (isModoOnline ? 'retirada' : 'vitrine');
    const filtrosAlergias = (window.AlergenicosUtils && typeof window.AlergenicosUtils.getFiltroAlergiasSalvo === 'function')
      ? window.AlergenicosUtils.getFiltroAlergiasSalvo()
      : [];

    const res = window.SugestoesUtils.obterSugestoesCarrinho({
      carrinho,
      regras: allSugestoesRegras,
      produtos: allProdutos,
      combos: allCombos,
      canal,
      limite: 3,
      filtrosAlergias
    });

    let upgradeHtml = '';
    if (res.upgradeCombo) {
      upgradeHtml = `
        <div class="banner-upgrade-combo" id="banner-upgrade-combo">
          <div class="banner-upgrade-combo__text">
            🎁 <strong>Economize R$ ${res.upgradeCombo.economia.toFixed(2).replace('.', ',')}!</strong> Transforme seus itens no combo <em>${escapeHtml(res.upgradeCombo.combo.nome)}</em> por R$ ${Number(res.upgradeCombo.combo.preco || 0).toFixed(2).replace('.', ',')}.
          </div>
          <button type="button" class="banner-upgrade-combo__btn" id="btn-aceitar-upgrade-combo">
            Transformar em Combo
          </button>
        </div>
      `;
    }

    let itensHtml = '';
    if (res.itens && res.itens.length > 0) {
      itensHtml = `
        <div class="bloco-sugestoes-carrinho" id="bloco-sugestoes-carrinho-inner">
          <div class="bloco-sugestoes-carrinho__header">
            <h4 class="bloco-sugestoes-carrinho__title">✨ ${escapeHtml(res.frase || 'Combina com seu pedido')}</h4>
            <button type="button" class="bloco-sugestoes-carrinho__close" id="btn-fechar-sugestoes" aria-label="Fechar sugestões">✕</button>
          </div>
          <div class="bloco-sugestoes-carrinho__lista">
            ${res.itens.map(p => {
              const imgUrl = p.imagem_data || p.imagem;
              const precoFmt = `R$ ${Number(p.preco || 0).toFixed(2).replace('.', ',')}`;
              return `
                <div class="sugestao-carrinho-item">
                  <div class="sugestao-carrinho-item__info">
                    ${imgUrl 
                      ? `<img src="${escapeHtml(imgUrl)}" alt="" class="sugestao-carrinho-item__img" />`
                      : `<div class="sugestao-carrinho-item__img-placeholder">☕</div>`
                    }
                    <div class="sugestao-carrinho-item__text">
                      <div class="sugestao-carrinho-item__name">${escapeHtml(p.nome)}</div>
                      <div class="sugestao-carrinho-item__price">${precoFmt}</div>
                    </div>
                  </div>
                  <button type="button" class="sugestao-carrinho-item__btn btn-add-sugestao-carrinho" data-prod-id="${escapeHtml(p.id)}" data-regra-id="${escapeHtml(String(p._regraId || ''))}" aria-label="Adicionar ${escapeHtml(p.nome)} por ${precoFmt}">
                    + Adicionar
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    bloco.innerHTML = upgradeHtml + itensHtml;

    // Ações de Upgrade para Combo (CA10)
    const btnUpgrade = document.getElementById('btn-aceitar-upgrade-combo');
    if (btnUpgrade && res.upgradeCombo) {
      btnUpgrade.addEventListener('click', () => {
        const combo = res.upgradeCombo.combo;
        const substituidos = res.upgradeCombo.itensSubstituidos || [];
        const substituidosIds = substituidos.map(s => String(s.id));

        substituidosIds.forEach(subId => {
          const idx = carrinho.findIndex(it => String(it.produto_id) === subId);
          if (idx !== -1) {
            if (carrinho[idx].quantidade > 1) {
              carrinho[idx].quantidade--;
            } else {
              carrinho.splice(idx, 1);
            }
          }
        });

        carrinho.push({
          produto_id: combo.id,
          nome: combo.nome,
          preco_unitario: Number(combo.preco || 0),
          quantidade: 1,
          adicionais: [],
          observacoes: 'Upgrade para combo'
        });

        salvarCarrinhoCache();
        anunciarCardapioA11y(`Itens transformados no combo ${combo.nome}.`);
        cardapioShowToast(`Combo "${combo.nome}" adicionado com sucesso!`, 'success');
        abrirModalCarrinho();
      });
    }

    // Ação de fechar bloco de sugestões na sessão (CA06)
    const btnFechar = document.getElementById('btn-fechar-sugestoes');
    if (btnFechar) {
      btnFechar.addEventListener('click', () => {
        window.SugestoesUtils?.dismissSugestoes?.();
        const inner = document.getElementById('bloco-sugestoes-carrinho-inner');
        if (inner) inner.remove();
        anunciarCardapioA11y('Sugestões fechadas.');
      });
    }

    // Ação de adicionar produto sugerido (CA05)
    bloco.querySelectorAll('.btn-add-sugestao-carrinho').forEach(btn => {
      btn.addEventListener('click', () => {
        const pId = btn.getAttribute('data-prod-id');
        const rId = btn.getAttribute('data-regra-id');
        const prod = allProdutos.find(p => String(p.id) === String(pId));
        if (prod) {
          carrinho.push({
            produto_id: prod.id,
            nome: prod.nome,
            preco_unitario: Number(prod.preco || 0),
            quantidade: 1,
            adicionais: [],
            observacoes: ''
          });
          salvarCarrinhoCache();
          window.SugestoesUtils?.registrarEventoAceite?.(canal, prod.id, rId || null);
          anunciarCardapioA11y(`${prod.nome} adicionado ao pedido.`);
          cardapioShowToast(`${prod.nome} adicionado ao seu pedido!`, 'success');
          abrirModalCarrinho();
        }
      });
    });

    if (res.itens && res.itens.length > 0) {
      window.SugestoesUtils?.registrarEventoExibicao?.(canal, res.itens, res.regraId);
    }
  }

  function verificarViradaDeFaixaNoCarrinho() {
    if (!window.FaixasHorario || typeof window.FaixasHorario.validarCarrinhoNaVirada !== 'function') {
      return { valido: true, itensIndisponiveis: [], itensValidos: carrinho };
    }
    const agora = new Date();
    const inicioCart = carrinhoIniciadoEm ? new Date(carrinhoIniciadoEm) : null;
    const dentroTolerancia = inicioCart && (agora - inicioCart) <= (2 * 60 * 1000) && inicioCart <= agora;
    const momentoEval = dentroTolerancia ? inicioCart : agora;

    return window.FaixasHorario.validarCarrinhoNaVirada(carrinho, allCategorias, allProdutos, {
      faixas: allFaixasHorario,
      precosFaixa: allPrecosFaixa,
      momento: momentoEval,
      espetaculoConfig: espetaculoHojeConfig,
      isIntervalo: Boolean(reservandoParaIntervalo),
      canal: isModoOnline ? 'online' : 'cliente_qr'
    });
  }

  function exibirAvisoItensForaFaixa(itensIndisponiveis) {
    const nomes = itensIndisponiveis.map(i => i.nome).join(', ');
    cardapioShowToast(`Alguns itens não estão mais disponíveis neste horário: ${nomes}.`, 'warning');

    const modalCart = document.getElementById('modal-carrinho-cliente') || document.getElementById('cart-modal-body')?.parentElement;
    let aviso = document.getElementById('aviso-virada-faixa-carrinho');
    if (!aviso && modalCart) {
      aviso = document.createElement('div');
      aviso.id = 'aviso-virada-faixa-carrinho';
      aviso.setAttribute('role', 'alert');
      aviso.style.cssText = 'background:#fef3c7;border:1px solid #f59e0b;color:#78350f;padding:12px;border-radius:10px;margin:10px 0;font-size:13px;';
      const target = document.getElementById('cart-modal-body') || modalCart;
      target.prepend(aviso);
    }
    if (aviso) {
      const idsRemover = new Set(itensIndisponiveis.map(i => String(i.produto_id)));
      aviso.innerHTML = `
        <div style="font-weight:700;margin-bottom:6px;">⏰ Horário encerrado para: ${nomes}</div>
        <button type="button" id="btn-remover-indisponiveis-faixa" style="background:#b45309;color:#fff;border:none;border-radius:8px;padding:6px 12px;font-weight:700;cursor:pointer;">
          Remover itens indisponíveis
        </button>
      `;
      aviso.querySelector('#btn-remover-indisponiveis-faixa')?.addEventListener('click', () => {
        carrinho = carrinho.filter(it => !idsRemover.has(String(it.produto_id)));
        salvarCarrinhoCache();
        aviso.remove();
        if (typeof abrirModalCarrinho === 'function') abrirModalCarrinho();
      });
    }
  }

  async function enviarPedidoFinal() {
    if (carrinho.length === 0) {
      cardapioShowToast('Adicione pelo menos um item ao pedido antes de enviar.', 'warning');
      return;
    }

    const validacaoFaixa = verificarViradaDeFaixaNoCarrinho();
    if (!validacaoFaixa.valido) {
      exibirAvisoItensForaFaixa(validacaoFaixa.itensIndisponiveis);
      return;
    }

    const nomeInput = document.getElementById('input-cliente-nome');
    const obsInput = document.getElementById('input-cliente-obs');
    const clienteNome = (nomeInput?.value || '').trim();

    if (!clienteNome) {
      cardapioShowToast('Por favor, informe seu nome para identificação do pedido.', 'warning');
      nomeInput?.focus();
      return;
    }

    localStorage.setItem('cafeteria_cliente_nome', clienteNome);

    const itensPayload = carrinho.map(it => ({
      produto_id: it.produto_id,
      quantidade: it.quantidade,
      adicionais: it.adicionais || [],
      sabores: it.sabores || [],
      observacoes: it.observacoes || ''
    }));

    const idempotencyKey = crypto.randomUUID ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now());
    const btnEnviar = document.getElementById('btn-enviar-pedido-cliente');

    if (isModoOnline) {
      const telInput = document.getElementById('input-cliente-telefone');
      const telVal = (telInput?.value || '').trim();
      const digits = telVal.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 13) {
        cardapioShowToast('Por favor, informe um número de WhatsApp válido com DDD (ex: 51 99999-9999).', 'warning');
        telInput?.focus();
        return;
      }
      localStorage.setItem('cafeteria_cliente_telefone', telVal);

      const modoRetirada = document.querySelector('input[name="modo_retirada_radio"]:checked')?.value || 'imediato';
      let retiradaEmIso = null;

      if (modoRetirada === 'agendado') {
        const dataVal = document.getElementById('input-retirada-data')?.value;
        const horaVal = document.getElementById('select-retirada-hora')?.value;
        if (!dataVal || !horaVal) {
          cardapioShowToast('Selecione a data e uma janela de horário disponível para o agendamento.', 'warning');
          return;
        }
        retiradaEmIso = new Date(`${dataVal}T${horaVal}:00-03:00`).toISOString();
      }

      btnEnviar.disabled = true;
      btnEnviar.textContent = 'Enviando Pedido...';

      try {
        const subtotalOnline = carrinho.reduce((sum, it) => sum + (it.quantidade * it.preco_unitario), 0);
        const formaPagamentoOnline = document.querySelector('input[name="forma-pagamento-online"]:checked')?.value || 'pix';
        const filtrosSalvosOnline = (window.AlergenicosUtils && typeof window.AlergenicosUtils.getFiltroAlergiasSalvo === 'function')
          ? window.AlergenicosUtils.getFiltroAlergiasSalvo()
          : [];
        const textoFiltrosOnline = (window.AlergenicosUtils && typeof window.AlergenicosUtils.formatarAlergiasTexto === 'function')
          ? window.AlergenicosUtils.formatarAlergiasTexto(filtrosSalvosOnline)
          : filtrosSalvosOnline.join(', ');

        let obsOnlineFinal = (obsInput?.value || '').trim();
        if (filtrosSalvosOnline.length > 0) {
          const prefixo = `ALERGIA: ${textoFiltrosOnline}`;
          obsOnlineFinal = obsOnlineFinal ? `${prefixo} | ${obsOnlineFinal}` : prefixo;
        }

        const res = await window.cafeteriaDB.clientePedido.criarOnline({
          cliente_nome: clienteNome,
          cliente_telefone: telVal,
          aceita_marketing: Boolean(document.getElementById('check-marketing-online')?.checked),
          aceita_lgpd: true,
          modo_retirada: modoRetirada,
          retirada_em: retiradaEmIso,
          alergias_cliente: filtrosSalvosOnline,
          observacoes: obsOnlineFinal,
          is_intervalo: Boolean(reservandoParaIntervalo),
          carrinho_iniciado_em: carrinhoIniciadoEm,
          espetaculo_nome: (reservandoParaIntervalo && espetaculoHojeConfig) ? espetaculoHojeConfig.espetaculo_nome : null,
          horario_retirada: (reservandoParaIntervalo && espetaculoHojeConfig) ? espetaculoHojeConfig.espetaculo_horario_intervalo : null,
          cupom_codigo: cupomAplicado?.cupom_codigo || null,
          campanha_id: cupomAplicado?.campanha_id || null,
          desconto_cupom: cupomAplicado?.desconto_calculado || 0,
          forma_pagamento: formaPagamentoOnline,
          itens: itensPayload
        }, idempotencyKey);

        if (res && res.sucesso) {
          if (window.cafeteriaMenuAnalytics) {
            window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
              canal: 'retirada',
              tipoEvento: 'purchase',
              valor: subtotalOnline
            });
          }

          if (cupomAplicado && cupomAplicado.campanha_id && window.couponValidator && res.pedido_id) {
            try {
              await window.couponValidator.registerCouponUsage(
                window.cafeteriaSupabase || window.supabaseClient,
                cupomAplicado.campanha_id,
                res.pedido_id
              );
            } catch (couponErr) {
              console.warn('[CardapioCliente] Falha ao registrar cupom:', couponErr);
            }
          }
          cupomAplicado = null;
          reservandoParaIntervalo = false;
          activePedidoToken = res.pedido_token;
          localStorage.setItem('cafeteria_pedido_cliente_token', activePedidoToken);
          carrinho = [];
          salvarCarrinhoCache();
          fecharModalCarrinho();
          iniciarTrackingPedido(activePedidoToken);
          anunciarCardapioA11y('Pedido realizado com sucesso! Acompanhe o status nesta tela.', true);
          abrirModalTracking();

          if (formaPagamentoOnline === 'pix' || res.exigir_pagamento || res.status === 'aguardando_pagamento') {
            iniciarFluxoPixOnline({
              pedidoId: res.pedido_id,
              numeroPedido: res.numero_pedido || res.pedido_id,
              total: Number(res.total || subtotalOnline)
            });
          }
        } else {
          cardapioShowToast('Erro ao enviar pedido: ' + (res?.mensagem || 'Tente novamente'), 'error');
          anunciarCardapioA11y('Erro ao enviar pedido: ' + (res?.mensagem || 'Tente novamente'), true);
        }
      } catch (err) {
        console.error('Erro ao enviar pedido online:', err);
        cardapioShowToast('Não foi possível enviar seu pedido: ' + (err.message || 'Verifique os dados informados'), 'error');
        anunciarCardapioA11y('Não foi possível enviar seu pedido: ' + (err.message || 'Verifique os dados informados'), true);
      } finally {
        btnEnviar.disabled = false;
        btnEnviar.textContent = '🛍️ Confirmar Pedido para Retirada';
      }
      return;
    }

    // Modo Mesa (CAF-000037)
    btnEnviar.disabled = true;
    btnEnviar.textContent = 'Enviando Pedido...';

    try {
      const subtotalMesa = carrinho.reduce((sum, it) => sum + (it.quantidade * it.preco_unitario), 0);
      const filtrosSalvosMesa = (window.AlergenicosUtils && typeof window.AlergenicosUtils.getFiltroAlergiasSalvo === 'function')
        ? window.AlergenicosUtils.getFiltroAlergiasSalvo()
        : [];
      const textoFiltrosMesa = (window.AlergenicosUtils && typeof window.AlergenicosUtils.formatarAlergiasTexto === 'function')
        ? window.AlergenicosUtils.formatarAlergiasTexto(filtrosSalvosMesa)
        : filtrosSalvosMesa.join(', ');

      let obsMesaFinal = (obsInput?.value || '').trim();
      if (filtrosSalvosMesa.length > 0) {
        const prefixo = `ALERGIA: ${textoFiltrosMesa}`;
        obsMesaFinal = obsMesaFinal ? `${prefixo} | ${obsMesaFinal}` : prefixo;
      }

      const res = await window.cafeteriaDB.clientePedido.criar(qrTokenParam, {
        cliente_nome: clienteNome,
        alergias_cliente: filtrosSalvosMesa,
        observacoes: obsMesaFinal,
        is_intervalo: Boolean(reservandoParaIntervalo),
        carrinho_iniciado_em: carrinhoIniciadoEm,
        espetaculo_nome: (reservandoParaIntervalo && espetaculoHojeConfig) ? espetaculoHojeConfig.espetaculo_nome : null,
        horario_retirada: (reservandoParaIntervalo && espetaculoHojeConfig) ? espetaculoHojeConfig.espetaculo_horario_intervalo : null,
        cupom_codigo: cupomAplicado?.cupom_codigo || null,
        campanha_id: cupomAplicado?.campanha_id || null,
        desconto_cupom: cupomAplicado?.desconto_calculado || 0,
        itens: itensPayload
      }, idempotencyKey);

      if (res && res.sucesso) {
        if (window.cafeteriaMenuAnalytics) {
          window.cafeteriaMenuAnalytics.trackMenuEvent(window.cafeteriaSupabase || window.supabaseClient, {
            canal: 'mesa',
            tipoEvento: 'purchase',
            valor: subtotalMesa
          });
        }

        if (cupomAplicado && cupomAplicado.campanha_id && window.couponValidator && res.pedido_id) {
          try {
            await window.couponValidator.registerCouponUsage(
              window.cafeteriaSupabase || window.supabaseClient,
              cupomAplicado.campanha_id,
              res.pedido_id
            );
          } catch (couponErr) {
            console.warn('[CardapioCliente] Falha ao registrar cupom mesa:', couponErr);
          }
        }
        cupomAplicado = null;
        reservandoParaIntervalo = false;
        activePedidoToken = res.pedido_token;
        localStorage.setItem('cafeteria_pedido_cliente_token', activePedidoToken);
        carrinho = [];
        salvarCarrinhoCache();
        fecharModalCarrinho();
        iniciarTrackingPedido(activePedidoToken);
        anunciarCardapioA11y('Pedido enviado para a mesa com sucesso! Acompanhe o status nesta tela.', true);
        abrirModalTracking();
      } else {
        cardapioShowToast('Erro ao enviar pedido: ' + (res?.mensagem || 'Tente novamente'), 'error');
        anunciarCardapioA11y('Erro ao enviar pedido: ' + (res?.mensagem || 'Tente novamente'), true);
      }
    } catch (err) {
      console.error('Erro ao enviar pedido:', err);
      cardapioShowToast('Não foi possível enviar seu pedido: ' + (err.message || 'Verifique sua conexão'), 'error');
      anunciarCardapioA11y('Não foi possível enviar seu pedido: ' + (err.message || 'Verifique sua conexão'), true);
    } finally {
      btnEnviar.disabled = false;
      btnEnviar.textContent = '🚀 Enviar Pedido para o Atendente';
    }
  }

  let onlinePixMonitor = null;
  let onlinePixPedidoId = null;
  let ultimoOnlinePixPayload = null;

  async function iniciarFluxoPixOnline({ pedidoId, numeroPedido, total }) {
    if (!window.cafeteriaPix) return;
    const pixBox = document.getElementById('tracking-pix-box');
    const pixQr = document.getElementById('tracking-pix-qr');
    const timerEl = document.getElementById('tracking-pix-timer');
    const statusEl = document.getElementById('tracking-pix-status');
    const fallbackEl = document.getElementById('tracking-pix-fallback-aviso');
    const btnRegenerar = document.getElementById('btn-tracking-regenerar-pix');

    if (!pixBox || !pixQr) return;
    if (onlinePixMonitor) {
      onlinePixMonitor.stop();
      onlinePixMonitor = null;
    }
    onlinePixPedidoId = pedidoId;
    pixBox.style.display = 'block';
    if (statusEl) statusEl.textContent = 'Aguardando pagamento...';
    if (timerEl) timerEl.textContent = '--:--';
    if (fallbackEl) fallbackEl.style.display = 'none';
    if (btnRegenerar) btnRegenerar.style.display = 'none';

    try {
      const cobranca = await window.cafeteriaPix.criarCobrancaDinamica({
        pedidoId,
        valor: total,
        canal: 'online',
        descricao: `Pedido Online #${numeroPedido}`,
        expiracaoMin: 30,
        timeoutMs: 4500
      });

      if (!cobranca.ok) {
        pixBox.style.display = 'none';
        return;
      }

      ultimoOnlinePixPayload = cobranca.payload;
      pixQr.innerHTML = window.cafeteriaPix.gerarQrSvg(cobranca.payload, 3, 1);

      if (cobranca.fallback && fallbackEl) {
        fallbackEl.style.display = 'block';
      }

      if (cobranca.modo === 'dinamico') {
        onlinePixMonitor = window.cafeteriaPix.monitorarCobrancaPix({
          txid: cobranca.txid,
          pedidoId,
          expiraEm: cobranca.expiraEm,
          onTick: ({ restanteSegundos }) => {
            if (timerEl) {
              timerEl.textContent = window.cafeteriaPix.formatarContagemRegressiva(restanteSegundos);
            }
          },
          onPago: () => {
            if (statusEl) statusEl.textContent = 'Pagamento Pix Confirmado com Sucesso! ✅';
            if (timerEl) timerEl.textContent = '00:00';
            setTimeout(() => {
              if (activePedidoToken) consultarStatusAtual(activePedidoToken);
            }, 1000);
          },
          onExpirada: () => {
            if (statusEl) statusEl.textContent = 'Cobrança Pix Expirada ⚠️';
            if (btnRegenerar) btnRegenerar.style.display = 'inline-block';
          }
        });
      }
    } catch (e) {
      console.warn('Erro ao gerar Pix no Pedido Online:', e);
      pixBox.style.display = 'none';
    }
  }

  document.getElementById('btn-tracking-copiar-pix')?.addEventListener('click', function () {
    if (ultimoOnlinePixPayload && window.cafeteriaPix) {
      window.cafeteriaPix.copiarCodigoPix(ultimoOnlinePixPayload, this);
    }
  });

  document.getElementById('btn-tracking-regenerar-pix')?.addEventListener('click', () => {
    if (onlinePixPedidoId) {
      const totalNum = parseFloat((document.getElementById('tracking-total-lbl')?.textContent || '0').replace(/[^\d,]/g, '').replace(',', '.')) || 0;
      iniciarFluxoPixOnline({
        pedidoId: onlinePixPedidoId,
        numeroPedido: onlinePixPedidoId,
        total: totalNum
      });
    }
  });

  function iniciarTrackingPedido(token) {
    const btnVer = document.getElementById('btn-ver-tracking-topo');
    if (btnVer) btnVer.classList.remove('hidden');

    if (trackingInterval) clearInterval(trackingInterval);
    consultarStatusAtual(token);
    trackingInterval = setInterval(() => consultarStatusAtual(token), 8000);
  }

  async function consultarStatusAtual(token) {
    if (!token) return;
    try {
      const info = await window.cafeteriaDB.clientePedido.consultarStatus(token);
      if (info && info.encontrado) {
        atualizarUITracking(info, token);
      }
    } catch (e) {
      console.warn('Erro ao atualizar tracking do pedido:', e);
    }
  }

  function atualizarUITracking(info, token) {
    const badge = document.getElementById('tracking-status-badge');
    const txt = document.getElementById('tracking-status-txt');
    const desc = document.getElementById('tracking-status-desc');
    const mesaLbl = document.getElementById('tracking-mesa-lbl');
    const retiradaRow = document.getElementById('tracking-retirada-row');
    const retiradaLbl = document.getElementById('tracking-retirada-lbl');
    const totalLbl = document.getElementById('tracking-total-lbl');
    const itensLista = document.getElementById('tracking-itens-lista');
    const avaliacaoCta = document.getElementById('tracking-avaliacao-cta');
    const linkAvaliar = document.getElementById('link-avaliar-pedido');

    if (!badge || !txt) return;

    const numPedidoStr = info.numero_pedido ? ` #${info.numero_pedido}` : '';
    if (mesaLbl) {
      mesaLbl.textContent = info.origem === 'online' || info.mesa_codigo === 'RETIRADA'
        ? `Retirada no Balcão${numPedidoStr}`
        : `Mesa ${info.mesa_codigo}${numPedidoStr}`;
    }

    if (retiradaRow && retiradaLbl) {
      if (info.retirada_em) {
        const dt = new Date(info.retirada_em);
        const dataFmt = dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
        const horaFmt = dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        retiradaLbl.textContent = `${dataFmt} às ${horaFmt}`;
        retiradaRow.style.display = 'flex';
      } else {
        retiradaRow.style.display = 'none';
      }
    }

    totalLbl.textContent = `R$ ${Number(info.total || 0).toFixed(2).replace('.', ',')}`;

    if (info.itens && itensLista) {
      itensLista.innerHTML = info.itens.map(i => `
        <div style="display:flex; justify-content:space-between; margin-bottom:4px; ${i.cancelado ? 'text-decoration:line-through; color:#94a3b8;' : ''}">
          <span>${i.quantidade}x ${escapeHtml(i.nome)}</span>
          <span>R$ ${(i.quantidade * i.preco_unitario).toFixed(2).replace('.', ',')}</span>
        </div>
      `).join('');
    }

    badge.className = 'status-badge-live';
    const isRetirada = info.origem === 'online' || info.para_viagem || info.mesa_codigo === 'RETIRADA';

    if (info.status === 'aguardando_pagamento') {
      badge.classList.add('aguardando');
      txt.textContent = 'Aguardando Pagamento Pix...';
      desc.textContent = 'Realize o pagamento via Pix pelo QR Code ou Copia e Cola para liberação imediata na cozinha.';
      if (info.forma_pagamento === 'pix' && (!onlinePixMonitor || onlinePixPedidoId !== info.id)) {
        iniciarFluxoPixOnline({
          pedidoId: info.id,
          numeroPedido: info.numero_pedido || info.id,
          total: Number(info.total || 0)
        });
      }
    } else if (info.status === 'aguardando_aprovacao') {
      badge.classList.add('aguardando');
      txt.textContent = 'Aguardando confirmação do atendente...';
      desc.textContent = 'Seu pedido foi recebido no balcão e será confirmado em instantes.';
    } else if (info.status === 'pendente') {
      badge.classList.add('preparo');
      txt.textContent = 'Pedido Confirmado!';
      desc.textContent = isRetirada
        ? 'Seu pedido está confirmado e programado para o horário de retirada.'
        : 'O atendente aprovou seu pedido e ele já foi para a cozinha.';
    } else if (info.status === 'em_preparo') {
      badge.classList.add('preparo');
      txt.textContent = '👨‍🍳 Em preparo na cozinha!';
      desc.textContent = 'Seus itens estão sendo preparados com todo cuidado.';
    } else if (info.status === 'concluido' || info.status === 'pronto') {
      badge.classList.add('pronto');
      txt.textContent = isRetirada ? '✅ Pronto para retirada no balcão!' : '✅ Pronto! O atendente trará à sua mesa.';
      desc.textContent = isRetirada
        ? 'Dirija-se ao balcão da Cafeteria do Teatro para retirar seu pedido!'
        : 'Seu pedido está prontinho e a caminho da sua mesa!';
    } else if (info.status === 'entregue') {
      badge.classList.add('pronto');
      txt.textContent = '🎉 Entregue! Bom apetite.';
      desc.textContent = 'Pedido finalizado. Desejamos uma excelente experiência!';
      if (trackingInterval) clearInterval(trackingInterval);
    } else if (info.status === 'cancelado') {
      badge.classList.add('cancelado');
      txt.textContent = '❌ Pedido não pôde ser atendido';
      desc.textContent = info.motivo_cancelamento ? `Motivo: ${info.motivo_cancelamento}` : 'Por favor, consulte o atendente no balcão.';
      if (trackingInterval) clearInterval(trackingInterval);
    }

    if (onlinePixMonitor && (info.status_pagamento === 'pago' || (info.status && info.status !== 'aguardando_pagamento'))) {
      onlinePixMonitor.stop();
      onlinePixMonitor = null;
      const pixBox = document.getElementById('tracking-pix-box');
      const pixStatus = document.getElementById('tracking-pix-status');
      if (pixStatus) pixStatus.textContent = 'Pagamento Pix Confirmado! ✅';
      if (pixBox) setTimeout(() => { pixBox.style.display = 'none'; }, 2500);
    }

    // CAF-000147: Atualiza CTA de Web Push conforme status, plataforma e consentimento
    atualizarUiPushTracking(info.status, token);

    // CAF-000042: Exibir botão de avaliação quando pronto ou entregue
    if (avaliacaoCta && linkAvaliar) {
      if (['concluido', 'pronto', 'entregue'].includes(info.status) && token) {
        avaliacaoCta.style.display = 'block';
        linkAvaliar.href = `/avaliar.html?t=${encodeURIComponent(token)}`;
      } else {
        avaliacaoCta.style.display = 'none';
      }
    }
  }

  function atualizarUiPushTracking(statusPedido, token) {
    const pushBox = document.getElementById('tracking-push-box');
    const iosAviso = document.getElementById('tracking-push-ios-aviso');
    const controls = document.getElementById('tracking-push-controls');
    const btnAtivar = document.getElementById('btn-ativar-push-pedido');
    const btnCancelar = document.getElementById('btn-cancelar-push-pedido');
    if (!pushBox) return;

    const pushLib = window.WebPushCliente;
    const encerrado = ['entregue', 'cancelado', 'finalizado'].includes(statusPedido);

    if (!token || encerrado || !pushLib) {
      pushBox.style.display = 'none';
      return;
    }

    if (pushLib.isIosSemPwa()) {
      pushBox.style.display = 'block';
      if (iosAviso) {
        iosAviso.style.display = 'block';
        iosAviso.hidden = false;
      }
      if (controls) {
        controls.style.display = 'none';
        controls.hidden = true;
      }
      if (btnAtivar) {
        btnAtivar.style.display = 'none';
        btnAtivar.hidden = true;
      }
      return;
    }

    if (!pushLib.suportaWebPush()) {
      pushBox.style.display = 'none';
      return;
    }

    pushBox.style.display = 'block';
    if (iosAviso) {
      iosAviso.style.display = 'none';
      iosAviso.hidden = true;
    }
    if (controls) {
      controls.style.display = 'block';
      controls.hidden = false;
    }

    const ativo = pushLib.isAvisoPushAtivoLocal(token);
    if (btnAtivar) {
      btnAtivar.style.display = 'block';
      btnAtivar.hidden = false;
      btnAtivar.disabled = ativo;
      btnAtivar.textContent = ativo ? '✅ Aviso ativado' : '🔔 Avisar quando ficar pronto';
    }
    if (btnCancelar) {
      btnCancelar.style.display = ativo ? 'inline-block' : 'none';
      btnCancelar.hidden = !ativo;
    }
  }

  function abrirModalTracking(triggerEl) {
    const modal = document.getElementById('modal-tracking-pedido');
    if (modal) gerenciarAberturaModal(modal, triggerEl, () => fecharModalTracking());
    if (activePedidoToken) {
      atualizarUiPushTracking(null, activePedidoToken);
      consultarStatusAtual(activePedidoToken);
    }
  }

  function fecharModalTracking() {
    const modal = document.getElementById('modal-tracking-pedido');
    if (modal) gerenciarFechamentoModal(modal);
  }
  document.getElementById('modal-tracking-close')?.addEventListener('click', fecharModalTracking);

  async function dispararChamado(tipo) {
    if (!currentMesa) return;
    const msgConfirmacao = tipo === 'conta'
      ? `Deseja solicitar o fechamento da conta para a mesa ${currentMesa.codigo}? O atendente virá até você.`
      : `Deseja chamar o atendente para a mesa ${currentMesa.codigo}?`;

    const confirmado = await cardapioConfirmSheet({
      titulo: tipo === 'conta' ? 'Pedir a Conta' : 'Chamar Atendente',
      mensagem: msgConfirmacao,
      textoConfirmar: 'Confirmar',
      textoCancelar: 'Cancelar'
    });
    if (!confirmado) return;

    try {
      const res = await window.cafeteriaDB.clientePedido.chamarAtendente(qrTokenParam, tipo);
      if (res && res.sucesso) {
        if (res.repetido) {
          cardapioShowToast('O chamado já foi registrado anteriormente. O atendente já foi notificado e virá em instantes!', 'info');
        } else {
          cardapioShowToast(tipo === 'conta' ? '🧾 Pedido de conta enviado! O atendente virá até sua mesa.' : '🙋 Atendente chamado com sucesso! Em instantes iremos até a sua mesa.', 'success');
        }
      }
    } catch (err) {
      cardapioShowToast('Não foi possível registrar o chamado: ' + (err.message || 'Verifique a conexão'), 'error');
    }
  }

  // --- Exposição para Módulos e Testes ---
  window.abrirModalCustomizar = abrirModalCustomizar;
  window.fecharModalCustomizar = fecharModalCustomizar;
  window.abrirModalCarrinho = abrirModalCarrinho;
  window.fecharModalCarrinho = fecharModalCarrinho;
  window.injetarUIAutoatendimento = injetarUIAutoatendimento;
})();
