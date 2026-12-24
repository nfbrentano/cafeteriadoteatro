// CAF-000117: Pré-renderização de cache do Hero no Cardápio para conformidade com CSP
(function() {
  // CAF-000140: ativa Google Fonts sem bloquear a primeira pintura (sem handler inline por CSP)
  const fontes = document.getElementById('google-fonts-css');
  if (fontes) fontes.media = 'all';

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
      // CAF-000140: no mobile evita baixar a foto HD de fundo (LCP); mantém apenas o blur leve
      const conexaoLenta = Boolean(navigator.connection?.saveData);
      if (window.innerWidth >= 1024 && !conexaoLenta) {
        const imagemHero = window.cafeteriaUrl?.css(hero?.image_url);
        if (imagemHero) {
          document.documentElement.style.setProperty('--dynamic-hero-bg', imagemHero);
        }
      }
      const blur = window.cafeteriaUrl?.css(hero?.blur_data_url);
      if (blur) {
        document.documentElement.style.setProperty('--hero-blur-bg', blur);
      }
    }
  } catch(e) {}
})();

