import { describe, it, expect } from 'vitest';
import '../js/utils/ferias.js';

const { periodo, emFerias, vigenteOuFutura } = window.cafeteriaFerias;
const ferias = { ferias_inicio: '2026-12-28', ferias_fim: '2027-01-05' };
const em = (iso) => new Date(iso);

describe('CAF-000172 — período de férias', () => {
  it('CT01: fecha do primeiro ao último dia, inclusive, no fuso de São Paulo', () => {
    expect(emFerias(ferias, em('2026-12-27T23:59:00-03:00'))).toBe(false);
    expect(emFerias(ferias, em('2026-12-28T00:00:00-03:00'))).toBe(true);
    expect(emFerias(ferias, em('2027-01-05T23:59:00-03:00'))).toBe(true);
    expect(emFerias(ferias, em('2027-01-06T00:00:00-03:00'))).toBe(false);
    expect(emFerias(ferias, em('2027-01-06T02:00:00Z'))).toBe(true);
  });

  it('CA01: ignora período vazio, incompleto ou invertido', () => {
    expect(periodo({})).toBeNull();
    expect(periodo(null)).toBeNull();
    expect(periodo({ ferias_inicio: '2026-12-28', ferias_fim: '' })).toBeNull();
    expect(periodo({ ferias_inicio: '2027-01-05', ferias_fim: '2026-12-28' })).toBeNull();
  });

  it('CA03: aviso vale antes e durante as férias, e some depois', () => {
    expect(vigenteOuFutura(ferias, em('2026-12-24T12:00:00-03:00'))).toBeTruthy();
    expect(vigenteOuFutura(ferias, em('2027-01-06T12:00:00-03:00'))).toBeNull();
  });
});

describe('CAF-000172 — sinaleira na home', () => {
  it('CT02: durante as férias o selo fica vermelho e o aviso aparece', async () => {
    document.body.innerHTML = '<div id="status-funcionamento"></div><p id="txt-aviso-ferias" class="hidden"></p>';
    const hoje = Date.now();
    const dia = (desvio) => new Date(hoje + desvio * 86400000).toISOString().slice(0, 10);
    const sempre = { abre: '00:00', fecha: '23:59' };
    window.cafeteriaDB = {
      hero: { get: async () => null },
      hours: { get: async () => ({ seg_qui: sempre, sex: sempre, sab_dom: { ...sempre, ativo: true } }) },
      promotions: { all: async () => [] },
      settings: { all: async () => ({ ferias_inicio: dia(-2), ferias_fim: dia(2) }) }
    };
    await import('../js/home-dynamic.js');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise((r) => setTimeout(r, 20));

    expect(document.getElementById('status-funcionamento').textContent).toContain('Fechado para férias até');
    const aviso = document.getElementById('txt-aviso-ferias');
    expect(aviso.classList.contains('hidden')).toBe(false);
    expect(aviso.textContent).toContain('estaremos fechados de');
  });
});
