import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import { init, parse } from 'es-module-lexer';
import { setupPedidosPage } from './helpers/pedidos-page.js';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import { estadoPDV } from '../js/pdv/estado.js';
import { calcularPrecoItemCents, metadeCents } from '../js/utils/order-calculator.js';
import {
  percentualDeCents,
  calcularFechamentoCents,
  ratearPorPercentuaisCents,
  validarPagamentoParcialPayload
} from '../js/utils/conta-mesa.js';
import { dbObterFilaOffline } from '../js/utils/offline-queue.js';
import { escapeCSV } from '../js/utils/csv-export.js';

const esperar = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);

const pedidoMesa = (total) => [{
  id: 301, mesa_codigo: 'M01', total, status_pagamento: 'pendente',
  itens: [{ id: 1, nome: 'Item', preco_unitario: total, quantidade: 1 }]
}];

describe('CAF-000137: utilitários em centavos, cópias removidas e cliente único', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  describe('RF01: fechamento de conta do PDV em centavos', () => {
    async function abrirFechamento(total, { taxa = false } = {}) {
      const page = await setupPedidosPage();
      await page.abrirModalFechamentoMesa('M01', pedidoMesa(total));
      page.avancarEtapaFechamento(2);
      page.configurarTaxaServico(taxa);
      return page;
    }

    function dividirPor(num) {
      $('fechar-conta-modo').value = 'igual';
      $('fechar-conta-modo').dispatchEvent(new Event('change'));
      $('fechar-conta-num-pessoas').value = String(num);
      $('btn-gerar-partes-igual').click();
    }

    it('CA01: R$ 100 por 3 vira 33,34 + 33,33 + 33,33 e fecha com exatamente R$ 100', async () => {
      const page = await abrirFechamento(100);
      dividirPor(3);
      expect(estadoPDV.currentPartes.map((p) => p.valor_devido)).toEqual([33.34, 33.33, 33.33]);

      page.avancarEtapaFechamento(3);
      for (const parte of [...estadoPDV.currentPartes]) {
        window.selecionarParte(parte.id);
        page.adicionarPagamentoFechamento('dinheiro', parte.valor_devido);
      }
      await page.confirmarFechamento();

      const [chamada] = page.obterChamadasRpc('fechar_conta_mesa');
      const centavos = chamada.args.p_pagamentos.reduce((acc, p) => acc + Math.round(p.valor * 100), 0);
      expect(centavos).toBe(10000);
    });

    it('CA02: um centavo a menos é recusado, sem a tolerância de R$ 0,05', async () => {
      const page = await abrirFechamento(100);
      page.avancarEtapaFechamento(3);
      page.adicionarPagamentoFechamento('dinheiro', 99.99);

      expect($('modal-fechar-conta-confirmar').disabled).toBe(true);
      await page.confirmarFechamento();
      expect(page.obterChamadasRpc('fechar_conta_mesa')).toHaveLength(0);
      expect(page.toasts.some((t) => /menor que o total/i.test(t.message))).toBe(true);
    });

    it('RNF01: desconto percentual com taxa arredonda como o servidor (100,05 -50% +10% = 55,02)', async () => {
      const page = await abrirFechamento(100.05, { taxa: true });
      page.configurarDesconto(50, 'Cortesia da casa', 'percent');

      // servidor: desconto ROUND(50,025) = 50,03; taxa sobre 50,02 = 5,00
      expect(estadoPDV.currentFechamento.descontoAplicado).toBe(50.03);
      expect(estadoPDV.currentFechamento.taxaServico).toBe(5);
      expect(estadoPDV.currentFechamento.totalConta).toBe(55.02);
    });

    it('regras puras: percentual, desconto limitado ao saldo e rateio por item sem sobra', () => {
      expect(percentualDeCents(10005, 50)).toBe(5003);
      expect(calcularFechamentoCents({ subtotalCents: 1000, descontoValor: 99, taxaServicoPercent: 10 }))
        .toEqual({ saldoCents: 1000, descontoCents: 1000, taxaServicoCents: 0, totalCents: 0 });
      expect(ratearPorPercentuaisCents(1000, [33.33, 33.33, 33.34])).toEqual([333, 334, 333]);
      expect(ratearPorPercentuaisCents(1001, [50, 50])).toEqual([501, 500]);
      expect(validarPagamentoParcialPayload({
        mesaCodigo: 'M01', valorAbatimentoCents: 1000, saldoRestanteCents: 1000,
        pagamentos: [{ forma: 'pix', valor: 9.99 }]
      }).valido).toBe(false);
    });
  });

  describe('RF02/RF03: um preço só no carrinho, na promoção e na fila offline', () => {
    const meio = { id: 'mm', nome: 'Crepe Meio a Meio', preco: 30, categoria_id: 'c1', tipo_montagem: 'meio_a_meio', ativo: true, disponivel: true };
    const catalogo = [meio, { id: 's1', preco: 20 }, { id: 's2', preco: 25 }];
    const item = {
      produto: meio,
      quantidade: 1,
      sabores: [{ lado: 'doce', produto_id: 's1' }, { lado: 'salgado', produto_id: 's2' }],
      adicionaisSelecionados: [{ id: 'ad', nome: 'Chantilly', preco: 3 }]
    };

    it('CA03: função única cobra metade de cada sabor mais o adicional', () => {
      expect(calcularPrecoItemCents({ ...item, adicionais: item.adicionaisSelecionados }, catalogo))
        .toEqual({ baseCents: 2250, adicionaisCents: 300, unitarioCents: 2550 });
      // mesma regra do banco: ROUND(preco * 0.5, 2) por sabor
      expect(metadeCents(0.57)).toBe(29);
      // sabores sem preço (ou fora do catálogo): vale o preço do produto
      expect(calcularPrecoItemCents(item, [meio]).baseCents).toBe(3000);
    });

    it('CA03: carrinho, promoção e fila offline usam o mesmo valor', async () => {
      const page = await setupPedidosPage();
      estadoPDV.allProducts = catalogo;
      estadoPDV.activePromos = [{ tipo: 'percentual', percentual: 50, produto_id: 'mm' }];
      estadoPDV.cart = [structuredClone(item)];

      const { promoDiscounts } = estadoPDV.fn.calcularDescontosPorProdutoLocal(estadoPDV.cart, catalogo, estadoPDV.activePromos);
      // a promoção incide sobre a base (22,50), sem o adicional
      expect(promoDiscounts[0]).toBe(11.25);

      estadoPDV.activePromos = [];
      page.selecionarMesa('03');
      estadoPDV.fn.renderCart();
      expect($('cart-total-value').textContent).toBe('R$ 25,50');

      estadoPDV.isPdvOnline = false;
      await page.submeterPedido();
      await esperar(80);
      const fila = await dbObterFilaOffline();
      expect(fila).toHaveLength(1);
      expect(fila[0].total_estimado).toBe(25.5);
      estadoPDV.isPdvOnline = true;
      for (const p of fila) await estadoPDV.fn.dbRemoverPedidoOffline(p.client_id);
    });
  });

  describe('CA04: as telas importam os módulos de js/utils', () => {
    async function grafoDasPaginas(paginas) {
      await init;
      const visitados = new Set();
      const visitar = (arquivo) => {
        if (visitados.has(arquivo) || !fs.existsSync(arquivo)) return;
        visitados.add(arquivo);
        const [imports] = parse(fs.readFileSync(arquivo, 'utf-8'));
        imports
          .filter((i) => i.n?.startsWith('.'))
          .forEach((i) => visitar(path.posix.join(path.posix.dirname(arquivo), i.n)));
      };
      paginas.forEach((pagina) => {
        const html = fs.readFileSync(pagina, 'utf-8');
        const doc = new DOMParser().parseFromString(html.replace(/<(link|iframe|img)\b[^>]*>/g, ''), 'text/html');
        doc.querySelectorAll('script[type="module"][src]').forEach((s) => visitar(s.getAttribute('src').replace(/^\//, '')));
      });
      return visitados;
    }

    it('PDV, KDS e admin alcançam conta, preço, fila, KDS, caixa e CSV', async () => {
      const grafo = await grafoDasPaginas(['pedidos.html', 'cozinha.html', 'admin.html']);
      [
        'conta-mesa', 'order-calculator', 'offline-queue', 'kds-regras', 'kds-patch',
        'impressao-trava', 'caixa-calculos', 'csv-export'
      ].forEach((nome) => expect(grafo).toContain(`js/utils/${nome}.js`));
    });

    it('a exportação continua neutralizando fórmulas e pode manter o texto entre aspas', () => {
      expect(escapeCSV('=1+1', ';', { sempreAspas: true })).toBe('"\'=1+1"');
      expect(escapeCSV(null, ';', { sempreAspas: true })).toBe('""');
      expect(escapeCSV('-12,50', ';', { sempreAspas: true })).toBe('"-12,50"');
    });
  });

  describe('RF05/RF06: um cliente Supabase e um objeto do admin', () => {
    it('CA06: getSupabase() devolve o cliente publicado em cafeteriaSupabase', () => {
      const anterior = window.cafeteriaSupabase;
      window.cafeteriaSupabase = { marca: 'cliente' };
      expect(window.getSupabase()).toBe(window.cafeteriaSupabase);
      window.cafeteriaSupabase = anterior;
    });

    it.each([
      'window.supabaseClient.from("produtos");',
      'const c = window.cafeteriaSupabase || window.supabaseClient; c.from("x");',
      'window.admin.toast("a", "b");',
      'globalThis.admin?.confirm({});'
    ])('CA07: o lint falha em "%s"', async (codigo) => {
      const eslint = new ESLint();
      const [resultado] = await eslint.lintText(`${codigo}\n`, { filePath: 'js/fixture-caf137.js' });
      expect(resultado.messages.map((m) => m.ruleId)).toContain('no-restricted-properties');
    });
  });

  describe('RF07: baixa de lote vencido usa o diálogo do admin', () => {
    it('CA08: cancelar no diálogo não registra a perda; confirmar registra; confirm() nativo não é chamado', async () => {
      const harness = createPageHarness('admin.html');
      const nativo = vi.fn(() => true);
      window.confirm = nativo;
      await harness.carregarScript('js/supabase-client.js');
      window.cafeteriaSupabase = harness.supabase || window.cafeteriaSupabase;
      await harness.carregarScript('js/db.js');
      await harness.carregarScript('js/admin/main.js');
      await harness.carregarScript('js/admin/estoque.js');

      const baixar = vi.fn().mockResolvedValue(true);
      window.cafeteriaDB.estoque = {
        ...window.cafeteriaDB.estoque,
        allItens: vi.fn().mockResolvedValue([]),
        listarAlertasValidade: vi.fn().mockResolvedValue({
          vencidos: [{ id: 7, item_id: 1, data_validade: '2020-01-01', quantidade_restante: 2 }],
          vencendo: [],
          total: 1
        }),
        obterConsumo30d: vi.fn().mockResolvedValue({}),
        darBaixaLoteVencido: baixar
      };
      await window.initAdminEstoque();

      const botao = () => document.querySelector('.btn-baixar-lote-perda');
      botao().click();
      await esperar();
      expect($('confirm-overlay').classList.contains('hidden')).toBe(false);
      expect($('confirm-msg').textContent).toContain('perda total deste lote');
      $('confirm-cancel').click();
      await esperar();
      expect(baixar).not.toHaveBeenCalled();

      botao().click();
      await esperar();
      $('confirm-ok').click();
      await esperar();
      expect(baixar).toHaveBeenCalledWith(7);
      expect(nativo).not.toHaveBeenCalled();
      harness.cleanup?.();
    });
  });

  describe('RF08: "Pedir" casa o produto pelo id', () => {
    it('CA09: dois produtos homônimos adicionam cada um o seu', async () => {
      const produto = (id, categoria, preco) => ({
        id, nome: 'Especial da Casa', preco, categoria_id: categoria, ativo: true, disponivel: true, ordem: 1, tipo_montagem: 'simples'
      });
      window.happyDOM.setURL('http://localhost:3000/cardapio.html?mesa=M05&t=tok-m05');
      const mock = createSupabaseMock({
        categorias: [
          { id: 'cafes', nome: 'Cafés', ativo: true, ordem: 1 },
          { id: 'doces', nome: 'Doces', ativo: true, ordem: 2 }
        ],
        produtos: [produto('cafe-especial', 'cafes', 9), produto('doce-especial', 'doces', 15)],
        mesas: [{ id: 'm5', codigo: 'M05', qr_token: 'tok-m05', ativo: true }]
      });
      const harness = createPageHarness('cardapio.html', { supabase: mock });
      const scripts = ['js/db.js', 'js/cardapio-dynamic.js', 'js/cardapio-cliente-pedido.js'];
      await harness.carregarScriptsDaPagina((src) => scripts.includes(src));
      await esperar(120);

      for (const id of ['cafe-especial', 'doce-especial']) {
        document.querySelector(`[data-produto-id="${id}"] .btn-pedir-item`).click();
        $('btn-cust-adicionar').click();
        await esperar();
      }

      const carrinho = JSON.parse(localStorage.getItem('cafeteria_carrinho_M05'));
      expect(carrinho.map((i) => i.produto_id)).toEqual(['cafe-especial', 'doce-especial']);
      harness.cleanup?.();
    });
  });
});
