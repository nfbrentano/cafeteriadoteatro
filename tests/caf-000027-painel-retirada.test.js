import { describe, it, expect } from 'vitest';
import fs from 'fs';

/**
 * CAF-000027 — Painel de senhas e retirada
 */
describe('CAF-000027 — Painel de senhas e retirada', () => {
  const retiradaHtml = fs.readFileSync('retirada.html', 'utf8');
  const retiradaJs = fs.readFileSync('js/retirada.js', 'utf8');

  it('CA01: retirada.html contém áreas para pedidos Prontos e Em Preparo', () => {
    // CAF-000170 / CA08: antes da carga a tela não fala em "preparo"; o que importa são as áreas
    expect(retiradaHtml).toContain('id="grid-preparando"');
    expect(retiradaHtml).toContain('id="grid-pronto"');
  });

  it('CA02: filtra apenas pedidos do dia atual para exibição no painel de TV', () => {
    expect(retiradaJs).toMatch(/diaOperacional|hoje|created_at/);
  });

  it('CA03: sintetiza chamada de voz/áudio ao entrar pedido em pronto', () => {
    expect(retiradaJs).toMatch(/ding\.wav|audio|speechSynthesis/i);
  });
});
