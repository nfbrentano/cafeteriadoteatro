/* =========================================================
   FERIAS.JS — Período de férias da loja (CAF-000172)
   Script clássico: usado pela home, pelo cardápio e pelo admin.
   ========================================================= */

(function () {
  'use strict';

  const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

  /** Período válido gravado em site_settings, ou null (datas vazias, incompletas ou invertidas). */
  function periodo(settings) {
    const inicio = String(settings?.ferias_inicio || '').trim();
    const fim = String(settings?.ferias_fim || '').trim();
    if (!DATA_ISO.test(inicio) || !DATA_ISO.test(fim) || fim < inicio) return null;
    return { inicio, fim };
  }

  /** Data (AAAA-MM-DD) no fuso de São Paulo. */
  function diaSP(data) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(data);
  }

  function emFerias(settings, data = new Date()) {
    const p = periodo(settings);
    if (!p) return false;
    const dia = diaSP(data);
    return dia >= p.inicio && dia <= p.fim;
  }

  /** Há férias em curso ou programadas (ainda não terminaram). */
  function vigenteOuFutura(settings, data = new Date()) {
    const p = periodo(settings);
    return p && diaSP(data) <= p.fim ? p : null;
  }

  function formatar(iso) {
    return iso.split('-').reverse().join('/');
  }

  window.cafeteriaFerias = { periodo, emFerias, vigenteOuFutura, formatar };
})();
