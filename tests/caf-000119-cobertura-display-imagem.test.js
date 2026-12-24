/**
 * CAF-000119 — nenhum arquivo de js/ pode ficar com 0% de cobertura.
 * Cobre js/display.js (CAF-000145) e js/admin/image-optimizer.js.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { createPageHarness } from './helpers/page-harness.js';
import { iniciarDisplayCliente, CHAVE_TOKEN } from '../js/display.js';
import { formatBytesUtil, compressImageUtil } from '../js/admin/image-optimizer.js';

describe('Display do cliente', () => {
  let display;
  let harness;

  afterEach(() => {
    display?.parar();
    display = null;
    harness?.cleanup();
    harness = null;
    delete window.getSupabase;
    localStorage.clear();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  function abrir(rpc = vi.fn()) {
    // O harness monta a página sem executar os scripts dela
    const supabase = { rpc, from: vi.fn() };
    harness = createPageHarness('display.html', { supabase });
    window.getSupabase = () => supabase;
    display = iniciarDisplayCliente();
    return rpc;
  }

  const $ = (id) => document.getElementById(id);
  const esperar = () => new Promise((r) => setTimeout(r, 20));

  function parear(codigo) {
    $('codigo-pareamento').value = codigo;
    $('form-pareamento').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    return esperar();
  }

  it('sem pareamento, pede o código e não consulta o banco com código incompleto', async () => {
    const rpc = abrir();
    expect($('tela-pareamento').hidden).toBe(false);

    await parear('123');

    expect($('pareamento-msg').textContent).toBe('Digite os 6 dígitos.');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('mostra o motivo quando o código é recusado', async () => {
    abrir(vi.fn(async () => ({ data: { sucesso: false, motivo: 'MUITAS_TENTATIVAS' }, error: null })));

    await parear('123456');

    expect($('pareamento-msg').textContent).toContain('Muitas tentativas');
    expect(localStorage.getItem(CHAVE_TOKEN)).toBeNull();
  });

  it('com o token revogado, bloqueia a tela e apaga o token', async () => {
    localStorage.setItem(CHAVE_TOKEN, 'token-antigo');

    abrir(vi.fn(async () => ({ data: { valido: false }, error: null })));
    await esperar();

    expect($('tela-negado').hidden).toBe(false);
    expect(localStorage.getItem(CHAVE_TOKEN)).toBeNull();
  });
});

describe('Otimizador de imagens do admin', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function simularNavegador({ largura, altura, tamanhos }) {
    vi.stubGlobal('Image', class {
      naturalWidth = largura;
      naturalHeight = altura;
      set src(_) { queueMicrotask(() => this.onload()); }
    });
    const qualidades = [];
    const criar = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag !== 'canvas') return criar(tag);
      return {
        getContext: () => ({ drawImage() {} }),
        toDataURL: (mime, q) => {
          if (q !== 0.5) qualidades.push(q);
          const bytes = tamanhos.length > 1 && q !== 0.5 ? tamanhos.shift() : tamanhos[0];
          return `data:${mime};base64,${Buffer.alloc(bytes).toString('base64')}`;
        }
      };
    });
    return qualidades;
  }

  it('formata bytes', () => {
    expect(formatBytesUtil(0)).toBe('0 B');
    expect(formatBytesUtil(1536)).toBe('1.5 KB');
  });

  it('reduz para o limite do preset e baixa a qualidade até caber', async () => {
    const qualidades = simularNavegador({ largura: 2400, altura: 1200, tamanhos: [90000, 30000] });

    const resultado = await compressImageUtil(new Blob(['x'.repeat(100000)], { type: 'image/png' }), 'product');

    expect([resultado.width, resultado.height]).toEqual([600, 300]);
    expect(resultado.format).toBe('WebP');
    expect(resultado.optimizedSizeBytes).toBe(30000);
    expect(qualidades).toHaveLength(2);
    expect(qualidades[1]).toBeLessThan(qualidades[0]);
  });

  it('recusa arquivo que não é imagem', async () => {
    await expect(compressImageUtil(null)).rejects.toThrow('não é uma imagem válida');
  });
});
