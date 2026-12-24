// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  obterSugestoesCarrinho,
  registrarEventoExibicao,
  registrarEventoAceite
} from '../js/utils/sugestoes.js';

const produtos = [
  { id: 'cafe', nome: 'Café', categoria_id: 'bebidas', preco: 8, ativo: true, disponivel: true },
  { id: 'bolo', nome: 'Bolo', categoria_id: 'doces', preco: 12, ativo: true, disponivel: true },
  { id: 'torta', nome: 'Torta', categoria_id: 'doces', preco: 15, ativo: true, disponivel: false }
];

describe('CAF-000150: fallback por pares mais vendidos', () => {
  it('sugere o par mais vendido disponível e ignora esgotado e item já no carrinho', () => {
    const { itens } = obterSugestoesCarrinho({
      carrinho: [{ id: 'cafe', quantidade: 1 }],
      produtos,
      paresMaisVendidos: [{ produto_id: 'torta' }, { produto_id: 'cafe' }, { produto_id: 'bolo' }],
      limite: 1
    });

    expect(itens.map(i => [i.id, i._motivo])).toEqual([['bolo', 'pares_mais_vendidos']]);
  });
});

describe('CAF-000150: registro de exibição e aceite', () => {
  let rpc;

  beforeEach(() => {
    rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    window.cafeteriaSupabase = { rpc };
  });

  afterEach(() => {
    delete window.cafeteriaSupabase;
    vi.restoreAllMocks();
  });

  it('registra uma exibição por item, usando a regra do item ou a geral', async () => {
    await registrarEventoExibicao('totem', [{ id: 'bolo', _regraId: 7 }, { id: 'cafe' }, {}], 3);

    expect(rpc.mock.calls).toEqual([
      ['registrar_evento_cardapio', { p_canal: 'totem', p_tipo_evento: 'sugestao_exibida', p_produto_id: 'bolo', p_regra_id: 7 }],
      ['registrar_evento_cardapio', { p_canal: 'totem', p_tipo_evento: 'sugestao_exibida', p_produto_id: 'cafe', p_regra_id: 3 }]
    ]);
  });

  it('registra o aceite com canal padrão', async () => {
    await registrarEventoAceite(null, 'bolo');

    expect(rpc).toHaveBeenCalledWith('registrar_evento_cardapio', {
      p_canal: 'geral',
      p_tipo_evento: 'sugestao_aceita',
      p_produto_id: 'bolo',
      p_regra_id: null
    });
  });

  it('não propaga falha de rede ao cliente', async () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
    rpc.mockRejectedValue(new Error('offline'));

    await expect(registrarEventoExibicao('pdv', [{ id: 'bolo' }])).resolves.toBeUndefined();
    await expect(registrarEventoAceite('pdv', 'bolo')).resolves.toBeUndefined();
    expect(aviso).toHaveBeenCalledTimes(2);
  });

  it('não chama o banco sem produto ou sem cliente Supabase', async () => {
    await registrarEventoAceite('pdv', '');
    await registrarEventoExibicao('pdv', null);
    delete window.cafeteriaSupabase;
    await registrarEventoAceite('pdv', 'bolo');

    expect(rpc).not.toHaveBeenCalled();
  });
});
