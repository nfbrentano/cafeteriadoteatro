/**
 * Utilitário de Divisão Igualitária de Conta (CAF-000073)
 * Divide o valor total entre N pessoas em centavos inteiros,
 * garantindo que a soma das partes seja 100% exata (sem erros de arredondamento em float).
 */

import { dividirIgualmenteCents } from './conta-mesa.js';

export function dividirConta(total, numPessoas) {
  const totalCents = Math.round(Math.max(0, Number(total) || 0) * 100);
  return dividirIgualmenteCents(totalCents, numPessoas).map(centavos => centavos / 100);
}

if (typeof window !== 'undefined') {
  window.cafeteriaDivisaoConta = {
    dividirConta
  };
}
