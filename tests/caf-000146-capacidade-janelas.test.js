import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import { initCapacidadeAdmin } from '../js/admin/capacidade-admin.js';

const parcial = fs.readFileSync('admin/partials/aba-configuracoes.html', 'utf8');
const card = parcial.slice(parcial.indexOf('<div class="config-section" id="cfg-capacidade-container">'),
  parcial.indexOf('<!-- Fidelidade & Cashback'));
const esperar = () => new Promise((r) => setTimeout(r, 0));

describe('CAF-000146: capacidade por janela no admin', () => {
  let gravados;
  let apagados;
  let rpc;
  const toast = vi.fn();

  beforeEach(async () => {
    document.body.innerHTML = card;
    gravados = [];
    apagados = [];
    rpc = vi.fn(async (nome) => nome === 'consultar_ocupacao_intervalo'
      ? { data: { ativo: true, pausado: false, janelas: [{ inicio: '21:00', carga: { bar: 15 }, capacidade: { bar: 20 } }] }, error: null }
      : { data: null, error: null });
    const tabela = (nome) => ({
      select: () => {
        const res = Promise.resolve({ data: [], error: null });
        res.in = () => Promise.resolve({ data: [{ chave: 'capacidade_dinamica_ativa', valor: false }], error: null });
        return res;
      },
      upsert: async (linhas) => { gravados.push([nome, linhas]); return { error: null }; },
      delete: () => ({ eq: (_c, estacao) => ({ eq: async (_m, modo) => { apagados.push(`${estacao}/${modo}`); return { error: null }; } }) })
    });
    window.cafeteriaSupabase = { from: tabela, rpc };
    initCapacidadeAdmin({ toast });
    await esperar();
  });

  afterEach(() => {
    delete window.cafeteriaSupabase;
    toast.mockClear();
  });

  it('CA01: grava a capacidade por estação e modo antes de ligar a chave', async () => {
    document.getElementById('cap-ativa').checked = true;
    document.getElementById('cap-bar-espetaculo').value = '20';
    document.getElementById('btn-salvar-capacidade').click();
    await esperar();

    expect(gravados[0][0]).toBe('capacidade_producao');
    expect(gravados[0][1]).toEqual([expect.objectContaining({ estacao: 'bar', modo: 'espetaculo', minutos_por_janela: 20 })]);
    expect(apagados).toEqual(['bar/normal', 'cozinha/normal', 'cozinha/espetaculo']);
    expect(gravados[1][1][0]).toMatchObject({ chave: 'capacidade_dinamica_ativa', valor: true });
  });

  it('RF08/CA09: mostra a ocupação e pausa as reservas', async () => {
    expect(document.getElementById('cap-ocupacao').textContent).toContain('Bar: 15 de 20 min');
    document.getElementById('btn-pausar-reservas').click();
    await esperar();
    expect(rpc).toHaveBeenCalledWith('pausar_reservas_capacidade', { p_pausar: true });
  });
});
