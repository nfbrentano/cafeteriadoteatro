import { describe, it, expect, afterEach, vi } from 'vitest';
import '../js/pix-brcode.js';

/** CAF-000141 RF10 — caminhos do gerador de Pix que só apareciam em produção. */

const pix = () => window.cafeteriaPix;
const UUID = '123e4567-e89b-12d3-a456-426614174000';
const CONFIG = {
  chave: 'caixa@teatro.com.br', tipoChave: 'email', recebedor: 'Cafeteria', cidade: 'Lajeado',
  dinamicoAtivo: true, pspProvedor: 'sandbox', expiracaoTotemMin: 10, expiracaoPdvMin: 12, expiracaoOnlineMin: 30
};
const qrcodeOriginal = window.qrcode;
const configurar = extras => pix().atualizarCacheConfigPix({ ...CONFIG, ...extras });

afterEach(() => {
  delete window.cafeteriaSupabase;
  window.qrcode = qrcodeOriginal;
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Chave Pix sem tipo confirmado (regra antiga)', () => {
  it.each([
    ['', ''],
    ['   ', ''],
    ['Caixa@Teatro.com', 'caixa@teatro.com'],
    [UUID.toUpperCase(), UUID],
    ['+55 (51) 99999-0000', '+5551999990000'],
    ['11.222.333/0001-81', '11222333000181'],
    ['529.982.247-25', '52998224725'],
    ['(51) 99999-0000', '+5551999990000'],
    ['51 8999-90000', '51899990000'],
    ['5133330000', '+555133330000'],
    ['5551999990000', '+5551999990000'],
    ['12345', '12345']
  ])('normaliza %j como %j', (entrada, esperado) => {
    expect(pix().normalizarChavePix(entrada)).toBe(esperado);
  });

  it('recusa payload sem chave ou com chave fora do tipo', () => {
    expect(pix().gerarPayloadPix({ chave: '' })).toEqual({ ok: false, erro: 'Chave Pix não configurada.' });
    expect(pix().gerarPayload({ chave: '123', tipo: 'cpf', nomeRecebedor: 'X' }).ok).toBe(false);
    expect(pix().gerarPayload({ chave: 'a@b.co', nomeRecebedor: 'Zé Café', valor: 0 }).recebedor).toBe('ZE CAFE');
  });

  it('não decodifica código curto, adulterado ou truncado', () => {
    const { payload } = pix().gerarPayloadPix({ chave: 'a@b.co', valor: 5, txid: 'ABC' });
    expect(pix().decodificarPayloadPix(payload)).toMatchObject({ chave: 'a@b.co', valor: 5, txid: 'ABC' });
    expect(pix().decodificarPayloadPix(`${payload}0`)).toBeNull();
    expect(pix().decodificarPayloadPix('123')).toBeNull();
    const truncado = '0099abc';
    expect(pix().decodificarPayloadPix(truncado + pix().crc16CCITT(truncado))).toBeNull();
  });
});

describe('QR Code', () => {
  it('devolve vazio sem biblioteca ou quando ela falha', () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    window.qrcode = () => { throw new Error('falhou'); };
    expect(pix().gerarQrSvg('x')).toBe('');
    expect(pix().gerarQrDataUrl('x')).toBe('');
    expect(erro).toHaveBeenCalledTimes(2);
    window.qrcode = undefined;
    expect(pix().gerarQrSvg('x')).toBe('');
    expect(pix().gerarQrDataUrl('x')).toBe('');
  });

  it('gera SVG e data URL pela biblioteca', () => {
    window.qrcode = () => ({ addData() {}, make() {}, createSvgTag: () => '<svg></svg>', createDataURL: () => 'data:x' });
    expect(pix().gerarQrSvg('x')).toBe('<svg></svg>');
    expect(pix().gerarQrDataUrl('x')).toBe('data:x');
  });
});

describe('Configuração do Pix', () => {
  it('lê do banco, converte os valores e guarda para uso offline', async () => {
    const data = [
      ['pix_chave', '"caixa@teatro.com.br"'], ['pix_tipo_chave', 'email'], ['pix_nome_recebedor', 'Café'],
      ['pix_cidade', 'Lajeado'], ['pix_imprimir_na_conta', false], ['pix_dinamico_ativo', 'false'],
      ['pix_psp_provedor', 'ASAAS'], ['pix_exigir_pagamento_kds', 'NUNCA'],
      ['pix_expiracao_totem_min', 5], ['pix_expiracao_pdv_min', 'abc'], ['pix_expiracao_online_min', 45]
    ].map(([chave, valor]) => ({ chave, valor }));
    window.cafeteriaSupabase = { from: () => ({ select: () => ({ in: async () => ({ data }) }) }) };

    const cfg = await pix().obterConfigPix(true);

    expect(cfg).toMatchObject({
      chave: 'caixa@teatro.com.br', recebedor: 'Café', imprimirNaConta: false, dinamicoAtivo: false,
      pspProvedor: 'asaas', exigirPagamentoKds: 'nunca', expiracaoTotemMin: 5, expiracaoPdvMin: 10, expiracaoOnlineMin: 45
    });
    expect(JSON.parse(localStorage.getItem('cafeteria_pix_config_v1')).chave).toBe('caixa@teatro.com.br');
  });

  it('mantém o cache quando a leitura falha', async () => {
    configurar();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.cafeteriaSupabase = { from: () => { throw new Error('rede'); } };

    expect((await pix().obterConfigPix(true)).chave).toBe(CONFIG.chave);
  });
});

describe('Cobrança dinâmica', () => {
  const resposta = { txid: 'TX1', brcode: 'BR', cobranca_id: 7, valor: 10 };

  it('usa a edge function quando o cliente tem', async () => {
    configurar();
    const invoke = vi.fn(async () => ({ data: resposta }));
    window.cafeteriaSupabase = { functions: { invoke } };

    const r = await pix().criarCobrancaDinamica({ valor: 10, canal: 'pdv', mesaCodigo: 'M01' });

    expect(r).toMatchObject({ modo: 'dinamico', txid: 'TX1', payload: 'BR', cobrancaId: 7, expiracaoMin: 12 });
    expect(invoke.mock.calls[0][1].body.expiracao_min).toBe(12);
  });

  it('usa a RPC sem edge function', async () => {
    configurar();
    const rpc = vi.fn(async () => ({ data: resposta }));
    window.cafeteriaSupabase = { rpc };

    const r = await pix().criarCobrancaDinamica({ valor: 10, canal: 'online' });

    expect(r.modo).toBe('dinamico');
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_canal: 'online', p_expiracao_min: 30 });
  });

  it.each([
    ['erro do PSP', { functions: { invoke: async () => ({ error: new Error('PSP fora') }) } }, 'PSP fora'],
    ['erro da RPC', { rpc: async () => ({ error: new Error('sem permissão') }) }, 'sem permissão'],
    ['resposta sem txid', { rpc: async () => ({ data: { sucesso: false, erro: 'recusado' } }) }, 'recusado'],
    ['cliente sem suporte', {}, 'Cliente Supabase sem suporte a cobrança dinâmica'],
    ['demora demais', { rpc: () => new Promise(() => {}) }, 'TIMEOUT_PSP']
  ])('cai para o QR estático em caso de %s', async (_caso, cliente, erro) => {
    configurar();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.cafeteriaSupabase = cliente;

    const r = await pix().criarCobrancaDinamica({ valor: 10, timeoutMs: 5 });

    expect(r).toMatchObject({ modo: 'estatico', fallback: true, ok: true, erro });
    expect(pix().decodificarPayloadPix(r.payload).valor).toBe(10);
  });

  it('nem chama o PSP com o Pix dinâmico desligado', async () => {
    configurar({ dinamicoAtivo: false });
    const rpc = vi.fn();
    window.cafeteriaSupabase = { rpc };

    expect((await pix().criarCobrancaDinamica({ valor: 10 })).modo).toBe('estatico');
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('Acompanhamento da cobrança', () => {
  function cliente(linha = null) {
    const ouvintes = {};
    const canal = {
      on: (_tipo, filtro, cb) => { ouvintes[filtro.table] = cb; return canal; },
      subscribe: vi.fn(),
      unsubscribe: vi.fn()
    };
    window.cafeteriaSupabase = {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: linha }) }) }) }),
      channel: () => canal
    };
    return { canal, ouvintes };
  }

  const retornos = () => ({ onPago: vi.fn(), onExpirada: vi.fn(), onDivergente: vi.fn(), onTick: vi.fn() });

  it.each([
    ['pago', 'onPago'],
    ['cancelada', 'onExpirada'],
    ['divergente', 'onDivergente']
  ])('avisa uma única vez quando a consulta devolve %s', async (status, retorno) => {
    vi.useFakeTimers();
    const { canal } = cliente({ txid: 'TX', status });
    const cb = retornos();

    const monitor = pix().monitorarCobrancaPix({ txid: 'TX', ...cb });
    await vi.advanceTimersByTimeAsync(10000);

    expect(cb[retorno]).toHaveBeenCalledTimes(1);
    expect(canal.unsubscribe).toHaveBeenCalled();
    expect(await monitor.verificarAgora()).toBeNull();
  });

  it('conta o tempo e expira no prazo', async () => {
    vi.useFakeTimers();
    cliente();
    const cb = retornos();

    pix().monitorarCobrancaPix({ txid: 'TX', expiraEm: new Date(Date.now() + 2000).toISOString(), ...cb });
    await vi.advanceTimersByTimeAsync(3000);

    expect(cb.onTick.mock.calls[0][0]).toEqual({ segundosRestantes: 2, formatado: '00:02' });
    expect(cb.onExpirada).toHaveBeenCalledWith({ txid: 'TX', status: 'expirada' });
  });

  it('confirma pelo aviso em tempo real da cobrança ou do pedido', () => {
    const { ouvintes } = cliente();
    const cb = retornos();
    pix().monitorarCobrancaPix({ txid: 'TX', pedidoId: 9, ...cb });

    ouvintes.pix_cobrancas({ new: { status: 'pendente' } });
    ouvintes.pedidos({ new: { status_pagamento: 'pago', forma_pagamento: 'dinheiro' } });
    expect(cb.onPago).not.toHaveBeenCalled();
    ouvintes.pedidos({ new: { status_pagamento: 'pago', forma_pagamento: 'pix' } });
    ouvintes.pix_cobrancas({ new: { status: 'pago' } });

    expect(cb.onPago).toHaveBeenCalledTimes(1);
  });
});

describe('Copiar código e tela do cliente', () => {
  it('copia, mostra a confirmação no botão e devolve o texto original', async () => {
    vi.useFakeTimers();
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const botao = document.createElement('button');
    botao.textContent = 'Copiar';

    expect(await pix().copiarCodigoPix('BR', botao)).toBe(true);
    expect(botao.textContent).toContain('Copiado');
    await vi.advanceTimersByTimeAsync(2300);
    expect(botao.textContent).toBe('Copiar');
    expect(await pix().copiarCodigoPix('')).toBe(false);
  });

  it('informa a falha da área de transferência', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('negado'));
    expect(await pix().copiarCodigoPix('BR')).toBe(false);
  });

  it('copia por campo temporário quando não há API de área de transferência', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    document.execCommand = vi.fn(() => true);
    try {
      expect(await pix().copiarCodigoPix('BR')).toBe(true);
      expect(document.execCommand).toHaveBeenCalledWith('copy');
      expect(document.querySelector('textarea')).toBeNull();
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete navigator.clipboard;
      delete document.execCommand;
    }
  });

  it('abre o QR com valor, copia e fecha', async () => {
    configurar();
    const escrever = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();

    await pix().abrirModalClienteTelaCheia({ valor: 10, txid: 'T1', subtitulo: 'Mesa 1' });
    const tela = document.getElementById('pix-fullscreen-modal');

    expect(tela.textContent).toContain('Mesa 1');
    tela.querySelector('#btn-copiar-pix-fullscreen').click();
    expect(escrever).toHaveBeenCalled();
    tela.querySelector('#btn-fechar-pix-fullscreen').click();
    expect(tela.style.display).toBe('none');
  });

  it('avisa quando a chave não está configurada', async () => {
    configurar({ chave: '', tipoChave: '' });
    await pix().abrirModalClienteTelaCheia({ valor: 10 });
    expect(document.getElementById('pix-fullscreen-modal').textContent).toContain('Chave Pix não configurada');
  });
});
