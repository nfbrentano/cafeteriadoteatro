// CAF-000117: Pré-renderização de cache do Hero no Cardápio para conformidade com CSP
(function() {
  try {
    const raw = localStorage.getItem('cafeteria_hero_cache');
    if (raw) {
      let hero = null;
      try {
        hero = JSON.parse(decodeURIComponent(atob(raw)));
      } catch {
        hero = JSON.parse(raw);
      }
      // CAF-000142: o cache guarda dado do banco, então passa pelo mesmo validador
      const imagemHero = window.cafeteriaUrl?.css(hero?.image_url);
      if (imagemHero) {
        document.documentElement.style.setProperty('--dynamic-hero-bg', imagemHero);
      }
      const blur = window.cafeteriaUrl?.css(hero?.blur_data_url);
      if (blur) {
        document.documentElement.style.setProperty('--hero-blur-bg', blur);
      }
    }
  } catch(e) {}
})();

