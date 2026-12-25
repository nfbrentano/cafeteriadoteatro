import { describe, it, expect, afterEach, vi } from 'vitest';
import { createPageHarness } from './helpers/page-harness.js';

/** CAF-000148 — tela pública de consulta de saldo do vale-presente (js/vale.js) */

let harness;
afterEach(() => {
  harness?.cleanup();
  harness = null;
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

const VALE = { encontrado: true, situacao: 'ativo', saldo: 42.5, validade: '2027-03-31' };

async function abrir(resposta = VALE, erro = null) {
  harness = createPageHarness('vale.html');
  const rpc = vi.fn(async () => ({ data: resposta, error: erro }));
  window.cafeteriaSupabase.rpc = rpc;
  await harness.carregarScript('js/vale.js');
  harness.dispararDOMContentLoaded();
  return rpc;
}

async function consultar(codigo = 'ABC123') {
  document.getElementById('vale-codigo').value = codigo;
  document.getElementById('form-vale').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await harness.aguardarRender();
  return document.getElementById('vale-resultado').textContent.replace(/\u00a0/g, ' ');
}

describe('CAF-000148 — consulta de saldo do vale-presente', () => {
  it('mostra saldo e validade e envia código e identificador do aparelho', async () => {
    const rpc = await abrir();
    expect(await consultar('ABC123')).toBe('Saldo: R$ 42,50. Validade: 31/03/2027.');
    expect(rpc).toHaveBeenCalledWith('consultar_vale', {
      p_codigo: 'ABC123',
      p_dispositivo: localStorage.getItem('cafeteria_vale_dispositivo')
    });
  });

  it.each([
    ['cancelado', 'Vale cancelado.'],
    ['vencido', 'Vale vencido.'],
    ['usado', 'Vale já usado por inteiro.']
  ])('informa a situação %s', async (situacao, texto) => {
    await abrir({ ...VALE, situacao });
    expect(await consultar()).toBe(`${texto} Validade: 31/03/2027.`);
  });

  it.each([
    [{ bloqueado: true }, null, 'Muitas tentativas'],
    [{ encontrado: false }, null, 'Código não encontrado'],
    [null, { message: 'falha' }, 'Não foi possível consultar agora']
  ])('explica a recusa %#', async (resposta, erro, texto) => {
    await abrir(resposta, erro);
    expect(await consultar()).toContain(texto);
  });

  it('consulta sozinha o código recebido no link', async () => {
    window.history.replaceState({}, '', '/vale.html?c=XYZ789');
    const rpc = await abrir();
    await harness.aguardarRender();
    expect(document.getElementById('vale-codigo').value).toBe('XYZ789');
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
