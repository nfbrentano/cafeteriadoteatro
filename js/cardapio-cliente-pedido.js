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
  let allGruposOpcoes = []; // CAF-000143
  let seletorOpcoes = null;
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

  // CAF-000169: o visualizador de PDF espera saber se esta visita pode pedir
  let resolverModoPedido = () => {};
  window.cafeteriaModoPedido = new Promise((resolve) => { resolverModoPedido = resolve; });

  const LIMITE_QUANTIDADE = 10;
  const CHAVE_PEDIDOS = 'cafeteria_pedidos_cliente';
  const CHAVE_PEDIDO_LEGADA = 'cafeteria_pedido_cliente_token';
  const VALIDADE_PEDIDO_MS = 12 * 60 * 60 * 1000;
  const ATRASO_STATUS_MS = 30000;
  const STATUS_FINAIS = ['entregue', 'cancelado', 'finalizado'];

  let uiInjetada = false;
  let ultimaExibicaoSugestoes = '';
  let enviandoPedido = false;
  let mesaExigeHorario = false;
  let mesaFechada = false;
  let pedidosRecentes = [];
  const infoPorToken = new Map();
  const ultimaConsultaOk = new Map();
  const primeiraConsulta = new Map();
  const pixPorPedido = new Map();
  let pedidoExibidoId = null;
  let entradaHistorico = false;
  let voltandoHistorico = false;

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
      resolverModoPedido(false);
    }
  });

  async function inicializarAutoatendimento() {
    if (!window.cafeteriaDB || !window.cafeteriaDB.mesas) {
      setTimeout(inicializarAutoatendimento, 300);
      return;
    }

    // CAF-000069: Registrar evento de abertura/sessão no cardápio
    if (window.cafeteriaMenuAnalytics) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
        canal: isModoMesa ? 'mesa' : (isModoOnline ? 'retirada' : 'vitrine'),
        tipoEvento: 'sessao_cardapio'
      });
    }

    if (isModoMesa) {
      const mesa = await window.cafeteriaDB.mesas.getByQrToken(qrTokenParam);
      if (!mesa || mesa.codigo.toUpperCase() !== mesaCodigoParam.toUpperCase()) {
        exibirAvisoInvalido('QR Code da mesa não reconhecido ou expirado. Você está no modo somente consulta.');
        resolverModoPedido(false);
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
          resolverModoPedido(false);
          return;
        }
      } catch (e) {
        console.warn('Erro ao verificar status do autoatendimento:', e);
      }

      await carregarExigenciaHorarioMesa();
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

        await carregarHorarioFuncionamento();
      } catch (e) {
        console.warn('Erro ao carregar configurações de pedido online:', e);
      }

      if (!onlineConfig.ativo) {
        resolverModoPedido(false);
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
    renderizarFavoritas();
    resolverModoPedido(true);

    atualizarHorarioMesa();
    if (mesaExigeHorario) setInterval(atualizarHorarioMesa, 60000);

    // Se o catálogo falhou na primeira carga e foi recuperado, recarrega os dados de apoio
    document.addEventListener('cardapio:catalogo-carregado', async () => {
      if (allProdutos.length === 0) await carregarDadosApoio();
      injetarBotoes();
    });

    // CAF-000139: o catálogo mudou com a página aberta; preço do botão e do modal acompanham
    document.addEventListener('cardapio:catalogo-atualizado', async () => {
      await carregarDadosApoio();
      document.querySelectorAll('#cardapio-root .btn-pedir-item, #cardapio-root .badge-encomenda').forEach(el => el.remove());
      injetarBotoes();
    });

    carregarPedidosSalvos();
    if (activePedidoToken) {
      iniciarTrackingPedido(activePedidoToken);
      if (pedidoTokenUrl) {
        abrirModalTracking();
      }
    }

    await verificarEspetaculoHoje();
  }

  async function carregarHorarioFuncionamento() {
    try {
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
      // CAF-000172: período de férias fecha os dias correspondentes
      onlineConfig.ferias = await window.cafeteriaDB?.settings?.all({ fresco: true });
    } catch (e) {
      console.warn('Erro ao carregar horário de funcionamento:', e);
    }
  }

  // CAF-000169 (RF07): a mesa só é bloqueada quando o servidor também recusaria o pedido
  async function carregarExigenciaHorarioMesa() {
    try {
      const { data } = await window.cafeteriaSupabase
        .from('configuracoes_sistema')
        .select('chave, valor')
        .in('chave', ['pedido_cliente_exigir_horario', 'loja_exigir_horario_qr']);
      mesaExigeHorario = (data || []).some((r) => r.valor === true || r.valor === 'true' || r.valor?.ativo === true);
      if (mesaExigeHorario) await carregarHorarioFuncionamento();
    } catch (e) {
      console.warn('Erro ao verificar a exigência de horário na mesa:', e);
    }
  }

  function minutosAgoraSP(data) {
    if (window.datasSP?.formatarHoraSP) {
      const [h, m] = window.datasSP.formatarHoraSP(data, false).split(':').map(Number);
      return h * 60 + m;
    }
    return data.getHours() * 60 + data.getMinutes();
  }

  function emMinutos(hhmm) {
    const [h, m] = String(hhmm || '').split(':').map(Number);
    return h * 60 + (m || 0);
  }

  function descreverProximaAbertura(agora) {
    const dias = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
    for (let d = 0; d <= 7; d++) {
      const data = new Date(agora.getTime() + d * 86400000);
      const h = obterHorarioFuncionamentoDia(data);
      if (h.fechado) continue;
      if (d === 0 && minutosAgoraSP(agora) >= emMinutos(h.abertura)) continue;
      const dia = window.datasSP ? window.datasSP.diaSemanaSP(data) : data.getDay();
      const quando = d === 0 ? 'hoje' : d === 1 ? 'amanhã' : dias[dia];
      return `${quando} às ${h.abertura}`;
    }
    return '';
  }

  function atualizarHorarioMesa() {
    if (!isModoMesa || !mesaExigeHorario || !onlineConfig.businessHours) return;

    const agora = new Date();
    const hoje = obterHorarioFuncionamentoDia(agora);
    const minutos = minutosAgoraSP(agora);
    mesaFechada = hoje.fechado || minutos < emMinutos(hoje.abertura) || minutos > emMinutos(hoje.fechamento);

    let aviso = document.getElementById('aviso-mesa-fechada');
    if (mesaFechada) {
      if (!aviso) {
        aviso = document.createElement('div');
        aviso.id = 'aviso-mesa-fechada';
        aviso.className = 'mesa-qr-banner__aviso';
        aviso.setAttribute('role', 'status');
        document.getElementById('mesa-qr-banner')?.appendChild(aviso);
      }
      const proxima = descreverProximaAbertura(agora);
      const ferias = hoje.ferias ? window.cafeteriaFerias.periodo(onlineConfig.ferias) : null;
      aviso.textContent = ferias
        ? `🏖️ A cafeteria está de férias até ${window.cafeteriaFerias.formatar(ferias.fim)}.`
        : `🕒 A cafeteria está fechada no momento.${proxima ? ` Voltamos ${proxima}.` : ''}`;
      document.querySelectorAll('.btn-pedir-item').forEach((b) => b.remove());
    } else {
      aviso?.remove();
      injetarBotoes();
    }
    atualizarBotaoEnviar();
    atualizarAlturaTopo();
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
            definirReservaIntervalo(true);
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
      container.style.cssText = 'position:fixed;bottom:calc(var(--altura-barra-carrinho, 0px) + 1.25rem);left:50%;transform:translateX(-50%);z-index:10000;display:flex;flex-direction:column;gap:0.5rem;width:min(92vw,420px);pointer-events:none;';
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
    registrarHistoricoPainel();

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
    liberarHistoricoPainel();
  }

  // CAF-000169 (RF10): o "voltar" do celular fecha o painel aberto sem sair do cardápio
  function haPainelAberto() {
    return Boolean(document.querySelector('.modal-cliente-overlay:not(.hidden), #cardapio-modal-confirm:not(.hidden)'));
  }

  function registrarHistoricoPainel() {
    if (entradaHistorico || voltandoHistorico) return;
    try {
      window.history.pushState({ cardapioPainel: true }, '');
      entradaHistorico = true;
    } catch (_) { }
  }

  function liberarHistoricoPainel() {
    setTimeout(() => {
      if (!entradaHistorico || voltandoHistorico || haPainelAberto()) return;
      voltandoHistorico = true;
      window.history.back();
      setTimeout(() => {
        if (voltandoHistorico) {
          voltandoHistorico = false;
          entradaHistorico = false;
        }
      }, 1000);
    }, 0);
  }

  window.addEventListener('popstate', () => {
    if (voltandoHistorico) {
      voltandoHistorico = false;
      entradaHistorico = false;
      if (haPainelAberto()) registrarHistoricoPainel();
      return;
    }
    if (!entradaHistorico) return;
    entradaHistorico = false;

    const aberto = (id) => {
      const el = document.getElementById(id);
      return Boolean(el && !el.classList.contains('hidden'));
    };
    if (aberto('cardapio-modal-confirm')) document.getElementById('cardapio-confirm-cancel')?.click();
    if (aberto('modal-customizar-item')) fecharModalCustomizar();
    if (aberto('modal-carrinho-cliente')) fecharModalCarrinho();
    if (aberto('modal-tracking-pedido')) fecharModalTracking();
  });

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
    banner.className = 'aviso-autoatendimento';
    banner.style.cssText = 'position:sticky; top:0; z-index:9999; background:#fffbeb; color:#92400e; padding:10px 16px; font-size:13px; font-weight:600; text-align:center; border-bottom:1px solid #fef3c7;';
    banner.textContent = msg;
    document.body.prepend(banner);
    observarAlturaTopo();
  }

  // CAF-000169 (RF03): o menu fixo desce o que as faixas do topo ocupam na tela
  // A faixa do modo retirada fica dentro do hero, não no topo da tela
  const SELETOR_FAIXAS_TOPO = '#mesa-qr-banner:not(.mesa-qr-banner--hero), .aviso-autoatendimento, #promo-bar-root .promo-bar';

  function atualizarAlturaTopo() {
    let altura = 0;
    document.querySelectorAll(SELETOR_FAIXAS_TOPO).forEach((el) => {
      altura = Math.max(altura, el.getBoundingClientRect().bottom);
    });
    document.documentElement.style.setProperty('--altura-faixa-topo', `${Math.round(altura)}px`);
    document.body.classList.add('tem-faixa-topo');
  }

  let topoObservado = false;
  let observadorFaixas = null;
  function observarAlturaTopo() {
    atualizarAlturaTopo();
    // A altura muda quando o texto quebra linha ou a fonte termina de carregar
    if (window.ResizeObserver) {
      observadorFaixas ||= new ResizeObserver(atualizarAlturaTopo);
      document.querySelectorAll(SELETOR_FAIXAS_TOPO).forEach((el) => observadorFaixas.observe(el));
    }
    if (topoObservado) return;
    topoObservado = true;
    // A faixa entra deslizando (translateY): a medida só vale quando a animação termina
    document.addEventListener('animationend', atualizarAlturaTopo);
    window.addEventListener('scroll', atualizarAlturaTopo, { passive: true });
    window.addEventListener('resize', atualizarAlturaTopo);
    const promoRoot = document.getElementById('promo-bar-root');
    if (promoRoot && window.MutationObserver) {
      new MutationObserver(atualizarAlturaTopo).observe(promoRoot, { childList: true });
    }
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
      await recarregarGruposOpcoes();
    } catch (err) {
      console.warn('Erro ao carregar dados de apoio para pedidos:', err);
    }
  }

  // CAF-000143: grupos de opções (tamanho, leite, shots...)
  async function recarregarGruposOpcoes(produtoId = null) {
    if (!window.OpcoesProduto) return;
    const lidos = await window.OpcoesProduto.carregarGrupos(window.cafeteriaSupabase, produtoId);
    if (!lidos) return;
    allGruposOpcoes = produtoId
      ? allGruposOpcoes.filter((g) => String(g.produto_id) !== String(produtoId)).concat(lidos)
      : lidos;
  }

  function gruposDe(produto) {
    return window.OpcoesProduto?.gruposDoProduto(allGruposOpcoes, produto) || [];
  }

  function exigeEscolha(produto) {
    return gruposDe(produto).some((g) => g.min_escolhas > 0);
  }

  function renderizarFavoritas() {
    document.getElementById('favoritas-cliente')?.remove();
    const root = document.getElementById('cardapio-root');
    const favoritas = window.OpcoesProduto?.lerFavoritas() || [];
    if (!uiInjetada || mesaFechada || !root || favoritas.length === 0) return;

    const bloco = document.createElement('section');
    bloco.id = 'favoritas-cliente';
    bloco.className = 'favoritas-cliente';
    bloco.setAttribute('aria-label', 'Minhas favoritas');
    bloco.innerHTML = `
      <h2 class="favoritas-cliente__titulo">⭐ Minhas favoritas</h2>
      <ul class="favoritas-cliente__lista">
        ${favoritas.map((f) => `
          <li class="favoritas-cliente__item">
            <span class="favoritas-cliente__nome">${escapeHtml(f.nome)}
              <small>${escapeHtml((f.opcoes || []).map((o) => o.nome).join(' · '))}</small>
            </span>
            <button type="button" class="favoritas-cliente__repetir" data-repetir="${escapeHtml(f.id)}" aria-label="Repetir ${escapeHtml(f.nome)}">Repetir</button>
            <button type="button" class="favoritas-cliente__remover" data-remover="${escapeHtml(f.id)}" aria-label="Apagar a favorita ${escapeHtml(f.nome)}">✕</button>
          </li>`).join('')}
      </ul>`;
    root.before(bloco);
    bloco.querySelectorAll('[data-repetir]').forEach((btn) => {
      btn.addEventListener('click', () => repetirFavorita(btn.dataset.repetir));
    });
    bloco.querySelectorAll('[data-remover]').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.OpcoesProduto.removerFavorita(btn.dataset.remover);
        renderizarFavoritas();
        anunciarCardapioA11y('Favorita apagada.');
      });
    });
  }

  // Confere com o cardápio atual do servidor; o preço e a regra finais são os da criação do pedido
  async function repetirFavorita(id) {
    const favorita = window.OpcoesProduto?.lerFavoritas().find((f) => f.id === id);
    if (!favorita) return;

    let produto = null;
    try {
      const sb = window.cafeteriaSupabase;
      const [prods] = await comLimite(Promise.all([
        sb.from('produtos').select('*').in('id', [favorita.produto_id]),
        recarregarGruposOpcoes(favorita.produto_id)
      ]), 5000);
      if (prods.error) throw prods.error;
      produto = (prods.data || []).find((p) => String(p.id) === String(favorita.produto_id)) || null;
    } catch (e) {
      console.warn('Não foi possível conferir a favorita:', e);
      cardapioShowToast('Não foi possível conferir a favorita agora. Verifique sua conexão.', 'error');
      return;
    }

    if (!produto || produto.ativo === false || produto.disponivel === false || (isModoMesa && produto.apenas_encomenda)) {
      cardapioShowToast(`${favorita.nome} não está disponível agora.`, 'warning');
      return;
    }
    const vigencia = avaliarVigencia(produto);
    if (!vigencia.disponivel) {
      cardapioShowToast(vigencia.motivo || `${favorita.nome} não está disponível neste horário.`, 'warning');
      return;
    }

    const conferida = window.OpcoesProduto.conferirOpcoes(gruposDe(produto), favorita.opcoes);
    const adicionais = (favorita.adicionais || []).map((aid) => allAdicionais.find((a) => String(a.id) === String(aid)));
    if (adicionais.some((a) => !a)) conferida.problemas.push('Um adicional saiu do cardápio.');
    if (conferida.problemas.length > 0) {
      cardapioShowToast(`Troque antes de repetir: ${conferida.problemas.join(' ')}`, 'warning');
      anunciarCardapioA11y(`Favorita não adicionada. ${conferida.problemas.join(' ')}`, true);
      return;
    }

    const base = Number(vigencia.preco ?? produto.preco ?? 0);
    const unitario = [...adicionais.map((a) => a.preco), ...conferida.opcoes.map((o) => o.preco_delta)]
      .reduce((soma, v) => soma + Math.round(Number(v || 0) * 100), Math.round(base * 100)) / 100;
    carrinho.push({
      produto_id: produto.id,
      nome: produto.nome,
      quantidade: 1,
      preco_base: base,
      preco_unitario: unitario,
      adicionais: adicionais.map((a) => a.id),
      sabores: [],
      opcoes: conferida.opcoes,
      observacoes: ''
    });
    salvarCarrinhoCache();
    anunciarCardapioA11y(`${produto.nome} adicionado ao pedido.`);
    cardapioShowToast(`${produto.nome} adicionado ao seu pedido!`, 'success');
  }

  function salvarFavoritaDoModal() {
    if (!itemSendoCustomizado || !seletorOpcoes) return;
    const estado = seletorOpcoes.estado();
    if (estado.pendente) {
      cardapioShowToast(`Escolha ${estado.pendente} antes de salvar.`, 'warning');
      return;
    }
    const nomes = estado.opcoes.map((o) => o.nome).join(', ');
    const salva = window.OpcoesProduto.salvarFavorita({
      produto_id: itemSendoCustomizado.id,
      nome: nomes ? `${itemSendoCustomizado.nome} (${nomes})` : itemSendoCustomizado.nome,
      opcoes: estado.opcoes,
      adicionais: Array.from(document.querySelectorAll('.cust-check-adic:checked')).map((c) => c.value)
    });
    if (!salva) {
      cardapioShowToast('Não foi possível salvar a favorita neste aparelho.', 'error');
      return;
    }
    renderizarFavoritas();
    cardapioShowToast('Favorita salva neste aparelho.', 'success');
  }

  function carregarCarrinhoCache() {
    try {
      const raw = localStorage.getItem(getCacheKeyCarrinho());
      if (raw) carrinho = JSON.parse(raw);
      if (!Array.isArray(carrinho)) carrinho = [];
      carrinho = carrinho.filter((it) => it && it.produto_id);
      carrinho.forEach((it) => {
        it.quantidade = limitarQuantidade(it.quantidade);
      });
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

  function limitarQuantidade(q) {
    return Math.max(1, Math.min(LIMITE_QUANTIDADE, parseInt(q, 10) || 1));
  }

  function formatarReais(valor) {
    return `R$ ${Number(valor || 0).toFixed(2).replace('.', ',')}`;
  }

  // Momento usado para avaliar as faixas (mesma tolerância de 2 min do servidor, CAF-000151)
  function momentoAvaliacao() {
    const agora = new Date();
    const inicio = carrinhoIniciadoEm ? new Date(carrinhoIniciadoEm) : null;
    const tolerado = inicio && (agora - inicio) <= (2 * 60 * 1000) && inicio <= agora;
    return tolerado ? inicio : agora;
  }

  function avaliarVigencia(produto, precosFaixa = allPrecosFaixa) {
    const preco = Number(produto.preco || 0);
    if (!window.FaixasHorario?.avaliarProdutoVigente) return { disponivel: true, preco };
    const categoria = allCategorias.find((c) => String(c.id) === String(produto.categoria_id)) || null;
    return window.FaixasHorario.avaliarProdutoVigente(produto, categoria, {
      faixas: allFaixasHorario,
      precosFaixa,
      momento: momentoAvaliacao(),
      espetaculoConfig: espetaculoHojeConfig,
      isIntervalo: Boolean(reservandoParaIntervalo),
      canal: isModoOnline ? 'online' : 'cliente_qr'
    });
  }

  function precoAtual(produto) {
    const preco = Number(avaliarVigencia(produto).preco);
    return Number.isFinite(preco) && preco > 0 ? preco : Number(produto.preco || 0);
  }

  // Mesmo arredondamento do servidor: cada metade arredondada em centavos
  function metadeDe(preco) {
    return Math.round(Number(preco || 0) * 50) / 100;
  }

  function faltamSabores(produto, item) {
    return produto?.tipo_montagem === 'meio_a_meio'
      && (item.sabores || []).filter((s) => s && s.produto_id).length !== 2;
  }

  function comLimite(promise, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), ms);
      Promise.resolve(promise).then(
        (v) => { clearTimeout(timer); resolve(v); },
        (e) => { clearTimeout(timer); reject(e); }
      );
    });
  }

  function nomeDoId(id) {
    const chave = String(id);
    const noCarrinho = carrinho.find((it) => String(it.produto_id) === chave);
    if (noCarrinho) return noCarrinho.nome;
    const registro = allProdutos.find((p) => String(p.id) === chave) || allAdicionais.find((a) => String(a.id) === chave);
    return registro ? registro.nome : '';
  }

  // CAF-000169: nenhuma mensagem ao cliente leva identificador interno
  function mensagemAmigavel(erro, padrao = 'Tente novamente.') {
    let msg = String(erro?.message || erro || '').trim();
    if (!msg) return padrao;
    if (/failed to fetch|networkerror|load failed|timeout/i.test(msg)) return 'Verifique sua conexão e tente novamente.';
    if (/violat|relation |column |constraint|syntax|permission denied|JWT|PGRST|does not exist|invalid input|schema/i.test(msg)) {
      return 'Não foi possível concluir agora. Tente novamente ou peça no balcão.';
    }
    msg = msg.replace(/^(.*(?:indisponível|esgotado)): (\S+)$/i, (_, texto, id) => {
      const nome = nomeDoId(id);
      return nome ? `${texto}: ${nome}` : `${texto}.`;
    });
    msg = msg.replace(/^Adicional (\S+) não permitido/, (_, id) => `Adicional ${nomeDoId(id) || 'escolhido'} não permitido`);
    return msg.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '').trim();
  }

  // CAF-000169 (RF04): conferência informativa do carrinho. O servidor continua decidindo.
  async function conferirCarrinho() {
    const resultado = { bloqueado: false, precosAlterados: [] };
    if (carrinho.length === 0) return resultado;

    const sabores = carrinho.flatMap((it) => (it.sabores || []).map((s) => s.produto_id));
    const idsProdutos = [...new Set([...carrinho.map((it) => it.produto_id), ...sabores])];
    const idsAdicionais = [...new Set(carrinho.flatMap((it) => it.adicionais || []))];

    let dados = null;
    try {
      const sb = window.cafeteriaSupabase;
      const [prods, adics, precos] = await comLimite(Promise.all([
        sb.from('produtos').select('*').in('id', idsProdutos),
        idsAdicionais.length ? sb.from('adicionais').select('*').in('id', idsAdicionais) : { data: [] },
        sb.from('produto_precos_faixa').select('*'),
        recarregarGruposOpcoes()
      ]), 5000);
      if (!prods.error && !adics.error && Array.isArray(prods.data)) {
        if (!precos.error && Array.isArray(precos.data)) allPrecosFaixa = precos.data;
        dados = {
          produtos: new Map(prods.data.map((p) => [String(p.id), p])),
          adicionais: new Map((adics.data || []).map((a) => [String(a.id), a]))
        };
      }
    } catch (e) {
      console.warn('Não foi possível conferir o carrinho agora:', e);
    }

    carrinho.forEach((it) => {
      delete it.indisponivel;
      const conhecido = dados?.produtos.get(String(it.produto_id))
        || allProdutos.find((p) => String(p.id) === String(it.produto_id));

      if (faltamSabores(conhecido, it)) {
        it.indisponivel = 'Faltam os 2 sabores. Remova e adicione de novo escolhendo as duas metades.';
        return;
      }
      if (!dados) return;

      const produto = dados.produtos.get(String(it.produto_id));
      if (!produto || produto.ativo === false || produto.disponivel === false) {
        it.indisponivel = 'Esgotado ou fora do cardápio.';
        return;
      }

      const idx = allProdutos.findIndex((p) => String(p.id) === String(produto.id));
      if (idx >= 0) allProdutos[idx] = { ...allProdutos[idx], ...produto };

      const vigencia = avaliarVigencia(produto);
      if (!vigencia.disponivel) {
        it.indisponivel = vigencia.motivo || 'Indisponível neste horário.';
        return;
      }

      let base = Number(vigencia.preco ?? produto.preco ?? 0);
      if (produto.tipo_montagem === 'meio_a_meio') {
        base = 0;
        for (const s of it.sabores) {
          const sabor = dados.produtos.get(String(s.produto_id));
          if (!sabor || sabor.ativo === false || sabor.disponivel === false) {
            it.indisponivel = `Sabor ${s.nome || sabor?.nome || 'escolhido'} esgotado.`;
            return;
          }
          base += metadeDe(sabor.preco);
        }
      }

      let unitario = base;
      for (const id of (it.adicionais || [])) {
        const adic = dados.adicionais.get(String(id));
        if (!adic || adic.ativo === false) {
          const nome = adic?.nome || allAdicionais.find((a) => String(a.id) === String(id))?.nome || 'escolhido';
          it.indisponivel = `Adicional ${nome} indisponível.`;
          return;
        }
        unitario += Number(adic.preco || 0);
      }

      // CAF-000143: opção esgotada, removida ou grupo que passou a ser obrigatório
      if (window.OpcoesProduto) {
        const conferida = window.OpcoesProduto.conferirOpcoes(gruposDe(produto), it.opcoes || []);
        if (!conferida.ok) {
          it.indisponivel = `${conferida.problemas[0]} Remova e monte de novo.`;
          return;
        }
        if (conferida.opcoes.length > 0) it.opcoes = conferida.opcoes;
        conferida.opcoes.forEach((o) => { unitario += o.preco_delta; });
        unitario = Math.round(unitario * 100) / 100;
      }

      if (Math.abs(unitario - Number(it.preco_unitario || 0)) > 0.004) {
        if (it.preco_anterior === undefined) it.preco_anterior = it.preco_unitario;
        it.preco_base = base;
        it.preco_unitario = unitario;
        resultado.precosAlterados.push(it.nome);
      }
      if (it.preco_anterior !== undefined && Math.abs(it.preco_anterior - it.preco_unitario) < 0.005) {
        delete it.preco_anterior;
      }
    });

    resultado.bloqueado = carrinho.some((it) => it.indisponivel);
    salvarCarrinhoCache();
    return resultado;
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
    if (window.cafeteriaFerias?.emFerias(onlineConfig.ferias, dateObj)) {
      return { fechado: true, ferias: true };
    }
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
          <span class="mesa-qr-banner__badge">Mesa ${escapeHtml(currentMesa.codigo)}</span>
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
          <span class="mesa-qr-banner__text">Peça online e retire no balcão sem fila (~${escapeHtml(onlineConfig.tempoEstimadoMin)} min ou agendado)</span>
        </div>
        <div class="mesa-qr-banner__actions">
          <button type="button" class="mesa-qr-btn-action hidden" id="btn-ver-tracking-topo" style="background:#c59b27; color:#1c1008; border-color:#c59b27;">
            📱 Acompanhar Meu Pedido
          </button>
        </div>
      `;
    }
    const heroHeader = !isModoMesa ? document.querySelector('.cardapio-hero') : null;
    if (heroHeader) {
      banner.classList.add('mesa-qr-banner--hero');
      heroHeader.appendChild(banner);
    } else {
      document.body.prepend(banner);
      observarAlturaTopo();
    }
    uiInjetada = true;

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
    document.getElementById('btn-abrir-carrinho')?.addEventListener('click', (e) => abrirModalCarrinho(e.currentTarget));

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
          <button type="button" class="btn btn--primary" id="btn-cust-adicionar" style="flex:1; min-height:44px; font-weight:700;">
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
          <div id="aviso-carrinho-conferencia" class="carrinho-aviso hidden" role="alert"></div>
          <div id="carrinho-itens-lista"></div>
          <div id="bloco-sugestoes-carrinho"></div>

          <div id="box-reserva-intervalo" class="carrinho-reserva hidden">
            <strong id="reserva-intervalo-texto"></strong>
            <button type="button" id="btn-cancelar-reserva-intervalo" class="carrinho-reserva__cancelar">Cancelar reserva</button>
          </div>
          <div id="box-janela-intervalo" class="hidden">
            <label class="campo-rotulo" for="select-janela-intervalo">Janela de retirada no intervalo</label>
            <select id="select-janela-intervalo" class="form-control campo-checkout"></select>
          </div>
          <div id="box-janelas-sugeridas" class="hidden" role="group" aria-label="Próximos horários livres"></div>

          <div style="margin-top:16px; padding-top:16px; border-top:1px solid #cbd5e1;">
            <label class="campo-rotulo" for="input-cliente-nome">Seu Nome (para identificação) *</label>
            <input type="text" id="input-cliente-nome" class="form-control campo-checkout" value="${savedNome}" placeholder="Ex: Lucas, Mariana..." autocomplete="given-name" required />
            <div id="box-cashback-fidelidade" style="display:none; font-size:12px; color:#15803d; background:#f0fdf4; border:1px solid #bbf7d0; padding:8px 10px; border-radius:6px; margin-bottom:12px; font-weight:600;"></div>

            ${isModoOnline ? `
              <label class="campo-rotulo" for="input-cliente-telefone">Seu WhatsApp com DDD *</label>
              <input type="tel" id="input-cliente-telefone" class="form-control campo-checkout" value="${savedTel}" placeholder="Ex: (51) 99999-9999" autocomplete="tel" inputmode="tel" required />

              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px; margin-bottom:12px;">
                <div id="bloco-modo-retirada" role="radiogroup" aria-labelledby="rotulo-modo-retirada">
                  <span class="campo-rotulo" id="rotulo-modo-retirada">Horário para Retirada no Balcão *</span>
                  <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                    <label class="campo-opcao" id="lbl-modo-imediato">
                      <input type="radio" name="modo_retirada_radio" value="imediato" checked />
                      <span>⚡ O quanto antes (~${escapeHtml(onlineConfig.tempoEstimadoMin)} min)</span>
                    </label>
                    <label class="campo-opcao" id="lbl-modo-agendado">
                      <input type="radio" name="modo_retirada_radio" value="agendado" />
                      <span>📅 Agendar / Encomenda</span>
                    </label>
                  </div>

                  <div id="aviso-antecedencia-carrinho" style="display:none; font-size:12px; color:#b45309; background:#fffbeb; border:1px solid #fde68a; padding:6px 10px; border-radius:6px; margin-bottom:8px;"></div>

                  <div id="box-agendamento-online" style="display:none; gap:8px; flex-wrap:wrap;">
                    <div style="flex:1; min-width:135px;">
                      <label class="campo-rotulo" for="input-retirada-data">Data da Retirada</label>
                      <input type="date" id="input-retirada-data" class="form-control campo-checkout" />
                    </div>
                    <div style="flex:1; min-width:135px;">
                      <label class="campo-rotulo" for="select-retirada-hora">Janela de retirada</label>
                      <select id="select-retirada-hora" class="form-control campo-checkout">
                        <option value="">Selecione a data...</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div style="margin-top:10px;" role="radiogroup" aria-labelledby="rotulo-pagamento">
                  <span class="campo-rotulo" id="rotulo-pagamento">Forma de Pagamento</span>
                  <div style="display:flex; flex-wrap:wrap; gap:10px;">
                    <label class="campo-opcao">
                      <input type="radio" name="forma-pagamento-online" value="pix" checked />
                      <span>⚡ Pix Online</span>
                    </label>
                    <label class="campo-opcao">
                      <input type="radio" name="forma-pagamento-online" value="balcao" />
                      <span>🏬 Pagar no Balcão</span>
                    </label>
                  </div>
                </div>
              </div>

              <div class="pedido-online-aviso-privacidade" style="font-size:12px; color:#475569; margin-bottom:10px; line-height:1.4; background:#f1f5f9; padding:8px 10px; border-radius:6px;">
                ℹ️ Seus dados (nome e WhatsApp) são usados exclusivamente para confirmação, histórico e entrega do seu pedido, conforme nossa <a href="/privacidade.html" target="_blank" rel="noopener" style="color:#0369a1; text-decoration:underline;">Política de Privacidade</a>.
              </div>

              <label style="display:flex; align-items:flex-start; gap:8px; font-size:12px; color:#475569; margin-bottom:12px; cursor:pointer; min-height:44px;">
                <input type="checkbox" id="check-marketing-online" style="margin-top:2px;" />
                <span>Quero receber novidades e promoções da Cafeteria do Teatro pelo WhatsApp (opcional).</span>
              </label>
            ` : ''}

            <label class="campo-rotulo" for="input-cliente-obs">Observações Gerais (opcional)</label>
            <input type="text" id="input-cliente-obs" class="form-control campo-checkout" placeholder="Ex: Guardanapos extras, adoçante..." />
          </div>

          <div id="container-cupom-cliente" style="margin-top:14px; padding:10px; background:#f8fafc; border-radius:8px; border:1px dashed #cbd5e1;">
            <label for="input-cupom-cliente" style="display:block; font-size:12px; font-weight:700; color:#334155; margin-bottom:6px;">
              🎟️ Tem um cupom de desconto? (Opcional)
            </label>
            <div style="display:flex; gap:8px;">
              <input type="text" id="input-cupom-cliente" class="form-control" placeholder="CÓDIGO" style="flex:1; min-width:0; min-height:44px; text-transform:uppercase; padding:6px 10px; font-size:16px; border:1px solid #cbd5e1; border-radius:6px;" />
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
          <button type="button" class="btn btn--primary" id="btn-enviar-pedido-cliente" style="width:100%; min-height:46px; font-size:15px; font-weight:700;">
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
    document.getElementById('btn-cancelar-reserva-intervalo')?.addEventListener('click', () => {
      definirReservaIntervalo(false);
      anunciarCardapioA11y('Reserva para o intervalo cancelada.');
      abrirModalCarrinho();
    });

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
      const sb = window.getSupabase();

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
          <div id="tracking-lista-pedidos" class="tracking-lista hidden" role="group" aria-label="Seus pedidos recentes"></div>
          <div id="tracking-desatualizado" class="carrinho-aviso hidden" role="status"></div>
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
              <strong id="tracking-mesa-lbl">${isModoMesa ? escapeHtml(currentMesa.codigo) : 'Retirada no Balcão'}</strong>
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

          <div id="tracking-pix-falha" class="carrinho-aviso hidden" role="alert">
            <p id="tracking-pix-falha-texto"></p>
            <button type="button" id="btn-tracking-tentar-pix" class="btn btn--outline-dark" style="min-height:44px;">Tentar gerar o Pix de novo</button>
          </div>

          <!-- CAF-000123: Pagamento Pix Online com Confirmação Automática -->
          <div id="tracking-pix-box" style="display:none; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:10px; padding:12px; margin-bottom:14px; text-align:center;">
            <div style="font-size:12px; font-weight:700; color:#166534; margin-bottom:6px; display:flex; justify-content:space-between; align-items:center;">
              <span>⚡ Pagamento Pix Online</span>
              <span id="tracking-pix-timer" style="font-family:monospace; font-weight:700; color:#b45309;">--:--</span>
            </div>
            <div id="tracking-pix-qr" class="tracking-pix-qr"></div>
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
      </div>
    `;
    document.body.appendChild(modalTracking);
    document.getElementById('modal-tracking-close')?.addEventListener('click', fecharModalTracking);
    document.getElementById('btn-tracking-copiar-pix')?.addEventListener('click', function () {
      const payload = pixPorPedido.get(pedidoExibidoId)?.cobranca?.payload;
      if (payload && window.cafeteriaPix) {
        window.cafeteriaPix.copiarCodigoPix(payload, this);
      }
    });
    const gerarDeNovo = () => {
      const estado = pixPorPedido.get(pedidoExibidoId);
      if (estado) iniciarFluxoPixOnline({ ...estado, forcar: true });
    };
    document.getElementById('btn-tracking-regenerar-pix')?.addEventListener('click', gerarDeNovo);
    document.getElementById('btn-tracking-tentar-pix')?.addEventListener('click', gerarDeNovo);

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
          supabaseClient: window.getSupabase(),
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
        cardapioShowToast('Erro ao ativar aviso: ' + mensagemAmigavel(err), 'error');
      }
    });

    document.getElementById('btn-cancelar-push-pedido')?.addEventListener('click', async () => {
      if (!activePedidoToken || !window.WebPushCliente) return;
      try {
        await window.WebPushCliente.desativarAvisoPushPedido({
          pedidoToken: activePedidoToken,
          supabaseClient: window.getSupabase(),
          dbClientePedido: window.cafeteriaDB?.clientePedido
        });
        atualizarUiPushTracking(null, activePedidoToken);
        cardapioShowToast('Aviso de notificação cancelado.', 'info');
      } catch (err) {
        console.warn('Erro ao cancelar Web Push:', err);
        cardapioShowToast('Erro ao cancelar aviso: ' + mensagemAmigavel(err), 'error');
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
      selectHora.innerHTML = hDia.ferias
        ? '<option value="">Fechado para férias nesta data</option>'
        : '<option value="">Fechado neste dia da semana</option>';
      return;
    }

    // CAF-000146: com capacidade ligada o servidor define as janelas e diz se o carrinho cabe
    const disponibilidade = await consultarDisponibilidade(dataIso);
    if (disponibilidade?.ativo) {
      const minimo = Date.now() + Math.max(15 * 60 * 1000, getMaxAntecedenciaCarrinhoHoras().maxHoras * 3600 * 1000);
      preencherJanelas(selectHora, disponibilidade.janelas.filter((j) =>
        new Date(`${dataIso}T${j.inicio}:00-03:00`).getTime() >= minimo));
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

  async function consultarDisponibilidade(dataIso) {
    const consultar = window.cafeteriaDB?.clientePedido?.consultarDisponibilidadeJanelas;
    if (!consultar) return null;
    const itens = carrinho.map((it) => ({ produto_id: it.produto_id, quantidade: it.quantidade }));
    return window.cafeteriaDB.clientePedido.consultarDisponibilidadeJanelas(dataIso, itens);
  }

  function preencherJanelas(select, janelas) {
    const anterior = select.value;
    if (janelas.length === 0) {
      select.innerHTML = '<option value="">Sem horários disponíveis nesta data (escolha outro dia)</option>';
      return;
    }
    select.innerHTML = janelas.map((j) =>
      `<option value="${escapeHtml(j.inicio)}" ${j.disponivel ? '' : 'disabled'}>${escapeHtml(j.inicio)} ${j.disponivel ? '' : '(Horário lotado)'}</option>`
    ).join('');
    if (janelas.some((j) => j.disponivel && j.inicio === anterior)) select.value = anterior;
    else select.value = janelas.find((j) => j.disponivel)?.inicio || '';
  }

  // Tempo prometido e, na reserva do intervalo, a escolha da janela curta
  async function atualizarCapacidade() {
    if (!isModoOnline) return;
    const hoje = window.datasSP?.hojeSP ? window.datasSP.hojeSP() : new Date().toISOString().slice(0, 10);
    const disponibilidade = await consultarDisponibilidade(hoje);
    const caixa = document.getElementById('box-janela-intervalo');
    const select = document.getElementById('select-janela-intervalo');
    const rotulo = document.querySelector('#lbl-modo-imediato span');
    if (rotulo && disponibilidade?.tempo_estimado_min) {
      rotulo.textContent = `⚡ O quanto antes (~${disponibilidade.tempo_estimado_min} min)`;
    }
    if (!caixa || !select) return;
    const mostrar = Boolean(disponibilidade?.ativo && reservandoParaIntervalo);
    caixa.classList.toggle('hidden', !mostrar);
    if (!mostrar) {
      select.innerHTML = '';
      return;
    }
    const inicio = horarioIntervalo();
    const limite = Date.now() + 11 * 60 * 1000;
    preencherJanelas(select, disponibilidade.janelas.filter((j) =>
      j.inicio >= inicio && j.inicio < somarMinutos(inicio, 20)
      && new Date(`${hoje}T${j.inicio}:00-03:00`).getTime() > limite));
  }

  function somarMinutos(hora, minutos) {
    const [h, m] = hora.split(':').map(Number);
    const total = h * 60 + m + minutos;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  // RF09: janela lotada no envio; o carrinho fica e o cliente escolhe uma das próximas livres
  function oferecerJanelas(err) {
    const box = document.getElementById('box-janelas-sugeridas');
    if (!box) return;
    let livres = [];
    if (err?.hint === 'CAPACIDADE_JANELA') {
      try { livres = JSON.parse(err.details); } catch (_) { livres = []; }
    }
    box.replaceChildren(...livres.map((hora) => {
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'campo-opcao';
      botao.textContent = `Retirar às ${hora}`;
      botao.addEventListener('click', () => {
        const select = document.getElementById(reservandoParaIntervalo ? 'select-janela-intervalo' : 'select-retirada-hora');
        if (!select) return;
        let opcao = Array.from(select.options).find((o) => o.value === hora);
        if (!opcao) select.add(opcao = new Option(hora, hora));
        opcao.disabled = false;
        select.value = hora;
        box.replaceChildren();
        anunciarCardapioA11y(`Horário trocado para ${hora}.`);
        atualizarBotaoEnviar();
      });
      return botao;
    }));
    box.classList.toggle('hidden', livres.length === 0);
  }

  function injetarBotoes() {
    if (!uiInjetada || mesaFechada) return;
    const cards = document.querySelectorAll('.produto-card, .combo-card');
    cards.forEach(card => {
      if (card.querySelector('.btn-pedir-item')) return;

      const isEsgotado = card.classList.contains('produto-esgotado');
      const nomeEl = card.querySelector('.produto-card__name, .combo-card__name');
      if (!nomeEl) return;

      const produto = allProdutos.find(p => String(p.id) === card.dataset.produtoId);
      if (!produto) return;

      // Se está na mesa e o produto é "Só por encomenda", não oferece na mesa
      if (isModoMesa && produto.apenas_encomenda) {
        return;
      }

      // Badge de encomenda/antecedência
      if (!card.querySelector('.badge-encomenda') && (produto.apenas_encomenda || Number(produto.antecedencia_min_horas || 0) > 0)) {
        const h = Number(produto.antecedencia_min_horas || 24);
        const badgeEnc = document.createElement('div');
        badgeEnc.className = 'badge-encomenda';
        badgeEnc.style.cssText = 'font-size:11px; font-weight:700; color:#b45309; background:#fffbeb; border:1px solid #fde68a; border-radius:4px; padding:2px 6px; display:inline-block; margin-top:4px;';
        badgeEnc.textContent = `📅 Encomenda (${h}h antecedência)`;
        nomeEl.parentElement?.appendChild(badgeEnc);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-pedir-item';
      btn.innerHTML = isEsgotado ? 'Esgotado' : (produto.apenas_encomenda ? '📅 Encomendar' : '＋ Pedir');
      btn.disabled = isEsgotado;
      const precoFmt = formatarReais(precoAtual(produto));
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

      const footer = card.querySelector('.produto-card__footer, .combo-card__price-wrap, .produto-card__body');
      if (footer) {
        footer.appendChild(btn);
      }
    });
  }

  function conectarBotoesProdutos() {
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
    if (mesaFechada) {
      cardapioShowToast('A cafeteria está fechada no momento.', 'warning');
      return;
    }
    itemSendoCustomizado = produto;
    customizacaoState = {
      quantidade: 1,
      adicionaisSelecionados: [],
      saboresSelecionados: [],
      observacoes: ''
    };

    // CAF-000069: Registrar visualização de detalhes do produto
    if (window.cafeteriaMenuAnalytics && produto) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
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
      const selos = window.AlergenicosUtils.renderSelosHtml(produto.alergenicos || [], { escapeFn: escapeHtml });
      const aviso = window.AlergenicosUtils.renderAvisoContaminacaoHtml(produto.contaminacao_cruzada_aviso, { escapeFn: escapeHtml });
      alergHtml = `
        <div id="cust-modal-selos" style="margin-bottom:8px;">${selos}</div>
        <div id="cust-modal-aviso" style="margin-bottom:12px;">${aviso}</div>
      `;
    }

    let html = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <span style="font-size:14px; color:#64748b;">Preço base:</span>
        <strong style="font-size:18px; color:#1c1008;">${formatarReais(precoAtual(produto))}</strong>
      </div>
      <p style="font-size:13px; color:#475569; margin-bottom:12px;">${escapeHtml(produto.descricao || '')}</p>
      ${alergHtml}
    `;

    if (produto.tipo_montagem === 'meio_a_meio') {
      const saboresDisponiveis = allProdutos.filter(p => p.categoria_id === produto.categoria_id && p.id !== produto.id && p.disponivel !== false);
      const opcoes = saboresDisponiveis
        .map(s => `<option value="${escapeHtml(s.id)}">½ ${escapeHtml(s.nome)} (+ ${formatarReais(metadeDe(s.preco))})</option>`)
        .join('');
      html += `
        <div style="margin-bottom:16px;">
          <label class="campo-rotulo" for="cust-sabor-1">Escolha o 1º Sabor (Metade) *</label>
          <select id="cust-sabor-1" class="form-control campo-checkout cust-sabor">
            <option value="">Selecione...</option>
            ${opcoes}
          </select>

          <label class="campo-rotulo" for="cust-sabor-2">Escolha o 2º Sabor (Metade) *</label>
          <select id="cust-sabor-2" class="form-control campo-checkout cust-sabor">
            <option value="">Selecione...</option>
            ${opcoes}
          </select>
        </div>
      `;
    }

    seletorOpcoes = null;
    const grupos = gruposDe(produto);
    if (grupos.length > 0) html += '<div id="cust-opcoes"></div>';

    if (adicionaisDisponiveis.length > 0) {
      html += `
        <div style="margin-bottom:16px;">
          <label style="font-size:13px; font-weight:700; color:#1e293b; display:block; margin-bottom:6px;">Adicionais & Opcionais:</label>
          <div class="adicionais-list-cliente">
            ${adicionaisDisponiveis.map(a => `
              <label class="adicional-item-label">
                <span style="font-size:13px; font-weight:600; color:#334155;">
                  <input type="checkbox" value="${escapeHtml(a.id)}" data-preco="${escapeHtml(a.preco)}" class="cust-check-adic" />
                  &nbsp; ${escapeHtml(a.nome)}
                </span>
                <span style="font-size:13px; font-weight:700; color:#c59b27;">+ R$ ${Number(a.preco).toFixed(2).replace('.', ',')}</span>
              </label>
            `).join('')}
          </div>
        </div>
      `;
    }

    if (grupos.length > 0) {
      html += '<button type="button" class="btn-salvar-favorita" id="btn-cust-favoritar">⭐ Salvar como minha favorita</button>';
    }

    html += `
      <div style="margin-bottom:10px;">
        <label for="cust-obs" class="campo-rotulo">Observações para o preparo:</label>
        <textarea id="cust-obs" class="form-control campo-checkout" placeholder="Ex: Sem açúcar, leite vegetal, gelo à parte..." style="height:60px;"></textarea>
      </div>
    `;

    body.innerHTML = html;

    body.querySelectorAll('.cust-sabor').forEach(sel => {
      sel.addEventListener('change', recalcularPrecoBotaoCustomizar);
    });
    body.querySelectorAll('.cust-check-adic').forEach(chk => {
      chk.addEventListener('change', recalcularPrecoBotaoCustomizar);
    });

    const obsInput = document.getElementById('cust-obs');
    if (obsInput) {
      obsInput.addEventListener('input', (e) => {
        customizacaoState.observacoes = e.target.value.trim();
      });
    }

    montarOpcoesDoModal(grupos);
    document.getElementById('btn-cust-favoritar')?.addEventListener('click', salvarFavoritaDoModal);
    recalcularPrecoBotaoCustomizar();
    gerenciarAberturaModal(modal, triggerEl, () => fecharModalCustomizar());

    // Disponibilidade das opções conferida na abertura (CA13)
    if (grupos.length > 0) {
      const antes = JSON.stringify(grupos);
      recarregarGruposOpcoes(produto.id).then(() => {
        if (itemSendoCustomizado !== produto) return;
        const atuais = gruposDe(produto);
        if (JSON.stringify(atuais) === antes) return;
        const escolhidas = seletorOpcoes?.estado().opcoes || [];
        const validas = window.OpcoesProduto.conferirOpcoes(atuais, escolhidas.map((o) => o.id)).ids;
        montarOpcoesDoModal(atuais, validas);
        recalcularPrecoBotaoCustomizar();
      });
    }
  }

  function montarOpcoesDoModal(grupos, selecao = null) {
    const container = document.getElementById('cust-opcoes');
    if (!container || !window.OpcoesProduto) return;
    seletorOpcoes = window.OpcoesProduto.montarSeletor(container, {
      grupos,
      selecao,
      escapeFn: escapeHtml,
      onChange: recalcularPrecoBotaoCustomizar
    });
  }

  function recalcularPrecoBotaoCustomizar() {
    if (!itemSendoCustomizado) return;
    let base = precoAtual(itemSendoCustomizado);

    const s1 = document.getElementById('cust-sabor-1')?.value;
    const s2 = document.getElementById('cust-sabor-2')?.value;
    if (itemSendoCustomizado.tipo_montagem === 'meio_a_meio') {
      base = 0;
      if (s1) {
        const prodS1 = allProdutos.find(p => p.id === s1);
        if (prodS1) base += metadeDe(prodS1.preco);
      }
      if (s2) {
        const prodS2 = allProdutos.find(p => p.id === s2);
        if (prodS2) base += metadeDe(prodS2.preco);
      }
    }

    let adicionaisTotal = 0;
    document.querySelectorAll('.cust-check-adic:checked').forEach(chk => {
      adicionaisTotal += Number(chk.dataset.preco || 0);
    });

    const opcoes = seletorOpcoes?.estado();
    const unitario = base + adicionaisTotal + (opcoes?.acrescimoCents || 0) / 100;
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
        selosEl.innerHTML = window.AlergenicosUtils.renderSelosHtml(combinados, { escapeFn: escapeHtml });
      }
    }

    const btn = document.getElementById('btn-cust-adicionar');
    if (btn) {
      btn.disabled = Boolean(opcoes?.pendente);
      btn.textContent = opcoes?.pendente
        ? `Escolha: ${opcoes.pendente} • R$ ${total.toFixed(2).replace('.', ',')}`
        : `Adicionar • R$ ${total.toFixed(2).replace('.', ',')}`;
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
      const selects = ['cust-sabor-1', 'cust-sabor-2'].map((id) => document.getElementById(id));
      const vazios = selects.filter((sel) => sel && !sel.value);
      if (vazios.length > 0 || selects.some((sel) => !sel)) {
        vazios.forEach((sel) => marcarErroCampo(sel, 'Escolha este sabor para montar o meio a meio.', () => Boolean(sel.value)));
        focarCampo(vazios[0]);
        anunciarCardapioA11y('Selecione os dois sabores para a montagem meio a meio.', true);
        return;
      }
      sabores = selects.map((sel, i) => ({
        lado: String(i + 1),
        produto_id: sel.value,
        nome: allProdutos.find((p) => String(p.id) === String(sel.value))?.nome || ''
      }));
    }

    const escolhaOpcoes = seletorOpcoes?.estado();
    if (escolhaOpcoes?.pendente) {
      anunciarCardapioA11y(`Escolha ${escolhaOpcoes.pendente} para continuar.`, true);
      return;
    }

    const adicionais = [];
    document.querySelectorAll('.cust-check-adic:checked').forEach(chk => {
      adicionais.push(chk.value);
    });

    let precoBase = precoAtual(itemSendoCustomizado);
    if (itemSendoCustomizado.tipo_montagem === 'meio_a_meio') {
      precoBase = 0;
      sabores.forEach(sb => {
        const p = allProdutos.find(x => String(x.id) === String(sb.produto_id));
        if (p) precoBase += metadeDe(p.preco);
      });
    }

    let precoUnitario = precoBase;
    adicionais.forEach(adicId => {
      const a = allAdicionais.find(x => x.id === adicId);
      if (a) precoUnitario += Number(a.preco || 0);
    });
    precoUnitario += (escolhaOpcoes?.acrescimoCents || 0) / 100;

    carrinho.push({
      produto_id: itemSendoCustomizado.id,
      nome: itemSendoCustomizado.nome,
      quantidade: customizacaoState.quantidade,
      preco_base: precoBase,
      preco_unitario: precoUnitario,
      adicionais: adicionais,
      sabores: sabores,
      ...(escolhaOpcoes?.opcoes.length ? { opcoes: escolhaOpcoes.opcoes } : {}),
      observacoes: customizacaoState.observacoes
    });

    // CAF-000069: Registrar adição à sacola / carrinho
    if (window.cafeteriaMenuAnalytics && itemSendoCustomizado) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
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
    seletorOpcoes = null;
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
      document.body.classList.add('tem-barra-carrinho');
      document.documentElement.style.setProperty('--altura-barra-carrinho', `${barra.offsetHeight || 80}px`);
    } else {
      barra.classList.add('hidden');
      document.body.classList.remove('tem-barra-carrinho');
      document.documentElement.style.removeProperty('--altura-barra-carrinho');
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
    atualizarBotaoEnviar();
  }

  function atualizarBotaoEnviar() {
    const btn = document.getElementById('btn-enviar-pedido-cliente');
    if (!btn) return;
    const rotulo = isModoMesa ? '🚀 Enviar Pedido para o Atendente' : '🛍️ Confirmar Pedido para Retirada';
    const total = document.getElementById('carrinho-modal-total-lbl')?.textContent;
    btn.textContent = enviandoPedido ? 'Enviando Pedido...' : (carrinho.length && total ? `${rotulo} • ${total}` : rotulo);
    btn.disabled = enviandoPedido || mesaFechada || carrinho.some((it) => it.indisponivel);
    if (btn.disabled && !enviandoPedido) btn.setAttribute('aria-describedby', 'aviso-carrinho-conferencia');
    else btn.removeAttribute('aria-describedby');
  }

  function horarioIntervalo() {
    if (!espetaculoHojeConfig) return '';
    return window.theaterMode?.getTheaterIntervalInfo(espetaculoHojeConfig).horario
      || espetaculoHojeConfig.espetaculo_horario_intervalo || '';
  }

  function definirReservaIntervalo(ativa) {
    reservandoParaIntervalo = Boolean(ativa);
    window.__cafeteriaReservandoIntervalo = reservandoParaIntervalo;
    window.reavaliarCardapioFaixas?.();
  }

  // O servidor só grava o horário do intervalo em pedido agendado (mínimo de 10 minutos à frente)
  function retiradaDoIntervalo() {
    const escolhida = document.getElementById('select-janela-intervalo')?.value;
    const [h, m] = (escolhida || horarioIntervalo()).split(':');
    const dia = window.datasSP?.hojeSP ? window.datasSP.hojeSP() : new Date().toISOString().slice(0, 10);
    const quando = new Date(`${dia}T${String(h).padStart(2, '0')}:${m}:00-03:00`);
    if (Number.isNaN(quando.getTime()) || quando.getTime() - Date.now() < 11 * 60 * 1000) return null;
    return quando.toISOString();
  }

  function renderizarReserva() {
    atualizarCapacidade();
    const box = document.getElementById('box-reserva-intervalo');
    if (!box) return;
    box.classList.toggle('hidden', !reservandoParaIntervalo);
    document.getElementById('bloco-modo-retirada')?.classList.toggle('hidden', reservandoParaIntervalo);
    if (reservandoParaIntervalo) {
      const hora = horarioIntervalo();
      document.getElementById('reserva-intervalo-texto').textContent = hora
        ? `🎭 Reserva para o intervalo das ${hora}`
        : '🎭 Reserva para o intervalo';
    }
  }

  function renderizarAvisoCarrinho() {
    const aviso = document.getElementById('aviso-carrinho-conferencia');
    if (!aviso) return;
    const linhas = [];
    const indisponiveis = carrinho.filter((it) => it.indisponivel).map((it) => it.nome);
    const alterados = carrinho.filter((it) => it.preco_anterior !== undefined).map((it) => it.nome);
    if (mesaFechada) linhas.push('A cafeteria está fechada no momento. O pedido não pode ser enviado agora.');
    if (indisponiveis.length) linhas.push(`Indisponível: ${indisponiveis.join(', ')}. Remova para enviar o pedido.`);
    if (alterados.length) linhas.push(`O preço mudou: ${alterados.join(', ')}. Confira o novo total antes de enviar.`);
    aviso.textContent = linhas.join(' ');
    aviso.classList.toggle('hidden', linhas.length === 0);
  }

  function renderizarCarrinho() {
    const lista = document.getElementById('carrinho-itens-lista');
    const totalLbl = document.getElementById('carrinho-modal-total-lbl');
    if (!lista) return;

    renderizarReserva();
    renderizarAvisoCarrinho();

    if (carrinho.length === 0) {
      lista.innerHTML = '<p style="text-align:center; color:#64748b; padding:20px;">Seu pedido está vazio.</p>';
      if (totalLbl) totalLbl.textContent = 'R$ 0,00';
      const descRow = document.getElementById('carrinho-desconto-row');
      if (descRow) descRow.style.display = 'none';
      cupomAplicado = null;
      renderizarSugestoesCarrinhoModal();
      atualizarBotaoEnviar();
      return;
    }

    lista.innerHTML = carrinho.map((it, idx) => {
      const nome = escapeHtml(it.nome);
      const sabores = (it.sabores || [])
        .map((s) => `½ ${s.nome || allProdutos.find((p) => String(p.id) === String(s.produto_id))?.nome || 'sabor'}`)
        .join(' + ');
      const adicionais = (it.adicionais || [])
        .map((id) => allAdicionais.find((x) => String(x.id) === String(id))?.nome || 'adicional indisponível')
        .join(', ');

      return `
        <div class="carrinho-item-row${it.indisponivel ? ' carrinho-item-row--indisponivel' : ''}">
          <div class="carrinho-item-info">
            <h4>${it.quantidade}x ${nome}</h4>
            ${sabores ? `<p class="carrinho-item-detalhes">${escapeHtml(sabores)}</p>` : ''}
            ${(it.opcoes || []).length ? `<p class="carrinho-item-detalhes">${escapeHtml(it.opcoes.map((o) => o.nome).join(' · '))}</p>` : ''}
            ${adicionais ? `<p class="carrinho-item-detalhes">+ ${escapeHtml(adicionais)}</p>` : ''}
            ${it.observacoes ? `<p class="carrinho-item-detalhes" style="font-style:italic;">Obs: ${escapeHtml(it.observacoes)}</p>` : ''}
            ${it.preco_anterior !== undefined ? `<p class="carrinho-item-alerta">Preço atualizado: de ${formatarReais(it.preco_anterior)} para ${formatarReais(it.preco_unitario)}</p>` : ''}
            ${it.indisponivel ? `<p class="carrinho-item-alerta">${escapeHtml(it.indisponivel)}</p>` : ''}
          </div>
          <div class="carrinho-item-acoes">
            <strong style="font-size:14px; color:#1c1008;">${formatarReais(it.quantidade * it.preco_unitario)}</strong>
            ${it.indisponivel ? '' : `
              <div class="qty-control">
                <button type="button" data-qtd="-1" data-idx="${idx}" aria-label="Diminuir quantidade de ${nome}" ${it.quantidade <= 1 ? 'disabled' : ''}>−</button>
                <span>${it.quantidade}</span>
                <button type="button" data-qtd="1" data-idx="${idx}" aria-label="Aumentar quantidade de ${nome}" ${it.quantidade >= LIMITE_QUANTIDADE ? 'disabled' : ''}>+</button>
              </div>`}
            <button type="button" class="btn-remover-item-carrinho" data-idx="${idx}" aria-label="Remover ${nome}">✕ Remover</button>
          </div>
        </div>
      `;
    }).join('');

    lista.querySelectorAll('button[data-qtd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const { idx, qtd } = btn.dataset;
        const item = carrinho[Number(idx)];
        if (!item) return;
        item.quantidade = limitarQuantidade(item.quantidade + Number(qtd));
        salvarCarrinhoCache();
        renderizarCarrinho();
        anunciarCardapioA11y(`${item.nome}: quantidade ${item.quantidade}.`);
        const mesmo = lista.querySelector(`button[data-idx="${idx}"][data-qtd="${qtd}"]:not([disabled])`)
          || lista.querySelector(`button[data-idx="${idx}"][data-qtd]:not([disabled])`);
        mesmo?.focus();
      });
    });

    lista.querySelectorAll('.btn-remover-item-carrinho').forEach(btn => {
      btn.addEventListener('click', () => {
        carrinho.splice(Number(btn.dataset.idx), 1);
        salvarCarrinhoCache();
        anunciarCardapioA11y('Item removido do pedido.');
        renderizarCarrinho();
        if (isModoOnline) atualizarModoRetiradaUI();
        document.getElementById('modal-carrinho-close')?.focus();
      });
    });

    atualizarTotaisCarrinhoCliente();
    renderizarSugestoesCarrinhoModal();
  }

  function abrirModalCarrinho(triggerEl) {
    const modal = document.getElementById('modal-carrinho-cliente');
    const lista = document.getElementById('carrinho-itens-lista');
    if (!modal || !lista) return;
    const jaAberto = !modal.classList.contains('hidden');

    // CAF-000069: Registrar início de checkout / abertura do carrinho
    if (window.cafeteriaMenuAnalytics && carrinho.length > 0 && !jaAberto) {
      window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
        canal: isModoMesa ? 'mesa' : (isModoOnline ? 'retirada' : 'vitrine'),
        tipoEvento: 'begin_checkout'
      });
    }

    if (!jaAberto) ultimaExibicaoSugestoes = '';
    renderizarCarrinho();
    if (!jaAberto) gerenciarAberturaModal(modal, triggerEl, () => fecharModalCarrinho());
    if (carrinho.length === 0) return;

    conferirCarrinho().then(() => renderizarCarrinho());

    if (window.cafeteriaCashback) {
      (async () => {
        try {
          const sb = window.getSupabase();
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

    if (isModoOnline) {
      atualizarModoRetiradaUI();
    }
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
              const imgUrl = window.cafeteriaUrl?.imagem(p.imagem_data || p.imagem);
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
          preco_unitario: precoAtual(combo),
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
        if (prod && (prod.tipo_montagem === 'meio_a_meio' || exigeEscolha(prod))) {
          // CAF-000168: meio a meio só entra no carrinho com os 2 sabores escolhidos
          // CAF-000143: o mesmo para produto com grupo obrigatório
          fecharModalCarrinho();
          abrirModalCustomizar(prod, document.getElementById('btn-abrir-carrinho'));
          window.SugestoesUtils?.registrarEventoAceite?.(canal, prod.id, rId || null);
        } else if (prod) {
          carrinho.push({
            produto_id: prod.id,
            nome: prod.nome,
            preco_unitario: precoAtual(prod),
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

    // O carrinho é redesenhado a cada ajuste: conta a exibição só quando as sugestões mudam
    const exibidas = (res.itens || []).map((p) => p.id).join(',');
    if (exibidas && exibidas !== ultimaExibicaoSugestoes) {
      ultimaExibicaoSugestoes = exibidas;
      window.SugestoesUtils?.registrarEventoExibicao?.(canal, res.itens, res.regraId);
    }
  }

  // CAF-000169 (RF06): erro junto ao campo, mantido até a correção
  function marcarErroCampo(campo, mensagem, valido) {
    if (!campo) return;
    let erro = document.getElementById(`${campo.id}-erro`);
    if (!erro) {
      erro = document.createElement('p');
      erro.id = `${campo.id}-erro`;
      erro.className = 'campo-erro';
      campo.insertAdjacentElement('afterend', erro);
    }
    erro.textContent = mensagem;
    campo.setAttribute('aria-invalid', 'true');
    campo.setAttribute('aria-describedby', erro.id);
    campo._validar = valido;
    if (!campo._ouvindoErro) {
      campo._ouvindoErro = true;
      const revalidar = () => {
        if (campo._validar?.()) {
          document.getElementById(`${campo.id}-erro`)?.remove();
          campo.removeAttribute('aria-invalid');
          campo.removeAttribute('aria-describedby');
        }
      };
      campo.addEventListener('input', revalidar);
      campo.addEventListener('change', revalidar);
    }
  }

  function focarCampo(campo) {
    if (!campo) return;
    campo.focus();
    campo.scrollIntoView?.({ block: 'center' });
  }

  function validarCheckout() {
    const nome = document.getElementById('input-cliente-nome');
    const tel = document.getElementById('input-cliente-telefone');
    const regras = [[nome, 'Informe seu nome para identificação do pedido.', () => Boolean(nome.value.trim())]];
    if (isModoOnline) {
      regras.push([tel, 'Informe um WhatsApp válido com DDD (ex: 51 99999-9999).', () => {
        const digitos = tel.value.replace(/\D/g, '');
        return digitos.length >= 10 && digitos.length <= 13;
      }]);
      const agendado = document.querySelector('input[name="modo_retirada_radio"]:checked')?.value === 'agendado';
      if (agendado && !reservandoParaIntervalo) {
        const data = document.getElementById('input-retirada-data');
        const hora = document.getElementById('select-retirada-hora');
        regras.push([data, 'Escolha a data da retirada.', () => Boolean(data.value)]);
        regras.push([hora, 'Escolha uma janela de horário disponível.', () => Boolean(hora.value)]);
      }
    }

    const invalidas = regras.filter(([campo, , valido]) => campo && !valido());
    invalidas.forEach(([campo, mensagem, valido]) => marcarErroCampo(campo, mensagem, valido));
    if (invalidas.length === 0) return true;
    focarCampo(invalidas[0][0]);
    anunciarCardapioA11y(invalidas[0][1], true);
    return false;
  }

  async function enviarPedidoFinal() {
    if (enviandoPedido) return;
    if (carrinho.length === 0) {
      cardapioShowToast('Adicione pelo menos um item ao pedido antes de enviar.', 'warning');
      return;
    }
    if (mesaFechada) {
      cardapioShowToast('A cafeteria está fechada no momento.', 'warning');
      return;
    }
    if (!validarCheckout()) return;

    enviandoPedido = true;
    atualizarBotaoEnviar();
    try {
      const conferencia = await conferirCarrinho();
      if (conferencia.bloqueado || conferencia.precosAlterados.length > 0) {
        enviandoPedido = false;
        renderizarCarrinho();
        const aviso = document.getElementById('aviso-carrinho-conferencia');
        aviso?.scrollIntoView?.({ block: 'center' });
        anunciarCardapioA11y(aviso?.textContent || 'Confira o pedido antes de enviar.', true);
        return;
      }
      await transmitirPedido();
    } finally {
      enviandoPedido = false;
      atualizarBotaoEnviar();
    }
  }

  async function transmitirPedido() {
    const nomeInput = document.getElementById('input-cliente-nome');
    const obsInput = document.getElementById('input-cliente-obs');
    const clienteNome = (nomeInput?.value || '').trim();

    localStorage.setItem('cafeteria_cliente_nome', clienteNome);

    const itensPayload = carrinho.map(it => ({
      produto_id: it.produto_id,
      quantidade: it.quantidade,
      adicionais: it.adicionais || [],
      sabores: (it.sabores || []).map(({ lado, produto_id }) => ({ lado, produto_id })),
      ...((it.opcoes || []).length ? { opcoes: it.opcoes.map((o) => o.id) } : {}),
      observacoes: it.observacoes || ''
    }));

    const idempotencyKey = crypto.randomUUID ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now());

    if (isModoOnline) {
      const telVal = (document.getElementById('input-cliente-telefone')?.value || '').trim();
      localStorage.setItem('cafeteria_cliente_telefone', telVal);

      let modoRetirada = document.querySelector('input[name="modo_retirada_radio"]:checked')?.value || 'imediato';
      let retiradaEmIso = null;

      if (reservandoParaIntervalo) {
        retiradaEmIso = retiradaDoIntervalo();
        modoRetirada = retiradaEmIso ? 'agendado' : 'imediato';
      } else if (modoRetirada === 'agendado') {
        const dataVal = document.getElementById('input-retirada-data')?.value;
        const horaVal = document.getElementById('select-retirada-hora')?.value;
        retiradaEmIso = new Date(`${dataVal}T${horaVal}:00-03:00`).toISOString();
      }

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
          // 'balcao' não é forma de pagamento: fica nula até o recebimento, como no PDV
          forma_pagamento: formaPagamentoOnline === 'balcao' ? null : formaPagamentoOnline,
          itens: itensPayload
        }, idempotencyKey);

        if (res && res.sucesso) {
          if (window.cafeteriaMenuAnalytics) {
            window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
              canal: 'retirada',
              tipoEvento: 'purchase',
              valor: subtotalOnline
            });
          }

          if (cupomAplicado && cupomAplicado.campanha_id && window.couponValidator && res.pedido_id) {
            try {
              await window.couponValidator.registerCouponUsage(
                window.getSupabase(),
                cupomAplicado.campanha_id,
                res.pedido_id
              );
            } catch (couponErr) {
              console.warn('[CardapioCliente] Falha ao registrar cupom:', couponErr);
            }
          }
          cupomAplicado = null;
          if (reservandoParaIntervalo) definirReservaIntervalo(false);
          registrarPedidoNovo(res);
          carrinho = [];
          salvarCarrinhoCache();
          fecharModalCarrinho();
          iniciarTrackingPedido(activePedidoToken);
          anunciarCardapioA11y('Pedido realizado com sucesso! Acompanhe o status nesta tela.', true);
          abrirModalTracking();

          if (formaPagamentoOnline === 'pix' || res.exigir_pagamento || res.status === 'aguardando_pagamento') {
            pedidoExibidoId = String(res.pedido_id);
            iniciarFluxoPixOnline({
              pedidoId: res.pedido_id,
              numeroPedido: res.numero_pedido || res.pedido_id,
              total: Number(res.total || subtotalOnline),
              exigido: Boolean(res.exigir_pagamento || res.status === 'aguardando_pagamento')
            });
          }
        } else {
          const falha = 'Erro ao enviar pedido: ' + mensagemAmigavel(res?.mensagem);
          cardapioShowToast(falha, 'error');
          anunciarCardapioA11y(falha, true);
        }
      } catch (err) {
        await tratarFalhaEnvio(err);
      }
      return;
    }

    // Modo Mesa (CAF-000037)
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
          window.cafeteriaMenuAnalytics.trackMenuEvent(window.getSupabase(), {
            canal: 'mesa',
            tipoEvento: 'purchase',
            valor: subtotalMesa
          });
        }

        if (cupomAplicado && cupomAplicado.campanha_id && window.couponValidator && res.pedido_id) {
          try {
            await window.couponValidator.registerCouponUsage(
              window.getSupabase(),
              cupomAplicado.campanha_id,
              res.pedido_id
            );
          } catch (couponErr) {
            console.warn('[CardapioCliente] Falha ao registrar cupom mesa:', couponErr);
          }
        }
        cupomAplicado = null;
        if (reservandoParaIntervalo) definirReservaIntervalo(false);
        registrarPedidoNovo(res);
        carrinho = [];
        salvarCarrinhoCache();
        fecharModalCarrinho();
        iniciarTrackingPedido(activePedidoToken);
        anunciarCardapioA11y('Pedido enviado para a mesa com sucesso! Acompanhe o status nesta tela.', true);
        abrirModalTracking();
      } else {
        const falha = 'Erro ao enviar pedido: ' + mensagemAmigavel(res?.mensagem);
        cardapioShowToast(falha, 'error');
        anunciarCardapioA11y(falha, true);
      }
    } catch (err) {
      await tratarFalhaEnvio(err);
    }
  }

  async function tratarFalhaEnvio(err) {
    console.error('Erro ao enviar pedido:', err);
    oferecerJanelas(err);
    const falha = 'Não foi possível enviar seu pedido: ' + mensagemAmigavel(err, 'Verifique os dados informados.');
    cardapioShowToast(falha, 'error');
    anunciarCardapioA11y(falha, true);
    await conferirCarrinho();
    renderizarCarrinho();
  }

  // ---------- Pix online (CAF-000123 / CAF-000169 RF01) ----------
  let onlinePixMonitor = null;
  let onlinePixPedidoId = null;

  function pararMonitorPix() {
    onlinePixMonitor?.stop();
    onlinePixMonitor = null;
    onlinePixPedidoId = null;
  }

  function motivoSimplesPix(erro) {
    const texto = String(erro || '');
    if (/timeout/i.test(texto)) return 'o serviço de pagamento demorou a responder';
    if (/chave/i.test(texto)) return 'o Pix online não está configurado no momento';
    return 'o serviço de pagamento está indisponível no momento';
  }

  async function iniciarFluxoPixOnline({ pedidoId, numeroPedido, total, exigido = false, forcar = false }) {
    const chave = String(pedidoId);
    const atual = pixPorPedido.get(chave);
    if (atual && !forcar) {
      atual.exigido = atual.exigido || exigido;
      renderizarPix(chave);
      return;
    }
    if (onlinePixPedidoId === chave) pararMonitorPix();

    const estado = { pedidoId, numeroPedido, total, exigido: exigido || Boolean(atual?.exigido), estado: 'gerando' };
    pixPorPedido.set(chave, estado);
    renderizarPix(chave);

    try {
      if (!window.cafeteriaPix) throw new Error('Pix indisponível');
      const cobranca = await window.cafeteriaPix.criarCobrancaDinamica({
        pedidoId,
        valor: total,
        canal: 'online',
        descricao: `Pedido Online #${numeroPedido}`,
        expiracaoMin: 30,
        timeoutMs: 4500
      });
      if (!cobranca?.ok || !cobranca.payload) throw new Error(cobranca?.erro || 'Cobrança não gerada');
      estado.cobranca = cobranca;
      estado.estado = 'pronto';
    } catch (e) {
      console.warn('Erro ao gerar Pix no Pedido Online:', e);
      estado.estado = 'falhou';
      estado.motivo = motivoSimplesPix(e?.message);
    }
    renderizarPix(chave);
  }

  function ocultarPix() {
    const box = document.getElementById('tracking-pix-box');
    if (box) box.style.display = 'none';
    document.getElementById('tracking-pix-falha')?.classList.add('hidden');
  }

  function renderizarPix(chave) {
    if (chave !== pedidoExibidoId) return;
    const estado = pixPorPedido.get(chave);
    const box = document.getElementById('tracking-pix-box');
    const qr = document.getElementById('tracking-pix-qr');
    if (!estado || !box || !qr) return;

    const falha = document.getElementById('tracking-pix-falha');
    const status = document.getElementById('tracking-pix-status');
    const timer = document.getElementById('tracking-pix-timer');
    const fallback = document.getElementById('tracking-pix-fallback-aviso');
    const copiar = document.getElementById('btn-tracking-copiar-pix');
    const regenerar = document.getElementById('btn-tracking-regenerar-pix');

    descreverPagamento();

    if (estado.estado === 'falhou') {
      box.style.display = 'none';
      falha?.classList.remove('hidden');
      document.getElementById('tracking-pix-falha-texto').textContent =
        `Não foi possível gerar a cobrança Pix: ${estado.motivo}. Pague no balcão informando o pedido #${estado.numeroPedido}.`;
      return;
    }

    falha?.classList.add('hidden');
    box.style.display = 'block';
    fallback.style.display = estado.cobranca?.fallback ? 'block' : 'none';
    regenerar.style.display = estado.estado === 'expirada' ? 'inline-block' : 'none';
    copiar.style.display = estado.estado === 'pronto' ? 'inline-block' : 'none';

    if (estado.estado === 'gerando') {
      qr.textContent = '';
      timer.textContent = '--:--';
      status.textContent = 'Gerando cobrança Pix...';
      return;
    }
    if (estado.estado === 'expirada') {
      qr.textContent = '';
      timer.textContent = '00:00';
      status.textContent = 'Cobrança Pix Expirada ⚠️';
      return;
    }

    const { cobranca } = estado;
    const svg = window.cafeteriaPix.gerarQrSvg(cobranca.payload, 3, 1);
    if (svg) qr.innerHTML = svg;
    else qr.textContent = 'Não foi possível desenhar o QR Code neste aparelho. Use o botão Copiar Pix.';
    status.textContent = 'Aguardando pagamento...';

    if (cobranca.modo !== 'dinamico') {
      timer.textContent = '';
      return;
    }
    if (onlinePixMonitor && onlinePixPedidoId === chave) return;

    pararMonitorPix();
    onlinePixPedidoId = chave;
    onlinePixMonitor = window.cafeteriaPix.monitorarCobrancaPix({
      txid: cobranca.txid,
      pedidoId: estado.pedidoId,
      expiraEm: cobranca.expiraEm,
      onTick: ({ formatado }) => {
        timer.textContent = formatado;
      },
      onPago: () => {
        status.textContent = 'Pagamento Pix Confirmado com Sucesso! ✅';
        timer.textContent = '00:00';
        setTimeout(() => {
          if (activePedidoToken) consultarStatusAtual(activePedidoToken);
        }, 1000);
      },
      onExpirada: () => {
        estado.estado = 'expirada';
        onlinePixMonitor = null;
        renderizarPix(chave);
      },
      onDivergente: () => {
        status.textContent = 'Valor divergente. Confirme o pagamento no balcão.';
      }
    });
  }

  function descreverPagamento() {
    const info = infoPorToken.get(activePedidoToken);
    const desc = document.getElementById('tracking-status-desc');
    if (!desc || info?.status !== 'aguardando_pagamento') return;
    const estado = pixPorPedido.get(String(info.id));
    const numero = info.numero_pedido || info.id;
    if (!estado || estado.estado === 'falhou') {
      desc.textContent = `Pague no balcão informando o pedido #${numero} para liberar o preparo.`;
    } else if (estado.estado === 'gerando') {
      desc.textContent = 'Gerando a cobrança Pix…';
    } else if (estado.cobranca?.modo === 'dinamico') {
      desc.textContent = 'Realize o pagamento via Pix pelo QR Code ou Copia e Cola para liberação imediata na cozinha.';
    } else {
      desc.textContent = `Pague pelo QR Code ou Copia e Cola e confirme no balcão informando o pedido #${numero}.`;
    }
  }

  function atualizarPixDoPedido(info) {
    const chave = String(info.id);
    pedidoExibidoId = chave;
    const estado = pixPorPedido.get(chave);

    if (info.status_pagamento === 'pago' || info.status === 'cancelado') {
      ocultarPix();
      if (estado) {
        pixPorPedido.delete(chave);
        if (onlinePixPedidoId === chave) pararMonitorPix();
        if (info.status_pagamento === 'pago') {
          const box = document.getElementById('tracking-pix-box');
          document.getElementById('tracking-pix-status').textContent = 'Pagamento Pix Confirmado! ✅';
          if (box) box.style.display = 'block';
          setTimeout(() => { if (pedidoExibidoId === chave && box) box.style.display = 'none'; }, 2500);
        }
      }
      return;
    }

    if (info.status === 'aguardando_pagamento') {
      if (info.forma_pagamento !== 'pix') return ocultarPix();
      iniciarFluxoPixOnline({
        pedidoId: info.id,
        numeroPedido: info.numero_pedido || info.id,
        total: Number(info.total || 0),
        exigido: true
      });
      return;
    }

    // Saiu de "aguardando pagamento" sem pagar (liberado pela equipe): não anuncia confirmação
    if (!estado || estado.exigido) {
      pixPorPedido.delete(chave);
      if (onlinePixPedidoId === chave) pararMonitorPix();
      ocultarPix();
      return;
    }
    renderizarPix(chave);
  }

  // ---------- Acompanhamento (CAF-000169 RF08) ----------
  function carregarPedidosSalvos() {
    try {
      const salvos = JSON.parse(localStorage.getItem(CHAVE_PEDIDOS) || '[]');
      pedidosRecentes = Array.isArray(salvos) ? salvos.filter((p) => p && p.token) : [];
    } catch (_) {
      pedidosRecentes = [];
    }
    [localStorage.getItem(CHAVE_PEDIDO_LEGADA), pedidoTokenUrl].forEach((token) => {
      if (token && !pedidosRecentes.some((p) => p.token === token)) pedidosRecentes.push({ token });
    });
    pedidosRecentes = pedidosRecentes.filter((p) => p.token === pedidoTokenUrl
      || !p.criadoEm || Date.now() - new Date(p.criadoEm).getTime() <= VALIDADE_PEDIDO_MS);
    salvarPedidos();
    activePedidoToken = pedidoTokenUrl || pedidosRecentes[pedidosRecentes.length - 1]?.token || null;
  }

  function salvarPedidos() {
    try {
      const validos = pedidosRecentes.filter((p) => !p.antigo);
      localStorage.setItem(CHAVE_PEDIDOS, JSON.stringify(validos));
      const ultimo = validos[validos.length - 1];
      if (ultimo) localStorage.setItem(CHAVE_PEDIDO_LEGADA, ultimo.token);
      else localStorage.removeItem(CHAVE_PEDIDO_LEGADA);
    } catch (_) { }
  }

  function registrarPedidoNovo(res) {
    pedidosRecentes.push({
      token: res.pedido_token,
      numero: res.numero_pedido,
      criadoEm: new Date().toISOString(),
      confirmado: true
    });
    selecionarPedido(res.pedido_token, false);
    salvarPedidos();
  }

  // O atalho só aparece para pedido que o servidor já confirmou existir
  function atualizarAtalhoTracking() {
    const btn = document.getElementById('btn-ver-tracking-topo');
    if (btn) btn.classList.toggle('hidden', !pedidosRecentes.some((p) => p.confirmado && !p.antigo));
    atualizarAlturaTopo();
  }

  function iniciarTrackingPedido(token) {
    if (!pedidosRecentes.some((p) => p.token === token)) pedidosRecentes.push({ token });
    activePedidoToken = token;
    atualizarAtalhoTracking();
    if (trackingInterval) clearInterval(trackingInterval);
    consultarPedidos();
    trackingInterval = setInterval(consultarPedidos, 8000);
  }

  function consultarPedidos() {
    atualizarAvisoDesatualizado();
    pedidosRecentes
      .filter((p) => !STATUS_FINAIS.includes(p.status) || !infoPorToken.has(p.token))
      .forEach((p) => consultarStatusAtual(p.token));
  }

  async function consultarStatusAtual(token) {
    if (!token) return;
    if (!primeiraConsulta.has(token)) primeiraConsulta.set(token, Date.now());
    let info = null;
    try {
      info = await window.cafeteriaDB.clientePedido.consultarStatus(token);
    } catch (e) {
      console.warn('Erro ao atualizar tracking do pedido:', e);
    }
    const pedido = pedidosRecentes.find((p) => p.token === token);
    if (!pedido) return;
    if (!info) {
      atualizarAvisoDesatualizado();
      return;
    }

    if (info.encontrado === false) {
      removerPedido(token);
      return;
    }
    if (!info.encontrado) return;

    ultimaConsultaOk.set(token, Date.now());
    infoPorToken.set(token, info);
    Object.assign(pedido, {
      numero: info.numero_pedido,
      status: info.status,
      criadoEm: info.created_at || pedido.criadoEm,
      confirmado: true
    });

    if (pedido.criadoEm && Date.now() - new Date(pedido.criadoEm).getTime() > VALIDADE_PEDIDO_MS) {
      if (token !== pedidoTokenUrl) {
        removerPedido(token);
        return;
      }
      pedido.antigo = true;
    }

    salvarPedidos();
    atualizarAtalhoTracking();
    renderizarListaPedidos();
    if (token === activePedidoToken) atualizarUITracking(info, token);
    atualizarAvisoDesatualizado();
  }

  function removerPedido(token) {
    pedidosRecentes = pedidosRecentes.filter((p) => p.token !== token);
    infoPorToken.delete(token);
    salvarPedidos();
    atualizarAtalhoTracking();
    if (token === activePedidoToken) {
      const proximo = pedidosRecentes[pedidosRecentes.length - 1]?.token || null;
      if (proximo) {
        selecionarPedido(proximo);
        return;
      }
      activePedidoToken = null;
      limparDetalhesTracking('Pedido não encontrado', 'Este pedido não existe mais ou é antigo demais. Consulte o balcão.');
    }
    renderizarListaPedidos();
  }

  function limparDetalhesTracking(titulo, descricao) {
    pararMonitorPix();
    pedidoExibidoId = null;
    ocultarPix();
    const txt = document.getElementById('tracking-status-txt');
    if (!txt) return;
    txt.textContent = titulo;
    document.getElementById('tracking-status-desc').textContent = descricao;
    document.getElementById('tracking-status-badge').className = 'status-badge-live aguardando';
    document.getElementById('tracking-total-lbl').textContent = 'R$ 0,00';
    document.getElementById('tracking-itens-lista').textContent = '';
    document.getElementById('tracking-retirada-row').style.display = 'none';
    document.getElementById('tracking-avaliacao-cta').style.display = 'none';
    atualizarUiPushTracking(null, null);
  }

  function selecionarPedido(token, consultar = true) {
    activePedidoToken = token;
    limparDetalhesTracking('Consultando pedido…', 'Buscando o status atualizado.');
    renderizarListaPedidos();
    const info = infoPorToken.get(token);
    if (info) atualizarUITracking(info, token);
    else atualizarUiPushTracking(null, token);
    atualizarAvisoDesatualizado();
    if (consultar) consultarStatusAtual(token);
  }

  function rotuloStatus(status) {
    return {
      aguardando_pagamento: 'Aguardando pagamento',
      aguardando_aprovacao: 'Aguardando confirmação',
      pendente: 'Confirmado',
      em_preparo: 'Em preparo',
      concluido: 'Pronto',
      pronto: 'Pronto',
      entregue: 'Entregue',
      cancelado: 'Cancelado'
    }[status] || 'Consultando…';
  }

  function renderizarListaPedidos() {
    const lista = document.getElementById('tracking-lista-pedidos');
    if (!lista) return;
    lista.classList.toggle('hidden', pedidosRecentes.length < 2);
    const focado = lista.contains(document.activeElement) ? document.activeElement.dataset.token : null;
    lista.innerHTML = pedidosRecentes.map((p) => `
      <button type="button" class="tracking-lista__item" data-token="${escapeHtml(p.token)}" aria-pressed="${p.token === activePedidoToken}">
        ${p.numero ? `Pedido #${escapeHtml(p.numero)}` : 'Pedido'} · ${rotuloStatus(p.status)}
      </button>
    `).join('');
    lista.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => selecionarPedido(b.dataset.token));
      if (b.dataset.token === focado) b.focus();
    });
  }

  function atualizarAvisoDesatualizado() {
    const aviso = document.getElementById('tracking-desatualizado');
    if (!aviso) return;
    const token = activePedidoToken;
    const ok = ultimaConsultaOk.get(token);
    const referencia = ok || primeiraConsulta.get(token);
    const encerrado = STATUS_FINAIS.includes(infoPorToken.get(token)?.status);
    const atrasado = Boolean(token && referencia && !encerrado && Date.now() - referencia > ATRASO_STATUS_MS);
    aviso.classList.toggle('hidden', !atrasado);
    if (!atrasado) return;
    const hora = ok
      ? (window.datasSP?.formatarHoraSP?.(new Date(ok), false) || new Date(ok).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))
      : '';
    aviso.textContent = hora ? `⚠️ Atualizado às ${hora}, tentando reconectar…` : '⚠️ Sem conexão, tentando reconectar…';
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

    totalLbl.textContent = formatarReais(info.total);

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
      txt.textContent = info.forma_pagamento === 'pix' ? 'Aguardando Pagamento Pix...' : 'Aguardando Pagamento...';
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
    } else if (info.status === 'cancelado') {
      badge.classList.add('cancelado');
      txt.textContent = '❌ Pedido não pôde ser atendido';
      desc.textContent = info.motivo_cancelamento ? `Motivo: ${info.motivo_cancelamento}` : 'Por favor, consulte o atendente no balcão.';
    }

    atualizarPixDoPedido(info);
    descreverPagamento();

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
    renderizarListaPedidos();
    if (activePedidoToken) {
      atualizarUiPushTracking(null, activePedidoToken);
      const info = infoPorToken.get(activePedidoToken);
      if (info) atualizarUITracking(info, activePedidoToken);
      consultarStatusAtual(activePedidoToken);
    }
  }

  function fecharModalTracking() {
    const modal = document.getElementById('modal-tracking-pedido');
    pararMonitorPix();
    if (modal) gerenciarFechamentoModal(modal);
  }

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
      cardapioShowToast('Não foi possível registrar o chamado: ' + mensagemAmigavel(err, 'Verifique a conexão'), 'error');
    }
  }

  // --- Exposição para Módulos e Testes ---
  window.abrirModalCustomizar = abrirModalCustomizar;
  window.fecharModalCustomizar = fecharModalCustomizar;
  window.abrirModalCarrinho = abrirModalCarrinho;
  window.fecharModalCarrinho = fecharModalCarrinho;
  window.injetarUIAutoatendimento = injetarUIAutoatendimento;
})();
