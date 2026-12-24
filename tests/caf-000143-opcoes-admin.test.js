import fs from 'node:fs';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createSupabaseMock } from './helpers/supabase-mock.js';

const PARCIAL = fs.readFileSync('admin/partials/modais-catalogo-operacao.html', 'utf8');

const LINHAS = [{
  id: 'g-leite', produto_id: 'latte', nome: 'Leite', ordem: 1, min_escolhas: 1, max_escolhas: 1,
  tipo_exibicao: 'botoes', destaque_preparo: true,
  opcoes: [{
    id: 'o-aveia', nome: 'Aveia', preco_delta: 2, ordem: 1, ativo: true, disponivel: true, padrao: false,
    insumos: [{ acao: 'substituir', estoque_item_id: 2, substitui_item_id: 1, quantidade: null, fator: null }]
  }]
}];

const $ = (sel) => document.querySelector(sel);
let rpc;
let toast;

function preparar({ linhas = LINHAS, erroLeitura = false } = {}) {
  document.body.innerHTML = PARCIAL;
  const mock = createSupabaseMock({
    produto_opcao_grupos: structuredClone(linhas)
  }, { rpcHandlers: { salvar_opcoes_produto: (args) => rpc(args) } });
  if (erroLeitura) {
    mock.from = () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: null, error: new Error('sem rede') }) }) }) });
  }
  window.getSupabase = () => mock;
  window.cafeteriaAdmin = {
    toast,
    appData: {
      produtos: [{ id: 'latte', nome: 'Latte' }, { id: 'mocha', nome: 'Mocha' }],
      estoqueItens: [{ id: 1, nome: 'Leite integral', unidade: 'ml' }, { id: 2, nome: 'Bebida de aveia', unidade: 'ml' }]
    }
  };
}

const admin = () => window.cafeteriaOpcoesAdmin;
const digitar = (sel, valor) => {
  const campo = $(sel);
  campo.value = valor;
  campo.dispatchEvent(new Event('input', { bubbles: true }));
};
const enviado = () => rpc.mock.calls.at(-1)[0];

describe('CAF-000143: editor de grupos no Admin (CA10)', () => {
  beforeAll(async () => {
    window.escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    await import('../js/admin/opcoes-admin.js');
  });

  beforeEach(() => {
    rpc = vi.fn(() => ({ data: { grupos: 1, opcoes: 1 }, error: null }));
    toast = vi.fn();
  });

  it('cria grupo com ficha por opção, mostra a prévia e salva pela função do servidor', async () => {
    preparar({ linhas: [] });
    await admin().abrir('mocha');

    $('#btn-add-opcao-grupo').click();
    expect(admin().validar()).toBe('Todo grupo de opções precisa de um nome.');
    digitar('[data-g="0"][data-campo="nome"]:not([data-o])', 'Tamanho');
    digitar('[data-o="0"][data-campo="nome"]', 'G');
    digitar('[data-o="0"][data-campo="preco_delta"]', '3');
    $('[data-acao="novo-insumo"]').click();
    expect(admin().validar()).toBe('Opção "G": complete o efeito no estoque ou remova a linha.');
    const acao = $('[data-campo="acao"]');
    acao.value = 'fator';
    acao.dispatchEvent(new Event('change', { bubbles: true }));
    digitar('[data-campo="fator"]', '1.5');

    expect(admin().validar()).toBeNull();
    expect($('#opc-previa').textContent).toContain('+ R$ 3,00');
    await admin().salvar('mocha');

    expect(enviado()).toEqual({
      p_produto_id: 'mocha',
      p_grupos: [{
        nome: 'Tamanho', min_escolhas: 1, max_escolhas: 1, tipo_exibicao: 'botoes', destaque_preparo: false,
        opcoes: [{
          nome: 'G', preco_delta: 3, padrao: false, ativo: true, disponivel: true,
          insumos: [{ acao: 'fator', estoque_item_id: null, substitui_item_id: null, quantidade: null, fator: 1.5 }]
        }]
      }]
    });
  });

  it('CA13: marcar a opção como esgotada preserva os ids', async () => {
    preparar();
    await admin().abrir('latte');
    const disponivel = $('[data-o="0"][data-campo="disponivel"]');
    disponivel.checked = false;
    disponivel.dispatchEvent(new Event('change', { bubbles: true }));
    await admin().salvar('latte');
    expect(enviado().p_grupos[0]).toMatchObject({ id: 'g-leite', opcoes: [{ id: 'o-aveia', disponivel: false }] });
  });

  it('copia os grupos de outro produto sem os ids, com preço e ficha', async () => {
    preparar();
    await admin().abrir('mocha');
    const origem = $('#opc-copiar-origem');
    expect(Array.from(origem.options).map((o) => o.textContent)).toContain('Latte');
    origem.value = 'latte';
    $('#btn-copiar-opcoes').click();
    await new Promise((r) => setTimeout(r, 10));
    await admin().salvar('mocha');

    const [copiado] = enviado().p_grupos;
    expect(copiado).not.toHaveProperty('id');
    expect(copiado.opcoes[0]).not.toHaveProperty('id');
    expect(copiado.opcoes[0]).toMatchObject({ nome: 'Aveia', preco_delta: 2 });
    expect(copiado.opcoes[0].insumos[0]).toMatchObject({ acao: 'substituir', substitui_item_id: 1, estoque_item_id: 2 });
  });

  it('não grava nada quando o produto nunca teve grupos ou a leitura falhou', async () => {
    preparar({ linhas: [] });
    await admin().abrir('mocha');
    await admin().salvar('mocha');

    preparar({ erroLeitura: true });
    await admin().abrir('latte');
    await admin().salvar('latte');
    expect($('#opc-grupos-lista').textContent).toContain('Não foi possível carregar');
    expect(rpc).not.toHaveBeenCalled();
  });
});
