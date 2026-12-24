/* =========================================================
   ADMIN/ESTOQUE-EXTRAS.JS — Lista de Compras, Extrato, Scanner e CSV
   ========================================================= */

import { escapeCSV } from '../utils/csv-export.js';

export function registrarExtrasEstoque(ctx) {
  const { admin, state, estoqueEls } = ctx;

  function renderModalListaComprasConteudo() {
    const body = document.getElementById('modal-lista-compras-body');
    if (!body || !window.cafeteriaStockPurchase) return;

    const selDias = document.getElementById('compras-dias-cobertura');
    const chkEspetaculo = document.getElementById('compras-modo-espetaculo');
    const dias = selDias ? parseInt(selDias.value, 10) || 14 : 14;
    const espetaculo = chkEspetaculo ? !!chkEspetaculo.checked : false;

    state.comprasDiasCobertura = dias;
    state.comprasModoEspetaculo = espetaculo;

    const lista = window.cafeteriaStockPurchase.buildShoppingListBySupplier(
      state.itens,
      state.fornecedores,
      {
        diasCobertura: dias,
        modoEspetaculo: espetaculo,
        consumoMap: state.consumo30d
      }
    );

    if (!lista || lista.length === 0) {
      body.innerHTML = `
        <div style="padding: 40px; text-align: center;">
          <div style="font-size: 3rem; margin-bottom: 12px;">✅</div>
          <h4 style="font-size: 1.1rem; color: var(--admin-text); margin-bottom: 6px;">Nenhum item com necessidade de compra!</h4>
          <p style="color: var(--text-sec); font-size: 0.9rem;">
            O estoque atual cobre a demanda projetada para os próximos ${dias} dias e atende ao estoque mínimo de segurança.
          </p>
        </div>
      `;
      return;
    }

    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:20px;">
        ${lista
          .map((grupo, gIdx) => {
            const forn = grupo.fornecedor;
            const itensTotal = grupo.itens.length;
            const msgWhatsapp = window.cafeteriaStockPurchase.formatSupplierWhatsAppOrder(
              forn.nome,
              grupo.itens,
              { modoEspetaculo: espetaculo }
            );
            const linkWhatsapp = window.cafeteriaStockPurchase.getWhatsAppShareUrl(
              forn.telefone,
              msgWhatsapp
            );

            return `
            <div style="border:1px solid #e2e8f0; border-radius:12px; padding:16px; background:#fff;">
              <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px; flex-wrap:wrap; gap:8px;">
                <div>
                  <h4 style="margin:0; font-size:1.05rem; font-weight:700; color:#1e293b;">
                    🏢 ${window.escapeHtml(forn.nome)}
                  </h4>
                  <span style="font-size:0.85rem; color:#64748b;">
                    ${forn.telefone ? `📞 ${forn.telefone}` : 'Telefone não cadastrado'} • <strong>${itensTotal} item(ns) para reposição</strong>
                  </span>
                </div>
                <div style="display:flex; gap:8px;">
                  <button type="button" class="btn btn--sm btn--ghost btn-copiar-pedido-forn" data-idx="${gIdx}">
                    📋 Copiar Pedido
                  </button>
                  <a href="${linkWhatsapp}" target="_blank" rel="noopener noreferrer" class="btn btn--sm btn--primary" style="text-decoration:none; display:inline-flex; align-items:center; gap:4px; background:#16a34a; border-color:#16a34a; color:#fff;">
                    📲 Pedir no WhatsApp
                  </a>
                </div>
              </div>

              <div class="table-scroll">
                <table style="width:100%; font-size:0.88rem; border-collapse:collapse;">
                  <thead>
                    <tr style="border-bottom:1px solid #e2e8f0; text-align:left; color:#64748b; background:#f8fafc;">
                      <th style="padding:8px;">Item / Insumo</th>
                      <th style="padding:8px; text-align:center;">Estoque Atual</th>
                      <th style="padding:8px; text-align:center;">Estoque Mínimo</th>
                      <th style="padding:8px; text-align:center;">Consumo (CMD 30d)</th>
                      <th style="padding:8px; text-align:center;">Autonomia</th>
                      <th style="padding:8px; text-align:center; color:#16a34a; font-weight:700;">Sugerido (${dias}d)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${grupo.itens
                      .map((it) => {
                        const cmdStr =
                          it.cmd && it.cmd > 0 ? `${it.cmd} ${it.unidade}/dia` : '—';
                        let autBadge = '<span style="color:#64748b;">—</span>';
                        if (it.autonomiaDias === 0) {
                          autBadge =
                            '<span class="badge" style="background:#fee2e2; color:#b91c1c; font-weight:700; padding:2px 8px; border-radius:999px; font-size:11px;">🚨 0 dias</span>';
                        } else if (it.autonomiaDias !== null) {
                          const cor =
                            it.autonomiaDias <= 3
                              ? '#fee2e2; color:#b91c1c'
                              : it.autonomiaDias <= 7
                              ? '#fef3c7; color:#92400e'
                              : '#e0f2fe; color:#0369a1';
                          autBadge = `<span class="badge" style="background:${cor}; font-weight:700; padding:2px 8px; border-radius:999px; font-size:11px;">⏳ ${it.autonomiaDias}d</span>`;
                        }

                        return `
                        <tr style="border-bottom:1px solid #f1f5f9;">
                          <td style="padding:8px; font-weight:600; color:#1e293b;">${window.escapeHtml(it.nome)}</td>
                          <td style="padding:8px; text-align:center; color:#dc2626; font-weight:600;">${it.saldoAtual} ${it.unidade}</td>
                          <td style="padding:8px; text-align:center; color:#64748b;">${it.estoqueMinimo} ${it.unidade}</td>
                          <td style="padding:8px; text-align:center; color:#475569; font-size:12px;">${cmdStr}</td>
                          <td style="padding:8px; text-align:center;">${autBadge}</td>
                          <td style="padding:8px; text-align:center; font-weight:700; color:#16a34a; background:#f0fdf4;">+ ${it.quantidadeSugerida} ${it.unidade}</td>
                        </tr>
                      `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>
          `;
          })
          .join('')}
      </div>
    `;

    body.querySelectorAll('.btn-copiar-pedido-forn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.idx, 10);
        const grupo = lista[idx];
        if (grupo) {
          const text = window.cafeteriaStockPurchase.formatSupplierWhatsAppOrder(
            grupo.fornecedor.nome,
            grupo.itens,
            { modoEspetaculo: espetaculo }
          );
          navigator.clipboard
            .writeText(text)
            .then(() => {
              admin.toast(
                'Copiado',
                'Texto do pedido copiado para a área de transferência!',
                'success'
              );
            })
            .catch(() => {
              admin.prompt({
                title: 'Copiar Texto do Pedido',
                msg: 'Copie o texto abaixo:',
                defaultValue: text
              });
            });
        }
      });
    });
  }

  window.abrirModalListaCompras = function () {
    const selDias = document.getElementById('compras-dias-cobertura');
    const chkEspetaculo = document.getElementById('compras-modo-espetaculo');
    if (selDias && !selDias._hasListener) {
      selDias._hasListener = true;
      selDias.addEventListener('change', renderModalListaComprasConteudo);
    }
    if (chkEspetaculo && !chkEspetaculo._hasListener) {
      chkEspetaculo._hasListener = true;
      chkEspetaculo.addEventListener('change', renderModalListaComprasConteudo);
    }
    renderModalListaComprasConteudo();
    admin.openModal('modal-lista-compras-overlay');
  };

  window.openExtratoModal = async function (itemId = null) {
    const el = estoqueEls();
    state.extratoItemId = itemId;

    const item = state.itens.find((i) => String(i.id) === String(itemId));
    if (item) {
      const s = item.quantidade ?? item.saldo_atual ?? 0;
      const u = item.unidade || item.unidade_medida || 'un';
      el.extratoTitle.textContent = `Extrato: ${item.nome}`;
      el.extratoSub.textContent = `Saldo atual: ${s} ${u} | Mínimo: ${item.estoque_minimo} ${u}`;
    } else {
      el.extratoTitle.textContent = 'Extrato Geral de Movimentações';
      el.extratoSub.textContent = 'Todas as entradas, saídas, perdas e ajustes';
    }

    admin.openModal(el.modalExtratoOverlay);
    await carregarExtratoMovimentos();
  };

  async function carregarExtratoMovimentos() {
    const el = estoqueEls();
    el.extratoTableBody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:20px;">Carregando histórico...</td></tr>`;

    const tipoF = el.filterExtratoTipo.value;
    const periodoF = el.filterExtratoPeriodo.value;

    const filtro = { limite: 150 };
    if (state.extratoItemId) {
      filtro.item_id = state.extratoItemId;
    }
    if (tipoF) {
      filtro.tipo = tipoF;
    }
    if (periodoF !== 'todos') {
      const dias = parseInt(periodoF, 10);
      const dataInicio = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();
      filtro.data_inicio = dataInicio;
    }

    try {
      const movs = await window.cafeteriaDB.estoque.getMovimentos(filtro);
      state.extratoMovimentos = movs || [];
      renderExtratoTable();
    } catch (err) {
      console.error('Erro ao carregar extrato de estoque:', err);
      el.extratoTableBody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:#ef4444; padding:20px;">Falha ao carregar extrato.</td></tr>`;
    }
  }

  function renderExtratoTable() {
    const el = estoqueEls();
    const movs = state.extratoMovimentos;

    if (!movs || movs.length === 0) {
      el.extratoTableBody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--admin-text-sub); padding:24px;">Nenhuma movimentação encontrada para o período selecionado.</td></tr>`;
      return;
    }

    const badgeTipo = {
      entrada: '<span class="badge-estoque badge-estoque--ok">📥 Entrada</span>',
      saida_venda: '<span class="badge-estoque badge-estoque--alerta">🛒 Venda</span>',
      estorno: '<span class="badge-estoque badge-estoque--vencendo">↩️ Estorno</span>',
      ajuste:
        '<span class="badge-estoque" style="background:rgba(59,130,246,0.15);color:#60a5fa;">⚖️ Ajuste</span>',
      perda: '<span class="badge-estoque badge-estoque--critico">🗑️ Perda</span>'
    };

    el.extratoTableBody.innerHTML = movs
      .map((m) => {
        const d = new Date(m.created_at);
        const dFormatada = d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
        const un = m.estoque_itens
          ? m.estoque_itens.unidade || m.estoque_itens.unidade_medida || 'un'
          : 'un';
        const qtdNum = Number(m.quantidade);
        const sinal = qtdNum > 0 ? `+${qtdNum}` : `${qtdNum}`;
        const corQtd =
          m.tipo === 'entrada' ||
          (m.tipo === 'ajuste' && qtdNum > 0) ||
          m.tipo === 'estorno'
            ? '#10b981'
            : '#ef4444';
        const custoStr = m.custo_unitario ? `R$ ${Number(m.custo_unitario).toFixed(2)}` : '—';
        const valRaw = m.validade || m.data_validade;
        const valStr = valRaw ? new Date(valRaw + 'T00:00:00').toLocaleDateString('pt-BR') : '—';
        const itemNome =
          !state.extratoItemId && m.estoque_itens
            ? `<strong>${window.escapeHtml(m.estoque_itens.nome)}</strong> • `
            : '';

        return `
        <tr>
          <td style="font-size:12px; white-space:nowrap;">${dFormatada}</td>
          <td>${badgeTipo[m.tipo] || m.tipo}</td>
          <td style="font-weight:700; color:${corQtd};">${sinal} ${un}</td>
          <td style="font-size:12px;">${custoStr}</td>
          <td style="font-size:12px;">${valStr}</td>
          <td style="font-size:12px; color:var(--admin-text);">${itemNome}${window.escapeHtml(m.motivo || '—')}</td>
        </tr>`;
      })
      .join('');
  }

  window.startBarcodeScanner = async function (targetInputId = 'search-estoque') {
    const el = estoqueEls();
    state.scannerTargetInputId = targetInputId;

    admin.openModal(el.modalScannerOverlay);
    el.scannerStatus.textContent = 'Solicitando acesso à câmera...';
    el.scannerStatus.style.color = '#f59e0b';

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      el.scannerStatus.textContent = 'Câmera não suportada neste navegador.';
      el.scannerStatus.style.color = '#ef4444';
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      });
      state.scannerStream = stream;
      el.scannerVideo.srcObject = stream;
      await el.scannerVideo.play();

      el.scannerStatus.textContent = 'Alinhe o código de barras no quadro acima...';
      el.scannerStatus.style.color = '#10b981';

      iniciarDeteccaoBarcode();
    } catch (err) {
      console.error('Erro ao acessar câmera para scanner:', err);
      el.scannerStatus.textContent = 'Permissão de câmera negada ou câmera ocupada.';
      el.scannerStatus.style.color = '#ef4444';
    }
  };

  function iniciarDeteccaoBarcode() {
    const el = estoqueEls();
    if (!('BarcodeDetector' in window)) {
      el.scannerStatus.textContent =
        'Leitura por câmera não suportada diretamente pelo navegador. Você pode digitar o código manualmente no campo de busca.';
      el.scannerStatus.style.color = '#cbd5e1';
      return;
    }

    const formats = ['ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'upc_a', 'upc_e'];
    let detector;
    try {
      detector = new window.BarcodeDetector({ formats });
    } catch (e) {
      console.warn('BarcodeDetector formato fallback:', e);
      detector = new window.BarcodeDetector();
    }

    let isScanning = true;
    const scanFrame = async () => {
      if (!isScanning || !state.scannerStream) return;

      try {
        if (el.scannerVideo.readyState === el.scannerVideo.HAVE_ENOUGH_DATA) {
          const barcodes = await detector.detect(el.scannerVideo);
          if (barcodes && barcodes.length > 0) {
            const code = barcodes[0].rawValue;
            isScanning = false;
            onBarcodeFound(code);
            return;
          }
        }
      } catch (err) {
        // frame scan error, continue
      }

      state.scannerTimer = requestAnimationFrame(scanFrame);
    };

    state.scannerTimer = requestAnimationFrame(scanFrame);
  }

  function onBarcodeFound(code) {
    const el = estoqueEls();
    try {
      if (navigator.vibrate) navigator.vibrate(100);
    } catch (e) {}

    el.scannerStatus.textContent = `Código lido: ${code}!`;
    el.scannerStatus.style.color = '#10b981';

    setTimeout(() => {
      window.stopBarcodeScanner();

      const targetInput = document.getElementById(state.scannerTargetInputId);
      if (targetInput) {
        targetInput.value = code;
        targetInput.dispatchEvent(new Event('input', { bubbles: true }));
        targetInput.dispatchEvent(new Event('change', { bubbles: true }));
        targetInput.focus();
      }

      admin.toast('Código Detectado', `Leitura concluída: ${code}`, 'success');
    }, 400);
  }

  window.stopBarcodeScanner = function () {
    const el = estoqueEls();
    if (state.scannerTimer) {
      cancelAnimationFrame(state.scannerTimer);
      state.scannerTimer = null;
    }
    if (state.scannerStream) {
      state.scannerStream.getTracks().forEach((track) => track.stop());
      state.scannerStream = null;
    }
    if (el.scannerVideo) {
      el.scannerVideo.srcObject = null;
    }
    admin.closeModal(el.modalScannerOverlay);
  };

  function exportarEstoqueCSV() {
    if (state.itens.length === 0) {
      return admin.toast('Aviso', 'Nenhum item para exportar.', 'warn');
    }

    const headers = [
      'ID',
      'Nome',
      'Tipo',
      'Unidade',
      'Saldo Atual',
      'Estoque Minimo',
      'Custo Unitario Medio',
      'Valor Total em Estoque',
      'Codigo de Barras',
      'Validade Mais Proxima',
      'Ativo'
    ];

    const rows = state.itens.map((i) => {
      const saldo = Number(i.quantidade ?? i.saldo_atual ?? 0);
      const custo = Number(i.custo_medio ?? i.custo_unitario_medio ?? 0);
      const valor = Math.max(0, saldo) * custo;
      const un = i.unidade || i.unidade_medida || 'un';
      return [
        i.id,
        escapeCSV(i.nome || '', ';', { sempreAspas: true }),
        i.tipo,
        un,
        saldo.toFixed(3),
        Number(i.estoque_minimo || 0).toFixed(3),
        custo.toFixed(2),
        valor.toFixed(2),
        i.codigo_barras ? escapeCSV(i.codigo_barras, ';', { sempreAspas: true }) : '',
        i.validade_proxima || '',
        i.ativo ? 'SIM' : 'NAO'
      ].join(';');
    });

    const csvContent = [headers.join(';'), ...rows].join('\r\n');
    const dataHora = new Date().toISOString().slice(0, 10);
    admin.downloadCSV(`inventario_estoque_${dataHora}.csv`, csvContent);
    admin.toast('Exportado', 'Relatório de inventário baixado com sucesso.', 'success');
  }

  async function exportarPerdasCSV() {
    try {
      const perdas = await window.cafeteriaDB.estoque.getMovimentos({
        tipo: 'perda',
        limite: 500
      });
      if (!perdas || perdas.length === 0) {
        return admin.toast('Aviso', 'Nenhum registro de perda encontrado.', 'warn');
      }

      const headers = [
        'Data Hora',
        'ID Item',
        'Item',
        'Quantidade Perdida',
        'Unidade',
        'Custo Unitario',
        'Custo Total Perda',
        'Motivo / Justificativa'
      ];

      const rows = perdas.map((p) => {
        const itemNome = p.estoque_itens ? p.estoque_itens.nome : '';
        const un = p.estoque_itens
          ? p.estoque_itens.unidade || p.estoque_itens.unidade_medida || 'un'
          : 'un';
        const qtd = Math.abs(Number(p.quantidade || 0));
        const custo = Number(p.custo_unitario || 0);
        const custoTotal = qtd * custo;
        const dataStr = new Date(p.created_at).toLocaleString('pt-BR');

        return [
          escapeCSV(dataStr, ';', { sempreAspas: true }),
          p.item_id,
          escapeCSV(itemNome || '', ';', { sempreAspas: true }),
          qtd.toFixed(3),
          un,
          custo.toFixed(2),
          custoTotal.toFixed(2),
          escapeCSV(p.motivo || '', ';', { sempreAspas: true })
        ].join(';');
      });

      const csvContent = [headers.join(';'), ...rows].join('\r\n');
      const dataHora = new Date().toISOString().slice(0, 10);
      admin.downloadCSV(`relatorio_perdas_estoque_${dataHora}.csv`, csvContent);
      admin.toast(
        'Exportado',
        'Relatório de perdas e descartes baixado com sucesso.',
        'success'
      );
    } catch (err) {
      console.error('Erro ao exportar perdas:', err);
      admin.toast('Erro', 'Não foi possível exportar relatório de perdas.', 'error');
    }
  }

  return {
    carregarExtratoMovimentos,
    exportarEstoqueCSV,
    exportarPerdasCSV
  };
}
