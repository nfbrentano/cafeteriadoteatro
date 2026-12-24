import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import { createPageHarness } from './helpers/page-harness.js';

const AGORA = new Date('2026-12-24T19:00:00-03:00');
const CARTOES = '.card-senha-pronto, .card-senha-preparando';

const haMinutos = (min) => new Date(Date.now() - min * 60000).toISOString();
const pronto = (numero, minutos = 1, extra = {}) => ({
  numero_pedido: numero, primeiro_nome: `Ana${numero}`, status: 'concluido',
  pronto_em: haMinutos(minutos), eh_mesa: false, ...extra
});
const emPreparo = (numero, extra = {}) => ({
  numero_pedido: numero, primeiro_nome: 'Bia', status: 'em_preparo',
  pronto_em: null, eh_mesa: false, ...extra
});

// Layout simulado: o Happy DOM não calcula tamanhos (3 colunas, cartões de 193px)
const propriedadesOriginais = new Map();
function simularLayout() {
  const definir = (nome, getter) => {
    propriedadesOriginais.set(nome, Object.getOwnPropertyDescriptor(HTMLElement.prototype, nome));
    Object.defineProperty(HTMLElement.prototype, nome, { configurable: true, get: getter });
  };
  definir('clientHeight', function () { return this.classList.contains('retirada-coluna__body') ? 774 : 0; });
  definir('clientWidth', function () { return this.classList.contains('retirada-coluna__body') ? 1028 : 0; });
  definir('offsetHeight', function () { return this.matches(CARTOES) ? 193 : 0; });
  definir('offsetTop', function () {
    if (!this.matches(CARTOES)) return 0;
    return Math.floor(Array.prototype.indexOf.call(this.parentNode.children, this) / 3) * 207;
  });
}
function restaurarLayout() {
  for (const [nome, descritor] of propriedadesOriginais) {
    if (descritor) Object.defineProperty(HTMLElement.prototype, nome, descritor);
    else delete HTMLElement.prototype[nome];
  }
  propriedadesOriginais.clear();
}

describe('CAF-000170: painel de retirada na tela', () => {
  let harness;
  let banco;
  let audio;
  let audioBloqueado;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(AGORA);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.clear();
    banco = { pedidos: [], falha: false };
    audioBloqueado = false;
  });

  afterEach(() => {
    harness?.cleanup();
    harness = null;
    restaurarLayout();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/retirada.html');
  });

  async function abrir({ query = '', layout = false } = {}) {
    harness = createPageHarness('retirada.html');
    window.history.replaceState({}, '', `/retirada.html${query}`);
    await harness.carregarScriptsDaPagina(null, { dispararDOMContentLoaded: false });

    window.cafeteriaSupabase = {
      from: () => ({
        select: async () => (banco.falha
          ? { data: null, error: { message: 'Failed to fetch' } }
          : { data: banco.pedidos.map(p => ({ ...p })), error: null })
      }),
      channel: () => ({ on() { return this; }, subscribe() { return this; } })
    };

    audio = document.getElementById('audio-ding');
    audio.pause = vi.fn();
    audio.play = vi.fn(() => (audioBloqueado
      ? Promise.reject(Object.assign(new Error('bloqueado'), { name: 'NotAllowedError' }))
      : Promise.resolve()));

    if (layout) {
      simularLayout();
      for (const grid of document.querySelectorAll('.retirada-coluna__body')) {
        grid.style.rowGap = '14px';
        grid.style.paddingTop = '18px';
        grid.style.paddingBottom = '18px';
      }
    }
    harness.dispararDOMContentLoaded();
    await passar(0);
  }

  const passar = (ms) => vi.advanceTimersByTimeAsync(ms);
  const texto = (id) => document.getElementById(id).textContent;
  const senhas = (id) => [...document.querySelectorAll(`#${id} [data-id]`)].map(c => Number(c.dataset.id));
  const visivel = (id) => !document.getElementById(id).classList.contains('hidden');
  const botaoSom = () => document.getElementById('btn-toggle-sound');

  it('CA01 / CA03: mostra o pronto recente e ignora o que passou de expirar_min', async () => {
    banco.pedidos = [pronto(11, 1), pronto(12, 16)];
    await abrir();

    expect(senhas('grid-pronto')).toEqual([11]);
    expect(texto('grid-pronto')).toContain('Ana11');
    expect(texto('count-pronto')).toBe('1');
  });

  it('CA03: expirar_min da URL muda o prazo', async () => {
    banco.pedidos = [pronto(11, 1), pronto(12, 16)];
    await abrir({ query: '?expirar_min=30' });
    expect(senhas('grid-pronto')).toEqual([11, 12]);
  });

  it('CA02: ao ser concluído, muda de coluna em até 15s, com destaque e um único sinal', async () => {
    banco.pedidos = [emPreparo(21)];
    await abrir();
    expect(senhas('grid-preparando')).toEqual([21]);
    audio.play.mockClear();

    banco.pedidos = [pronto(21, 0)];
    await passar(15000);

    expect(senhas('grid-preparando')).toEqual([]);
    expect(senhas('grid-pronto')).toEqual([21]);
    expect(document.querySelector('#grid-pronto .pedido-novo-pronto')).not.toBeNull();
    expect(audio.play).toHaveBeenCalledTimes(1);

    await passar(30000);
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#grid-pronto .pedido-novo-pronto')).toBeNull();
  });

  it('RF02: prontos da mais recente para a mais antiga; preparando da mais antiga para a mais nova', async () => {
    banco.pedidos = [pronto(31, 9), emPreparo(42), pronto(32, 2), emPreparo(41), pronto(33, 5)];
    await abrir();

    expect(senhas('grid-pronto')).toEqual([32, 33, 31]);
    expect(senhas('grid-preparando')).toEqual([41, 42]);
  });

  it('CA04: 40 prontos são todos exibidos em até 30s, com indicação de página e sem sobra', async () => {
    banco.pedidos = Array.from({ length: 40 }, (_, i) => pronto(100 + i, 1));
    await abrir({ layout: true });

    const vistas = new Set();
    for (let segundo = 0; segundo <= 30; segundo++) {
      const naTela = senhas('grid-pronto');
      expect(naTela.length).toBeLessThanOrEqual(9); // 3 colunas x 3 linhas inteiras
      expect(texto('pagina-pronto')).toMatch(/^Página \d de 5$/);
      naTela.forEach(n => vistas.add(n));
      await passar(1000);
    }

    expect(vistas.size).toBe(40);
    expect(texto('count-pronto')).toBe('40');
  });

  it('RF02: a coluna Preparando também pagina; sem excesso não há indicador', async () => {
    banco.pedidos = Array.from({ length: 12 }, (_, i) => emPreparo(200 + i));
    await abrir({ layout: true });

    expect(texto('pagina-preparando')).toBe('Página 1 de 2');
    expect(senhas('grid-preparando')[0]).toBe(200);
    await passar(8000);
    expect(texto('pagina-preparando')).toBe('Página 2 de 2');
    expect(senhas('grid-preparando')).toEqual([209, 210, 211]);

    banco.pedidos = [emPreparo(200)];
    await passar(15000);
    expect(visivel('pagina-preparando')).toBe(false);
    expect(senhas('grid-preparando')).toEqual([200]);
  });

  it('CA05: a senha que acabou de ficar pronta vai para o topo da primeira página, que passa a ser exibida', async () => {
    banco.pedidos = Array.from({ length: 30 }, (_, i) => pronto(300 + i, 5));
    await abrir({ layout: true });
    await passar(8000);
    expect(texto('pagina-pronto')).toBe('Página 2 de 4');

    banco.pedidos = [...banco.pedidos, pronto(399, 0)];
    await passar(7000); // segunda consulta periódica (15s)

    expect(texto('pagina-pronto')).toBe('Página 1 de 4');
    expect(senhas('grid-pronto')[0]).toBe(399);
  });

  it('CA06: sem parâmetro esconde as mesas nas duas colunas', async () => {
    banco.pedidos = [emPreparo(51, { eh_mesa: true }), emPreparo(52), pronto(53, 1, { eh_mesa: true })];
    await abrir();

    expect(senhas('grid-preparando')).toEqual([52]);
    expect(senhas('grid-pronto')).toEqual([]);
  });

  it('CA06: com mostrar_mesas=1 aparecem todos', async () => {
    banco.pedidos = [emPreparo(51, { eh_mesa: true }), emPreparo(52), pronto(53, 1, { eh_mesa: true })];
    await abrir({ query: '?mostrar_mesas=1' });

    expect(senhas('grid-preparando')).toEqual([51, 52]);
    expect(senhas('grid-pronto')).toEqual([53]);
  });

  it('CA07: dados parados há mais de 45s geram aviso com o horário, que some quando a rede volta', async () => {
    banco.pedidos = [pronto(61)];
    await abrir();
    expect(visivel('retirada-aviso-parado')).toBe(false);

    banco.falha = true;
    await passar(45000);
    expect(visivel('retirada-aviso-parado')).toBe(false);
    await passar(2000);

    expect(visivel('retirada-aviso-parado')).toBe(true);
    const hora = `${String(AGORA.getHours()).padStart(2, '0')}:${String(AGORA.getMinutes()).padStart(2, '0')}`;
    expect(texto('retirada-aviso-parado')).toContain(`Última atualização às ${hora}`);
    expect(texto('retirada-status-conexao')).toContain('Reconectando');
    expect(senhas('grid-pronto')).toEqual([61]);

    banco.falha = false;
    window.dispatchEvent(new Event('online'));
    await passar(0);
    expect(visivel('retirada-aviso-parado')).toBe(false);
    expect(texto('retirada-status-conexao')).toContain('Online');
  });

  it('CA08: se a primeira consulta falha, mostra "Conectando ao balcão" e não afirma que não há pedidos', async () => {
    banco.falha = true;
    await abrir();

    for (const id of ['grid-preparando', 'grid-pronto']) {
      expect(texto(id)).toContain('Conectando ao balcão');
    }
    expect(document.body.textContent).not.toContain('Nenhum pedido em preparo');
    expect(texto('count-preparando')).toBe('–');
    expect(texto('retirada-status-conexao')).not.toContain('Online');

    await passar(47000);
    expect(visivel('retirada-aviso-parado')).toBe(true);
    expect(texto('retirada-aviso-parado')).toContain('Sem conexão');

    banco.falha = false;
    await passar(15000);
    expect(visivel('retirada-aviso-parado')).toBe(false);
    expect(texto('grid-preparando')).toContain('Nenhum pedido em preparo');
  });

  it('CA09: com o áudio bloqueado, um toque no botão libera o som sem silenciar', async () => {
    audioBloqueado = true;
    await abrir();
    expect(botaoSom().dataset.estado).toBe('bloqueado');
    expect(botaoSom().getAttribute('aria-label')).toContain('bloqueado');
    expect(visivel('retirada-audio-banner')).toBe(true);

    audioBloqueado = false;
    botaoSom().click();
    await passar(0);

    expect(botaoSom().dataset.estado).toBe('ligado');
    expect(localStorage.getItem('cafeteria_retirada_som')).not.toBe('false');
    expect(visivel('retirada-audio-banner')).toBe(false);
  });

  it('RF05: com o áudio liberado, o botão alterna entre ligado e silenciado', async () => {
    await abrir();
    expect(botaoSom().dataset.estado).toBe('ligado');

    botaoSom().click();
    await passar(0);
    expect(botaoSom().dataset.estado).toBe('silenciado');
    expect(localStorage.getItem('cafeteria_retirada_som')).toBe('false');

    botaoSom().click();
    await passar(0);
    expect(botaoSom().dataset.estado).toBe('ligado');
  });

  it('CA10: textos para o cliente sem jargão interno', async () => {
    banco.pedidos = [emPreparo(71), emPreparo(72, { status: 'pendente' })];
    await abrir();

    expect(texto('grid-preparando')).toContain('Preparando');
    expect(texto('grid-preparando')).toContain('Na fila');
    expect(document.body.textContent).not.toMatch(/No Fogo|Barista/i);
  });

  it('RNF01: nome com marcação HTML é exibido como texto', async () => {
    banco.pedidos = [pronto(81, 1, { primeiro_nome: '<img/src=x>' })];
    await abrir();

    expect(document.querySelector('#grid-pronto img')).toBeNull();
    expect(texto('grid-pronto')).toContain('<img/src=x>');
  });
});

describe('CAF-000170: leitura à distância (CA10 / RNF03)', () => {
  const css = fs.readFileSync('css/retirada.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const base = css.slice(0, css.indexOf('@media')); // regras que valem em 1920×1080

  const regra = (seletor) => {
    const escapado = seletor.replace(/[.\\[\]]/g, '\\$&');
    const achado = base.match(new RegExp(`(?:^|\\})\\s*${escapado}\\s*\\{([^}]*)\\}`));
    expect(achado, `regra ${seletor}`).not.toBeNull();
    return achado[1];
  };
  const fonte = (seletor) => Number(regra(seletor).match(/font-size:\s*(\d+)px/)[1]);

  const luminancia = (hex) => {
    const [r, g, b] = hex.match(/\w\w/g).map((par) => {
      const c = parseInt(par, 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contraste = (a, b) => {
    const [claro, escuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
    return (claro + 0.05) / (escuro + 0.05);
  };

  it('números ≥ 64px, nomes ≥ 24px e demais textos das colunas ≥ 18px', () => {
    expect(fonte('.card-senha-preparando .senha-numero')).toBeGreaterThanOrEqual(64);
    expect(fonte('.card-senha-pronto .senha-numero')).toBeGreaterThanOrEqual(64);
    expect(fonte('.card-senha-preparando .senha-nome')).toBeGreaterThanOrEqual(24);
    expect(fonte('.card-senha-pronto .senha-nome')).toBeGreaterThanOrEqual(24);
    for (const seletor of [
      '.card-senha-preparando .senha-badge',
      '.card-senha-pronto .senha-instrucao',
      '.card-senha-pronto.pedido-novo-pronto::before',
      '.retirada-coluna__header-title h2',
      '.retirada-coluna__count',
      '.retirada-coluna__pagina',
      '.retirada-empty-state'
    ]) {
      expect(fonte(seletor), seletor).toBeGreaterThanOrEqual(18);
    }
  });

  it.each([
    ['número em preparo', '#FBBF24', '#261B13'],
    ['situação em preparo', '#FBBF24', '#261B13'],
    ['número pronto', '#34D399', '#163828'],
    ['instrução pronto', '#A7F3D0', '#163828'],
    ['selo NOVO', '#022C22', '#10B981'],
    ['coluna vazia', '#B8A89A', '#1C140E'],
    ['aviso de dados parados', '#FFFFFF', '#B91C1C']
  ])('contraste AA: %s', (_nome, texto, fundo) => {
    expect(css).toContain(texto);
    expect(contraste(texto, fundo)).toBeGreaterThanOrEqual(4.5);
  });
});
