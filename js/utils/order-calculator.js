/**
 * Order Calculator Utility (CAF-000086)
 * Pure functions for calculating item subtotals, order total with discount and service fee, and cash change.
 */

const emCentavos = (valor) => Math.round((Number(valor) || 0) * 100);

/**
 * Metade do preço de um sabor, arredondada em centavos como no servidor
 * (ROUND(preco * 0.5, 2) em criar_pedido).
 */
export function metadeCents(preco) {
  return Math.round(emCentavos(preco) / 2);
}

/**
 * CAF-000137: preço unitário de um item (base, meio a meio e adicionais), em centavos.
 * CAF-000143: `opcoes` somam o `preco_delta` ao unitário; a base (usada nas promoções) não muda.
 * Os sabores trazem `preco` ou `produto_id` (buscado em `catalogo`).
 */
export function calcularPrecoItemCents({ produto, sabores, adicionais, opcoes } = {}, catalogo = []) {
  let baseCents = emCentavos(produto?.preco);
  if (produto?.tipo_montagem === 'meio_a_meio' && Array.isArray(sabores) && sabores.length === 2) {
    const precos = sabores.map(s => s?.preco ?? catalogo.find(p => p.id === s?.produto_id)?.preco);
    if (precos.some(preco => Number(preco) > 0)) {
      baseCents = precos.reduce((acc, preco) => acc + metadeCents(preco), 0);
    }
  }
  const adicionaisCents = (adicionais || []).reduce((acc, ad) => acc + emCentavos(ad?.preco), 0);
  const opcoesCents = (opcoes || []).reduce((acc, o) => acc + emCentavos(o?.preco_delta), 0);
  return { baseCents, adicionaisCents, unitarioCents: baseCents + adicionaisCents + opcoesCents };
}

export function calculateSubtotal(items = []) {
  if (!Array.isArray(items)) return 0;
  const sub = items.reduce((acc, item) => {
    const qty = Number(item.quantidade) || 0;
    const price = Number(item.preco_unitario !== undefined ? item.preco_unitario : item.preco) || 0;
    return acc + (qty * price);
  }, 0);
  return Math.round((sub + Number.EPSILON) * 100) / 100;
}

export function calculateOrderTotal(subtotal, { desconto = 0, taxaServico = 0 } = {}) {
  const sub = Math.max(0, Number(subtotal) || 0);
  const desc = Math.max(0, Number(desconto) || 0);
  const taxa = Math.max(0, Number(taxaServico) || 0);

  const total = Math.max(0, sub - desc + taxa);
  return Math.round((total + Number.EPSILON) * 100) / 100;
}

export function calculateChange(valorPago, total) {
  const pago = Number(valorPago) || 0;
  const tot = Number(total) || 0;
  const troco = Math.max(0, pago - tot);
  return Math.round((troco + Number.EPSILON) * 100) / 100;
}

if (typeof window !== 'undefined') {
  window.cafeteriaOrderCalculator = {
    calcularPrecoItemCents,
    calculateSubtotal,
    calculateOrderTotal,
    calculateChange
  };
}
