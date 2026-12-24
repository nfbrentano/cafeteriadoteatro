/**
 * js/admin/realtime-admin.js
 * CAF-000139 — Realtime do Admin por página: cada aba ouve só as tabelas que
 * exibe e relê só a coleção afetada de appData. Com formulário ou modal aberto,
 * a tela não é redesenhada: aparece o aviso "Dados atualizados — recarregar".
 * Carregado logo após js/admin/interface.js.
 */
(function () {
  'use strict';

  const admin = window.cafeteriaAdmin;
  if (!admin) return;

  const db = () => window.cafeteriaDB;

  // Tabelas com coleção em appData. As demais só redesenham a página.
  const COLECOES = {
    categorias: { chave: 'categorias', ler: () => db().categories.all() },
    produtos: { chave: 'produtos', ler: () => db().products.all() },
    adicionais: { chave: 'adicionais', ler: () => db().adicionais.all() },
    adicional_vinculos: { chave: 'vinculos_adicionais', ler: () => db().adicionais.vinculos() },
    hero_home: { chave: 'hero', ler: () => db().hero.get({ fresco: true }) },
    business_hours: { chave: 'horarios', ler: () => db().hours.get() },
    promotions: { chave: 'promotions', ler: () => db().promotions.all() },
    site_settings: { chave: 'settings', ler: () => db().settings.all({ fresco: true }) },
    faixas_horario: { chave: 'faixasHorario', ler: () => db().faixasHorario.all() },
    produto_precos_faixa: { chave: 'precosFaixa', ler: () => db().faixasHorario.precosAll() }
  };

  // A aba Pedidos tem canal próprio (js/admin/pedidos-admin.js)
  const TABELAS_POR_PAGINA = {
    dashboard: ['produtos', 'categorias', 'promotions'],
    produtos: ['produtos', 'categorias', 'adicionais', 'adicional_vinculos', 'faixas_horario', 'produto_precos_faixa'],
    categorias: ['categorias', 'produtos', 'faixas_horario'],
    adicionais: ['adicionais', 'adicional_vinculos', 'categorias', 'produtos'],
    hero: ['hero_home'],
    horarios: ['business_hours', 'faixas_horario'],
    promocoes: ['promotions', 'promocoes', 'promocao_itens', 'produtos', 'categorias'],
    conteudo: ['site_settings'],
    caixa: ['pedidos']
  };

  // Filtros, buscas e pré-visualizações não são dados digitados a preservar
  const CAMPOS_DE_FILTRO = '[type="search"], .filter-select, .filter-input, .table-toolbar *, .adm-faixas-preview-box *, [data-ignora-descarte]';

  let ativo = false;
  let pagina = null;
  let assinatura = null;
  let tabelasAtuais = [];
  let formularioMexido = false;

  const paginaAtiva = () => document.querySelector('.page.active');

  function esconderAviso() {
    const aviso = document.getElementById('aviso-dados-atualizados');
    if (aviso) aviso.hidden = true;
  }

  function mostrarAviso() {
    let aviso = document.getElementById('aviso-dados-atualizados');
    if (!aviso) {
      aviso = document.createElement('div');
      aviso.id = 'aviso-dados-atualizados';
      aviso.className = 'aviso-atualizacao';
      aviso.setAttribute('role', 'status');
      const texto = document.createElement('span');
      texto.textContent = 'Dados atualizados — ';
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'btn btn--primary btn-small';
      botao.textContent = 'recarregar';
      botao.addEventListener('click', () => {
        esconderAviso();
        admin.refreshCurrentPage();
      });
      aviso.append(texto, botao);
      document.body.appendChild(aviso);
    }
    aviso.hidden = false;
  }

  function temEdicaoAberta() {
    if (document.querySelector('.modal-overlay.open, .confirm-overlay.open')) return true;
    if (formularioMexido) return true;
    const foco = document.activeElement;
    return !!foco && !!paginaAtiva()?.contains(foco) &&
      foco.matches('input, textarea, select') && !foco.matches(CAMPOS_DE_FILTRO);
  }

  function redesenhar() {
    if (temEdicaoAberta()) mostrarAviso();
    else admin.refreshCurrentPage();
  }

  /** Relê as tabelas e redesenha apenas se algo exibido mudou. */
  async function atualizar(tabelas, { doServidor = [] } = {}) {
    let mudou = false;
    await Promise.all(tabelas.map(async tabela => {
      const colecao = COLECOES[tabela];
      if (!colecao) {
        if (doServidor.includes(tabela)) mudou = true;
        return;
      }
      try {
        const antes = admin.appData[colecao.chave];
        const depois = await colecao.ler();
        if (depois === null || depois === undefined) return;
        admin.appData[colecao.chave] = depois;
        if (antes !== undefined && JSON.stringify(antes) !== JSON.stringify(depois)) mudou = true;
      } catch (err) {
        console.warn(`[Admin] Falha ao atualizar ${tabela}:`, err);
      }
    }));
    if (mudou && tabelas.some(t => tabelasAtuais.includes(t))) redesenhar();
  }

  function assinar(tabelas) {
    if (tabelas.join() === tabelasAtuais.join()) return;
    assinatura?.cancelar();
    tabelasAtuais = tabelas;
    assinatura = tabelas.length ? db().assinarTabelas(tabelas, atualizar) : null;
  }

  function aoNavegar(pageId) {
    const mesmaPagina = pageId === pagina;
    pagina = pageId;
    formularioMexido = false;
    esconderAviso();
    if (!ativo) return;

    const tabelas = TABELAS_POR_PAGINA[pageId] || [];
    // O que a aba anterior não ouvia pode ter mudado sem aviso
    const semEscuta = mesmaPagina ? [] : tabelas.filter(t => COLECOES[t] && !tabelasAtuais.includes(t));
    assinar(tabelas);
    if (semEscuta.length && admin.dadosCarregados) atualizar(semEscuta);
  }

  // D02: a conexão pode cair com a aba em segundo plano
  function aoVoltarOFoco() {
    if (document.visibilityState !== 'visible') return;
    tabelasAtuais.filter(t => COLECOES[t]).forEach(t => assinatura?.disparar(t, { doServidor: false }));
  }

  function registrarEdicao(e) {
    const campo = e.target;
    if (!campo.matches?.('input, textarea, select') || campo.matches(CAMPOS_DE_FILTRO)) return;
    if (paginaAtiva()?.contains(campo)) formularioMexido = true;
  }

  admin.realtime = {
    aoNavegar,
    temEdicaoAberta,
    /** Chamado depois do login. */
    iniciar() {
      if (ativo) return;
      ativo = true;
      document.addEventListener('input', registrarEdicao, true);
      document.addEventListener('change', registrarEdicao, true);
      document.addEventListener('visibilitychange', aoVoltarOFoco);
      aoNavegar(pagina || document.querySelector('.sidebar__link.active')?.dataset.page || 'dashboard');
    }
  };
})();
