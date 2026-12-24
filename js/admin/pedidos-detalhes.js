/**
 * Modal de Detalhes e Linha do Tempo de Auditoria do Pedido no Admin.
 */
import { linhaOpcoesHtml } from '../utils/opcoes-produto.js';

export function criarDetalhesPedidoAdmin({ modalBody, formatStatus, formatPagamento, openModal, closeModal, loadPedidos }) {
  async function carregarTimeline(pedidoId, container) {
    if (!container) return;
    container.innerHTML = '<div style="font-size:12px; color:#888; padding:8px 0;">Carregando histórico de auditoria...</div>';
    try {
      const { data: eventos, error } = await window.cafeteriaSupabase
        .from('pedido_eventos')
        .select('*')
        .eq('pedido_id', pedidoId)
        .order('created_at', { ascending: true });

      if (error) {
        container.innerHTML = `<div style="font-size:12px; color:#c62828;">Erro ao carregar auditoria: ${error.message}</div>`;
        return;
      }

      if (!eventos || eventos.length === 0) {
        container.innerHTML = '<div style="font-size:12px; color:#888; font-style:italic; padding:6px 0;">Nenhum evento registrado para este pedido.</div>';
        return;
      }

      const mapAcao = {
        criado: { icon: '🆕', label: 'Pedido Criado', markerClass: 'timeline-marker--criado' },
        status_alterado: { icon: '🔄', label: 'Status Alterado', markerClass: 'timeline-marker--status_alterado' },
        cancelado: { icon: '🚫', label: 'Pedido Cancelado', markerClass: 'timeline-marker--cancelado' },
        pagamento: { icon: '💳', label: 'Pagamento Concluído', markerClass: 'timeline-marker--pagamento' },
        mesa_transferida: { icon: '🪑', label: 'Mesa Transferida', markerClass: 'timeline-marker--mesa' },
        item_adicionado: { icon: '➕', label: 'Item Adicionado', markerClass: 'timeline-marker--item' },
        item_cancelado: { icon: '❌', label: 'Item Cancelado', markerClass: 'timeline-marker--cancelado' }
      };

      let html = '<div class="pedido-timeline">';
      eventos.forEach(ev => {
        let markerClass = 'timeline-marker';
        let label = ev.acao;
        let icon = '📌';

        if (ev.acao === 'status_alterado') {
          if (ev.para === 'concluido' || ev.para === 'entregue') {
            markerClass = 'timeline-marker--concluido';
            icon = '✅';
            label = ev.para === 'entregue' ? 'Pedido Entregue' : 'Pedido Pronto';
          } else {
            markerClass = 'timeline-marker--status_alterado';
            icon = '🍳';
            label = 'Em Preparo';
          }
        } else if (mapAcao[ev.acao]) {
          const cfg = mapAcao[ev.acao];
          markerClass = cfg.markerClass;
          label = cfg.label;
          icon = cfg.icon;
        }

        const d = new Date(ev.created_at).toLocaleString('pt-BR');

        let detalheStr = '';
        if (ev.acao === 'status_alterado') {
          detalheStr = `De: <strong>${ev.de}</strong> ➔ Para: <strong>${ev.para}</strong>`;
        } else if (ev.acao === 'mesa_transferida') {
          detalheStr = `De mesa: <strong>${ev.de}</strong> ➔ Para mesa: <strong>${ev.para}</strong>`;
        } else if (ev.acao === 'pagamento') {
          detalheStr = `${ev.motivo || ''}`;
        } else if (ev.acao === 'item_adicionado') {
          detalheStr = `Item: <strong>${window.escapeHtml(ev.para || '')}</strong>`;
        } else if (ev.acao === 'item_cancelado') {
          detalheStr = `Item: <strong>${window.escapeHtml(ev.de || '')}</strong>`;
        } else if (ev.acao === 'criado') {
          detalheStr = `Status inicial: <strong>${ev.para}</strong>`;
        }

        const motivoHtml = ev.motivo && ev.acao !== 'pagamento'
          ? `<div class="timeline-motivo"><strong>Motivo:</strong> ${window.escapeHtml(ev.motivo)}</div>`
          : '';

        const userNome = ev.usuario_nome || 'Sistema';

        html += `
          <div class="timeline-item">
            <div class="timeline-marker ${markerClass}"></div>
            <div class="timeline-content">
              <div class="timeline-header">
                <span class="timeline-title">${icon} ${label}</span>
                <span class="timeline-time">${d}</span>
              </div>
              ${detalheStr ? `<div class="timeline-detail">${detalheStr}</div>` : ''}
              ${motivoHtml}
              <div>
                <span class="timeline-user">👤 ${window.escapeHtml(userNome)}</span>
              </div>
            </div>
          </div>
        `;
      });
      html += '</div>';

      container.innerHTML = html;
    } catch (err) {
      container.innerHTML = `<div style="font-size:12px; color:#c62828;">Erro ao buscar eventos: ${err.message}</div>`;
    }
  }

  function showDetalhes(pedido) {
    const total = Number(pedido.total).toFixed(2).replace('.', ',');
    const dataCriacao = new Date(pedido.created_at).toLocaleString('pt-BR');

    let itensHtml = '';
    if (pedido.pedido_itens) {
      pedido.pedido_itens.forEach(item => {
        const subtotal = (item.quantidade * item.preco_unitario).toFixed(2).replace('.', ',');
        const obsItem = item.observacoes ? `<div style="font-size:12px; color:#E65100; margin-left:14px;">↳ Obs: ${window.escapeHtml(item.observacoes)}</div>` : '';

        let adicHtml = '';
        if (item.pedido_item_adicionais && item.pedido_item_adicionais.length > 0) {
          adicHtml = item.pedido_item_adicionais.map(ad =>
            `<div style="font-size:12px; color:#666; margin-left:14px;">+ ${window.escapeHtml(ad.nome || ad.nome_adicional)}</div>`
          ).join('');
        }

        let saboresHtml = '';
        if (item.pedido_item_sabores && item.pedido_item_sabores.length === 2) {
          saboresHtml = `<div style="font-size:12px; color:#555; margin-left:14px;">½ ${window.escapeHtml(item.pedido_item_sabores[0].nome)} / ½ ${window.escapeHtml(item.pedido_item_sabores[1].nome)}</div>`;
        }

        const opcoesHtml = linhaOpcoesHtml(item.pedido_item_opcoes, window.escapeHtml);

        const descHtml = item.desconto > 0
          ? `<div style="font-size:12px; color:#e74c3c; margin-left:14px;">↳ Desconto: - R$ ${Number(item.desconto).toFixed(2).replace('.', ',')}</div>`
          : '';

        const isCortesia = item.cortesia_de_item_id ? '<span style="background:#e74c3c; color:white; font-size:10px; padding:2px 4px; border-radius:4px; margin-left:4px;">CORTESIA</span>' : '';
        const cancelClass = item.cancelado ? 'style="text-decoration: line-through; color: #a0a0a0;"' : '';
        const cancelLabel = item.cancelado ? '<span style="color: #e74c3c; font-size:10px; font-weight:bold; margin-left:6px;">CANCELADO</span>' : '';
        const btnCancelarItemHtml = (!item.cancelado && pedido.status !== 'concluido' && pedido.status !== 'cancelado')
          ? `<button class="btn-ghost-small btn-cancelar-item" data-item-id="${item.id}" style="color: #e74c3c; padding: 2px 6px; font-size: 11px; border: 1px solid #e74c3c; border-radius: 4px;">✕ Cancelar Item</button>`
          : '';

        itensHtml += `
          <div style="border-bottom: 1px dashed #eee; padding: 6px 0;">
            <div style="display: flex; justify-content: space-between; align-items: flex-start;">
              <span ${cancelClass}><strong>${item.quantidade}x</strong> ${window.escapeHtml(item.nome_produto)} ${isCortesia} ${cancelLabel}</span>
              <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
                <span ${cancelClass}>R$ ${subtotal}</span>
                ${btnCancelarItemHtml}
              </div>
            </div>
            <div ${cancelClass}>
              ${saboresHtml}
              ${opcoesHtml}
              ${adicHtml}
              ${descHtml}
              ${obsItem}
            </div>
          </div>
        `;
      });
    }

    const obsHtml = pedido.observacoes
      ? `<div style="margin-top: 14px; padding: 10px 14px; background: #FFF9C4; border-radius: 6px; font-size:13px; color:#5D4037;"><strong>Observações do Pedido:</strong> ${window.escapeHtml(pedido.observacoes)}</div>`
      : '';

    const btnCancelarHtml = (pedido.status !== 'concluido' && pedido.status !== 'cancelado')
      ? '<button class="btn btn--danger btn-small" id="btn-cancelar-pedido" style="margin-top: 16px;">Cancelar Pedido</button>'
      : '';

    modalBody.innerHTML = `
      <div style="font-size: 15px; line-height: 1.6;">
        <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
          <div><strong>Mesa:</strong> <span style="font-size:16px; font-weight:bold;">${pedido.mesa_codigo}</span></div>
          <div><strong>Pedido:</strong> #${pedido.numero_pedido || pedido.id}</div>
        </div>
        <div><strong>Status:</strong> ${formatStatus(pedido.status)}</div>
        <div><strong>Pagamento:</strong> ${formatPagamento(pedido.forma_pagamento, pedido.status_pagamento)}</div>
        <div><strong>Data e Hora:</strong> ${dataCriacao}</div>
        <div><strong>Operador / Barista:</strong> ${pedido.criado_por_nome || '—'}</div>
        <hr style="margin: 14px 0; border: 0; border-top: 1px solid #EEE;">
        <h4 style="margin-bottom:8px;">Itens do Pedido</h4>
        ${itensHtml}
        <div style="text-align: right; font-size: 18px; margin-top: 14px; font-weight:bold; color:var(--admin-primary, #C07F43);">
          Total: R$ ${total}
        </div>
        ${obsHtml}
        <div style="margin-top: 18px; border-top: 1px solid #EEE; padding-top: 14px;">
          <h4 style="margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
            🕒 Linha do Tempo & Auditoria
          </h4>
          <div id="pedido-timeline-container" style="min-height: 40px;"></div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:16px;">
          <button class="btn btn--secondary btn-small" id="btn-print-admin">🖨 Imprimir Comanda</button>
          ${btnCancelarHtml}
        </div>
      </div>
    `;

    const btnPrint = modalBody.querySelector('#btn-print-admin');
    if (btnPrint) {
      btnPrint.addEventListener('click', () => {
        if (window.cafeteriaPrint) {
          window.cafeteriaPrint.printPedido(pedido, pedido.pedido_itens || []);
        }
      });
    }

    modalBody.querySelectorAll('.btn-cancelar-item').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const itemId = e.target.getAttribute('data-item-id');
        const motivo = await window.cafeteriaAdmin.prompt({
          title: 'Cancelar Item do Pedido',
          msg: 'Motivo do cancelamento:',
          options: ['Cliente desistiu', 'Lançado errado', 'Em falta'],
          placeholder: 'Informe o motivo'
        });
        if (!motivo) return;

        btn.disabled = true;
        btn.textContent = 'Cancelando...';

        try {
          const { error } = await window.cafeteriaSupabase.rpc('cancelar_item', {
            p_item_id: itemId,
            p_motivo: motivo
          });

          if (error) throw error;

          window.cafeteriaAdmin?.toast?.('Sucesso', 'Item cancelado com sucesso!', 'success');
          closeModal();
          loadPedidos();
        } catch (err) {
          console.error(err);
          window.cafeteriaAdmin?.toast?.('Erro', 'Erro ao cancelar item: ' + err.message, 'error');
          btn.disabled = false;
          btn.innerHTML = '✕ Cancelar Item';
        }
      });
    });

    const btnCancelar = modalBody.querySelector('#btn-cancelar-pedido');
    if (btnCancelar) {
      btnCancelar.addEventListener('click', async () => {
        const motivo = await window.cafeteriaAdmin.prompt({
          title: `Cancelar Pedido #${pedido.numero_pedido || pedido.id}`,
          msg: 'Informe o motivo do cancelamento do pedido (obrigatório):',
          options: ['Cliente desistiu', 'Pedido duplicado', 'Erro de lançamento'],
          placeholder: 'Motivo obrigatório'
        });
        if (motivo === null) return;
        const motivoTrimmed = motivo.trim();
        if (!motivoTrimmed) {
          window.cafeteriaAdmin?.toast?.('Aviso', 'É obrigatório informar o motivo do cancelamento.', 'warn');
          return;
        }

        btnCancelar.disabled = true;
        btnCancelar.textContent = 'Cancelando...';

        const currentUser = window.cafeteriaAdmin?.session?.user;
        const userNome = currentUser?.user_metadata?.nome || currentUser?.email?.split('@')[0] || 'Administrador';

        const { error } = await window.cafeteriaSupabase
          .from('pedidos')
          .update({
            status: 'cancelado',
            motivo_cancelamento: motivoTrimmed,
            cancelado_por: currentUser?.id || null,
            cancelado_por_nome: userNome,
            cancelado_em: new Date().toISOString(),
            updated_at: new Date().toISOString()
          })
          .eq('id', pedido.id);

        if (error) {
          window.cafeteriaAdmin?.toast?.('Erro', 'Erro ao cancelar: ' + error.message, 'error');
          btnCancelar.disabled = false;
          btnCancelar.textContent = 'Cancelar Pedido';
        } else {
          window.cafeteriaAdmin?.toast?.('Sucesso', 'Pedido cancelado com sucesso.', 'success');
          closeModal();
          loadPedidos();
        }
      });
    }

    openModal();

    const timelineContainer = modalBody.querySelector('#pedido-timeline-container');
    if (timelineContainer) {
      carregarTimeline(pedido.id, timelineContainer);
    }
  }

  return { showDetalhes, carregarTimeline };
}
