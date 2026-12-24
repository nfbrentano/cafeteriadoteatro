// CAF-000117: Pré-renderização de cache do Hero e Sobre na Home para conformidade com CSP
(function() {
  // CAF-000140: ativa Google Fonts sem bloquear a primeira pintura (sem handler inline por CSP)
  const fontes = document.getElementById('google-fonts-css');
  if (fontes) fontes.media = 'all';

  function getCached(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      try {
        return JSON.parse(decodeURIComponent(atob(raw)));
      } catch {
        return JSON.parse(raw);
      }
    } catch (e) {
      return null;
    }
  }

  // CAF-000142: o cache guarda dado do banco, então passa pelo mesmo validador
  function aplicarFundo(propriedade, url) {
    const valor = window.cafeteriaUrl?.css(url);
    if (valor) document.documentElement.style.setProperty(propriedade, valor);
  }

  // 1. Hero Image
  const h = getCached('cafeteria_hero_cache');
  if (h) {
    aplicarFundo('--hero-blur-bg', h.blur_data_url);
    aplicarFundo('--dynamic-hero-bg', h.image_url);
  }

  // 2. Sobre Image
  const s = getCached('cafeteria_settings_cache');
  if (s) aplicarFundo('--dynamic-sobre-bg', s.sobre_imagem_url);
})();

