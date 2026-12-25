import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import axe from 'axe-core';
import fs from 'node:fs';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import { createE2EDatabase } from '../scripts/e2e-db.mjs';

// Terça-feira, 2026-12-22 12:00 em São Paulo
const AGORA = new Date('2026-12-22T15:00:00Z');
const URL_ONLINE = 'http://localhost:3000/cardapio.html';
const URL_MESA = 'http://localhost:3000/cardapio.html?mesa=M05&t=tok-m05';

const SCRIPTS = [
  'js/db.js',
  'js/utils/smart-search.js',
  'js/utils/theater-mode.js',
  'js/utils/faixas-horario.js',
  'js/utils/datas-sp.js',
  'js/utils/alergenicos.js',
  'js/utils/sugestoes.js',
  'js/pix-brcode.js',
  'js/cardapio-dynamic.js',
  'js/cardapio-cliente-pedido.js',
  'js/cardapio-pdf-viewer.js'
];

const produto = (id, nome, preco, extra = {}) => ({
  id, nome, preco, categoria_id: 'cafes', ativo: true, disponivel: true, ordem: 1, tipo_montagem: 'simples', ...extra
});

function dadosBase(extra = {}) {
  return {
    categorias: [{ id: 'cafes', nome: 'Cafés', icone: '☕', ativo: true, ordem: 1 }],
    produtos: [
      produto('esp', 'Espresso', 8),
      produto('bolo', 'Bolo', 12),
      produto('meio', 'Tábua Meio a Meio', 0, { tipo_montagem: 'meio_a_meio' })
    ],
    mesas: [{ id: 'm5', codigo: 'M05', qr_token: 'tok-m05', ativo: true }],
    business_hours: [{
      id: 1,
      seg_qui_abre: '08:00', seg_qui_fecha: '22:00',
      sex_abre: '08:00', sex_fecha: '22:00',
      sab_dom_ativo: false
    }],
    configuracoes_sistema: [],
    ...extra
  };
}

describe('CAF-000169: usabilidade do cardápio no celular', () => {
  let harness = null;
  let intervalos = [];
  const setIntervalOriginal = globalThis.setInterval;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    intervalos = [];
    globalThis.setInterval = (...args) => {
      const id = setIntervalOriginal(...args);
      intervalos.push(id);
      return id;
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AGORA);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    intervalos.forEach((id) => clearInterval(id));
    globalThis.setInterval = setIntervalOriginal;
    harness?.cleanup();
    harness = null;
    delete window.cafeteriaPdfActive;
    delete window.cafeteriaModoPedido;
    delete window.__cafeteriaReservandoIntervalo;
    document.body.className = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const esperar = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);

  async function abrirCardapio({ url = URL_ONLINE, dados = dadosBase(), rpc = {}, supabase } = {}) {
    window.happyDOM.setURL(url);
    const mock = supabase || createSupabaseMock(dados, { rpcHandlers: rpc });
    harness = createPageHarness('cardapio.html', { supabase: mock });
    await harness.carregarScriptsDaPagina((src) => SCRIPTS.includes(src));
    await esperar(80);
    return mock;
  }

  function salvarCarrinho(itens, chave = 'cafeteria_carrinho_online_retirada') {
    localStorage.setItem(chave, JSON.stringify(itens));
  }

  const item = (id, nome, preco, extra = {}) => ({
    produto_id: id, nome, quantidade: 1, preco_unitario: preco, preco_base: preco, adicionais: [], sabores: [], observacoes: '', ...extra
  });

  async function abrirCarrinho() {
    $('btn-abrir-carrinho').click();
    await esperar();
  }

  async function preencherEEnviar() {
    harness.preencher('#input-cliente-nome', 'Lucas');
    if ($('input-cliente-telefone')) harness.preencher('#input-cliente-telefone', '51999998888');
    $('btn-enviar-pedido-cliente').click();
    await esperar(100);
  }

  const statusPedido = (extra = {}) => ({
    encontrado: true,
    id: 10,
    numero_pedido: 7,
    mesa_codigo: 'RETIRADA',
    origem: 'online',
    status: 'aguardando_pagamento',
    status_pagamento: 'pendente',
    forma_pagamento: 'pix',
    total: 8,
    created_at: AGORA.toISOString(),
    itens: [],
    ...extra
  });

  const rpcPedidoPix = (cobranca) => ({
    criar_pedido_online: () => ({
      data: { sucesso: true, pedido_id: 10, numero_pedido: 7, pedido_token: 'tok-pix', total: 8, status: 'aguardando_pagamento', exigir_pagamento: true },
      error: null
    }),
    consultar_status_pedido_cliente: () => ({ data: statusPedido(), error: null }),
    criar_cobranca_pix: cobranca
  });

  describe('RF01: Pix online', () => {
    it('CA01: mostra QR, "Copiar Pix" e contagem em minutos e segundos', async () => {
      const cobrancas = vi.fn(() => ({
        data: { sucesso: true, txid: 'ONL1', brcode: '000201PIXTESTE', expira_em: new Date(AGORA.getTime() + 30 * 60000).toISOString() },
        error: null
      }));
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio({ rpc: rpcPedidoPix(cobrancas) });
      const copiar = vi.spyOn(window.cafeteriaPix, 'copiarCodigoPix').mockResolvedValue(true);

      await abrirCarrinho();
      await preencherEEnviar();

      expect($('tracking-pix-box').style.display).toBe('block');
      expect($('tracking-pix-qr').querySelector('svg')).toBeTruthy();
      expect($('tracking-pix-timer').textContent).toBe('30:00');
      $('btn-tracking-copiar-pix').click();
      expect(copiar).toHaveBeenCalledWith('000201PIXTESTE', expect.anything());
      // Consultas seguintes não geram outra cobrança
      $('btn-ver-tracking-topo').click();
      await esperar();
      expect(cobrancas).toHaveBeenCalledTimes(1);
    });

    it('CA02: sem cobrança, explica o motivo e orienta o balcão sem prometer QR', async () => {
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio({ rpc: rpcPedidoPix(() => ({ data: null, error: { message: 'TIMEOUT_PSP' } })) });

      await abrirCarrinho();
      await preencherEEnviar();

      expect($('tracking-pix-falha').classList.contains('hidden')).toBe(false);
      const texto = $('tracking-pix-falha-texto').textContent;
      expect(texto).toContain('Pague no balcão informando o pedido #7');
      expect(texto).not.toContain('TIMEOUT');
      expect($('tracking-pix-box').style.display).toBe('none');
      expect($('tracking-status-desc').textContent).toContain('balcão');
      expect($('tracking-status-desc').textContent).not.toContain('QR');
    });
  });

  describe('RF02: cardápio em PDF ativo', () => {
    const comPdf = (extra = {}) => dadosBase({
      site_settings: [{ key: 'menu_pdf_meta', value: JSON.stringify({ active: true, pdfUrl: 'blob:cardapio' }) }],
      ...extra
    });

    it('CA03: pelo QR da mesa a lista continua disponível e o PDF vira consulta', async () => {
      await abrirCardapio({ url: URL_MESA, dados: comPdf() });

      expect($('cardapio-root').style.display).not.toBe('none');
      expect($('cardapio-digital').style.display).toBe('none');
      expect($('btn-ver-cardapio-pdf')).toBeTruthy();

      document.querySelector('.btn-pedir-item').click();
      $('btn-cust-adicionar').click();
      await abrirCarrinho();
      expect($('btn-enviar-pedido-cliente').disabled).toBe(false);
    });

    it('CA03 (negativo): sem QR e com pedido online desligado, mostra só o PDF', async () => {
      await abrirCardapio({ dados: comPdf({ configuracoes_sistema: [{ chave: 'pedido_online_ativo', valor: false }] }) });

      expect($('cardapio-root').style.display).toBe('none');
      expect($('btn-ver-cardapio-pdf')).toBeNull();
      expect(document.querySelector('.btn-pedir-item')).toBeNull();
    });
  });

  describe('RF03: sobreposições', () => {
    it('CA04: com item no carrinho, o WhatsApp sobe e o menu desce a faixa da mesa', async () => {
      salvarCarrinho([item('esp', 'Espresso', 8)], 'cafeteria_carrinho_M05');
      await abrirCardapio({ url: URL_MESA });

      expect(document.body.classList.contains('tem-barra-carrinho')).toBe(true);
      expect(document.body.classList.contains('tem-faixa-topo')).toBe(true);
      expect(document.documentElement.style.getPropertyValue('--altura-barra-carrinho')).toMatch(/px$/);

      const css = fs.readFileSync('css/cardapio-cliente-pedido.css', 'utf-8');
      expect(css).toMatch(/body\.tem-barra-carrinho \.fab-whatsapp \{\s*bottom: calc\(var\(--altura-barra-carrinho/);
      expect(css).toMatch(/body\.tem-faixa-topo \.navbar \{\s*top: var\(--altura-faixa-topo/);
    });

    it('CA04: mede a faixa da mesa de novo quando a animação de entrada termina', async () => {
      await abrirCardapio({ url: URL_MESA });
      const faixa = $('mesa-qr-banner');
      faixa.getBoundingClientRect = () => ({ bottom: 105 });

      faixa.dispatchEvent(new window.Event('animationend', { bubbles: true }));

      expect(document.documentElement.style.getPropertyValue('--altura-faixa-topo')).toBe('105px');
    });

    it('CA04: em 360 px o menu vira botão e o rodapé fica em uma coluna', () => {
      const css = fs.readFileSync('css/components.css', 'utf-8');
      const base = css.slice(0, css.indexOf('RESPONSIVIDADE (MOBILE-FIRST)'));

      expect(base).toMatch(/\.navbar__links \{\s*display: none;/);
      expect(base).toMatch(/\.navbar__hamburger \{\s*display: flex;/);
      expect(base).toMatch(/\.footer__grid \{\s*display: grid;\s*grid-template-columns: 1fr;/);
    });

    it('CA16: o botão "Adicionar" pode encolher e quebrar linha', () => {
      const css = fs.readFileSync('css/cardapio-cliente-pedido.css', 'utf-8');

      expect(css).toMatch(/\.modal-cliente-footer \.btn \{\s*min-width: 0;/);
      expect(css).toMatch(/#btn-fechar-sugestoes \{\s*min-width: 44px;\s*min-height: 44px;/);
    });
  });

  describe('RF04: conferência do carrinho', () => {
    it('CA05: item esgotado aparece pelo nome, bloqueia o envio e sai com um toque', async () => {
      const dados = dadosBase();
      dados.produtos[1].disponivel = false;
      salvarCarrinho([item('esp', 'Espresso', 8), item('bolo', 'Bolo', 12)]);
      await abrirCardapio({ dados });
      await abrirCarrinho();

      expect($('aviso-carrinho-conferencia').textContent).toContain('Indisponível: Bolo');
      expect($('btn-enviar-pedido-cliente').disabled).toBe(true);

      document.querySelector('.btn-remover-item-carrinho[aria-label="Remover Bolo"]').click();
      await esperar();
      expect($('btn-enviar-pedido-cliente').disabled).toBe(false);
      expect($('carrinho-itens-lista').textContent).not.toContain('Bolo');
    });

    it('CA06: preço antigo é atualizado e avisado antes do envio', async () => {
      const envio = vi.fn(() => ({ data: { sucesso: false }, error: null }));
      salvarCarrinho([item('esp', 'Espresso', 5)]);
      await abrirCardapio({ rpc: { criar_pedido_online: envio } });

      // Envio disparado sem que o cliente tenha visto o carrinho: é interrompido para avisar
      harness.preencher('#input-cliente-nome', 'Lucas');
      harness.preencher('#input-cliente-telefone', '51999998888');
      $('btn-enviar-pedido-cliente').click();
      await esperar(100);

      expect(envio).not.toHaveBeenCalled();
      expect($('aviso-carrinho-conferencia').textContent).toContain('O preço mudou: Espresso');
      expect($('carrinho-itens-lista').textContent).toContain('de R$ 5,00 para R$ 8,00');
      expect($('btn-enviar-pedido-cliente').textContent).toContain('R$ 8,00');

      $('btn-enviar-pedido-cliente').click();
      await esperar(100);
      expect(envio).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['balcao', null],
      ['pix', 'pix']
    ])('pagamento "%s" escolhido no pedido online vai ao servidor como %s', async (escolha, esperado) => {
      const envio = vi.fn(() => ({ data: { sucesso: false }, error: null }));
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio({ rpc: { criar_pedido_online: envio } });
      await abrirCarrinho();
      document.querySelector(`input[name="forma-pagamento-online"][value="${escolha}"]`).checked = true;
      await preencherEEnviar();

      expect(envio).toHaveBeenCalledTimes(1);
      expect(envio.mock.calls[0][0].p_payload.forma_pagamento).toBe(esperado);
    });

    it('erro do servidor nunca mostra o identificador interno do produto', async () => {
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio({
        rpc: { criar_pedido_online: () => ({ data: null, error: { message: 'Produto não encontrado ou indisponível: esp' } }) }
      });
      await abrirCarrinho();
      await preencherEEnviar();

      const toast = $('cardapio-toast-container').textContent;
      expect(toast).toContain('indisponível: Espresso');
      expect(toast).not.toMatch(/: esp\b/);
    });
  });

  describe('RF05: revisão do pedido e reserva do intervalo', () => {
    const meio = () => item('meio', 'Tábua Meio a Meio', 10, {
      sabores: [{ lado: '1', produto_id: 'esp' }, { lado: '2', produto_id: 'bolo' }]
    });

    it('CA07: muda a quantidade entre 1 e 10 mostrando sabores, subtotal e total no botão', async () => {
      salvarCarrinho([meio()]);
      await abrirCardapio();
      await abrirCarrinho();

      expect($('carrinho-itens-lista').textContent).toContain('½ Espresso + ½ Bolo');
      const mais = () => document.querySelector('button[data-qtd="1"]');
      expect(document.querySelector('button[data-qtd="-1"]').disabled).toBe(true);
      mais().click();
      expect($('carrinho-itens-lista').textContent).toContain('2x Tábua Meio a Meio');
      expect($('carrinho-itens-lista').textContent).toContain('R$ 20,00');
      expect($('btn-enviar-pedido-cliente').textContent).toContain('R$ 20,00');

      for (let i = 0; i < 12; i++) mais().click();
      expect($('carrinho-itens-lista').textContent).toContain('10x Tábua Meio a Meio');
      expect(mais().disabled).toBe(true);
    });

    it('CAF-000168: sugestão de meio a meio abre a escolha dos 2 sabores e nunca entra sem eles', async () => {
      const dados = dadosBase({
        sugestoes_regras: [{ id: 'r1', origem_tipo: 'produto', origem_id: 'esp', sugerido_produto_id: 'meio', ativo: true, ordem: 1, canais: ['retirada'] }]
      });
      const envio = vi.fn(() => ({ data: { sucesso: false }, error: null }));
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio({ dados, rpc: { criar_pedido_online: envio } });
      window.SugestoesUtils = {
        ...window.SugestoesUtils,
        isSugestoesDismissed: () => false,
        obterSugestoesCarrinho: () => ({ itens: [dados.produtos[2]] }),
        registrarEventoAceite: () => {},
        registrarEventoExibicao: () => {}
      };
      await abrirCarrinho();

      document.querySelector('.btn-add-sugestao-carrinho').click();
      await esperar();
      expect($('modal-customizar-item').classList.contains('hidden')).toBe(false);
      expect($('modal-carrinho-cliente').classList.contains('hidden')).toBe(true);

      $('btn-cust-adicionar').click();
      expect($('cust-sabor-1').getAttribute('aria-invalid')).toBe('true');
      expect(JSON.parse(localStorage.getItem('cafeteria_carrinho_online_retirada'))).toHaveLength(1);

      harness.preencher('#cust-sabor-1', 'esp');
      harness.preencher('#cust-sabor-2', 'bolo');
      $('btn-cust-adicionar').click();
      await abrirCarrinho();
      await preencherEEnviar();

      const enviados = envio.mock.calls[0][0].p_payload.itens;
      expect(enviados.find((i) => i.produto_id === 'meio').sabores.map((s) => s.produto_id)).toEqual(['esp', 'bolo']);
    });

    it('CAF-000168: meio a meio antigo sem os 2 sabores bloqueia o envio', async () => {
      salvarCarrinho([item('meio', 'Tábua Meio a Meio', 10)]);
      await abrirCardapio();
      await abrirCarrinho();

      expect($('carrinho-itens-lista').textContent).toContain('Faltam os 2 sabores');
      expect($('btn-enviar-pedido-cliente').disabled).toBe(true);
    });

    const espetaculo = [
      { chave: 'espetaculo_ativo', valor: true },
      { chave: 'espetaculo_nome', valor: 'A Peça' },
      { chave: 'espetaculo_data', valor: '2026-12-22' },
      { chave: 'espetaculo_horario_intervalo', valor: '20:00' }
    ];
    const categoriaExpressa = () => [{ id: 'cafes', nome: 'Cafés', icone: '☕', ativo: true, ordem: 1, expresso: true }];

    it('CA08: a reserva aparece no lugar de "O quanto antes" e grava o horário do intervalo', async () => {
      const envio = vi.fn(() => ({ data: { sucesso: false }, error: null }));
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio({
        dados: dadosBase({ configuracoes_sistema: espetaculo, categorias: categoriaExpressa() }),
        rpc: { criar_pedido_online: envio }
      });

      $('btn-banner-reservar-intervalo').click();
      await esperar();
      expect($('reserva-intervalo-texto').textContent).toContain('Reserva para o intervalo das 20:00');
      expect($('bloco-modo-retirada').classList.contains('hidden')).toBe(true);

      await preencherEEnviar();
      expect(envio.mock.calls[0][0].p_payload).toMatchObject({
        is_intervalo: true,
        modo_retirada: 'agendado',
        retirada_em: '2026-12-22T23:00:00.000Z'
      });

      $('btn-cancelar-reserva-intervalo').click();
      await esperar();
      expect($('box-reserva-intervalo').classList.contains('hidden')).toBe(true);
      expect($('bloco-modo-retirada').classList.contains('hidden')).toBe(false);
      $('btn-enviar-pedido-cliente').click();
      await esperar(100);
      expect(envio.mock.calls[1][0].p_payload).toMatchObject({ is_intervalo: false, modo_retirada: 'imediato', retirada_em: null });
    });
  });

  describe('RF06: erros junto ao campo', () => {
    it('CA09: nome vazio é destacado, recebe foco, persiste até a correção e nada é enviado', async () => {
      const envio = vi.fn();
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio({ rpc: { criar_pedido_online: envio } });
      await abrirCarrinho();
      harness.preencher('#input-cliente-telefone', '51999998888');
      $('btn-enviar-pedido-cliente').click();
      await esperar();

      const nome = $('input-cliente-nome');
      expect(nome.getAttribute('aria-invalid')).toBe('true');
      expect($('input-cliente-nome-erro').textContent).toContain('Informe seu nome');
      expect(document.activeElement).toBe(nome);
      expect(envio).not.toHaveBeenCalled();

      harness.preencher(nome, '   ');
      expect($('input-cliente-nome-erro')).toBeTruthy();
      harness.preencher(nome, 'Lucas');
      expect($('input-cliente-nome-erro')).toBeNull();
      expect(nome.hasAttribute('aria-invalid')).toBe(false);
    });
  });

  describe('RF07: mesa fora do horário', () => {
    const exigindo = () => dadosBase({ configuracoes_sistema: [{ chave: 'pedido_cliente_exigir_horario', valor: true }] });

    it('CA11: fora do horário mostra o próximo horário e nenhum botão "Pedir"', async () => {
      vi.setSystemTime(new Date('2026-12-23T02:00:00Z')); // terça, 23h em SP
      await abrirCardapio({ url: URL_MESA, dados: exigindo() });

      expect($('aviso-mesa-fechada').textContent).toContain('Voltamos amanhã às 08:00');
      expect(document.querySelectorAll('.btn-pedir-item')).toHaveLength(0);
    });

    it('CA11: dentro do horário os botões aparecem', async () => {
      await abrirCardapio({ url: URL_MESA, dados: exigindo() });

      expect($('aviso-mesa-fechada')).toBeNull();
      expect(document.querySelectorAll('.btn-pedir-item').length).toBeGreaterThan(0);
    });

    it('sem a exigência de horário no servidor, a mesa continua pedindo', async () => {
      vi.setSystemTime(new Date('2026-12-23T02:00:00Z'));
      await abrirCardapio({ url: URL_MESA });

      expect($('aviso-mesa-fechada')).toBeNull();
      expect(document.querySelectorAll('.btn-pedir-item').length).toBeGreaterThan(0);
    });
  });

  describe('RF08: acompanhamento', () => {
    const salvar = (lista) => localStorage.setItem('cafeteria_pedidos_cliente', JSON.stringify(lista));
    const horas = (h) => new Date(AGORA.getTime() - h * 3600000).toISOString();

    it('CA12: lista os pedidos recentes com seus status', async () => {
      salvar([{ token: 'a', criadoEm: horas(1) }, { token: 'b', criadoEm: horas(0.5) }]);
      await abrirCardapio({
        rpc: {
          consultar_status_pedido_cliente: ({ p_pedido_token }) => ({
            data: p_pedido_token === 'a'
              ? statusPedido({ id: 1, numero_pedido: 1, status: 'em_preparo' })
              : statusPedido({ id: 2, numero_pedido: 2, status: 'pronto' }),
            error: null
          })
        }
      });
      $('btn-ver-tracking-topo').click();
      await esperar();

      const itens = [...document.querySelectorAll('.tracking-lista__item')].map((b) => b.textContent.trim().replace(/\s+/g, ' '));
      expect(itens).toEqual(['Pedido #1 · Em preparo', 'Pedido #2 · Pronto']);

      document.querySelector('.tracking-lista__item[data-token="a"]').click();
      await esperar();
      expect($('tracking-mesa-lbl').textContent).toContain('#1');
    });

    it('CA12: pedido inexistente ou com mais de 12 h não gera atalho', async () => {
      salvar([{ token: 'velho', criadoEm: horas(13) }, { token: 'sumiu' }]);
      await abrirCardapio({
        rpc: { consultar_status_pedido_cliente: () => ({ data: { encontrado: false }, error: null }) }
      });

      expect($('btn-ver-tracking-topo').classList.contains('hidden')).toBe(true);
      expect(JSON.parse(localStorage.getItem('cafeteria_pedidos_cliente'))).toEqual([]);
      expect(localStorage.getItem('cafeteria_pedido_cliente_token')).toBeNull();
    });

    it('CA13: sem resposta por mais de 30 s avisa o horário da última atualização, com um só botão de fechar', async () => {
      let caiu = false;
      salvar([{ token: 'a', criadoEm: horas(0.1) }]);
      await abrirCardapio({
        rpc: {
          consultar_status_pedido_cliente: () => (caiu
            ? { data: null, error: { message: 'Failed to fetch' } }
            : { data: statusPedido({ status: 'em_preparo' }), error: null })
        }
      });
      caiu = true;
      vi.setSystemTime(new Date(AGORA.getTime() + 31000));
      $('btn-ver-tracking-topo').click();
      await esperar();

      expect($('tracking-desatualizado').classList.contains('hidden')).toBe(false);
      expect($('tracking-desatualizado').textContent).toContain('Atualizado às 12:00, tentando reconectar');
      const botoesDeFechar = [...$('modal-tracking-pedido').querySelectorAll('button')]
        .filter((b) => /fechar|entendido|outro pedido/i.test(`${b.textContent} ${b.getAttribute('aria-label') || ''}`));
      expect(botoesDeFechar).toHaveLength(1);
    });
  });

  describe('RF09: falha ao carregar o cardápio', () => {
    function mockComCatalogo(responder) {
      const mock = createSupabaseMock(dadosBase());
      const from = mock.from;
      mock.from = vi.fn((tabela) => {
        const resposta = tabela === 'categorias' ? responder() : null;
        if (!resposta) return from(tabela);
        const qb = { then: resposta };
        ['select', 'eq', 'order', 'in', 'limit'].forEach((m) => { qb[m] = () => qb; });
        return qb;
      });
      return mock;
    }

    it('CA14: mostra "Tentar novamente" e recarrega a lista quando a rede volta', async () => {
      let semRede = true;
      const mock = mockComCatalogo(() => (semRede
        ? (resolve) => resolve({ data: null, error: { message: 'Failed to fetch' } })
        : null));
      await abrirCardapio({ supabase: mock });

      expect($('cardapio-root').textContent).toContain('Não foi possível carregar o cardápio');
      expect($('cardapio-root').textContent).not.toContain('Carregando delícias');

      semRede = false;
      $('btn-recarregar-cardapio').click();
      await esperar(100);
      expect($('cardapio-root').textContent).toContain('Espresso');
      expect(document.querySelectorAll('.btn-pedir-item').length).toBeGreaterThan(0);
    });

    it('CA14: consulta que não responde vira mensagem em até 10 s', async () => {
      vi.useRealTimers();
      vi.useFakeTimers();
      window.happyDOM.setURL(URL_ONLINE);
      harness = createPageHarness('cardapio.html', { supabase: mockComCatalogo(() => () => {}) });
      await harness.carregarScript('js/db.js');
      await harness.carregarScript('js/cardapio-dynamic.js');
      harness.dispararDOMContentLoaded();
      await vi.advanceTimersByTimeAsync(10000);

      expect($('btn-recarregar-cardapio')).toBeTruthy();
    });
  });

  describe('RF10: voltar do celular', () => {
    it('CA15: fecha o painel e mantém os itens', async () => {
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio();
      const push = vi.spyOn(window.history, 'pushState');
      await abrirCarrinho();
      expect(push).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('popstate'));
      expect($('modal-carrinho-cliente').classList.contains('hidden')).toBe(true);
      expect(JSON.parse(localStorage.getItem('cafeteria_carrinho_online_retirada'))).toHaveLength(1);
    });

    it('fechar pelo X devolve a entrada de histórico criada', async () => {
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio();
      const voltar = vi.spyOn(window.history, 'back').mockImplementation(() => {});
      await abrirCarrinho();
      $('modal-carrinho-close').click();
      await esperar();

      expect(voltar).toHaveBeenCalledTimes(1);
    });
  });

  describe('RNF01 e RNF03: toque e acessibilidade', () => {
    it('CA16: campos com rótulo e 16 px, controles de 44 px e nenhuma violação grave no axe', async () => {
      salvarCarrinho([item('esp', 'Espresso', 8)]);
      await abrirCardapio();
      await abrirCarrinho();

      const campos = [...$('modal-carrinho-cliente').querySelectorAll('input:not([type="radio"]):not([type="checkbox"]), select')];
      expect(campos.length).toBeGreaterThanOrEqual(5);
      campos.forEach((campo) => {
        expect(document.querySelector(`label[for="${campo.id}"]`), campo.id).toBeTruthy();
        expect(campo.classList.contains('campo-checkout') || campo.getAttribute('style').includes('font-size:16px'), campo.id).toBe(true);
      });

      const css = fs.readFileSync('css/cardapio-cliente-pedido.css', 'utf-8');
      expect(css).toMatch(/\.campo-checkout \{[^}]*font-size: 16px/);
      expect(css).toMatch(/\.modal-cliente-close \{\s*width: 44px;\s*height: 44px/);
      expect(css).toMatch(/\.qty-control button \{\s*width: 44px;\s*height: 44px/);
      expect(css).toMatch(/\.btn-remover-item-carrinho \{[^}]*min-height: 44px/);

      const { violations } = await axe.run($('modal-carrinho-cliente'), { rules: { 'color-contrast': { enabled: false } } });
      expect(violations.filter((v) => ['critical', 'serious'].includes(v.impact))).toEqual([]);
    });
  });

  describe('CA10: avaliação', () => {
    it('o erro fica junto ao grupo que falta e a nota escolhida é anunciada', async () => {
      window.happyDOM.setURL('http://localhost:3000/avaliar.html?t=tok');
      const envio = vi.fn();
      harness = createPageHarness('avaliar.html', {
        rpcHandlers: {
          consultar_pedido_avaliacao: () => ({ data: { encontrado: true, numero_pedido: 7, itens: [] }, error: null }),
          registrar_avaliacao: envio
        }
      });
      await harness.carregarScript('js/avaliar.js');
      harness.dispararDOMContentLoaded();
      await esperar();

      $('eval-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      expect($('erro-nota_produto').classList.contains('hidden')).toBe(false);
      expect($('erro-nota_atendimento').classList.contains('hidden')).toBe(false);
      expect(document.activeElement.closest('.stars').dataset.target).toBe('nota_produto');

      const quatro = document.querySelector('.stars[data-target="nota_produto"] .star-btn[data-val="4"]');
      quatro.click();
      expect(quatro.getAttribute('role')).toBe('radio');
      expect(quatro.getAttribute('aria-checked')).toBe('true');
      expect($('eval-anuncio').textContent).toBe('4 estrelas selecionadas');
      expect($('erro-nota_produto').classList.contains('hidden')).toBe(true);
      expect($('erro-nota_atendimento').classList.contains('hidden')).toBe(false);
      expect(envio).not.toHaveBeenCalled();

      const { violations } = await axe.run($('eval-form'), { rules: { 'color-contrast': { enabled: false } } });
      expect(violations.filter((v) => ['critical', 'serious'].includes(v.impact))).toEqual([]);
    });
  });
});

describe('CAF-000169 / CA17: o servidor continua decidindo o preço', () => {
  let db;

  beforeAll(async () => {
    db = await createE2EDatabase({ env: {} });
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  it('grava o valor do banco quando o navegador manda preço adulterado, como anon', async () => {
    await db.exec(`
      UPDATE public.business_hours SET
        seg_qui_abre = '00:00', seg_qui_fecha = '23:59', sex_abre = '00:00', sex_fecha = '23:59',
        sab_dom_ativo = true, sab_dom_abre = '00:00', sab_dom_fecha = '23:59'
      WHERE id = 1;
      INSERT INTO public.categorias (id, nome, ordem, ativo) VALUES (1690, 'CAF169', 1, true) ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.produtos (id, nome, categoria_id, preco, tipo_montagem, ativo, disponivel)
      VALUES ('prod-169', 'Café 169', 1690, 10.00, 'simples', true, true);
    `);

    const res = await db.withJwtClaims({ role: 'anon' }, (tx) => tx.query(
      `SELECT public.criar_pedido_online($1::jsonb) AS r`,
      [JSON.stringify({
        cliente_nome: 'Cliente 169',
        cliente_telefone: '51999990169',
        modo_retirada: 'imediato',
        itens: [{ produto_id: 'prod-169', quantidade: 2, preco_unitario: 0.01 }]
      })]
    ));

    expect(Number(res.rows[0].r.total)).toBe(20);
  });

  it('aceita o meio a meio no formato do cardápio (2 sabores) e recusa com 1 só (CAF-000168)', async () => {
    await db.exec(`
      INSERT INTO public.produtos (id, nome, categoria_id, preco, tipo_montagem, ativo, disponivel)
      VALUES ('meio-169', 'Meio 169', 1690, 0, 'meio_a_meio', true, true),
             ('s1-169', 'Sabor A', 1690, 10.00, 'simples', true, true),
             ('s2-169', 'Sabor B', 1690, 14.00, 'simples', true, true)
      ON CONFLICT (id) DO NOTHING;
    `);
    const pedir = (sabores) => db.withJwtClaims({ role: 'anon' }, (tx) => tx.query(
      `SELECT public.criar_pedido_online($1::jsonb) AS r`,
      [JSON.stringify({
        cliente_nome: 'Cliente Meio',
        cliente_telefone: '51999990170',
        modo_retirada: 'imediato',
        itens: [{ produto_id: 'meio-169', quantidade: 1, adicionais: [], sabores, observacoes: '' }]
      })]
    ));

    await expect(pedir([{ lado: '1', produto_id: 's1-169' }])).rejects.toThrow(/sabores/i);
    const res = await pedir([{ lado: '1', produto_id: 's1-169' }, { lado: '2', produto_id: 's2-169' }]);
    expect(Number(res.rows[0].r.total)).toBe(12);
  });
});
