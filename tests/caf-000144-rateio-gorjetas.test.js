// @vitest-environment happy-dom
/**
 * tests/caf-000144-rateio-gorjetas.test.js
 * CAF-000144 — Testes funcionais de gorjetas, rateio (Lei 13.419/2017),
 * caixa separado, CSV da folha seguro e gorjeta espontânea no PDV.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  LIMITES_RETENCAO_REGIME,
  validarRetencaoGorjeta,
  calcularTaxaCartaoGorjetaCents,
  alocarCentavosProporcional,
  calcularRateioGorjetas,
  gerarCsvFolhaGorjetas
} from '../js/utils/rateio-gorjetas.js';
import { calcularTotaisCaixaComGorjetas } from '../js/utils/caixa-calculos.js';
import { calcularFechamentoCents } from '../js/utils/conta-mesa.js';
import { normalizarTotaisResponse } from '../js/admin/caixa-admin.js';
import { estadoPDV, atualizarReferenciasDOM } from '../js/pdv/estado.js';
import { registrarFechamentoPDV } from '../js/pdv/fechamento.js';

describe('CAF-000144 — Validação de retenção e teto legal (CA04, CA05)', () => {
  it('CA04: recusa 25% no Simples Nacional e informa limite de 20%', () => {
    const res = validarRetencaoGorjeta({
      regimeTributario: 'simples',
      retencaoPercentual: 25,
      normaColetivaPreveRetencao: true
    });
    expect(res.valido).toBe(false);
    expect(res.limite).toBe(LIMITES_RETENCAO_REGIME.simples);
    expect(res.erro).toContain('20%');
  });

  it('aceita até 33% em demais regimes e recusa 34%', () => {
    expect(
      validarRetencaoGorjeta({
        regimeTributario: 'demais',
        retencaoPercentual: 33,
        normaColetivaPreveRetencao: true
      }).valido
    ).toBe(true);

    const acima = validarRetencaoGorjeta({
      regimeTributario: 'demais',
      retencaoPercentual: 34,
      normaColetivaPreveRetencao: true
    });
    expect(acima.valido).toBe(false);
    expect(acima.erro).toContain('33%');
  });

  it('recusa retenção negativa ou regime inválido', () => {
    expect(
      validarRetencaoGorjeta({
        regimeTributario: 'simples',
        retencaoPercentual: -5,
        normaColetivaPreveRetencao: true
      }).valido
    ).toBe(false);

    expect(
      validarRetencaoGorjeta({
        regimeTributario: 'invalido',
        retencaoPercentual: 10,
        normaColetivaPreveRetencao: true
      }).valido
    ).toBe(false);
  });

  it('CA05: norma coletiva desmarcada zera retenção efetiva mesmo com percentual salvo', () => {
    const res = calcularRateioGorjetas({
      lancamentos: [{ valor_centavos: 100000, taxa_cartao_centavos: 0 }],
      participantes: [{ colaborador_id: 'c1', nome: 'Ana', pontos: 1, ativo: true }],
      config: {
        regime_tributario: 'simples',
        norma_coletiva_preve_retencao: false,
        retencao_percentual: 20,
        criterio_rateio: 'pontos'
      }
    });
    expect(res.retencao_percentual_config).toBe(20);
    expect(res.retencao_percentual_efetivo).toBe(0);
    expect(res.total_retencao_centavos).toBe(0);
    expect(res.total_distribuivel_centavos).toBe(100000);
  });
});

describe('CAF-000144 — Rateio em centavos e arredondamento (CA06, CA07, CA11)', () => {
  it('CA06: R$ 1.000,00 com retenção de 20% e pontos 2/1/1 gera 400/200/200 e 200 retido', () => {
    const res = calcularRateioGorjetas({
      lancamentos: [{ valor_centavos: 100000, taxa_cartao_centavos: 0 }],
      participantes: [
        { colaborador_id: 'a', nome: 'Alice', cargo_nome: 'Garçom', pontos: 2, ativo: true },
        { colaborador_id: 'b', nome: 'Bruno', cargo_nome: 'Barista', pontos: 1, ativo: true },
        { colaborador_id: 'c', nome: 'Carla', cargo_nome: 'Cozinha', pontos: 1, ativo: true }
      ],
      config: {
        regime_tributario: 'simples',
        norma_coletiva_preve_retencao: true,
        retencao_percentual: 20,
        criterio_rateio: 'pontos'
      }
    });

    expect(res.total_retencao_centavos).toBe(20000);
    expect(res.total_distribuivel_centavos).toBe(80000);
    expect(res.itens.map((i) => i.valor_liquido_centavos)).toEqual([40000, 20000, 20000]);

    for (const it of res.itens) {
      expect(it.valor_bruto_centavos).toBe(
        it.taxa_cartao_centavos + it.retencao_centavos + it.valor_liquido_centavos
      );
    }
    const somaLiquido = res.itens.reduce((acc, i) => acc + i.valor_liquido_centavos, 0);
    expect(somaLiquido + res.total_retencao_centavos + res.total_taxa_descontada_centavos).toBe(
      res.total_bruto_centavos
    );
  });

  it('CA07: R$ 100,00 entre 3 pessoas em partes iguais soma exato (33,34 + 33,33 + 33,33) e registra centavo extra', () => {
    const res = calcularRateioGorjetas({
      lancamentos: [{ valor_centavos: 10000 }],
      participantes: [
        { colaborador_id: '1', nome: 'Ana', ativo: true },
        { colaborador_id: '2', nome: 'Beto', ativo: true },
        { colaborador_id: '3', nome: 'Caio', ativo: true }
      ],
      config: {
        regime_tributario: 'simples',
        norma_coletiva_preve_retencao: false,
        criterio_rateio: 'partes_iguais'
      }
    });

    expect(res.centavos_residuo).toBe(1);
    expect(res.residuo_colaborador_id).toBe('1');
    expect(res.itens.map((i) => i.valor_liquido_centavos)).toEqual([3334, 3333, 3333]);
    expect(res.itens.filter((i) => i.centavo_extra).length).toBe(1);
    expect(res.itens.reduce((acc, i) => acc + i.valor_liquido_centavos, 0)).toBe(10000);
  });

  it('suporta critério por horas trabalhadas e ignora lançamentos estornados', () => {
    const res = calcularRateioGorjetas({
      lancamentos: [
        { valor_centavos: 9000, estornado: false },
        { valor_centavos: 5000, estornado: true }
      ],
      participantes: [
        { colaborador_id: 'u1', nome: 'Eva', ativo: true },
        { colaborador_id: 'u2', nome: 'Gil', ativo: true },
        { colaborador_id: 'u3', nome: 'Ivo', ativo: true }
      ],
      horasPorColaborador: { u1: 20, u2: 10, u3: 0 },
      config: { criterio_rateio: 'horas' }
    });

    expect(res.total_bruto_centavos).toBe(9000);
    expect(res.itens.length).toBe(2);
    expect(res.itens.map((i) => i.valor_liquido_centavos)).toEqual([6000, 3000]);
  });

  it('lança erro quando há gorjetas mas nenhum participante elegível', () => {
    expect(() =>
      calcularRateioGorjetas({
        lancamentos: [{ valor_centavos: 1000 }],
        participantes: [],
        config: { criterio_rateio: 'partes_iguais' }
      })
    ).toThrow(/participante elegível/i);
  });

  it('alocarCentavosProporcional lida com lista vazia, total zero e pesos inválidos', () => {
    expect(alocarCentavosProporcional(1000, [])).toEqual({ cotas: [], residuo: 0, extras: [] });
    expect(alocarCentavosProporcional(0, [1, 2])).toEqual({
      cotas: [0, 0],
      residuo: 0,
      extras: [false, false]
    });
    expect(() => alocarCentavosProporcional(100, [0, 0])).toThrow(/maior que zero/i);
  });

  it('CA11: calcula R$ 0,30 de taxa proporcional sobre R$ 10,00 no crédito (3%) e só desconta se opção ligada', () => {
    expect(calcularTaxaCartaoGorjetaCents(1000, 3)).toBe(30);

    const semDesconto = calcularRateioGorjetas({
      lancamentos: [{ valor_centavos: 1000, taxa_cartao_percentual: 3 }],
      participantes: [{ colaborador_id: 'p1', nome: 'Ana', ativo: true }],
      config: { descontar_taxa_cartao: false, criterio_rateio: 'partes_iguais' }
    });
    expect(semDesconto.total_taxa_cartao_centavos).toBe(30);
    expect(semDesconto.total_taxa_descontada_centavos).toBe(0);
    expect(semDesconto.total_distribuivel_centavos).toBe(1000);

    const comDesconto = calcularRateioGorjetas({
      lancamentos: [{ valor_centavos: 1000, taxa_cartao_percentual: 3 }],
      participantes: [{ colaborador_id: 'p1', nome: 'Ana', ativo: true }],
      config: { descontar_taxa_cartao: true, criterio_rateio: 'partes_iguais' }
    });
    expect(comDesconto.total_taxa_cartao_centavos).toBe(30);
    expect(comDesconto.total_taxa_descontada_centavos).toBe(30);
    expect(comDesconto.total_distribuivel_centavos).toBe(970);
  });
});

describe('CAF-000144 — CSV da folha seguro contra injeção (CA09)', () => {
  it('CA09: neutraliza células iniciando com =, +, -, @ e inclui bruto, retenção e líquido', () => {
    const csv = gerarCsvFolhaGorjetas({
      periodo_inicio: '2026-11-01',
      periodo_fim: '2026-11-30',
      itens: [
        {
          colaborador_nome: '=CMD()',
          cargo_nome: '+Garçom',
          criterio: 'pontos',
          peso: 2,
          valor_bruto_centavos: 50000,
          taxa_cartao_centavos: 0,
          retencao_centavos: 10000,
          valor_liquido_centavos: 40000,
          centavo_extra: false
        },
        {
          colaborador_nome: '@Atacante',
          cargo_nome: '-Barista',
          criterio: 'pontos',
          peso: 1,
          valor_bruto_centavos: 25000,
          taxa_cartao_centavos: 0,
          retencao_centavos: 5000,
          valor_liquido_centavos: 20000,
          centavo_extra: true
        }
      ]
    });

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=CMD()");
    expect(csv).toContain("'+Garçom");
    expect(csv).toContain("'@Atacante");
    expect(csv).toContain("'-Barista");
    expect(csv).toContain('500,00;0,00;100,00;400,00;Não');
    expect(csv).toContain('250,00;0,00;50,00;200,00;Sim');
  });
});

describe('CAF-000144 — Separação no caixa (CA03)', () => {
  it('calcularTotaisCaixaComGorjetas mantém R$ 500 vendas e R$ 40 gorjetas separadas com gaveta = R$ 540', () => {
    const res = calcularTotaisCaixaComGorjetas({
      saldoInicial: 0,
      vendas: [{ forma_pagamento: 'dinheiro', valor: 500 }],
      gorjetas: [{ forma_pagamento: 'dinheiro', valor: 40 }],
      totalSuprimentos: 0,
      totalSangrias: 0
    });

    expect(res.vendasDinheiro).toBe(500);
    expect(res.gorjetasDinheiro).toBe(40);
    expect(res.dinheiroEsperadoGaveta).toBe(540);
  });

  it('normalizarTotaisResponse separa mapaVendas e mapaGorjetas e preserva total esperado da gaveta', () => {
    const parsed = normalizarTotaisResponse({
      fundo_troco: 0,
      suprimentos: 0,
      sangrias: 0,
      dinheiro_esperado: 540,
      total_gorjetas: 40,
      gorjetas_dinheiro: 40,
      itens: [
        {
          forma: 'dinheiro',
          total_vendas: 500,
          total_taxas: 0,
          total_liquido: 500,
          total_gorjetas: 40,
          total_gorjetas_taxa_cartao: 0
        }
      ]
    });

    expect(parsed.mapaVendas.dinheiro).toBe(500);
    expect(parsed.mapaGorjetas.dinheiro).toBe(40);
    expect(parsed.totalGorjetas).toBe(40);
    expect(parsed.dinheiroEsperado).toBe(540);
  });
});

describe('CAF-000144 — Gorjeta espontânea no PDV (CA10)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="modal-fechar-conta">
        <div id="fechar-conta-title"></div>
        <div id="fechar-conta-subtotal-lbl"></div>
        <div id="fechar-conta-div-taxa" class="hidden">
          <input type="checkbox" id="fechar-conta-taxa-check" />
          <span id="fechar-conta-taxa-perc-lbl"></span>
          <strong id="fechar-conta-taxa-val-lbl"></strong>
        </div>
        <div id="fechar-conta-div-gorjeta-esp">
          <strong id="fechar-conta-gorjeta-val-lbl">R$ 0,00</strong>
          <div id="fechar-conta-gorjeta-chips">
            <button type="button" data-gorjeta-perc="0" class="selected">0%</button>
            <button type="button" data-gorjeta-perc="5">5%</button>
            <button type="button" data-gorjeta-perc="10">10%</button>
            <button type="button" data-gorjeta-perc="outro">Outro</button>
          </div>
          <input type="number" id="fechar-conta-gorjeta-valor" class="hidden" />
        </div>
        <strong id="fechar-conta-total-lbl"></strong>
        <strong id="fechar-conta-ja-pago-lbl"></strong>
        <strong id="fechar-conta-a-pagar-lbl"></strong>
        <strong id="fechar-conta-falta-lbl"></strong>
        <select id="fechar-conta-modo"><option value="padrao">Padrão</option></select>
        <div id="fechar-conta-lista-partes"></div>
        <div id="fechar-conta-painel-pagamento"></div>
        <button type="button" id="modal-fechar-conta-confirmar">Confirmar</button>
      </div>
    `;
    window.escapeHtml = (s) => String(s ?? '');
    window.showToast = vi.fn();
    estadoPDV.configTaxaServico = { ativa: false, percentual: 10 };
    estadoPDV.currentPartes = [{ id: 1, nome: 'Parte Única', valor_devido: 50, pagamentos: [] }];
    estadoPDV.parteAtivaId = 1;
    estadoPDV.currentFechamento = {
      mesaCodigo: 'M01',
      pedidos: [{ id: 1, total: 50, status: 'entregue', status_pagamento: 'pendente', pedido_itens: [] }],
      subtotal: 50,
      descontoAplicado: 0,
      descontoMotivo: '',
      taxaServico: 0,
      gorjetaEspontanea: 0,
      gorjetaEspontaneaPerc: '0',
      totalConta: 50,
      jaPago: 0,
      aPagar: 50,
      pagamentos: [],
      valorRecebidoDinheiro: 0
    };
    estadoPDV.fn = { showToast: window.showToast };
    atualizarReferenciasDOM();
    registrarFechamentoPDV();
  });

  it('calcularFechamentoCents soma gorjeta espontânea sem alterar saldo ou taxa de serviço', () => {
    const res = calcularFechamentoCents({
      subtotalCents: 5000,
      taxaServicoPercent: 0,
      gorjetaEspontaneaCents: 500
    });
    expect(res.saldoCents).toBe(5000);
    expect(res.taxaServicoCents).toBe(0);
    expect(res.gorjetaEspontaneaCents).toBe(500);
    expect(res.totalCents).toBe(5500);
  });

  it('CA10: clicar em 10% no PDV sobre R$ 50,00 adiciona R$ 5,00 como gorjeta espontânea sem alterar itens', () => {
    const btn10 = document.querySelector('[data-gorjeta-perc="10"]');
    btn10.click();

    expect(estadoPDV.currentFechamento.subtotal).toBe(50);
    expect(estadoPDV.currentFechamento.taxaServico).toBe(0);
    expect(estadoPDV.currentFechamento.gorjetaEspontanea).toBe(5);
    expect(estadoPDV.currentFechamento.totalConta).toBe(55);
    expect(document.getElementById('fechar-conta-gorjeta-val-lbl').textContent).toBe('R$ 5,00');
    expect(document.getElementById('fechar-conta-total-lbl').textContent).toBe('R$ 55,00');
  });

  it('opção Outro aplica valor livre de gorjeta espontânea', () => {
    const btnOutro = document.querySelector('[data-gorjeta-perc="outro"]');
    btnOutro.click();
    const input = document.getElementById('fechar-conta-gorjeta-valor');
    expect(input.classList.contains('hidden')).toBe(false);
    input.value = '7.50';
    input.dispatchEvent(new Event('input'));

    expect(estadoPDV.currentFechamento.gorjetaEspontanea).toBe(7.5);
    expect(estadoPDV.currentFechamento.totalConta).toBe(57.5);
  });
});
