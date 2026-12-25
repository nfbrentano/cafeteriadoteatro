/* =========================================================
   HOME-DYNAMIC.JS — Renderização Dinâmica da Home (Supabase)
   ========================================================= */

(function () {
  'use strict';

  // CAF-000139: cada tabela da home recarrega só o bloco que a exibe
  const TABELAS_HOME = ['hero_home', 'business_hours', 'promotions', 'site_settings'];

  // CAF-000172: horários e configurações chegam (e recarregam) separados
  let feriasSettings = null;
  let horariosAtuais = null;

  async function loadHomeData(tabelas = TABELAS_HOME) {
    if (!window.cafeteriaDB) return;
    const recarga = tabelas !== TABELAS_HOME;
    const ler = (tabela, consulta, seFalhar) => (tabelas.includes(tabela)
      ? consulta().catch(() => (recarga ? null : seFalhar))
      : Promise.resolve(null));

    try {
      const [hero, hours, promos, settings] = await Promise.all([
        ler('hero_home', () => window.cafeteriaDB.hero.get({ fresco: recarga }), null),
        ler('business_hours', () => window.cafeteriaDB.hours.get(), null),
        ler('promotions', () => window.cafeteriaDB.promotions.all(), []),
        ler('site_settings', () => window.cafeteriaDB.settings.all({ fresco: recarga }), {})
      ]);

      if (hero) renderHero(hero);
      if (hours) renderHours(hours);
      if (promos) renderPromos(promos);
      if (settings) renderSettings(settings);
    } catch (err) {
      console.error('Erro ao carregar dados dinâmicos da Home:', err);
    }
  }

  function renderHero(hero) {
    if (!hero) return;
    const bg = document.querySelector('.hero__bg');
    if (!bg) return; // Carousel mode — hero images managed by hero-carousel.js

    
    // 1. Aplica o blur placeholder imediatamente se existir
    const blur = window.cafeteriaUrl?.css(hero.blur_data_url);
    if (blur) {
      document.documentElement.style.setProperty('--hero-blur-bg', blur);
    }

    const imagemHero = window.cafeteriaUrl?.imagem(hero.image_url);
    if (imagemHero) {
      // 2. Precarrega a imagem HD em background
      const imgHD = new Image();
      imgHD.onload = () => {
        document.documentElement.style.setProperty('--dynamic-hero-bg', window.cafeteriaUrl.css(imagemHero));
        bg.classList.add('loaded');
      };
      imgHD.onerror = () => {
        bg.classList.add('loaded');
      };
      imgHD.src = imagemHero;
      
      bg.setAttribute('aria-label', hero.image_alt || 'Interior da Cafeteria do Teatro');
    }
  }

  function renderSettings(s) {
    if (!s) return;
    feriasSettings = s;
    renderFerias();
    const sobreT = document.getElementById('dyn-sobre-titulo');
    const sobreX = document.getElementById('dyn-sobre-texto');
    const expS   = document.getElementById('dyn-exp-subtitulo');
    const galS   = document.getElementById('dyn-galeria-subtitulo');

    if (s.sobre_titulo && sobreT) sobreT.textContent = s.sobre_titulo;
    if (s.sobre_texto && sobreX)  {
      sobreX.innerHTML = s.sobre_texto.split('\n').filter(p => p.trim() !== '').map(p => `<p>${window.escapeHtml(p.trim())}</p>`).join('');
    }
    if (s.exp_subtitulo && expS) expS.textContent = s.exp_subtitulo;
    if (s.galeria_subtitulo && galS) galS.textContent = s.galeria_subtitulo;

    const imagemSobre = window.cafeteriaUrl?.imagem(s.sobre_imagem_url);
    if (imagemSobre) {
      const sobreImg = document.getElementById('dyn-sobre-img');
      if (sobreImg) {
        const aplicarSobre = () => {
          sobreImg.src = imagemSobre;
          document.documentElement.style.setProperty('--dynamic-sobre-bg', window.cafeteriaUrl.css(imagemSobre));
        };
        // CAF-000140: evita trocar a foto abaixo da dobra durante a carga inicial (preserva LCP)
        if (window.scrollY > 0) {
          aplicarSobre();
        } else {
          window.addEventListener('scroll', aplicarSobre, { once: true, passive: true });
        }
      }
    }

    // Configurações do WhatsApp
    const fabWhatsapp = document.getElementById('fab-whatsapp');
    if (fabWhatsapp) {
      // Se não houver configuração, o padrão é true
      const wppAtivo = s.whatsapp_ativo !== undefined ? String(s.whatsapp_ativo) !== 'false' : true;
      
      if (!wppAtivo) {
        fabWhatsapp.classList.add('hidden');
        fabWhatsapp.style.display = 'none';
      } else {
        fabWhatsapp.classList.remove('hidden');
        fabWhatsapp.style.display = 'flex';
        if (s.whatsapp_numero) {
          fabWhatsapp.href = `https://wa.me/${s.whatsapp_numero}`;
        }
      }
    }
  }

  function renderHours(h) {
    if (!h) return;
    const segQui = document.getElementById('txt-seg-qui');
    const sex    = document.getElementById('txt-sex');
    const sabDom = document.getElementById('box-sab-dom');
    const txtSD  = document.getElementById('txt-sab-dom');
    const aviso  = document.getElementById('txt-aviso-horario');

    const segQuiAbre = h.seg_qui_abre || (h.seg_qui && h.seg_qui.abre) || '14:30';
    const segQuiFecha = h.seg_qui_fecha || (h.seg_qui && h.seg_qui.fecha) || '22:00';
    const sexAbre = h.sex_abre || (h.sex && h.sex.abre) || '14:30';
    const sexFecha = h.sex_fecha || (h.sex && h.sex.fecha) || '20:00';
    const sabDomAtivo = h.sab_dom_ativo !== undefined ? h.sab_dom_ativo : (h.sab_dom && h.sab_dom.ativo);
    const sabDomAbre = h.sab_dom_abre || (h.sab_dom && h.sab_dom.abre) || '14:30';
    const sabDomFecha = h.sab_dom_fecha || (h.sab_dom && h.sab_dom.fecha) || '20:00';
    const avisoMsg = h.aviso_especial || h.aviso || '';

    if (segQui) segQui.textContent = `${segQuiAbre.replace(':','h')} – ${segQuiFecha.replace(':','h')}`;
    if (sex)    sex.textContent    = `${sexAbre.replace(':','h')} – ${sexFecha.replace(':','h')}`;
    
    if (sabDom) {
      if (sabDomAtivo) {
        sabDom.classList.remove('hidden');
        if (txtSD) txtSD.textContent = `${sabDomAbre.replace(':','h')} – ${sabDomFecha.replace(':','h')}`;
      } else {
        sabDom.classList.add('hidden');
      }
    }

    if (aviso) {
      aviso.textContent = avisoMsg ? `⚠️ ${avisoMsg}` : '';
    }

    // Atualiza o footer também se existir o ID
    const footerH = document.getElementById('txt-footer-horarios');
    if (footerH) {
      let fText = `Seg–Qui: ${segQuiAbre.replace(':','h')} às ${segQuiFecha.replace(':','h')} · Sex: ${sexAbre.replace(':','h')} às ${sexFecha.replace(':','h')}`;
      if (sabDomAtivo) fText += ` · Sáb-Dom: ${sabDomAbre.replace(':','h')} às ${sabDomFecha.replace(':','h')}`;
      footerH.textContent = fText;
    }

    // Atualizar status "Aberto Agora"
    horariosAtuais = {
      seg_qui: { abre: segQuiAbre, fecha: segQuiFecha },
      sex: { abre: sexAbre, fecha: sexFecha },
      sab_dom: { abre: sabDomAbre, fecha: sabDomFecha, ativo: !!sabDomAtivo }
    };
    updateOpenStatus(horariosAtuais);
  }

  function renderFerias() {
    const ferias = window.cafeteriaFerias;
    const aviso = document.getElementById('txt-aviso-ferias');
    if (!ferias) return;
    const p = ferias.vigenteOuFutura(feriasSettings);
    if (aviso) {
      aviso.textContent = p
        ? `🏖️ Férias: estaremos fechados de ${ferias.formatar(p.inicio)} a ${ferias.formatar(p.fim)}.`
        : '';
      aviso.classList.toggle('hidden', !p);
    }
    if (horariosAtuais) updateOpenStatus(horariosAtuais);
  }

  function updateOpenStatus(hoursConfig) {
    const statusContainer = document.getElementById('status-funcionamento');
    if (!statusContainer) return;

    if (window.cafeteriaFerias?.emFerias(feriasSettings)) {
      const fim = window.cafeteriaFerias.formatar(window.cafeteriaFerias.periodo(feriasSettings).fim);
      statusContainer.innerHTML = `<span class="badge-status badge-status--closed">🔴 Fechado para férias até ${fim}</span>`;
      return;
    }

    const now = new Date();
    const day = now.getDay(); // 0=Dom, 1=Seg...
    const currentTime = now.getHours() * 100 + now.getMinutes();

    let openRange = null;

    if (day >= 1 && day <= 4) { // Seg a Qui
      openRange = hoursConfig.seg_qui;
    } else if (day === 5) { // Sex
      openRange = hoursConfig.sex;
    } else if (hoursConfig.sab_dom && hoursConfig.sab_dom.ativo) { // Sab ou Dom (se ativo)
      openRange = hoursConfig.sab_dom;
    }

    let isOpen = false;
    if (openRange && openRange.abre && openRange.fecha) {
      const start = parseInt(openRange.abre.replace(':', ''), 10);
      const end   = parseInt(openRange.fecha.replace(':', ''), 10);
      if (currentTime >= start && currentTime < end) {
        isOpen = true;
      }
    }

    statusContainer.innerHTML = isOpen 
      ? `<span class="badge-status badge-status--open">🟢 Aberto agora</span>`
      : `<span class="badge-status badge-status--closed">🔴 Fechado no momento</span>`;
  }

  function renderPromos(promos) {
    const bar = document.getElementById('promo-bar-root');
    if (!bar) return;

    if (!Array.isArray(promos)) {
      bar.innerHTML = '';
      return;
    }

    const now = new Date();
    const active = promos.filter(p => {
      if (!p.ativo && !p.active) return false;
      if (p.inicio && p.fim) {
        const start = new Date(p.inicio + 'T00:00:00');
        const end = new Date(p.fim + 'T23:59:59');
        return now >= start && now <= end;
      }
      return true;
    });

    if (active.length === 0) {
      bar.innerHTML = '';
      return;
    }

    // Renderiza a campanha mais recente ativa
    const p = active.sort((a, b) => new Date(b.updated_at || b.inicio || 0) - new Date(a.updated_at || a.inicio || 0))[0];
    const badge = p.badge_text || p.badge || 'PROMO';
    const titulo = p.title || p.titulo || '';
    const descricao = p.description || p.descricao || '';
    const link = window.cafeteriaUrl?.segura(p.link) || '';
    const esc = window.escapeHtml;

    bar.innerHTML = `
      <div class="promo-bar">
        <div class="container promo-bar__inner">
          <span class="promo-bar__badge">${esc(badge)}</span>
          <span class="promo-bar__text">${titulo ? `${esc(titulo)}: ` : ''}<strong>${esc(descricao)}</strong></span>
          ${link ? `<a href="${esc(link)}" class="promo-bar__link">Ver mais →</a>` : ''}
        </div>
      </div>
    `;
  }

  // --- Realtime & Start ---
  document.addEventListener('DOMContentLoaded', () => {
    loadHomeData();
    window.cafeteriaDB?.aoMudarCatalogo?.(TABELAS_HOME, tabelas => loadHomeData(tabelas));

    const mapLoadBtn = document.getElementById('chegar-map-load-btn');
    if (mapLoadBtn) {
      mapLoadBtn.addEventListener('click', () => {
        if (window.loadInteractiveMap) window.loadInteractiveMap();
      });
    }
  });

  window.loadInteractiveMap = function() {
    const container = document.getElementById('chegar-map-container');
    const overlay = document.getElementById('chegar-map-overlay');
    
    if (!container) return;

    if (overlay) overlay.style.display = 'none';

    const existingIframe = container.querySelector('iframe');
    if (!existingIframe) {
      const iframe = document.createElement('iframe');
      iframe.title = "Mapa — Teatro da Univates, Lajeado RS";
      iframe.setAttribute('role', 'application');
      iframe.setAttribute('tabindex', '0');
      iframe.setAttribute('aria-label', "Mapa interativo com a localização da Cafeteria do Teatro no Teatro da Univates, Lajeado RS");
      iframe.src = "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3474.4275380205204!2d-51.9534421!3d-29.445523500000004!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x951c61412f6b9c4d%3A0x8d991831e9f82bb7!2sCafeteria%20do%20Teatro!5e0!3m2!1spt-BR!2sbr!4v1777667704382!5m2!1spt-BR!2sbr";
      iframe.allowFullscreen = "";
      iframe.loading = "lazy";
      iframe.referrerPolicy = "no-referrer-when-downgrade";
      container.appendChild(iframe);
    }
  };

})();
