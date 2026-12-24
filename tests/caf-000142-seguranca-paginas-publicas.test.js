import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import { renderSelosHtml, renderAvisoContaminacaoHtml } from '../js/utils/alergenicos.js';
import '../js/utils/url-segura.js';
import '../js/pix-brcode.js';

// Terça-feira, 2026-12-22 12:00 em São Paulo
const AGORA = new Date('2026-12-22T15:00:00Z');
const IMG = '<img src=x onerror="window.__xss=1">';
const FORM = '<form action="https://exemplo.invalid"><input name="senha"></form>';

const esperar = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);

function nadaInjetado() {
  expect(document.querySelectorAll('img[src="x"]').length).toBe(0);
  expect(document.querySelectorAll('[onerror]').length).toBe(0);
  expect(document.querySelectorAll('form[action*="exemplo.invalid"]').length).toBe(0);
  expect(document.querySelectorAll('input[name="senha"]').length).toBe(0);
  expect(window.__xss).toBeUndefined();
}

let harness = null;
let intervalos = [];
const setIntervalOriginal = globalThis.setInterval;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  delete window.__xss;
  intervalos = [];
  globalThis.setInterval = (...args) => {
    const id = setIntervalOriginal(...args);
    intervalos.push(id);
    return id;
  };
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
  delete window.cafeteriaPromosHoje;
  document.body.className = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function abrirPagina(html, dados, scripts, url = 'http://localhost:3000/' + html) {
  window.happyDOM.setURL(url);
  const mock = createSupabaseMock(dados);
  harness = createPageHarness(html, { supabase: mock });
  await harness.carregarScriptsDaPagina((src) => scripts.includes(src));
  await esperar(100);
  return mock;
}

const SCRIPTS_CARDAPIO = [
  'js/utils/url-segura.js',
  'js/db.js',
  'js/utils/faixas-horario.js',
  'js/utils/datas-sp.js',
  'js/utils/alergenicos.js',
  'js/utils/sugestoes.js',
  'js/pix-brcode.js',
  'js/cardapio-dynamic.js',
  'js/cardapio-cliente-pedido.js',
  'js/cardapio.js'
];

function dadosCardapio({ nome, descricao, categoria = {}, promo = {} }) {
  const produto = (id, nomeProduto, extra = {}) => ({
    id, nome: nomeProduto, preco: 10, categoria_id: 'cafes', ativo: true, disponivel: true,
    ordem: 1, tipo_montagem: 'simples', ...extra
  });
  return {
    categorias: [
      { id: 'cafes', nome: 'Cafés', icone: '☕', ativo: true, ordem: 1, ...categoria },
      { id: 'combos', nome: 'Combos', icone: '🎁', ativo: true, ordem: 2 }
    ],
    produtos: [
      produto('esp', nome, { descricao, alergenicos_revisado_em: AGORA.toISOString(), contaminacao_cruzada_aviso: FORM }),
      produto('meio', 'Meio a Meio', { tipo_montagem: 'meio_a_meio' }),
      produto('s1', `Sabor ${FORM}`),
      produto('combo', 'Combo da Casa', { categoria_id: 'combos', combo_items: [FORM, IMG], combo_savings: FORM })
    ],
    adicionais: [{ id: 'a1', nome: `Adicional ${FORM}`, preco: 2, ativo: true, ordem: 1 }],
    mesas: [],
    business_hours: [{
      id: 1, seg_qui_abre: '08:00', seg_qui_fecha: '22:00', sex_abre: '08:00', sex_fecha: '22:00', sab_dom_ativo: false
    }],
    configuracoes_sistema: [],
    promotions: [{
      id: 1, ativo: true, inicio: '2026-12-01', fim: '2026-12-31', titulo: 'Festa', descricao: 'de fim de ano', ...promo
    }]
  };
}

describe('CAF-000142: validador de links e imagens (CA04/CA05)', () => {
  const { segura, imagem, css } = window.cafeteriaUrl;

  it('aceita https e caminhos do próprio site', () => {
    for (const url of ['https://cafeteriadoteatro.com.br/cardapio.html', '/cardapio.html', 'cardapio.html', '#secao', '?mesa=1', 'assets/images/x.webp']) {
      expect(segura(url)).toBe(url);
    }
    expect(segura('  /cardapio.html  ')).toBe('/cardapio.html');
  });

  it('recusa outros esquemas e disfarces', () => {
    const recusadas = [
      'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)',
      'data:text/html,<script>alert(1)</script>', 'http://exemplo.invalid', 'mailto:a@b.co', 'vbscript:x',
      '//exemplo.invalid/x', '/\\exemplo.invalid', '\\\\exemplo.invalid', 'https:exemplo.invalid', 'https://', '', null, 42
    ];
    for (const url of recusadas) expect(segura(url), String(url)).toBe('');
  });

  it('imagem embutida só rasterizada; nunca como link', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    expect(imagem(png)).toBe(png);
    expect(segura(png)).toBe('');
    expect(imagem('data:image/svg+xml;base64,PHN2Zz4=')).toBe('');
    expect(imagem('data:text/html,x')).toBe('');
    expect(css('https://a.co/x") , url("y')).toBe('url("https://a.co/x%22) , url(%22y")');
    expect(css('javascript:alert(1)')).toBe('');
  });
});

describe('CAF-000142: catálogo do cardápio como texto (CA01/CA02/CA03)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AGORA);
  });

  it('nome, descrição, categoria, sabor, adicional, combo e aviso não viram HTML', async () => {
    const dados = dadosCardapio({
      nome: IMG,
      descricao: FORM,
      categoria: { nome: `Cafés ${IMG}`, descricao: FORM, icone: IMG },
      promo: { titulo: IMG, descricao: FORM, badge: FORM }
    });
    await abrirPagina('cardapio.html', dados, SCRIPTS_CARDAPIO);

    expect(document.querySelector('#cafes .produto-card__name').textContent).toBe(IMG);
    expect(document.querySelector('#cafes .cat-section__description').textContent).toContain(FORM);
    expect(document.querySelector('.combo-card__item-tag').textContent).toContain(FORM);
    expect($('promo-hero-root').querySelector('.promo-hero__title').textContent).toBe(IMG);
    nadaInjetado();

    const botao = [...document.querySelectorAll('.produto-card')]
      .find((c) => c.querySelector('.produto-card__name').textContent === IMG)
      .querySelector('.btn-pedir-item');
    botao.click();
    await esperar();
    expect($('modal-cust-titulo').textContent).toBe(IMG);
    expect($('modal-cust-body').textContent).toContain(`Adicional ${FORM}`);
    expect($('cust-modal-aviso').textContent).toContain(FORM);
    nadaInjetado();

    const meio = [...document.querySelectorAll('.produto-card')]
      .find((c) => c.querySelector('.produto-card__name').textContent === 'Meio a Meio')
      .querySelector('.btn-pedir-item');
    meio.click();
    await esperar();
    expect($('cust-sabor-1').textContent).toContain(`Sabor ${FORM}`);
    nadaInjetado();
  });

  it('acentos, &, aspas e emoji aparecem exatamente como cadastrados (RNF01)', async () => {
    const nome = 'Café & Pão "Especial"';
    await abrirPagina('cardapio.html', dadosCardapio({ nome, descricao: 'D\'água & sal' }), SCRIPTS_CARDAPIO);

    const card = document.querySelector('#cafes .produto-card');
    expect(card.querySelector('.produto-card__name').textContent).toBe(nome);
    expect(card.querySelector('.produto-card__desc').textContent).toBe('D\'água & sal');
    expect(card.getAttribute('aria-label')).toContain(nome);
    expect(document.querySelector('#cafes .cat-section__icon').textContent).toBe('☕');
    expect(card.querySelector('.btn-pedir-item')).not.toBeNull();
  });

  it('promoção com link e imagem recusados mantém o resto (CA04)', async () => {
    const dados = dadosCardapio({ nome: 'Café', promo: { link: 'javascript:alert(1)', image_url: 'data:text/html,x' } });
    await abrirPagina('cardapio.html', dados, SCRIPTS_CARDAPIO);

    expect($('promo-hero-root').querySelector('.promo-hero__title').textContent).toBe('Festa');
    expect($('promo-hero-root').querySelector('a')).toBeNull();
    expect($('promo-hero-root').querySelector('img')).toBeNull();
    expect($('promo-bar-root').querySelector('a')).toBeNull();
  });

  it('promoção com link do próprio site mostra o link (CA05)', async () => {
    const dados = dadosCardapio({ nome: 'Café', promo: { link: '/cardapio.html' } });
    await abrirPagina('cardapio.html', dados, SCRIPTS_CARDAPIO);

    expect($('promo-bar-root').querySelector('a').getAttribute('href')).toBe('/cardapio.html');
    expect($('promo-hero-root').querySelector('a').getAttribute('href')).toBe('/cardapio.html');
  });

  it('selos e aviso de alergênicos escapam por padrão', () => {
    const div = document.createElement('div');
    div.innerHTML = renderSelosHtml([{ id: 'x', nome: IMG, icone: FORM }]) + renderAvisoContaminacaoHtml(FORM);
    expect(div.querySelector('img, form')).toBeNull();
    expect(div.textContent).toContain(IMG);
  });
});

describe('CAF-000142: home como texto (CA01/CA03/CA04/CA05)', () => {
  const SCRIPTS_HOME = ['js/utils/url-segura.js', 'js/db.js', 'js/home-dynamic.js'];
  const dadosHome = (link, extra = {}) => ({
    hero_home: [{ id: 1, image_url: 'javascript:alert(1)', blur_data_url: 'x); background:url(//exemplo.invalid' }],
    business_hours: [],
    promotions: [{ id: 1, ativo: true, titulo: IMG, descricao: FORM, badge: FORM, link }],
    site_settings: [
      { key: 'sobre_texto', value: `Primeiro & "segundo"\n${FORM}\n${IMG}` },
      { key: 'sobre_imagem_url', value: 'data:text/html,x' }
    ],
    ...extra
  });

  it('texto sobre e promoção não criam form nem img, e URLs recusadas são ignoradas', async () => {
    document.documentElement.style.removeProperty('--dynamic-sobre-bg');
    await abrirPagina('index.html', dadosHome('data:text/html,<b>x</b>'), SCRIPTS_HOME);

    const paragrafos = [...$('dyn-sobre-texto').querySelectorAll('p')].map((p) => p.textContent);
    expect(paragrafos).toEqual(['Primeiro & "segundo"', FORM, IMG]);
    expect($('promo-bar-root').querySelector('.promo-bar__text').textContent).toBe(`${IMG}: ${FORM}`);
    expect($('promo-bar-root').querySelector('a')).toBeNull();
    expect($('dyn-sobre-img')?.getAttribute('src') || '').not.toContain('data:text');
    expect(document.documentElement.style.getPropertyValue('--dynamic-sobre-bg')).toBe('');
    nadaInjetado();
  });

  it('link https aparece', async () => {
    const url = 'https://cafeteriadoteatro.com.br/cardapio.html';
    await abrirPagina('index.html', dadosHome(url), SCRIPTS_HOME);
    expect($('promo-bar-root').querySelector('a').getAttribute('href')).toBe(url);
  });

  it('o cache lido no <head> também passa pelo validador', async () => {
    const estilo = document.documentElement.style;
    estilo.removeProperty('--dynamic-hero-bg');
    estilo.removeProperty('--hero-blur-bg');
    localStorage.setItem('cafeteria_hero_cache', JSON.stringify({
      image_url: 'http://exemplo.invalid/x.png', blur_data_url: 'data:image/jpeg;base64,/9j/4AAQ'
    }));
    harness = createPageHarness('index.html', { supabase: createSupabaseMock({}) });
    await harness.carregarScript('js/home-init.js');

    expect(estilo.getPropertyValue('--dynamic-hero-bg')).toBe('');
    expect(estilo.getPropertyValue('--hero-blur-bg')).toBe('url("data:image/jpeg;base64,/9j/4AAQ")');
  });
});

describe('CAF-000142: retorno do canal do titular como texto (CA03)', () => {
  it('mensagem e protocolo vindos do banco não viram HTML', async () => {
    window.happyDOM.setURL('http://localhost:3000/privacidade.html');
    harness = createPageHarness('privacidade.html', {
      supabase: createSupabaseMock({}, {
        rpcHandlers: {
          solicitar_direito_titular: () => ({ data: { sucesso: true, mensagem: FORM, protocolo: IMG }, error: null })
        }
      })
    });
    await harness.carregarScriptsDaPagina((src) => ['js/db.js', 'js/privacidade.js'].includes(src));
    $('titular-nome').value = 'Carlos';
    $('titular-telefone').value = '51999999999';
    $('form-canal-titular').dispatchEvent(new Event('submit', { cancelable: true }));
    await esperar();

    expect($('titular-feedback').textContent).toContain(FORM);
    expect($('titular-feedback').textContent).toContain(IMG);
    expect($('titular-feedback').querySelector('form, img')).toBeNull();
  });
});

describe('CAF-000142: tipo da chave Pix (CA07/CA08/CA11)', () => {
  const pix = window.cafeteriaPix;

  // Celular (DDD 51) cujos dois últimos dígitos coincidem com os verificadores de um CPF
  function celularComCaraDeCpf() {
    const base = '519876543';
    const dv = (digitos) => {
      const soma = [...digitos].reduce((s, d, i) => s + Number(d) * (digitos.length + 1 - i), 0);
      const resto = (soma * 10) % 11;
      return String(resto === 10 ? 0 : resto);
    };
    const primeiro = base + dv(base);
    return primeiro + dv(primeiro);
  }

  const gerar = (chave, tipo, extra = {}) =>
    pix.gerarPayloadPix({ chave, tipo, recebedor: 'Cafeteria do Teatro', valor: 1, txid: 'TESTE01', ...extra });

  it('telefone continua telefone mesmo formando um CPF válido (CA07)', () => {
    const celular = celularComCaraDeCpf();
    expect(pix.normalizarChavePix(celular)).toBe(celular); // regra antiga: vira CPF
    const res = gerar(celular, 'telefone');
    expect(res.ok).toBe(true);
    expect(res.payload).toContain(`0114+55${celular}`);
    expect(pix.decodificarPayloadPix(res.payload).chave).toBe(`+55${celular}`);
    expect(gerar('51999999999', 'telefone').chave).toBe('+5551999999999');
  });

  it('cada tipo aceita os formatos usuais', () => {
    const casos = [
      ['cpf', '529.982.247-25', '52998224725'],
      ['cnpj', '11.222.333/0001-81', '11222333000181'],
      ['telefone', '(51) 99999-9999', '+5551999999999'],
      ['telefone', '+55 51 99999-9999', '+5551999999999'],
      ['telefone', '5551999999999', '+5551999999999'],
      ['telefone', '55999999999', '+5555999999999'],
      ['email', 'Pix@Cafeteria.com', 'pix@cafeteria.com'],
      ['aleatoria', '123E4567-E89B-12D3-A456-426614174000', '123e4567-e89b-12d3-a456-426614174000']
    ];
    for (const [tipo, entrada, esperada] of casos) {
      expect(pix.validarChavePix(entrada, tipo), `${tipo} ${entrada}`).toEqual({ ok: true, chave: esperada });
    }
  });

  it('tipo incoerente com a chave gera erro, não QR (CA08)', () => {
    const casos = [
      ['cpf', '529.982.247-24'],
      ['cpf', '11111111111'],
      ['cnpj', '52998224725'],
      ['cnpj', '11222333000182'],
      ['telefone', '5133334444'],
      ['telefone', '+1 51 99999-9999'],
      ['telefone', 'pix@cafeteria.com'],
      ['email', '51999999999'],
      ['aleatoria', '1234'],
      ['desconhecido', '52998224725']
    ];
    for (const [tipo, chave] of casos) {
      const res = gerar(chave, tipo);
      expect(res.ok, `${tipo} ${chave}`).toBe(false);
      expect(res.payload).toBeUndefined();
      expect(pix.normalizarChavePix(chave, tipo)).toBe('');
    }
  });

  it('cidade vazia vira LAJEADO e o decodificador confere o CRC (CA11)', () => {
    const res = gerar('52998224725', 'cpf', { cidade: '' });
    expect(pix.decodificarPayloadPix(res.payload)).toEqual({
      chave: '52998224725', recebedor: 'CAFETERIA DO TEATRO', cidade: 'LAJEADO', valor: 1, txid: 'TESTE01'
    });
    expect(pix.decodificarPayloadPix(res.payload.slice(0, -1) + (res.payload.endsWith('0') ? '1' : '0'))).toBeNull();
    expect(pix.decodificarPayloadPix('')).toBeNull();
  });

  it('o tipo salvo chega ao QR; sem tipo vale a regra antiga (CA10)', async () => {
    const celular = celularComCaraDeCpf();
    const anterior = window.cafeteriaSupabase;
    try {
      window.cafeteriaSupabase = createSupabaseMock({
        configuracoes_sistema: [
          { chave: 'pix_chave', valor: celular },
          { chave: 'pix_tipo_chave', valor: 'telefone' }
        ]
      });
      let cfg = await pix.obterConfigPix(true);
      expect(cfg.tipoChave).toBe('telefone');
      const cobranca = await pix.criarCobrancaDinamica({ valor: 0 });
      expect(cobranca.payload).toContain(`+55${celular}`);

      window.cafeteriaSupabase = createSupabaseMock({ configuracoes_sistema: [{ chave: 'pix_chave', valor: celular }] });
      cfg = await pix.obterConfigPix(true);
      expect(cfg.tipoChave).toBe('');
      const antigo = gerar(cfg.chave, cfg.tipoChave);
      expect(antigo.ok).toBe(true);
      expect(antigo.chave).toBe(celular);
    } finally {
      window.cafeteriaSupabase = anterior;
    }
  });

  it('todo gerador de QR do PDV e da impressão repassa o tipo da configuração', () => {
    for (const arquivo of ['js/pedido-print.js', 'js/pdv/carrinho.js', 'js/pdv/fechamento.js', 'js/pix-brcode.js']) {
      const codigo = fs.readFileSync(arquivo, 'utf-8');
      const chamadas = codigo.match(/gerarPayloadPix\(\{\s*chave: cfg\.chave,[^}]*/g) || [];
      expect(chamadas.length, arquivo).toBeGreaterThan(0);
      for (const chamada of chamadas) expect(chamada, arquivo).toContain('tipo: cfg.tipoChave');
    }
  });
});

describe('CAF-000142: configuração Pix no admin (CA06/CA08/CA09/CA10/CA11)', () => {
  let toast;
  let mock;

  afterEach(() => {
    delete window.cafeteriaAdmin;
  });

  async function abrirAdmin(configuracoes = []) {
    toast = vi.fn();
    window.cafeteriaAdmin = { toast, appData: {} };
    mock = createSupabaseMock({ configuracoes_sistema: configuracoes, formas_pagamento_taxas: [] });
    harness = createPageHarness('admin.html', { supabase: mock });
    await harness.carregarScript('js/admin/settings.js');
    harness.dispararDOMContentLoaded();
    await esperar(80);
  }

  const salva = (chave) => mock._tables.configuracoes_sistema.find((c) => c.chave === chave)?.valor;

  async function preencherESalvar(tipo, chave, cidade = '') {
    $('config-pix-tipo').value = tipo;
    $('config-pix-chave').value = chave;
    $('config-pix-cidade').value = cidade;
    $('btn-salvar-config-pix').click();
    await esperar();
  }

  it('recusa salvar sem tipo ou com chave incoerente', async () => {
    await abrirAdmin();
    for (const [tipo, chave] of [['', '51999999999'], ['cpf', '52998224724'], ['cnpj', '52998224725']]) {
      toast.mockClear();
      await preencherESalvar(tipo, chave);
      expect(toast).toHaveBeenCalledWith('Chave Pix não salva', expect.any(String), 'error');
      expect(salva('pix_chave')).toBeUndefined();
    }
  });

  it('salva o tipo junto da chave e usa LAJEADO quando a cidade está vazia', async () => {
    await abrirAdmin();
    await preencherESalvar('telefone', '(51) 99999-9999', '   ');
    expect(salva('pix_tipo_chave')).toBe('telefone');
    expect(salva('pix_chave')).toBe('(51) 99999-9999');
    expect(salva('pix_cidade')).toBe('LAJEADO');
  });

  it('chave antiga sem tipo pede confirmação sem escolher nada sozinho', async () => {
    await abrirAdmin([{ chave: 'pix_chave', valor: '51999999999' }]);
    expect($('config-pix-tipo').value).toBe('');
    expect($('config-pix-aviso-tipo').hidden).toBe(false);
    expect($('config-pix-aviso-tipo').textContent).toContain('+5551999999999');

    await preencherESalvar('telefone', '51999999999');
    expect($('config-pix-aviso-tipo').hidden).toBe(true);
  });

  it('com tipo salvo não há aviso', async () => {
    await abrirAdmin([{ chave: 'pix_chave', valor: '51999999999' }, { chave: 'pix_tipo_chave', valor: 'telefone' }]);
    expect($('config-pix-tipo').value).toBe('telefone');
    expect($('config-pix-aviso-tipo').hidden).toBe(true);
  });

  it('pré-visualiza tipo, chave, nome e cidade lidos do BR Code, sem salvar', async () => {
    await abrirAdmin();
    $('config-pix-tipo').value = 'telefone';
    $('config-pix-chave').value = '51999999999';
    $('config-pix-cidade').value = '';
    $('btn-testar-qr-pix').click();

    const campo = (nome) => document.querySelector(`[data-pix-campo="${nome}"]`).textContent;
    expect(campo('tipo')).toBe('Telefone');
    expect(campo('chave')).toBe('+5551999999999');
    expect(campo('recebedor')).toBe('CAFETERIA DO TEATRO');
    expect(campo('cidade')).toBe('LAJEADO');
    expect(salva('pix_chave')).toBeUndefined();

    $('config-pix-chave').dispatchEvent(new Event('input'));
    expect($('config-pix-teste-preview').style.display).toBe('none');

    $('config-pix-tipo').value = 'cnpj';
    $('btn-testar-qr-pix').click();
    expect($('config-pix-teste-preview').style.display).toBe('none');
    expect(toast).toHaveBeenLastCalledWith('Erro no Pix', expect.stringContaining('CNPJ'), 'error');
  });
});

describe('CAF-000142: CSP das páginas (CA12/CA13)', () => {
  const PAGINAS = [
    'index.html', 'cardapio.html', 'admin.html', 'pedidos.html', 'cozinha.html',
    'retirada.html', 'totem.html', 'avaliar.html', '404.html', 'minha-escala.html',
    'display.html'
  ];
  const ORIGEM = 'https://cafeteriadoteatro.com.br';

  const ler = (arquivo) => fs.readFileSync(path.resolve(process.cwd(), arquivo), 'utf-8');
  const diretiva = (html, nome) => {
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
    const parte = csp.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${nome} `));
    return parte ? parte.split(/\s+/).slice(1) : [];
  };
  const scriptsDe = (html) => [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);

  // Regra de correspondência de fonte da CSP: caminho sem "/" no fim tem de ser idêntico
  function permite(fontes, src) {
    const url = new URL(src, `${ORIGEM}/`);
    return fontes.some((fonte) => {
      if (fonte === "'self'") return url.origin === ORIGEM;
      if (!fonte.startsWith('https://')) return false;
      const [host, ...resto] = fonte.slice('https://'.length).split('/');
      if (url.protocol !== 'https:' || url.hostname !== host) return false;
      const caminho = resto.length ? `/${resto.join('/')}` : '';
      if (!caminho || caminho === '/') return true;
      return caminho.endsWith('/') ? url.pathname.startsWith(caminho) : url.pathname === caminho;
    });
  }

  function listarJs(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const caminho = `${dir}/${e.name}`;
      if (e.isDirectory()) return e.name === 'libs' ? [] : listarJs(caminho);
      return e.name.endsWith('.js') ? [caminho] : [];
    });
  }

  it.each(PAGINAS)('%s permite todos os scripts que o HTML carrega', (pagina) => {
    const html = ler(pagina);
    const fontes = diretiva(html, 'script-src');
    for (const src of scriptsDe(html)) expect(permite(fontes, src), `${pagina}: ${src}`).toBe(true);
  });

  it.each(PAGINAS)('%s só libera arquivos exatos e versionados do jsDelivr, todos em uso (CA12)', (pagina) => {
    const html = ler(pagina);
    const fontes = diretiva(html, 'script-src');
    expect(permite(fontes, 'https://cdn.jsdelivr.net/npm/outro-pacote@1.0.0/x.js')).toBe(false);
    expect(permite(fontes, 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@1.0.0')).toBe(false);
    expect(diretiva(html, 'form-action')).toEqual(["'self'"]);
    expect(html).not.toMatch(/<form\b[^>]*\baction=/);

    const scripts = scriptsDe(html);
    const dinamicas = scripts
      .filter((s) => !s.startsWith('http') && fs.existsSync(s))
      .flatMap((s) => ler(s).match(/https:\/\/cdn\.jsdelivr\.net\/[^'"`\s)]+/g) || []);
    for (const fonte of fontes.filter((f) => f.includes('jsdelivr'))) {
      expect(fonte).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(@[\w-]+\/)?[\w.-]+@\d+\.\d+\.\d+(\/|$)/);
      expect(fonte.endsWith('/'), fonte).toBe(false);
      expect([...scripts, ...dinamicas], `${pagina}: ${fonte} sem uso`).toContain(fonte);
    }
  });

  it('o que os scripts carregam em tempo de execução é permitido em quem os usa (CA13)', () => {
    const arquivos = listarJs('js');
    let conferidas = 0;
    for (const arquivo of arquivos) {
      const codigo = ler(arquivo);
      // Nenhum script é criado por JavaScript: a lista abaixo é completa
      expect(codigo, arquivo).not.toMatch(/createElement\(\s*['"`]script['"`]\s*\)|importScripts|import\(\s*['"`]https?:/);
      const urls = codigo.match(/https:\/\/cdn\.jsdelivr\.net\/[^'"`\s)]+/g) || [];
      if (!urls.length) continue;
      const paginas = PAGINAS.filter((p) => scriptsDe(ler(p)).includes(arquivo));
      expect(paginas.length, `${arquivo} não é carregado por nenhuma página`).toBeGreaterThan(0);
      for (const pagina of paginas) {
        for (const url of urls) {
          expect(permite(diretiva(ler(pagina), 'script-src'), url), `${pagina}: ${url}`).toBe(true);
          conferidas++;
        }
      }
    }
    expect(conferidas).toBeGreaterThan(0); // worker do pdf.js
    expect(ler('js/cardapio-pdf-viewer.js')).toContain('isEvalSupported: false');
  });
});
