import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';

// A coluna de pedido_item_adicionais é `nome`; ler só `nome_adicional` deixava o
// adicional em branco na cozinha, na comanda, no PDV e no admin.
const snapshot = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/schema-snapshot.json'), 'utf-8'));

function arquivosJs(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return arquivosJs(p);
    return p.endsWith('.js') ? [p] : [];
  });
}

describe('CAF-000171: nome do adicional nas telas de operação', () => {
  it('o schema guarda o adicional do item em nome e preco', () => {
    const colunas = (snapshot.tables || snapshot.tabelas || snapshot).pedido_item_adicionais.columns;
    expect(colunas).toContain('nome');
    expect(colunas).toContain('preco');
    expect(colunas).not.toContain('nome_adicional');
  });

  it('nenhuma leitura de nome_adicional sem ler nome antes', () => {
    const faltando = [];
    for (const arquivo of arquivosJs(path.join(__dirname, '../js'))) {
      fs.readFileSync(arquivo, 'utf-8').split('\n').forEach((linha, i) => {
        if (/\.nome_adicional\b/.test(linha) && !/\.nome \|\| \w+\.nome_adicional\b/.test(linha)) {
          faltando.push(`${path.basename(arquivo)}:${i + 1}`);
        }
      });
    }
    expect(faltando).toEqual([]);
  });
});
