/* =========================================================
   URL-SEGURA.JS — Validador único de links e imagens vindos do banco (CAF-000142)
   Script clássico (sem type="module") porque também é usado pelos scripts
   de pré-renderização do <head> (home-init.js e cardapio-init.js).
   ========================================================= */

(function () {
  'use strict';

  const BASE_FICTICIA = 'https://site.invalid';
  const IMAGEM_EMBUTIDA = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/]+={0,2}$/i;

  /**
   * Link aceito: https: ou caminho relativo do próprio site.
   * Devolve a URL (sem espaços nas pontas) ou '' quando não deve ser renderizada.
   */
  function segura(url) {
    if (typeof url !== 'string') return '';
    const s = url.trim();
    if (!s) return '';
    // O navegador ignora tab/quebra de linha e trata "\" como "/": recusar evita disfarces
    if (/[\u0000-\u001f\u007f\\]/.test(s)) return '';
    try {
      if (/^[a-z][a-z0-9+.-]*:/i.test(s)) {
        if (!/^https:\/\//i.test(s)) return '';
        return new URL(s).hostname ? s : '';
      }
      return new URL(s, `${BASE_FICTICIA}/`).origin === BASE_FICTICIA ? s : '';
    } catch {
      return '';
    }
  }

  /** Imagem: o mesmo que um link, mais imagens rasterizadas embutidas em base64. */
  function imagem(url) {
    if (typeof url === 'string' && IMAGEM_EMBUTIDA.test(url.trim())) return url.trim();
    return segura(url);
  }

  /** Valor pronto para uma propriedade CSS de fundo, ou '' quando a imagem é recusada. */
  function css(url) {
    const s = imagem(url);
    return s ? `url("${s.replace(/"/g, '%22')}")` : '';
  }

  const api = { segura, imagem, css };

  if (typeof window !== 'undefined') window.cafeteriaUrl = api;
  if (typeof globalThis !== 'undefined') globalThis.cafeteriaUrl = api;
})();
