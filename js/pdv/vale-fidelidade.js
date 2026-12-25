/**
 * js/pdv/vale-fidelidade.js
 * Venda e resgate de vale-presente (CAF-000148) e ficha de fidelidade no fechamento (CAF-000149)
 */
import { estadoPDV } from './estado.js';

const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso) => String(iso || '').split('-').reverse().join('/');

export function formatarCodigoVale(codigo) {
  return String(codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{4})(?=.)/g, '$1-');
}

export function linkDoVale(codigo) {
  return `${window.location.origin}/vale.html?c=${encodeURIComponent(codigo)}`;
}

export function registrarValeFidelidadePDV() {
  const $ = (id) => document.getElementById(id);
  const toast = (...args) => (window.showToast || estadoPDV.fn.showToast)?.(...args);
  const modal = $('modal-vender-vale');
  let chaveVenda = null;
  let vendido = null;
  let clienteConsultado = null;

  // Devolve o pagamento pronto para lançar, ou null (e explica o motivo ao operador)
  estadoPDV.fn.prepararPagamentoVale = async (valor) => {
    const campo = $('fechar-conta-vale-codigo');
    const codigo = String(campo?.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!codigo) {
      toast('Informe ou leia o código do vale.', 'warning');
      return null;
    }
    const { data, error } = await window.cafeteriaSupabase.rpc('consultar_vale_pdv', { p_codigo: codigo });
    if (error || !data?.encontrado) {
      toast(error ? error.message : 'Vale-presente não encontrado.', 'error');
      return null;
    }
    const jaLancado = estadoPDV.currentPartes.flatMap((pt) => pt.pagamentos)
      .filter((p) => p.forma === 'vale_presente' && p.codigo === codigo)
      .reduce((soma, p) => soma + Number(p.valor), 0);
    const disponivel = Number(data.saldo) - jaLancado;
    if (!data.utilizavel || disponivel <= 0) {
      toast(`Vale sem saldo disponível ou fora da validade (${dataBR(data.validade)}).`, 'error');
      return null;
    }
    const lancar = Math.min(valor, disponivel);
    if (lancar < valor) {
      toast(`O vale cobre ${reais(lancar)}. Receba o restante em outra forma.`, 'warning');
    }
    campo.value = '';
    return { id: Date.now(), forma: 'vale_presente', valor: Math.round(lancar * 100) / 100, codigo };
  };

  $('fechar-conta-forma')?.addEventListener('change', (e) => {
    $('fechar-conta-vale-codigo')?.classList.toggle('hidden', e.target.value !== 'vale_presente');
  });

  estadoPDV.fn.atualizarFidelidadeFechamento = async (clienteId) => {
    const box = $('fechar-conta-fidelidade');
    if (!box) return;
    box.classList.add('hidden');
    clienteConsultado = clienteId || null;
    if (!clienteId || !window.cafeteriaSupabase?.rpc) return;
    const resposta = await window.cafeteriaSupabase.rpc('consultar_fidelidade_cliente', { p_cliente_id: clienteId });
    const data = resposta?.data;
    if (!data?.ativo || !data.participa || clienteConsultado !== clienteId) return;
    $('fechar-conta-fidelidade-texto').textContent = [
      `⭐ ${data.nivel}`,
      data.proximo ? `faltam ${reais(data.falta)} para ${data.proximo}` : 'nível máximo'
    ].join(' · ');
    $('btn-beneficio-aniversario').classList.toggle('hidden', !data.aniversario_disponivel);
    box.classList.remove('hidden');
  };

  $('btn-beneficio-aniversario')?.addEventListener('click', async (e) => {
    const pedidos = (estadoPDV.currentFechamento.pedidos || [])
      .filter((p) => p.cliente_id === clienteConsultado && p.status_pagamento !== 'pago');
    e.target.disabled = true;
    let erro = null;
    let aplicado = null;
    for (const pedido of pedidos) {
      const resposta = await window.cafeteriaSupabase.rpc('aplicar_beneficio_aniversario', { p_pedido_id: pedido.id });
      if (!resposta.error) {
        aplicado = resposta.data;
        break;
      }
      erro = resposta.error;
    }
    e.target.disabled = false;
    if (!aplicado) {
      toast(erro?.message || 'Nenhum pedido aberto deste cliente.', 'error');
      return;
    }
    toast(`Aniversário: ${aplicado.item} de graça (${reais(aplicado.valor)}). Abra o fechamento de novo.`, 'success');
    $('modal-fechar-conta')?.classList.add('hidden');
    await estadoPDV.fn.loadActivePedidos?.();
  });

  // ---------- Venda ----------
  function reiniciarVenda() {
    chaveVenda = null;
    vendido = null;
    $('form-vender-vale')?.reset();
    $('form-vender-vale')?.classList.remove('hidden');
    $('vale-comprovante')?.classList.add('hidden');
    document.body.classList.remove('imprimindo-vale');
  }

  $('btn-vender-vale')?.addEventListener('click', () => {
    reiniciarVenda();
    modal?.classList.remove('hidden');
  });
  $('btn-fechar-modal-vale')?.addEventListener('click', () => {
    modal?.classList.add('hidden');
    document.body.classList.remove('imprimindo-vale');
  });

  function mostrarComprovante() {
    const codigo = formatarCodigoVale(vendido.codigo);
    $('vale-comprovante-valor').textContent = reais(vendido.valor);
    $('vale-comprovante-codigo').textContent = codigo;
    $('vale-comprovante-validade').textContent = `Válido até ${dataBR(vendido.validade)}.`;
    $('vale-comprovante-link').textContent = linkDoVale(vendido.codigo);
    const qrBox = $('vale-comprovante-qr');
    qrBox.textContent = '';
    if (typeof window.qrcode === 'function') {
      const qr = window.qrcode(0, 'M');
      qr.addData(linkDoVale(vendido.codigo));
      qr.make();
      qrBox.innerHTML = qr.createSvgTag(4, 2);
    }
    $('form-vender-vale').classList.add('hidden');
    $('vale-comprovante').classList.remove('hidden');
  }

  $('form-vender-vale')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botao = $('btn-confirmar-venda-vale');
    botao.disabled = true;
    // A mesma chave numa nova tentativa não vende o vale duas vezes
    chaveVenda = chaveVenda || crypto.randomUUID();
    const { data, error } = await window.cafeteriaSupabase.rpc('vender_vale_presente', {
      p_valor: Number($('vale-valor').value),
      p_forma: $('vale-forma').value,
      p_comprador: $('vale-comprador').value || null,
      p_destinatario: $('vale-destinatario').value || null,
      p_mensagem: $('vale-mensagem').value || null,
      p_idempotency_key: chaveVenda
    });
    botao.disabled = false;
    if (error) {
      toast(error.message, 'error');
      return;
    }
    vendido = data;
    mostrarComprovante();
  });

  $('btn-imprimir-vale')?.addEventListener('click', () => {
    document.body.classList.add('imprimindo-vale');
    window.print();
    document.body.classList.remove('imprimindo-vale');
  });

  $('btn-compartilhar-vale')?.addEventListener('click', async () => {
    const texto = `Vale-presente Cafeteria do Teatro: ${reais(vendido.valor)}, válido até ${dataBR(vendido.validade)}. ${linkDoVale(vendido.codigo)}`;
    if (navigator.share) {
      try { await navigator.share({ text: texto }); } catch (_) { }
      return;
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
  });
}
