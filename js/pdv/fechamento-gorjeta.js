/**
 * js/pdv/fechamento-gorjeta.js
 * CAF-000144 (RF07 / CA10) — Gorjeta espontânea opcional no fechamento do PDV.
 */

import {
  parseCurrencyToCents as paraCents,
  percentualDeCents,
  calcularFechamentoCents
} from '../utils/conta-mesa.js';

export function calcularGorjetaEspontaneaCents({
  currentFechamento,
  subtotalCents,
  jaPagoCents,
  descontoTipo,
  descontoValor,
  gorjetaValorInput
}) {
  const modo = currentFechamento?.gorjetaEspontaneaPerc || '0';
  if (modo === 'outro') {
    return Math.max(0, paraCents(Number(gorjetaValorInput?.value) || 0));
  }
  const percNum = Number(modo) || 0;
  if (percNum <= 0) return 0;
  const basePrevia = calcularFechamentoCents({
    subtotalCents,
    jaPagoCents,
    descontoTipo,
    descontoValor,
    taxaServicoPercent: 0
  });
  return percentualDeCents(Math.max(0, basePrevia.saldoCents - basePrevia.descontoCents), percNum);
}

export function resetarGorjetaEspontaneaUI({ currentFechamento, chips, input }) {
  currentFechamento.gorjetaEspontanea = 0;
  currentFechamento.gorjetaEspontaneaPerc = '0';
  if (input) {
    input.value = '';
    input.classList.add('hidden');
  }
  chips?.querySelectorAll('[data-gorjeta-perc]').forEach((btn) => {
    btn.classList.toggle('selected', btn.getAttribute('data-gorjeta-perc') === '0');
  });
}

export function ligarEventosGorjetaEspontanea({ chips, input, getFechamento, aoMudar }) {
  if (chips) {
    chips.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-gorjeta-perc]');
      if (!btn) return;
      const perc = btn.getAttribute('data-gorjeta-perc') || '0';
      const cf = getFechamento();
      if (cf) cf.gorjetaEspontaneaPerc = perc;
      chips.querySelectorAll('[data-gorjeta-perc]').forEach((b) => {
        b.classList.toggle('selected', b === btn);
      });
      if (input) {
        if (perc === 'outro') {
          input.classList.remove('hidden');
          input.focus();
        } else {
          input.classList.add('hidden');
          input.value = '';
        }
      }
      aoMudar?.();
    });
  }
  if (input) input.addEventListener('input', () => aoMudar?.());
}
