import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  alternarOpcao, conferirOpcoes, descreverOpcoes, gruposDoProduto, gruposPendentes, lerFavoritas,
  linhaOpcoesHtml, montarSeletor, removerFavorita, salvarFavorita, selecaoInicial
} from '../js/utils/opcoes-produto.js';
import { calcularPrecoItemCents } from '../js/utils/order-calculator.js';
import { createPageHarness } from './helpers/page-harness.js';

const opcao = (id, nome, preco = 0, extra = {}) => ({ id, nome, preco_delta: preco, ativo: true, disponivel: true, ordem: 1, ...extra });
const grupo = (id, nome, ordem, opcoes, extra = {}) => ({
  id, produto_id: 'cappu', nome, ordem, min_escolhas: 1, max_escolhas: 1, opcoes, ...extra
});

const GRUPOS = [
  grupo('g-shot', 'Shots', 1, [opcao('s1', 'Shot extra', 3), opcao('s2', 'Sem cafeína')], { min_escolhas: 0, max_escolhas: 1 }),
  grupo('g-tam', 'Tamanho', 2, [opcao('p', 'P', 0, { ordem: 1 }), opcao('g', 'G', 3, { ordem: 2 })]),
  grupo('g-leite', 'Leite', 3, [
    opcao('int', 'Integral', 0, { ordem: 1 }),
    opcao('aveia', 'Aveia', 2, { ordem: 2 }),
    opcao('soja', 'Soja', 2, { ordem: 3, disponivel: false }),
    opcao('velho', 'Desativado', 1, { ordem: 4, ativo: false })
  ], { destaque_preparo: true }),
  grupo('g-temp', 'Temperatura', 4, [opcao('q', 'Quente'), opcao('gel', 'Gelado')], { destaque_preparo: true })
];

const produto = { id: 'cappu', preco: 10, tipo_montagem: 'padrao' };
const grupos = () => gruposDoProduto(GRUPOS, produto);
const tocar = (container, id) => container.querySelector(`[data-opcao="${id}"]`).click();

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="seletor"></div>';
});

describe('CAF-000143: regras das opções', () => {
  it('ordena obrigatórios primeiro, esconde desativadas e ignora combo e meio a meio', () => {
    expect(grupos().map((g) => g.nome)).toEqual(['Tamanho', 'Leite', 'Temperatura', 'Shots']);
    expect(grupos()[1].opcoes.map((o) => o.id)).toEqual(['int', 'aveia', 'soja']);
    expect(gruposDoProduto(GRUPOS, { ...produto, tipo_montagem: 'meio_a_meio' })).toEqual([]);
    expect(gruposDoProduto(GRUPOS, { ...produto, tipo_montagem: 'combo' })).toEqual([]);
    expect(gruposDoProduto(GRUPOS, { id: 'bolo' })).toEqual([]);
  });

  it('respeita escolha única, máximo do grupo, opção esgotada e padrões', () => {
    const lista = grupos();
    expect(alternarOpcao(lista, ['p'], 'g')).toEqual(['g']);
    expect(alternarOpcao(lista, ['g'], 'g')).toEqual(['g']);
    expect(alternarOpcao(lista, [], 'soja')).toEqual([]);
    expect(alternarOpcao(lista, ['s1'], 's1')).toEqual([]);
    const doisShots = [{ ...lista[3], max_escolhas: 2 }];
    expect(alternarOpcao(doisShots, ['s1', 's2'], 's2')).toEqual(['s1']);
    expect(selecaoInicial([{ ...lista[1], opcoes: [{ ...lista[1].opcoes[1], padrao: true }] }])).toEqual(['aveia']);
    expect(gruposPendentes(lista, ['g']).map((g) => g.nome)).toEqual(['Leite', 'Temperatura']);
  });

  it('CA02/RNF04: soma os acréscimos em centavos ao unitário sem alterar a base', () => {
    const r = calcularPrecoItemCents({
      produto: { preco: 10.1 }, adicionais: [], opcoes: [{ preco_delta: 3.1 }, { preco_delta: 0.2 }]
    });
    expect(r).toEqual({ baseCents: 1010, adicionaisCents: 0, unitarioCents: 1340 });
  });

  it('CA12: combinação guardada com opção desativada ou esgotada diz o que trocar', () => {
    const lista = grupos();
    expect(conferirOpcoes(lista, ['g', 'aveia', 'q']).ok).toBe(true);
    expect(conferirOpcoes(lista, [{ id: 'velho', nome: 'Desativado', grupo_nome: 'Leite' }]).problemas)
      .toEqual(['Leite: Desativado saiu do cardápio.']);
    expect(conferirOpcoes(lista, ['g', 'soja', 'q']).problemas).toEqual(['Leite: Soja está esgotada.']);
    expect(conferirOpcoes(lista, ['g', 'aveia']).problemas).toEqual(['Falta escolher Temperatura.']);
  });
});

describe('CAF-000143: seletor guiado', () => {
  it('CA07/CA13: mostra o acréscimo antes do toque e a opção esgotada riscada e bloqueada', () => {
    const container = document.getElementById('seletor');
    montarSeletor(container, { grupos: grupos() });
    const preco = (id) => container.querySelector(`[data-opcao="${id}"] .opc-opcao__preco`).textContent;
    expect(preco('g')).toBe('+ R$ 3,00');
    expect(preco('p')).toBe('sem custo');
    const soja = container.querySelector('[data-opcao="soja"]');
    expect(soja.disabled).toBe(true);
    expect(soja.classList.contains('is-esgotada')).toBe(true);
    expect(preco('soja')).toBe('esgotado');
    expect(container.querySelector('[data-opcao="velho"]')).toBeNull();
  });

  it('CA08/RNF02: avança sozinho e monta 4 grupos com 4 toques, informando o pendente', () => {
    const container = document.getElementById('seletor');
    const aoMudar = vi.fn();
    const seletor = montarSeletor(container, { grupos: grupos(), onChange: aoMudar });
    const aberto = () => container.querySelector('.opc-grupo.is-aberto .opc-grupo__nome').textContent;

    expect(seletor.estado().pendente).toBe('Tamanho');
    expect(aberto()).toBe('Tamanho');
    tocar(container, 'g');
    expect(aberto()).toBe('Leite');
    tocar(container, 'aveia');
    expect(aberto()).toBe('Temperatura');
    tocar(container, 'gel');
    expect(aberto()).toBe('Shots');
    tocar(container, 's1');

    expect(seletor.estado()).toMatchObject({ pendente: '', acrescimoCents: 800, selecao: ['g', 'aveia', 'gel', 's1'] });
    expect(aoMudar).toHaveBeenCalledTimes(4);
  });

  it('reaproveitar o container não duplica o toque', () => {
    const container = document.getElementById('seletor');
    const primeiro = vi.fn();
    const segundo = vi.fn();
    montarSeletor(container, { grupos: grupos(), onChange: primeiro });
    montarSeletor(container, { grupos: grupos(), onChange: segundo });
    tocar(container, 'g');
    expect(primeiro).not.toHaveBeenCalled();
    expect(segundo).toHaveBeenCalledTimes(1);
  });
});

describe('CAF-000143: linha curta e favoritas', () => {
  const salvas = [
    { nome: 'Aveia <b>', destaque: true, ordem: 2 },
    { nome: 'G', destaque: false, ordem: 1 }
  ];

  it('CA09: monta a linha na ordem, escapa e destaca o que muda o preparo', () => {
    expect(descreverOpcoes(salvas)).toBe('G · Aveia <b>');
    expect(linhaOpcoesHtml(salvas)).toBe('<div class="opc-linha">G · <strong class="opc-destaque">Aveia &lt;b&gt;</strong></div>');
    expect(linhaOpcoesHtml([])).toBe('');
  });

  it('CA11: salva no aparelho, não repete a mesma combinação e permite apagar', () => {
    const base = { produto_id: 'cappu', nome: 'Meu cappuccino', opcoes: [{ id: 'g', nome: 'G' }] };
    salvarFavorita(base);
    const nova = salvarFavorita(base);
    expect(lerFavoritas()).toHaveLength(1);
    removerFavorita(nova.id);
    expect(lerFavoritas()).toEqual([]);
    localStorage.setItem('cafeteria_favoritas', '{quebrado');
    expect(lerFavoritas()).toEqual([]);
  });
});

describe('CAF-000143: comanda e etiqueta', () => {
  let harness;
  afterEach(() => {
    harness?.cleanup();
    vi.restoreAllMocks();
  });

  it('CA09: comanda e etiqueta trazem as opções, com o destaque em maiúsculas', async () => {
    harness = createPageHarness('cozinha.html');
    await harness.carregarScript('js/pedido-print.js');

    const impressos = [];
    const criar = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag, ...args) => {
      if (String(tag).toLowerCase() !== 'iframe') return criar(tag, ...args);
      const quadro = criar('div');
      quadro.contentWindow = {
        document: { open: vi.fn(), write: vi.fn((html) => impressos.push(html)), close: vi.fn() },
        focus: vi.fn(), print: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn()
      };
      return quadro;
    });

    const pedido = { id: 1, numero_pedido: 1, mesa_codigo: 'M01', created_at: new Date().toISOString() };
    const itens = [{
      id: 1, quantidade: 1, nome_produto: 'Cappuccino', preco_unitario: 15,
      pedido_item_opcoes: [{ nome: 'G', ordem: 1 }, { nome: 'Aveia', destaque: true, ordem: 2 }]
    }];

    window.cafeteriaPrint.printPedido(pedido, itens, { estacao: 'bar' });
    expect(impressos.at(-1)).toContain('G · AVEIA');

    window.cafeteriaPrint.resetPrintQueue();
    window.cafeteriaPrint.printEtiquetas(pedido, itens);
    expect(impressos.at(-1)).toMatch(/class="etq-var">G · AVEIA</);
  });
});
