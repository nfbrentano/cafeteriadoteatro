/**
 * CAF-000027 / CAF-000170 — Painel de Senhas / TV de Retirada (retirada.js)
 * Cafeteria do Teatro
 *
 * A TV funciona sem login e sem ninguém tocar nela. O recorte do dia (só os
 * pedidos de hoje, em São Paulo) é feito pela view v_painel_retirada.
 */

document.addEventListener('DOMContentLoaded', () => {
  const INTERVALO_CONSULTA_MS = 15000;
  const LIMITE_DADOS_PARADOS_MS = 45000;
  const DESTAQUE_NOVO_MS = 15000;
  const PAGINA_MIN_MS = 3000;
  const PAGINA_MAX_MS = 8000;
  const CICLO_COMPLETO_MS = 30000;

  // Elementos da interface
  const gridPreparando = document.getElementById('grid-preparando');
  const gridPronto = document.getElementById('grid-pronto');
  const countPreparando = document.getElementById('count-preparando');
  const countPronto = document.getElementById('count-pronto');
  const relogioEl = document.getElementById('retirada-relogio');
  const chipConexao = document.getElementById('retirada-status-conexao');
  const avisoParado = document.getElementById('retirada-aviso-parado');
  const audioBanner = document.getElementById('retirada-audio-banner');
  const btnAtivarAudio = document.getElementById('btn-ativar-audio');
  const btnToggleSound = document.getElementById('btn-toggle-sound');
  const btnToggleFullscreen = document.getElementById('btn-toggle-fullscreen');
  const audioDing = document.getElementById('audio-ding');

  const logoImgEl = document.querySelector('.retirada-header__logo');
  if (logoImgEl) {
    logoImgEl.addEventListener('error', () => {
      logoImgEl.style.display = 'none';
    }, { once: true });
  }

  // Configurações e Estado
  const urlParams = new URLSearchParams(window.location.search);
  const mostrarMesas = urlParams.get('mostrar_mesas') === '1';
  const tempoMaxProntoMinutos = parseInt(urlParams.get('expirar_min') || '15', 10);

  let idsProntosAnteriores = new Set();
  const idsNovosProntos = new Set(); // Senhas com destaque por 15s
  let isPrimeiraCarga = true;
  let somAtivo = localStorage.getItem('cafeteria_retirada_som') !== 'false';
  let audioDesbloqueado = false;
  let desbloqueioPorGesto = null;

  const inicioDoPainel = Date.now();
  let ultimaAtualizacaoEm = null;
  let ultimaConsultaEnviada = 0;
  let ultimaConsultaAplicada = 0;

  const escapar = (valor) => (window.escapeHtml ? window.escapeHtml(valor) : String(valor).replace(/[&<>"']/g, ''));

  const formatarHoraMinuto = (data) =>
    `${String(data.getHours()).padStart(2, '0')}:${String(data.getMinutes()).padStart(2, '0')}`;

  // -----------------------------------------------------
  // 1. RELÓGIO DIGITAL & AUTO-REFRESH DA MADRUGADA
  // -----------------------------------------------------
  function atualizarRelogio() {
    const agora = new Date();
    if (relogioEl) relogioEl.textContent = formatarHoraMinuto(agora);

    // Auto-refresh diário às 04:00 para manter a memória da TV limpa
    if (agora.getHours() === 4 && agora.getMinutes() === 0 && agora.getSeconds() < 2) {
      window.location.reload();
    }
  }

  // -----------------------------------------------------
  // 2. CONTROLE DE ÁUDIO & AUTOPLAY POLICY
  // -----------------------------------------------------
  const ESTADOS_SOM = {
    ligado: { icone: '🔔', rotulo: '', descricao: 'Som ligado · toque para silenciar' },
    silenciado: { icone: '🔕', rotulo: '', descricao: 'Som silenciado · toque para ligar' },
    bloqueado: { icone: '🔇', rotulo: 'Som bloqueado', descricao: 'Som bloqueado pelo navegador · toque para liberar' }
  };

  function estadoDoSom() {
    if (!somAtivo) return 'silenciado';
    return audioDesbloqueado ? 'ligado' : 'bloqueado';
  }

  function atualizarBotaoSom() {
    const estado = estadoDoSom();
    if (audioBanner) audioBanner.classList.toggle('hidden', estado !== 'bloqueado');
    if (!btnToggleSound) return;

    const { icone, rotulo, descricao } = ESTADOS_SOM[estado];
    btnToggleSound.dataset.estado = estado;
    btnToggleSound.textContent = rotulo ? `${icone} ${rotulo}` : icone;
    btnToggleSound.title = descricao;
    btnToggleSound.setAttribute('aria-label', descricao);
  }

  function reproduzirDing() {
    return new Promise(resolve => resolve(audioDing.play()));
  }

  function desbloquearAudio({ porGesto = false } = {}) {
    if (audioDesbloqueado) return Promise.resolve(true);
    if (!audioDing) return Promise.resolve(false);
    // O clique no botão também chega ao listener do documento: uma só tentativa
    if (porGesto && desbloqueioPorGesto) return desbloqueioPorGesto;

    audioDing.volume = 0.01;
    const tentativa = reproduzirDing().then(() => {
      audioDing.pause();
      audioDing.currentTime = 0;
      audioDing.volume = 1.0;
      audioDesbloqueado = true;
      return true;
    }).catch(() => false).then((ok) => {
      if (porGesto) desbloqueioPorGesto = null;
      atualizarBotaoSom();
      return ok;
    });

    if (porGesto) desbloqueioPorGesto = tentativa;
    return tentativa;
  }

  function liberarSomETestar() {
    desbloquearAudio({ porGesto: true }).then((ok) => {
      if (ok) tocarSinalRetirada();
    });
  }

  if (btnToggleSound) {
    btnToggleSound.addEventListener('click', () => {
      // Bloqueado: o toque libera o áudio, nunca silencia
      if (estadoDoSom() !== 'bloqueado') {
        somAtivo = !somAtivo;
        localStorage.setItem('cafeteria_retirada_som', somAtivo ? 'true' : 'false');
        atualizarBotaoSom();
        if (!somAtivo) return;
      }
      liberarSomETestar();
    });
  }

  if (btnAtivarAudio) {
    btnAtivarAudio.addEventListener('click', (e) => {
      e.stopPropagation();
      liberarSomETestar();
    });
  }

  // Qualquer toque ou clique na TV tenta desbloquear o áudio
  document.addEventListener('click', () => {
    desbloquearAudio({ porGesto: true });
  });

  function tocarSinalRetirada() {
    if (!somAtivo) return;
    if (!audioDing) {
      tocarSinoWebAudio();
      return;
    }
    audioDing.currentTime = 0;
    audioDing.volume = 1.0;
    reproduzirDing().catch((err) => {
      if (err && err.name === 'NotAllowedError') {
        audioDesbloqueado = false;
        atualizarBotaoSom();
        return;
      }
      // Fallback Web Audio API caso o arquivo esteja inacessível
      tocarSinoWebAudio();
    });
  }

  function tocarSinoWebAudio() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime); // Nota Lá (A5)
      osc.frequency.exponentialRampToValueAtTime(1760, ctx.currentTime + 0.1);

      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + 1.2);
    } catch (e) {
      console.warn('[Retirada Audio]', e);
    }
  }

  // -----------------------------------------------------
  // 3. TELA CHEIA (FULLSCREEN)
  // -----------------------------------------------------
  if (btnToggleFullscreen) {
    btnToggleFullscreen.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(err => {
          console.warn('[Retirada] Erro ao entrar em tela cheia:', err);
        });
      } else {
        document.exitFullscreen().catch(() => {});
      }
    });
  }

  // -----------------------------------------------------
  // 4. STATUS DA CONEXÃO E DADOS PARADOS
  // -----------------------------------------------------
  const TEXTOS_CONEXAO = { online: 'Online', reconectando: 'Reconectando...', offline: 'Offline' };

  function setStatusConexao(status) {
    if (!chipConexao) return;
    chipConexao.className = `retirada-status-chip ${status}`;
    const txt = chipConexao.querySelector('.status-text');
    if (txt) txt.textContent = TEXTOS_CONEXAO[status];
  }

  function verificarDadosParados() {
    if (!avisoParado) return;
    const parado = Date.now() - (ultimaAtualizacaoEm ?? inicioDoPainel) > LIMITE_DADOS_PARADOS_MS;
    const estavaVisivel = !avisoParado.classList.contains('hidden');

    if (parado) {
      avisoParado.textContent = ultimaAtualizacaoEm
        ? `⚠ Painel desatualizado · Última atualização às ${formatarHoraMinuto(new Date(ultimaAtualizacaoEm))} · Confirme seu pedido no balcão`
        : '⚠ Sem conexão · Ainda não foi possível carregar os pedidos · Confirme seu pedido no balcão';
    }
    avisoParado.classList.toggle('hidden', !parado);

    // O aviso muda a altura das colunas
    if (parado !== estavaVisivel) redesenharColunas();
  }

  // -----------------------------------------------------
  // 5. PAGINAÇÃO AUTOMÁTICA DAS COLUNAS
  // Numa TV ninguém rola: o que não cabe alterna sozinho.
  // -----------------------------------------------------
  function criarPaginador({ grid, indicador, renderCard, textoVazio }) {
    let itens = null; // null = ainda sem nenhuma carga bem-sucedida
    let pagina = 0;
    let totalPaginas = 1;
    let timer = null;
    let assinatura = '';

    function assinar(htmlCompleto) {
      return [grid.clientWidth, grid.clientHeight, pagina, htmlCompleto].join('|');
    }

    // Mede os cartões já desenhados. Sem layout (altura zero), cabe tudo.
    function cartoesPorPagina() {
      const cards = grid.children;
      const primeiro = cards[0];
      if (!primeiro || !grid.clientHeight || !primeiro.offsetHeight) return cards.length;

      const estilo = window.getComputedStyle(grid);
      const px = (valor) => parseFloat(valor) || 0;
      const gap = px(estilo.rowGap);
      const alturaUtil = grid.clientHeight - px(estilo.paddingTop) - px(estilo.paddingBottom);

      let colunas = 1;
      while (colunas < cards.length && cards[colunas].offsetTop === primeiro.offsetTop) colunas++;
      const linhas = Math.max(1, Math.floor((alturaUtil + gap) / (primeiro.offsetHeight + gap)));
      return linhas * colunas;
    }

    function pararRotacao() {
      clearTimeout(timer);
      timer = null;
    }

    function agendarRotacao() {
      if (totalPaginas <= 1) {
        pararRotacao();
        return;
      }
      // As consultas periódicas redesenham a coluna sem reiniciar o relógio da página
      if (timer) return;
      const intervalo = Math.max(PAGINA_MIN_MS, Math.min(PAGINA_MAX_MS, Math.floor(CICLO_COMPLETO_MS / totalPaginas)));
      timer = setTimeout(() => {
        timer = null;
        pagina = (pagina + 1) % totalPaginas;
        desenhar();
      }, intervalo);
    }

    function atualizarIndicador() {
      if (!indicador) return;
      indicador.textContent = totalPaginas > 1 ? `Página ${pagina + 1} de ${totalPaginas}` : '';
      indicador.classList.toggle('hidden', totalPaginas <= 1);
    }

    function desenhar() {
      if (!grid || itens === null) return;

      if (itens.length === 0) {
        grid.innerHTML = `<div class="retirada-empty-state">${textoVazio}</div>`;
        pagina = 0;
        totalPaginas = 1;
        assinatura = '';
        atualizarIndicador();
        pararRotacao();
        return;
      }

      const cards = itens.map(renderCard);
      const htmlCompleto = cards.join('');
      // Nada mudou: não recria o DOM (evita reiniciar as animações a cada consulta)
      if (assinar(htmlCompleto) === assinatura) {
        agendarRotacao();
        return;
      }

      grid.innerHTML = htmlCompleto;
      const porPagina = Math.max(1, cartoesPorPagina());
      totalPaginas = Math.max(1, Math.ceil(cards.length / porPagina));
      if (pagina >= totalPaginas) pagina = 0;
      if (totalPaginas > 1) {
        grid.innerHTML = cards.slice(pagina * porPagina, (pagina + 1) * porPagina).join('');
      }

      assinatura = assinar(htmlCompleto);
      atualizarIndicador();
      agendarRotacao();
    }

    return {
      definirItens(novos) {
        itens = novos;
        desenhar();
      },
      voltarAoInicio() {
        pagina = 0;
        pararRotacao();
      },
      redesenhar() {
        assinatura = '';
        desenhar();
      }
    };
  }

  // -----------------------------------------------------
  // 6. CARTÕES
  // -----------------------------------------------------
  function formatarNumeroPedido(num) {
    return String(num ?? '').replace('#', '');
  }

  function cardPreparando(p) {
    const num = escapar(formatarNumeroPedido(p.numero_pedido));
    const nome = escapar(p.primeiro_nome || 'Balcão');
    const situacao = p.status === 'em_preparo' ? '🔵 Preparando' : '🟡 Na fila';
    return `<div class="card-senha-preparando" data-id="${num}">
        <div class="senha-numero">#${num}</div>
        <div class="senha-nome">${nome}</div>
        <div class="senha-badge">${situacao}</div>
      </div>`;
  }

  function cardPronto(p) {
    const num = escapar(formatarNumeroPedido(p.numero_pedido));
    const nome = escapar(p.primeiro_nome || 'Cliente');
    const destaque = idsNovosProntos.has(p.numero_pedido) ? ' pedido-novo-pronto' : '';
    return `<div class="card-senha-pronto${destaque}" data-id="${num}">
        <div class="senha-numero">#${num}</div>
        <div class="senha-nome">${nome}</div>
        <div class="senha-instrucao">✓ Retire no balcão</div>
      </div>`;
  }

  const colunaPreparando = criarPaginador({
    grid: gridPreparando,
    indicador: document.getElementById('pagina-preparando'),
    renderCard: cardPreparando,
    textoVazio: 'Nenhum pedido em preparo no momento.'
  });

  const colunaPronto = criarPaginador({
    grid: gridPronto,
    indicador: document.getElementById('pagina-pronto'),
    renderCard: cardPronto,
    textoVazio: 'Aguardando pedidos prontos...'
  });

  function redesenharColunas() {
    colunaPreparando.redesenhar();
    colunaPronto.redesenhar();
  }

  // -----------------------------------------------------
  // 7. CARREGAMENTO DOS PEDIDOS (VIEW SEGURA v_painel_retirada)
  // -----------------------------------------------------
  function pedidoElegivel(p) {
    // Por padrão a TV mostra só balcão, viagem e retirada (CAF-000170 / RF03)
    return mostrarMesas || p.eh_mesa !== true;
  }

  async function carregarPedidos() {
    if (!window.cafeteriaSupabase) {
      console.warn('[Retirada] Supabase client não inicializado');
      return;
    }

    const consulta = ++ultimaConsultaEnviada;
    try {
      // A view já é a lista mínima permitida (LGPD), por isso o select('*')
      const { data, error } = await window.cafeteriaSupabase
        .from('v_painel_retirada')
        .select('*');

      // Resposta atrasada de uma consulta mais antiga não sobrescreve a mais nova
      if (consulta < ultimaConsultaAplicada) return;

      if (error) {
        console.error('[Retirada] Erro ao carregar pedidos da view v_painel_retirada:', error);
        setStatusConexao('reconectando');
        return;
      }

      ultimaConsultaAplicada = consulta;
      ultimaAtualizacaoEm = Date.now();
      setStatusConexao('online');
      verificarDadosParados();
      processarListaPedidos(data || []);
    } catch (err) {
      console.error('[Retirada] Falha na consulta:', err);
      setStatusConexao('reconectando');
    }
  }

  function processarListaPedidos(lista) {
    const agora = Date.now();
    const limiteMs = tempoMaxProntoMinutos * 60 * 1000;
    const elegiveis = lista.filter(pedidoElegivel);

    // numero_pedido é sequencial: o menor é o mais antigo
    const preparando = elegiveis
      .filter(p => p.status === 'pendente' || p.status === 'em_preparo')
      .sort((a, b) => Number(a.numero_pedido) - Number(b.numero_pedido));

    const prontos = elegiveis
      .filter(p => p.status === 'concluido' && p.pronto_em
        && agora - new Date(p.pronto_em).getTime() <= limiteMs)
      .sort((a, b) => (new Date(b.pronto_em) - new Date(a.pronto_em))
        || (Number(b.numero_pedido) - Number(a.numero_pedido)));

    const recemProntos = isPrimeiraCarga
      ? []
      : prontos.filter(p => !idsProntosAnteriores.has(p.numero_pedido));

    recemProntos.forEach(({ numero_pedido: senha }) => {
      idsNovosProntos.add(senha);
      setTimeout(() => {
        idsNovosProntos.delete(senha);
        colunaPronto.redesenhar();
      }, DESTAQUE_NOVO_MS);
    });

    idsProntosAnteriores = new Set(prontos.map(p => p.numero_pedido));
    isPrimeiraCarga = false;

    if (recemProntos.length > 0) {
      // A senha nova é a primeira da primeira página, que passa a ser a exibida
      colunaPronto.voltarAoInicio();
      tocarSinalRetirada();
    }

    if (countPreparando) countPreparando.textContent = preparando.length;
    if (countPronto) countPronto.textContent = prontos.length;
    colunaPreparando.definirItens(preparando);
    colunaPronto.definirItens(prontos);
  }

  // -----------------------------------------------------
  // 8. REALTIME COM SUPABASE
  // O estado exibido vem das consultas: sem login, o canal não recebe pedidos.
  // -----------------------------------------------------
  function configurarRealtime() {
    if (!window.cafeteriaSupabase) return;

    try {
      window.cafeteriaSupabase
        .channel('retirada_pedidos_channel')
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'pedidos'
        }, () => {
          carregarPedidos();
        })
        .subscribe();
    } catch (err) {
      console.warn('[Retirada Realtime]', err);
    }
  }

  // -----------------------------------------------------
  // 9. INICIALIZAÇÃO & POLLING DE RESILIÊNCIA
  // -----------------------------------------------------
  atualizarRelogio();
  setInterval(() => {
    atualizarRelogio();
    verificarDadosParados();
  }, 1000);

  atualizarBotaoSom();
  if (somAtivo) desbloquearAudio();

  window.addEventListener('online', () => carregarPedidos());
  window.addEventListener('offline', () => setStatusConexao('offline'));
  window.addEventListener('resize', redesenharColunas);
  if (typeof window.ResizeObserver === 'function' && gridPreparando && gridPronto) {
    const observador = new window.ResizeObserver(() => redesenharColunas());
    observador.observe(gridPreparando);
    observador.observe(gridPronto);
  }
  // A fonte web muda a altura dos cartões depois do primeiro desenho
  document.fonts?.ready?.then(redesenharColunas);

  carregarPedidos();
  configurarRealtime();

  // Polling de segurança a cada 15s para garantir atualização mesmo em conexões instáveis
  setInterval(carregarPedidos, INTERVALO_CONSULTA_MS);

  // CAF-000064: Manter painel de retirada sempre ligado
  if (window.WakeLockUtil) {
    window.WakeLockUtil.setupAutoWakeLock({ defaultActive: true });
  } else {
    window.addEventListener('load', () => {
      window.WakeLockUtil?.setupAutoWakeLock({ defaultActive: true });
    });
  }
});
