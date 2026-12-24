import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Window } from 'happy-dom';
import {
  generatePrecache,
  pruneUnreferencedSources,
  OPERATION_PAGES,
  MAX_PRECACHE_BYTES,
  MAX_PUBLIC_PRECACHE_BYTES
} from '../scripts/sw-precache-generator.js';
import {
  ARQUIVO_DADOS,
  aplicarJsonLd,
  carregarDados,
  formatarHora,
  montarCategorias
} from '../scripts/seo-jsonld.mjs';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';

/**
 * CAF-000140: precache por perfil, manifests separados, LCP, PDF sob demanda e SEO do cardápio.
 * Nada aqui usa rede.
 */

const RAIZ = process.cwd();
const ler = (arquivo) => fs.readFileSync(path.join(RAIZ, arquivo), 'utf8');
const esperar = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const temporarios = [];

afterEach(() => {
  while (temporarios.length) fs.rmSync(temporarios.pop(), { recursive: true, force: true });
  vi.restoreAllMocks();
});

function pastaTemporaria(arquivos) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caf140-'));
  temporarios.push(dir);
  for (const [rel, conteudo] of Object.entries(arquivos)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), conteudo);
  }
  return dir;
}

function distDeTeste(extra = {}) {
  return pastaTemporaria({
    'index.html': '<link rel="manifest" href="manifest.json"><script src="js/comum.js"></script>' +
      '<script type="module" src="/assets/main-a1.js"></script><a href="pedidos.html">PDV</a>',
    'pedidos.html': '<link rel="manifest" href="manifest-operacao-pdv.json"><script src="js/comum.js"></script>' +
      '<script crossorigin="anonymous" src="https://cdn.jsdelivr.net/npm/lib@1.0.0"></script>' +
      '<script async src="https://www.googletagmanager.com/gtag/js?id=X"></script>' +
      '<script type="module" src="/assets/pedidos-b2.js"></script><audio src="/assets/ding-c3.wav"></audio>',
    'manifest.json': '{}',
    'manifest-operacao-pdv.json': '{}',
    'js/comum.js': 'window.a = 1;',
    'js/pdv/carrinho.js': 'export const bruto = 1;',
    'js/admin/main.js': 'export const bruto = 2;',
    'css/admin.css': 'body{}',
    'assets/main-a1.js': 'import"./comum-d4.js";',
    'assets/comum-d4.js': 'export const d = 1;',
    'assets/pedidos-b2.js': 'import{d}from"./comum-d4.js";import("./extra-e5.js");',
    'assets/extra-e5.js': 'export const e = 1;',
    'assets/ding-c3.wav': 'RIFF',
    'sw.js': "const CACHE_VERSION = 'v0';\nconst STATIC_ASSETS = [];\nconst OPERATION_ASSETS = [];\nconst OPERATION_EXTERNAL_ASSETS = [];\n",
    ...extra
  });
}

describe('CAF-000140: precache por perfil (RF01/RF02/RF03)', () => {
  it('CA01/CA03: o público só leva o que as páginas públicas usam; o resto é pacote de operação', async () => {
    const dir = distDeTeste();
    const removidos = pruneUnreferencedSources(dir);
    expect(removidos.sort()).toEqual(['css/admin.css', 'js/admin/main.js', 'js/pdv/carrinho.js']);
    expect(fs.existsSync(path.join(dir, 'js/pdv'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'css'))).toBe(false);

    const res = await generatePrecache(dir);
    expect(res.publicAssets).toEqual([
      '/', '/assets/comum-d4.js', '/assets/main-a1.js', '/index.html', '/js/comum.js', '/manifest.json'
    ]);
    expect(res.operationAssets).toEqual([
      '/assets/ding-c3.wav', '/assets/extra-e5.js', '/assets/pedidos-b2.js',
      '/manifest-operacao-pdv.json', '/pedidos.html'
    ]);
    expect(res.externalOperationAssets).toEqual(['https://cdn.jsdelivr.net/npm/lib@1.0.0']);

    const sw = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');
    expect(sw).toContain(`const CACHE_VERSION = '${res.version}'`);
    expect(sw).toMatch(/const OPERATION_ASSETS = \[[^\]]*"\/pedidos\.html"/);
    expect(sw.match(/const STATIC_ASSETS = \[[^\]]*\]/)[0]).not.toContain('pedidos');
  });

  it('CA04: estourar o limite público ou o total é erro, com os maiores arquivos', async () => {
    expect(MAX_PUBLIC_PRECACHE_BYTES).toBe(1.5 * 1024 * 1024);
    expect(MAX_PRECACHE_BYTES).toBe(5 * 1024 * 1024);

    const publicoGrande = distDeTeste({ 'js/comum.js': 'x'.repeat(MAX_PUBLIC_PRECACHE_BYTES) });
    await expect(generatePrecache(publicoGrande)).rejects.toThrow(/público .*excede[\s\S]*js\/comum\.js/);

    const totalGrande = distDeTeste({ 'assets/extra-e5.js': 'x'.repeat(6 * 1024 * 1024) });
    await expect(generatePrecache(totalGrande)).rejects.toThrow(/total .*excede[\s\S]*assets\/extra-e5\.js/);
  });

  it('CA01/CA03: no dist/ real nenhum fonte de operação é publicado nem pré-carregado em dobro', async () => {
    const dist = path.join(RAIZ, 'dist');
    const res = await generatePrecache(dist);

    expect(res.publicSizeBytes).toBeLessThanOrEqual(MAX_PUBLIC_PRECACHE_BYTES);
    expect(res.publicAssets.filter((u) => /admin|pedidos|cozinha|totem|retirada|\/pdv\//.test(u))).toEqual([]);
    for (const pagina of OPERATION_PAGES) expect(res.operationAssets).toContain(`/${pagina}`);
    for (const fonte of ['js/admin', 'js/pdv', 'js/pedidos.js', 'js/cozinha.js', 'css/admin.css']) {
      expect(fs.existsSync(path.join(dist, fonte)), fonte).toBe(false);
    }
  });
});

describe('CAF-000140: service worker e pacote de operação (CA01/CA02)', () => {
  const ORIGEM = 'https://cafeteriadoteatro.com.br';

  function subirSw({ caches: iniciais = {}, janelas = [] } = {}) {
    const armazenados = new Map(Object.entries(iniciais).map(([nome, urls]) => [nome, new Set(urls)]));
    const caches = {
      keys: async () => [...armazenados.keys()],
      delete: async (nome) => armazenados.delete(nome),
      open: async (nome) => {
        if (!armazenados.has(nome)) armazenados.set(nome, new Set());
        const itens = armazenados.get(nome);
        return {
          addAll: async (urls) => urls.forEach((u) => itens.add(u)),
          add: async (u) => { itens.add(u); },
          match: async (u) => (itens.has(u) ? {} : undefined),
          keys: async () => [...itens].map((u) => ({ url: new URL(u, ORIGEM).href }))
        };
      }
    };
    const listeners = {};
    const self = {
      addEventListener: (nome, fn) => { listeners[nome] = fn; },
      clients: { claim: async () => {}, matchAll: async () => janelas.map((url) => ({ url })) },
      skipWaiting: () => {}
    };
    new Function('self', 'caches', ler('sw.js'))(self, caches);
    const disparar = async (nome, extra = {}) => {
      let espera;
      listeners[nome]({ ...extra, waitUntil: (p) => { espera = p; } });
      await espera;
    };
    const nomes = (prefixo) => [...armazenados.keys()].filter((n) => n.startsWith(prefixo));
    return { armazenados, disparar, nomes };
  }

  it('CA01: o visitante não baixa nada de operação na instalação', async () => {
    const sw = subirSw({ janelas: [`${ORIGEM}/index.html`] });
    await sw.disparar('install');
    expect(sw.nomes('cafeteria-operacao-')).toEqual([]);
    const tudo = [...sw.armazenados.values()].flatMap((s) => [...s]);
    expect(tudo).toContain('/index.html');
    expect(tudo.filter((u) => /admin|pedidos|cozinha|totem|retirada/.test(u))).toEqual([]);
  });

  it('CA02: abrir uma tela de operação baixa o pacote, e ele sobrevive à ativação', async () => {
    const sw = subirSw();
    await sw.disparar('install');
    await sw.disparar('message', { data: { type: 'CACHE_OPERATION' } });
    const [nome] = sw.nomes('cafeteria-operacao-');
    expect([...sw.armazenados.get(nome)]).toContain('/pedidos.html');

    await sw.disparar('activate');
    expect(sw.nomes('cafeteria-operacao-')).toEqual([nome]);
  });

  it.each([
    ['já tinha o pacote da versão anterior', { caches: { 'cafeteria-operacao-v-antiga': ['/pedidos.html'] } }],
    ['visitou o PDV com o SW antigo', { caches: { 'cafeteria-runtime-v-antiga': ['/pedidos.html'] } }],
    ['está com o KDS aberto', { janelas: [`${ORIGEM}/cozinha.html`] }]
  ])('CA02: a versão nova já instala com o pacote no aparelho que %s', async (_, estado) => {
    const sw = subirSw(estado);
    await sw.disparar('install');
    const atual = sw.nomes('cafeteria-operacao-').find((n) => !n.endsWith('antiga'));
    expect([...sw.armazenados.get(atual)]).toContain('/pedidos.html');
  });

  it('CA02: o sw-register pede o pacote só nas telas de operação', async () => {
    const postMessage = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ active: { postMessage } }) }
    });
    const load = vi.spyOn(window, 'addEventListener').mockImplementation(() => {});
    await import(`${pathToFileURL(path.join(RAIZ, 'js/sw-register.js')).href}?caf140=${Date.now()}`);
    load.mockRestore();
    try {
      expect(await window.__swRegister.pedirPacoteDeOperacao('/index.html')).toBe(false);
      expect(await window.__swRegister.pedirPacoteDeOperacao('/cardapio.html')).toBe(false);
      expect(postMessage).not.toHaveBeenCalled();
      expect(await window.__swRegister.pedirPacoteDeOperacao('/pedidos.html')).toBe(true);
      expect(postMessage).toHaveBeenCalledWith({ type: 'CACHE_OPERATION' });
    } finally {
      delete navigator.serviceWorker;
    }
  });
});

describe('CAF-000140: manifests (RF04 / CA05 / CA06)', () => {
  const manifestDe = (pagina) => ler(pagina).match(/<link rel="manifest" href="([^"]+)" vite-ignore/)?.[1];

  it('CA05: o manifest público não tem atalhos internos', () => {
    for (const pagina of ['index.html', 'cardapio.html', '404.html']) expect(manifestDe(pagina)).toBe('manifest.json');
    const publico = JSON.parse(ler('manifest.json'));
    expect(publico.shortcuts).toBeUndefined();
    expect(JSON.stringify(publico)).not.toMatch(/pedidos|cozinha|admin|totem|retirada/);
    expect(publico.start_url).toBe('/index.html');
  });

  it('CA06: cada tela de operação instala a si mesma, em qualquer orientação', () => {
    const ids = new Set();
    for (const pagina of OPERATION_PAGES) {
      const arquivo = manifestDe(pagina);
      expect(arquivo, pagina).toMatch(/^manifest-operacao-[a-z]+\.json$/);
      const manifest = JSON.parse(ler(arquivo));
      expect(manifest.orientation).toBe('any');
      expect(manifest.start_url).toBe(`/${pagina}`);
      expect(manifest.id).toBe(`/${pagina}`);
      ids.add(manifest.id);
      expect(fs.existsSync(path.join(RAIZ, 'dist', arquivo)), arquivo).toBe(true);
      expect(fs.readFileSync(path.join(RAIZ, 'dist', pagina), 'utf8')).toContain(`href="${arquivo}"`);
    }
    expect(ids.size).toBe(OPERATION_PAGES.length);
  });
});

describe('CAF-000140: PDF sob demanda (RF05 / CA07)', () => {
  let harness = null;

  afterEach(() => {
    harness?.cleanup();
    harness = null;
    delete window.cafeteriaModoPedido;
    delete window.cafeteriaPdfActive;
    delete window.pdfjsLib;
  });

  async function abrirCardapio({ podePedir = true, cdnFora = false, ativo = true } = {}) {
    harness = createPageHarness('cardapio.html', {
      supabase: createSupabaseMock({
        site_settings: [{ key: 'menu_pdf_meta', value: JSON.stringify({ active: ativo, pdfUrl: 'https://exemplo.invalid/cardapio.pdf' }) }]
      })
    });
    // O harness já traz um pdfjsLib falso: aqui a biblioteca tem de "chegar pela rede"
    delete window.pdfjsLib;
    delete window.St;
    delete window.PageFlip;
    window.cafeteriaModoPedido = Promise.resolve(podePedir);

    const pedidas = [];
    const getDocument = vi.fn(() => ({ promise: Promise.reject(new Error('sem PDF no teste')) }));
    const anexar = document.head.appendChild.bind(document.head);
    vi.spyOn(document.head, 'appendChild').mockImplementation((no) => {
      if (no.tagName !== 'SCRIPT') return anexar(no);
      pedidas.push({ src: no.getAttribute('src'), integrity: no.getAttribute('integrity'), crossorigin: no.getAttribute('crossorigin') });
      setTimeout(() => {
        if (cdnFora) return no.onerror?.();
        if (no.dataset.lib === 'pdfjs') window.pdfjsLib = { GlobalWorkerOptions: {}, getDocument };
        else window.St = {};
        no.onload?.();
      }, 0);
      return no;
    });

    await harness.carregarScriptsDaPagina((src) => ['js/utils/url-segura.js', 'js/db.js', 'js/cardapio-pdf-viewer.js'].includes(src));
    await esperar(80);
    return { pedidas, getDocument };
  }

  it('a página não declara pdf.js nem page-flip como script carregado', () => {
    const janela = new Window();
    janela.document.write(ler('cardapio.html'));
    const carregados = [...janela.document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src'));
    expect(carregados.filter((s) => /pdf\.min\.js|page-flip/.test(s))).toEqual([]);
  });

  it('todo script de CDN das páginas, inclusive os do <template>, tem versão exata e SRI', () => {
    for (const pagina of ['index.html', 'cardapio.html', 'avaliar.html', '404.html', ...OPERATION_PAGES]) {
      const tags = ler(pagina).match(/<script\b[^>]*src="https:\/\/cdn\.jsdelivr\.net[^>]*>/g) || [];
      for (const tag of tags) {
        expect(tag, pagina).toMatch(/@\d+\.\d+\.\d+/);
        expect(tag, pagina).toMatch(/integrity="sha384-[A-Za-z0-9+/=]+"/);
        expect(tag, pagina).toContain('crossorigin="anonymous"');
      }
    }
  });

  it('não pede as bibliotecas até o PDF ser aberto; depois pede com SRI', async () => {
    const { pedidas, getDocument } = await abrirCardapio();
    expect(pedidas).toEqual([]);

    document.getElementById('btn-ver-cardapio-pdf').click();
    await esperar(80);
    expect(pedidas.map((p) => p.src)).toEqual([
      'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
      'https://cdn.jsdelivr.net/npm/page-flip@2.0.7/dist/js/page-flip.browser.js'
    ]);
    for (const p of pedidas) {
      expect(p.integrity).toMatch(/^sha384-/);
      expect(p.crossorigin).toBe('anonymous');
    }
    expect(getDocument).toHaveBeenCalledTimes(1);
  });

  it('sem PDF ativo, nunca pede as bibliotecas', async () => {
    const { pedidas } = await abrirCardapio({ ativo: false });
    expect(pedidas).toEqual([]);
  });

  it('com o CDN fora, mostra o modo alternativo com link direto, e tentar de novo pede outra vez', async () => {
    const { pedidas } = await abrirCardapio({ podePedir: false, cdnFora: true });
    expect(document.getElementById('pdf-viewer-error').style.display).toBe('');
    expect(document.getElementById('pdf-btn-open-err').getAttribute('href')).toBe('https://exemplo.invalid/cardapio.pdf');
    expect(pedidas).toHaveLength(2);

    document.getElementById('pdf-btn-retry').click();
    await esperar(80);
    expect(pedidas).toHaveLength(4);
  });
});

describe('CAF-000140: LCP e fontes (RF06 / RF07)', () => {
  it('CA09: o 1º slide é <img> com fetchpriority="high" e preload, e os demais carregam sob demanda', () => {
    const src = ler('index.html');
    expect(src).toContain('<link rel="preload" as="image" href="assets/images/arte-thriller.webp" fetchpriority="high" />');
    expect(src).toMatch(/<img src="assets\/images\/arte-thriller\.webp"[^>]*width="\d+" height="\d+"[^>]*fetchpriority="high"/);
    expect(src.match(/data-bg="assets\/images\/arte-/g)).toHaveLength(7);
    expect(src.match(/background-image:url\('assets\/images\/arte-/g)).toBeNull();

    const dist = ler('dist/index.html');
    const preload = dist.match(/<link rel="preload" as="image" href="([^"]+)"/)[1];
    expect(dist).toMatch(new RegExp(`<img[^>]*src="${preload.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*fetchpriority="high"`));
  });

  it('CA08: as páginas públicas pedem só os três estilos do design, com swap e preconnect', () => {
    for (const pagina of ['index.html', 'cardapio.html', '404.html']) {
      const html = ler(pagina);
      const urls = new Set(html.match(/https:\/\/fonts\.googleapis\.com\/css2\?[^"]+/g));
      expect([...urls]).toEqual([
        'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,600;1,400&family=Jost:wght@400..700&display=swap'
      ]);
      expect(html).toContain('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />');
    }
    for (const pagina of ['index.html', 'cardapio.html']) {
      expect(ler(pagina)).toContain('id="google-fonts-css" media="print"');
    }
  });

  it('CA09: home-init e cardapio-init ativam as fontes sem bloquear a pintura inicial', async () => {
    for (const [id, script] of [['google-fonts-css', 'js/home-init.js'], ['google-fonts-css', 'js/cardapio-init.js']]) {
      document.head.innerHTML = `<link rel="stylesheet" id="${id}" media="print" href="https://fonts.googleapis.com/css2?family=Jost" />`;
      await import(`${pathToFileURL(path.join(RAIZ, script)).href}?caf140font=${Date.now()}_${Math.random()}`);
      expect(document.getElementById(id).media).toBe('all');
    }
  });

  it('CA09: sw-register não recarrega a página na primeira visita quando clients.claim() dispara controllerchange', async () => {
    const handlers = {};
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, pathname: '/index.html', reload } });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        ready: Promise.resolve({ active: null }),
        register: vi.fn().mockResolvedValue({ waiting: null, addEventListener: vi.fn() }),
        addEventListener: (nome, fn) => { handlers[nome] = fn; }
      }
    });
    const loadHandlers = [];
    const addEvt = vi.spyOn(window, 'addEventListener').mockImplementation((nome, fn) => {
      if (nome === 'load') loadHandlers.push(fn);
    });
    try {
      await import(`${pathToFileURL(path.join(RAIZ, 'js/sw-register.js')).href}?caf140first=${Date.now()}`);
      loadHandlers.forEach((fn) => fn());
      handlers.controllerchange?.();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      addEvt.mockRestore();
      delete navigator.serviceWorker;
    }
  });

  it('CA09: cardapio.html evita flashes de layout (#cardapio-digital oculto e chips estáticos)', () => {
    const html = ler('cardapio.html');
    expect(html).toMatch(/<section id="cardapio-digital"[^>]*style="display:none"/);
    expect(html).toContain('id="chips-filtro-restricoes"');
    expect(html.match(/class="chip-filtro-restricao"/g)).toHaveLength(4);
  });
});

describe('CAF-000140: JSON-LD do cardápio e dos horários (RF08 / RF09)', () => {
  const categorias = [
    { id: 'cafes', nome: 'Cafés', ativo: true, ordem: 1 },
    { id: 'oculta', nome: 'Oculta', ativo: false, ordem: 2 },
    { id: 'vazia', nome: 'Vazia', ativo: true, ordem: 3 }
  ];
  const produtos = [
    { nome: 'Latte', preco: 12.5, categoria_id: 'cafes', ativo: true, disponivel: true, ordem: 2 },
    { nome: 'Espresso', preco: '7', categoria_id: 'cafes', ativo: true, ordem: 1 },
    { nome: 'Esgotado', preco: 9, categoria_id: 'cafes', ativo: true, disponivel: false },
    { nome: 'Inativo', preco: 9, categoria_id: 'cafes', ativo: false },
    { nome: 'Da categoria oculta', preco: 9, categoria_id: 'oculta', ativo: true },
    { nome: 'Chá </script><script>alert(1)</script>', preco: 8, categoria_id: 'cafes', ativo: true, ordem: 3 }
  ];
  const horario = { seg_qui_abre: '14:30', seg_qui_fecha: '22:00', sex_abre: '14h', sex_fecha: '23h', sab_dom_ativo: false };

  const jsonLd = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const resposta = (linhas) => Promise.resolve({ ok: true, json: async () => linhas });
  const fetchFalso = vi.fn((url) => {
    if (url.includes('/categorias?')) return resposta(categorias);
    if (url.includes('/produtos?')) return resposta(produtos);
    return resposta([horario]);
  });
  const mudo = { log: () => {}, warn: () => {} };
  const credenciaisFalsas = { SEO_SUPABASE_URL: 'https://banco.invalid', SEO_SUPABASE_ANON_KEY: 'chave-teste' };

  it('CA10: só produtos disponíveis de categorias visíveis, com preço em BRL', () => {
    const html = aplicarJsonLd(ler('cardapio.html'), 'cardapio.html', { categorias: montarCategorias(categorias, produtos) });
    const menu = jsonLd(html).hasMenu;
    expect(menu['@type']).toBe('Menu');
    expect(menu.hasMenuSection.map((s) => s.name)).toEqual(['Cafés']);
    const itens = menu.hasMenuSection[0].hasMenuItem;
    expect(itens.map((i) => i.name)).toEqual(['Espresso', 'Latte', 'Chá </script><script>alert(1)</script>']);
    expect(itens[1].offers).toEqual({ '@type': 'Offer', price: '12.50', priceCurrency: 'BRL' });
  });

  it('CA11: "</script>" no nome não fecha o bloco nem quebra a página', () => {
    const html = aplicarJsonLd(ler('cardapio.html'), 'cardapio.html', { categorias: montarCategorias(categorias, produtos) });
    expect(html).toContain('Chá \\u003c/script>');
    expect(html).not.toContain('<script>alert(1)');
    const janela = new Window();
    janela.document.write(html);
    expect(janela.document.querySelectorAll('script[type="application/ld+json"]')).toHaveLength(1);
  });

  it('CA12: horários vêm da tabela; telefone vazio não é publicado', () => {
    expect(formatarHora('14h30')).toBe('14:30');
    expect(formatarHora('fechado')).toBeNull();
    const fonte = ler('index.html').replace('"name": "Cafeteria do Teatro",', '"name": "Cafeteria do Teatro", "telephone": "",');
    const dados = jsonLd(aplicarJsonLd(fonte, 'index.html', { horarios: horario }));
    expect(dados.openingHoursSpecification).toEqual([
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'], opens: '14:30', closes: '22:00' },
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Friday'], opens: '14:00', closes: '23:00' }
    ]);
    expect(dados).not.toHaveProperty('telephone');
    expect(jsonLd(ler('dist/index.html'))).not.toHaveProperty('telephone');
  });

  it('CA10/CA11: lê o banco, grava o arquivo e, com o banco fora, usa o último gravado', async () => {
    const rootDir = pastaTemporaria({ [ARQUIVO_DADOS]: '{"horarios":null,"categorias":[]}' });
    const online = await carregarDados({ rootDir, env: credenciaisFalsas, fetchImpl: fetchFalso, log: mudo });
    expect(online.categorias[0].itens).toHaveLength(3);
    expect(fetchFalso.mock.calls[0][1].headers.apikey).toBe('chave-teste');

    const fora = vi.fn().mockRejectedValue(new Error('ENOTFOUND'));
    const offline = await carregarDados({ rootDir, env: credenciaisFalsas, fetchImpl: fora, log: mudo });
    expect(offline).toEqual(online);

    const erro500 = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    expect(await carregarDados({ rootDir, env: credenciaisFalsas, fetchImpl: erro500, log: mudo })).toEqual(online);

    const semRede = vi.fn();
    expect(await carregarDados({ rootDir, env: { SEO_OFFLINE: '1' }, fetchImpl: semRede, log: mudo })).toEqual(online);
    expect(semRede).not.toHaveBeenCalled();
  });

  it('CA11: sem banco e sem arquivo, o HTML mantém o que já estava escrito', async () => {
    const rootDir = pastaTemporaria({});
    const fora = vi.fn().mockRejectedValue(new Error('ENOTFOUND'));
    const dados = await carregarDados({ rootDir, env: credenciaisFalsas, fetchImpl: fora, log: mudo });
    expect(jsonLd(aplicarJsonLd(ler('cardapio.html'), 'cardapio.html', dados)).hasMenu).toBe('https://cafeteriadoteatro.com.br/cardapio.html');
    expect(jsonLd(aplicarJsonLd(ler('index.html'), 'index.html', dados)).openingHoursSpecification[1].closes).toBe('20:00');
  });
});

describe('CAF-000140: orçamento no PR (RF10 / CA13)', () => {
  it('o PR roda o Lighthouse CI com os três limites como erro', async () => {
    const { default: config } = await import(pathToFileURL(path.join(RAIZ, 'lighthouserc.cjs')).href);
    // Toda página medida precisa cair em uma regra: URL sem regra passaria sem checagem
    const tetos = { 'index.html': 4500, 'cardapio.html': 3000 };
    expect(config.ci.collect.url).toHaveLength(Object.keys(tetos).length);
    for (const url of config.ci.collect.url) {
      const aplicaveis = config.ci.assert.assertMatrix.filter((m) => new RegExp(m.matchingUrlPattern).test(url));
      expect(aplicaveis).toHaveLength(1);
      const regras = aplicaveis[0].assertions;
      expect(regras['largest-contentful-paint']).toEqual(['error', expect.objectContaining({ maxNumericValue: tetos[url.split('/').pop()] })]);
      expect(regras['cumulative-layout-shift']).toEqual(['error', expect.objectContaining({ maxNumericValue: 0.1 })]);
      expect(regras['resource-summary:script:size']).toEqual(['error', expect.objectContaining({ maxNumericValue: 204800 })]);
    }
    expect(config.ci.collect.startServerCommand).toBe('node scripts/lhci-server.mjs');
    expect(fs.existsSync(path.join(RAIZ, 'scripts/lhci-server.mjs'))).toBe(true);
    expect(ler('.github/workflows/deploy.yml')).toMatch(/if: github\.event_name == 'pull_request'[\s\S]*?@lhci\/cli@\d+\.\d+\.\d+ autorun/);
  });
});
