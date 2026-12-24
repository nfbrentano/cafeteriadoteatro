/* =========================================================
   CARDAPIO-DYNAMIC.JS — Renderização Dinâmica do Cardápio
   ========================================================= */

(function () {
  'use strict';

  // Fallback em caso de falha TOTAL de conexão
  const FALLBACK_DATA = {
    categorias: [{ id: 'cafes', nome: 'Cafés', icone: '☕', ativo: true, ordem: 0, descricao: 'Nossos cafés especiais.' }],
    produtos: [{ id: '1', nome: 'Café Espresso', preco: 5.0, categoria_id: 'cafes', ativo: true }]
  };

  let allCategorias = [];
  let allProdutos = [];
  let allPromosHoje = [];
  let allPromosSemana = [];
  let allFaixasHorario = [];
  let allPrecosFaixa = [];
  let espetaculoConfigCardapio = null;
  let daypartTimerId = null;

  async function loadAndRender() {
    // Se o PDF estiver ativo, não faz nada
    if (window.cafeteriaPdfActive) {
      console.log('[dynamic] PDF ativo detectado. Abortando carga de itens individuais.');
      return;
    }

    const root = document.getElementById('cardapio-root');
    const nav = document.getElementById('dyn-cat-nav');

    try {
      const [cats, prods, promosData, faixasData, precosData] = await Promise.all([
        window.cafeteriaDB.categories.all(),
        window.cafeteriaDB.products.all(),
        window.cafeteriaDB.promocoesCardapio ? window.cafeteriaDB.promocoesCardapio.all() : [],
        window.cafeteriaDB.faixasHorario ? window.cafeteriaDB.faixasHorario.all() : [],
        window.cafeteriaDB.faixasHorario ? window.cafeteriaDB.faixasHorario.precosAll() : []
      ]);

      allFaixasHorario = faixasData || [];
      allPrecosFaixa = precosData || [];

      if (window.cafeteriaSupabase) {
        try {
          const { data: espRows } = await window.cafeteriaSupabase
            .from('configuracoes_sistema')
            .select('chave, valor')
            .in('chave', ['espetaculo_ativo', 'espetaculo_nome', 'espetaculo_data', 'espetaculo_horario_intervalo']);
          const cfg = {};
          (espRows || []).forEach(r => {
            cfg[r.chave] = typeof r.valor === 'string' ? r.valor.replace(/^"|"$/g, '') : r.valor;
          });
          espetaculoConfigCardapio = cfg;
        } catch (_) { }
      }

      // Processa Promoções (CAF-000080: Fuso America/Sao_Paulo sem distorção UTC)
      const currentDayOfWeek = (window.datasSP && window.datasSP.diaSemanaSP)
        ? window.datasSP.diaSemanaSP()
        : (new Date()).getDay();
      const currentDateString = (window.datasSP && window.datasSP.hojeSP)
        ? window.datasSP.hojeSP()
        : (new Date()).toISOString().split('T')[0];

      const promosHoje = [];
      const promosSemana = [];

      (promosData || []).forEach(promo => {
        if (promo.vigencia_inicio && promo.vigencia_inicio > currentDateString) return;
        if (promo.vigencia_fim && promo.vigencia_fim < currentDateString) return;

        if (promo.dias_semana.includes(currentDayOfWeek)) {
          promosHoje.push(promo);
        } else {
          promosSemana.push(promo);
        }
      });

      window.cafeteriaPromosHoje = promosHoje;

      const categoriasAtivas = cats.filter(c => c.ativo).sort((a, b) => a.ordem - b.ordem);

      if (promosHoje.length > 0 || promosSemana.length > 0) {
        categoriasAtivas.unshift({
          id: 'promos',
          nome: '🔥 Promos',
          icone: '🔥',
          descricao: 'Nossas ofertas e condições especiais da semana.'
        });
      }

      allCategorias = categoriasAtivas;
      allProdutos = prods.filter(p => p.ativo);
      allPromosHoje = promosHoje;
      allPromosSemana = promosSemana;

      const data = {
        categorias: categoriasAtivas,
        produtos: allProdutos
      };

      if (data.categorias.length === 0) {
        root.innerHTML = `<div class="container text-center" style="padding:100px 0"><h3>Opa! O cardápio está em manutenção.</h3><p>Volte em instantes.</p></div>`;
        return;
      }

      renderNav(data.categorias, nav);
      initFiltrosRestricoes();
      aplicarFiltrosCardapio();
      setupScrollSpy();
      initBuscaCardapio();

      if (!daypartTimerId) {
        daypartTimerId = setInterval(() => {
          aplicarFiltrosCardapio();
        }, 60000);
      }
    } catch (err) {
      console.error('Erro na carga dinâmica:', err);
      // Opcional: carregar do cache se falhar
    }
  }

  function aplicarFiltrosCardapio() {
    const inputBusca = document.getElementById('input-busca-cardapio');
    const termo = inputBusca ? inputBusca.value : '';
    filtrarCardapio(termo);
  }

  function filtrarCardapio(termo) {
    const root = document.getElementById('cardapio-root');
    const nav = document.getElementById('dyn-cat-nav');
    const btnLimpar = document.getElementById('btn-limpar-busca-cardapio');
    const termoClean = (termo || '').trim();

    if (btnLimpar) {
      btnLimpar.style.display = termoClean ? 'flex' : 'none';
    }

    let prodsBase = allProdutos;
    let catsBase = allCategorias;
    let intervaloExpressoAtivo = false;

    if (window.FaixasHorario && typeof window.FaixasHorario.filtrarCatalogoVigente === 'function') {
      const resVig = window.FaixasHorario.filtrarCatalogoVigente(allCategorias, allProdutos, {
        faixas: allFaixasHorario,
        precosFaixa: allPrecosFaixa,
        espetaculoConfig: espetaculoConfigCardapio,
        isIntervalo: window.__cafeteriaReservandoIntervalo === true,
        canal: 'cliente'
      });
      catsBase = resVig.categorias;
      prodsBase = resVig.produtos;
      intervaloExpressoAtivo = resVig.intervaloExpressoAtivo;
    }

    const avisoExpressoId = 'aviso-cardapio-expresso-intervalo';
    let avisoExpresso = document.getElementById(avisoExpressoId);
    if (intervaloExpressoAtivo) {
      if (!avisoExpresso && root && root.parentElement) {
        avisoExpresso = document.createElement('div');
        avisoExpresso.id = avisoExpressoId;
        avisoExpresso.setAttribute('role', 'status');
        avisoExpresso.style.cssText = 'background:#4c1d95;color:#fff;text-align:center;padding:10px 16px;font-weight:700;font-size:14px;';
        avisoExpresso.textContent = '⚡ Cardápio do intervalo — exibindo apenas itens expressos para retirada rápida.';
        root.parentElement.insertBefore(avisoExpresso, root);
      }
    } else if (avisoExpresso) {
      avisoExpresso.remove();
    }

    let prodsFiltrados = prodsBase;
    if (termoClean) {
      if (window.SmartSearch && typeof window.SmartSearch.filterProducts === 'function') {
        prodsFiltrados = window.SmartSearch.filterProducts(prodsBase, termoClean);
      } else {
        const queryLower = termoClean.toLowerCase();
        prodsFiltrados = prodsBase.filter(p =>
          p.nome.toLowerCase().includes(queryLower) ||
          (p.descricao && p.descricao.toLowerCase().includes(queryLower))
        );
      }
    }

    const filtrosAtivos = (window.AlergenicosUtils && typeof window.AlergenicosUtils.getFiltroAlergiasSalvo === 'function')
      ? window.AlergenicosUtils.getFiltroAlergiasSalvo()
      : [];

    if (filtrosAtivos.length > 0 && window.AlergenicosUtils) {
      prodsFiltrados = prodsFiltrados.filter(p =>
        window.AlergenicosUtils.produtoAtendeFiltro(p, p.alergenicos, filtrosAtivos)
      );
    }

    let catsFiltradas = catsBase;
    if (termoClean || filtrosAtivos.length > 0) {
      const catIdsComProdutos = new Set(prodsFiltrados.map(p => p.categoria_id || p.categoriaId));
      catsFiltradas = catsBase.filter(c => catIdsComProdutos.has(c.id));
    }

    if (catsFiltradas.length === 0) {
      if (nav) nav.innerHTML = '';
      if (root) {
        root.innerHTML = `
          <div class="container text-center" style="padding:60px 0;">
            <h3>Nenhum produto encontrado com os filtros selecionados.</h3>
            <p style="color:var(--caramelo); opacity:0.8;">Tente alterar os filtros ou o termo de busca.</p>
          </div>
        `;
      }
      return;
    }

    renderNav(catsFiltradas, nav);
    renderContent(catsFiltradas, prodsFiltrados, root, (termoClean || filtrosAtivos.length > 0) ? [] : allPromosHoje, (termoClean || filtrosAtivos.length > 0) ? [] : allPromosSemana);
    setupScrollSpy();
  }

  function initFiltrosRestricoes() {
    const wrapBusca = document.querySelector('.cardapio-search-wrap');
    const barContainer = wrapBusca ? wrapBusca.parentElement : null;
    if (!barContainer) return;

    let chipsWrap = document.getElementById('chips-filtro-restricoes');
    if (!chipsWrap) {
      chipsWrap = document.createElement('div');
      chipsWrap.id = 'chips-filtro-restricoes';
      chipsWrap.className = 'chips-filtro-restricoes';
      chipsWrap.setAttribute('role', 'group');
      chipsWrap.setAttribute('aria-label', 'Filtros de restrições alimentares');
      barContainer.appendChild(chipsWrap);
    }

    const restricoes = [
      { id: 'sem_gluten', label: '🚫🌾 Sem Glúten' },
      { id: 'sem_lactose', label: '🚫🥛 Sem Lactose' },
      { id: 'vegano', label: '🌱 Vegano' },
      { id: 'vegetariano', label: '🥗 Vegetariano' }
    ];

    const filtrosSalvos = (window.AlergenicosUtils && typeof window.AlergenicosUtils.getFiltroAlergiasSalvo === 'function')
      ? window.AlergenicosUtils.getFiltroAlergiasSalvo()
      : [];

    chipsWrap.innerHTML = restricoes.map(r => {
      const isActive = filtrosSalvos.includes(r.id);
      return `
        <button type="button" class="chip-filtro-restricao ${isActive ? 'is-active' : ''}" data-restricao="${r.id}" aria-pressed="${isActive ? 'true' : 'false'}">
          ${r.label}
        </button>
      `;
    }).join('');

    chipsWrap.querySelectorAll('.chip-filtro-restricao').forEach(btn => {
      btn.onclick = () => {
        const restId = btn.dataset.restricao;
        let ativos = (window.AlergenicosUtils && typeof window.AlergenicosUtils.getFiltroAlergiasSalvo === 'function')
          ? window.AlergenicosUtils.getFiltroAlergiasSalvo()
          : [];
        if (ativos.includes(restId)) {
          ativos = ativos.filter(id => id !== restId);
          btn.classList.remove('is-active');
          btn.setAttribute('aria-pressed', 'false');
        } else {
          ativos.push(restId);
          btn.classList.add('is-active');
          btn.setAttribute('aria-pressed', 'true');
        }
        if (window.AlergenicosUtils) {
          window.AlergenicosUtils.salvarFiltroAlergias(ativos);
        }
        aplicarFiltrosCardapio();
      };
    });
  }

  function initBuscaCardapio() {
    const inputBusca = document.getElementById('input-busca-cardapio');
    const btnLimpar = document.getElementById('btn-limpar-busca-cardapio');

    if (inputBusca && !inputBusca.dataset.bound) {
      inputBusca.dataset.bound = 'true';
      inputBusca.addEventListener('input', () => {
        filtrarCardapio(inputBusca.value);
      });
    }

    if (btnLimpar && !btnLimpar.dataset.bound) {
      btnLimpar.dataset.bound = 'true';
      btnLimpar.addEventListener('click', () => {
        if (inputBusca) inputBusca.value = '';
        filtrarCardapio('');
        if (inputBusca) inputBusca.focus();
      });
    }
  }

  window.filtrarCardapio = filtrarCardapio;
  window.reavaliarCardapioFaixas = aplicarFiltrosCardapio;

  function renderNav(cats, container) {
    if (!container) return;
    container.innerHTML = cats.map((c, i) => `
      <button class="cat-nav__btn ${i === 0 ? 'active' : ''}" data-cat="${c.id}">
        <span class="cat-nav__icon">${c.icone}</span> ${c.nome}
      </button>
    `).join('');

    // Eventos de clique
    container.querySelectorAll('.cat-nav__btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.cat;
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          const offset = 120; // Compensar sticky nav
          window.scrollTo({
            top: targetEl.offsetTop - offset,
            behavior: 'smooth'
          });
        }
      });
    });
  }

  function renderContent(cats, products, container, promosHoje, promosSemana) {
    if (!container) return;

    container.innerHTML = cats.map(cat => {
      if (cat.id === 'promos') {
        return renderPromosSection(promosHoje, promosSemana);
      }

      const catProducts = products.filter(p => (p.categoria_id || p.categoriaId) === cat.id);
      if (catProducts.length === 0) return '';

      const isCombo = cat.id === 'combos' || cat.nome.toLowerCase().includes('combo');
      const isEspecial = cat.id === 'especiais' || cat.nome.toLowerCase().includes('especial');

      const gridClass = isCombo ? 'combo-grid' : 'produto-grid';
      const sectionClass = isCombo ? 'cat-section section--dark' : 'cat-section';

      return `
        <section class="${sectionClass}" id="${cat.id}">
          <div class="container">
            <div class="cat-section__header fade-in">
              <div class="cat-section__title-group">
                <div class="cat-section__icon">${cat.icone}</div>
                <h2 class="cat-section__title ${isCombo ? 'section-title--light' : ''}">${cat.nome}</h2>
              </div>
              <p class="cat-section__description" ${isCombo ? 'style="color:rgba(237,224,196,0.6)"' : ''}>
                ${cat.descricao || ''}
              </p>
            </div>
            <div class="${gridClass}">
              ${catProducts.sort((a, b) => (a.ordem || 0) - (b.ordem || 0)).map(p => {
        if (isCombo) return renderComboCard(p);
        return renderProductCard(p, cat.icone);
      }).join('')}
            </div>
          </div>
        </section>
      `;
    }).join('');

    container.querySelectorAll('img.produto-card__image').forEach((imgEl) => {
      imgEl.addEventListener('error', () => {
        imgEl.src = 'assets/images/produto-cafe.webp';
      }, { once: true });
    });

    // Trigger animations
    setTimeout(() => {
      document.querySelectorAll('.fade-in').forEach(el => el.classList.add('visible'));
    }, 100);
  }

  function renderPromosSection(hoje, semana) {
    let html = `
      <section class="cat-section" id="promos">
        <div class="container">
          <div class="cat-section__header fade-in">
            <div class="cat-section__title-group">
              <div class="cat-section__icon">🔥</div>
              <h2 class="cat-section__title">Promos</h2>
            </div>
            <p class="cat-section__description">Nossas ofertas e condições especiais.</p>
          </div>
          <div class="promos-container">
    `;

    const diasNomes = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

    const renderPromoItem = (p, isHoje) => {
      const diasTexto = p.dias_semana.map(d => diasNomes[d]).join(', ');
      let detalhes = '';
      if (p.tipo === 'percentual') detalhes = `${p.percentual}% OFF`;
      else if (p.tipo === 'segunda_unidade') detalhes = `2ª unid. com ${p.percentual}% OFF`;
      else if (p.tipo === 'compre_leve') detalhes = `Compre ${p.qtd_compra}, Leve ${p.qtd_leva}`;

      return `
        <article class="produto-card fade-in" aria-label="${p.nome}">
          <div class="produto-card__image-wrap">
            ${p.imagem_url
          ? `<img src="${p.imagem_url}" alt="${p.nome}" class="produto-card__image" loading="lazy">`
          : `<div class="produto-card__image-placeholder"><span class="placeholder-icon">🔥</span></div>`
        }
          </div>
          <div class="produto-card__body">
            <h3 class="produto-card__name">${p.nome}</h3>
            <p class="produto-card__desc">${p.descricao || ''}</p>
            <div class="produto-card__footer" style="flex-direction:column; align-items:flex-start; gap:8px;">
              <span class="badge" style="background:var(--caramelo);color:#fff">${detalhes}</span>
              ${!isHoje ? `<span class="badge" style="background:#555;color:#fff;font-size:0.75rem;">Válido: ${diasTexto}</span>` : `<span class="badge badge--promo" style="background:#dc3545;">HOJE</span>`}
            </div>
          </div>
        </article>
      `;
    };

    if (hoje && hoje.length > 0) {
      html += `
        <h3 class="promos-subtitle" style="margin-top:0px; margin-bottom: 20px; font-family: var(--font-display); color: var(--caramelo); font-size: 1.5rem;">Hoje</h3>
        <div class="produto-grid">
          ${hoje.map(p => renderPromoItem(p, true)).join('')}
        </div>
      `;
    }

    if (semana && semana.length > 0) {
      html += `
        <h3 class="promos-subtitle" style="margin-top:40px; margin-bottom: 20px; font-family: var(--font-display); color: var(--caramelo); font-size: 1.5rem;">Na Semana</h3>
        <div class="produto-grid">
          ${semana.map(p => renderPromoItem(p, false)).join('')}
        </div>
      `;
    }

    html += `
          </div>
        </div>
      </section>
    `;
    return html;
  }

  function renderProductCard(p, catIcone) {
    const price = Number(p.preco || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    const imgUrl = p.imagem_url || p.imagemUrl;

    let badgeHTML = '';

    const isPromoHoje = (window.cafeteriaPromosHoje || []).some(promo => {
      if (!promo.promocao_itens) return false;
      return promo.promocao_itens.some(item =>
        item.produto_id === p.id || item.categoria_id === (p.categoria_id || p.categoriaId)
      );
    });

    if (isPromoHoje) {
      badgeHTML += '<span class="badge badge--promo" style="background:#dc3545;color:#fff;">🔥 PROMO HOJE</span>';
    }

    if (p.disponivel === false) {
      badgeHTML += '<span class="badge" style="background:#6c757d;">Indisponível hoje</span>';
    }
    if (p.badges && Array.isArray(p.badges)) {
      badgeHTML += p.badges.map(b => {
        if (b === 'popular') return '<span class="badge badge--popular">🔥 Mais Pedido</span>';
        if (b === 'novo') return '<span class="badge badge--novo">🆕 Novidade</span>';
        return '';
      }).join('');
    }

    const esgotadoClass = p.disponivel === false ? 'produto-esgotado' : '';
    const statusA11y = p.disponivel === false ? ', esgotado' : '';
    const a11yLabel = `${p.nome}, R$ ${price}${statusA11y}`;

    let selosHtml = '';
    if (p.alergenicos && p.alergenicos.length > 0 && window.AlergenicosUtils) {
      selosHtml = window.AlergenicosUtils.renderSelosHtml(p.alergenicos, { modoResumido: true });
    }

    return `
      <article class="produto-card fade-in ${esgotadoClass}" tabindex="0" role="region" aria-label="${a11yLabel}">
        <div class="produto-card__image-wrap">
          ${imgUrl
        ? `<img src="${imgUrl}" alt="${p.nome}" class="produto-card__image" width="400" height="400" loading="lazy" decoding="async">`
        : `<div class="produto-card__image-placeholder"><span class="placeholder-icon">${catIcone || '☕'}</span><span>Foto em breve</span></div>`
      }
          <div class="produto-card__badges">${badgeHTML}</div>
        </div>
        <div class="produto-card__body">
          <h3 class="produto-card__name">${p.nome}</h3>
          <p class="produto-card__desc">${p.descricao || ''}</p>
          ${selosHtml}
          <div class="produto-card__footer">
            <div class="produto-card__price"><span class="produto-card__price-label">R$</span>${price}</div>
          </div>
        </div>
      </article>
    `;
  }

  function renderComboCard(p) {
    const price = Number(p.preco || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    const itens = p.combo_items || p.comboItens || [];
    let tagsHTML = Array.isArray(itens) ? itens.map(i => `<span class="combo-card__item-tag">${i}</span>`).join('') : '';

    const isPromoHoje = (window.cafeteriaPromosHoje || []).some(promo => {
      if (!promo.promocao_itens) return false;
      return promo.promocao_itens.some(item =>
        item.produto_id === p.id || item.categoria_id === (p.categoria_id || p.categoriaId)
      );
    });

    if (isPromoHoje) {
      tagsHTML = `<span class="combo-card__item-tag" style="background:#dc3545; color:#fff; border-color:#dc3545;">🔥 PROMO HOJE</span> ` + tagsHTML;
    }

    if (p.disponivel === false) {
      tagsHTML = `<span class="combo-card__item-tag" style="background:#6c757d; color:#fff;">Indisponível hoje</span> ` + tagsHTML;
    }
    const esgotadoClass = p.disponivel === false ? 'produto-esgotado' : '';
    const comboStatusA11y = p.disponivel === false ? ', esgotado' : '';
    const comboA11yLabel = `${p.nome}, R$ ${price}${comboStatusA11y}`;

    return `
      <article class="combo-card fade-in ${esgotadoClass}" tabindex="0" role="region" aria-label="${comboA11yLabel}">
        <div class="combo-card__icon">${p.combo_icon || '🎁'}</div>
        <div class="combo-card__content">
          <h3 class="combo-card__name">${p.nome}</h3>
          <div class="combo-card__items">${tagsHTML}</div>
          <p class="combo-card__desc">${p.descricao || ''}</p>
        </div>
        <div class="combo-card__price-wrap">
          <div class="combo-card__price">R$ ${price}</div>
          ${p.combo_savings ? `<div class="combo-card__savings">${p.combo_savings}</div>` : ''}
        </div>
      </article>
    `;
  }

  function setupScrollSpy() {
    const sections = document.querySelectorAll('.cat-section');
    const navBtns = document.querySelectorAll('.cat-nav__btn');
    if (!sections.length || !navBtns.length) return;

    let activeCatId = '';
    const catObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const id = entry.target.id;
          if (id && id !== activeCatId) {
            activeCatId = id;
            navBtns.forEach(btn => {
              btn.classList.toggle('active', btn.dataset.cat === id);
            });
            const activeBtn = document.querySelector(`.cat-nav__btn[data-cat="${id}"]`);
            if (activeBtn) {
              activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
            }
          }
        }
      });
    }, {
      rootMargin: '-30% 0px -60% 0px',
      threshold: 0
    });

    sections.forEach(sec => catObserver.observe(sec));
  }

  // --- Exposição para Módulos e Testes ---
  window.cardapioDynamic = {
    renderProductCard,
    renderComboCard,
    loadAndRender
  };

  // --- Realtime & Initial Load ---
  document.addEventListener('DOMContentLoaded', () => {
    loadAndRender();
    window.cafeteriaDB?.subscribeToChanges?.(() => loadAndRender());
  });

})();
