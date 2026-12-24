import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import {
  parseNFe, cnpjValido, chaveAcessoValida, ratearCustos, converterItem, planejarDespesas,
  fatorPadrao, sugerirInsumo, LIMITE_XML_BYTES, NAO_ESTOCAR
} from '../js/utils/nfe-parser.js';

/**
 * CAF-000155 — Entrada de estoque pelo XML da NF-e de compra (XML sintético).
 */

const XML = fs.readFileSync(path.resolve('tests/fixtures/nfe-compra-sintetica.xml'), 'utf8');
const CHAVE = '43261211222333000181550010000001051123456784';

describe('CAF-000155 — leitura da NF-e (CT01)', () => {
  it('CA01: lê emitente, número, data, total, 15 itens, lotes e duplicatas', () => {
    const nota = parseNFe(XML);
    expect(nota).toMatchObject({
      chave: CHAVE, numero: 105, serie: 1, dataEmissao: '2026-12-10',
      emitente: { cnpj: '11222333000181', nome: 'LATICINIO FICTICIO & CIA LTDA' },
      destinatarioCnpj: '99888777000100', totalCentavos: 131800, totalProdutosCentavos: 131800,
      semProtocolo: false
    });
    expect(nota.itens).toHaveLength(15);
    expect(nota.itens[0]).toMatchObject({
      codigo: 'P001', ean: '', unidade: 'CX', quantidade: 3, valorUnitario: 60, valorCentavos: 18000,
      lotes: [
        { lote: 'L1', validade: '2027-03-01', quantidade: 1 },
        { lote: 'L2', validade: '2027-04-01', quantidade: 2 }
      ]
    });
    expect(nota.itens[1].ean).toBe('0000000000017');
    expect(nota.duplicatas).toEqual([
      { numero: '001', vencimento: '2026-12-25', valorCentavos: 65900 },
      { numero: '002', vencimento: '2027-01-09', valorCentavos: 65900 }
    ]);
  });

  it.each([
    ['DTD externo', XML.replace('?>', '?><!DOCTYPE nfeProc SYSTEM "http://exemplo.invalid/x.dtd">'), /DTD ou entidades/],
    ['entidade', XML.replace('?>', '?><!ENTITY x SYSTEM "file:///etc/passwd">'), /DTD ou entidades/],
    ['mais de 1 MB', XML + ' '.repeat(LIMITE_XML_BYTES), /1 MB/],
    ['não é XML', 'isto não é um XML', /não é um XML válido|não é uma NF-e/],
    ['outro XML', '<?xml version="1.0"?><pedido><item/></pedido>', /não é uma NF-e/],
    ['cupom modelo 65', XML.replace('<mod>55</mod>', '<mod>65</mod>'), /NFC-e/],
    ['homologação', XML.replace('<tpAmb>1</tpAmb><finNFe>', '<tpAmb>2</tpAmb><finNFe>'), /homologação/],
    ['devolução', XML.replace('<finNFe>1</finNFe>', '<finNFe>4</finNFe>'), /devolução/],
    ['não autorizada', XML.replace('<cStat>100</cStat>', '<cStat>110</cStat>'), /não está autorizada/],
    ['chave adulterada', XML.replaceAll(CHAVE, CHAVE.slice(0, 43) + '0'), /Chave de acesso inválida/],
    ['valor não numérico', XML.replace('<vProd>180.00</vProd>', '<vProd>180,00</vProd>'), /Item 1: valor/]
  ])('CA02: recusa %s', (_nome, xml, motivo) => {
    expect(() => parseNFe(xml)).toThrow(motivo);
  });

  it('valida CNPJ (inclusive alfanumérico) e chave de acesso', () => {
    expect(cnpjValido('11.222.333/0001-81')).toBe(true);
    expect(cnpjValido('12.ABC.345/01DE-35')).toBe(true);
    expect(cnpjValido('11.222.333/0001-82')).toBe(false);
    expect(cnpjValido('00000000000000')).toBe(false);
    expect(chaveAcessoValida(CHAVE)).toBe(true);
    expect(chaveAcessoValida(CHAVE.slice(1))).toBe(false);
  });
});

describe('CAF-000155 — contas da entrada (CT04)', () => {
  it('CA06: 3 caixas de R$ 60,00 com fator 12 viram 36 L a R$ 5,00', () => {
    expect(converterItem(3, 12, 18000)).toEqual({ fator: 12, quantidade: 36, custoUnitario: 5 });
    expect(converterItem(3, '', 18000)).toBeNull();
  });

  it('rateia a diferença sem sobrar centavo, só quando pedido', () => {
    const itens = [1, 2, 3].map(() => ({ valorCentavos: 1000, compoeTotal: true }));
    expect(ratearCustos(itens, 3100, false)).toEqual([1000, 1000, 1000]);
    expect(ratearCustos(itens, 3100, true).reduce((a, b) => a + b)).toBe(3100);
    expect(ratearCustos(itens, 2900, true).reduce((a, b) => a + b)).toBe(2900);
  });

  it('RNF03: as parcelas somam exatamente o total', () => {
    const base = { totalCentavos: 60000, dataEmissao: '2026-12-10' };
    expect(planejarDespesas({ ...base, vencimentoAvista: '2026-12-20' }).parcelas)
      .toEqual([{ vencimento: '2026-12-20', valorCentavos: 60000 }]);
    expect(planejarDespesas({ ...base, duplicatas: [{ vencimento: '2027-01-09', valorCentavos: 50000 }] }).parcelas)
      .toEqual([{ vencimento: '2027-01-09', valorCentavos: 50000 }, { vencimento: '2026-12-10', valorCentavos: 10000 }]);
    expect(planejarDespesas({ ...base, duplicatas: [{ vencimento: '2027-01-09', valorCentavos: 70000 }] }).erro).toBeTruthy();
  });

  it('sugere por código de barras ou nome, e não inventa fator de caixa', () => {
    const insumos = [
      { id: 1, nome: 'Leite integral', unidade: 'l' },
      { id: 2, nome: 'Grãos especiais', unidade: 'kg', codigo_barras: '0000000000017' }
    ];
    expect(sugerirInsumo({ ean: '0000000000017', descricao: 'qualquer' }, insumos)).toMatchObject({ id: 2 });
    expect(sugerirInsumo({ ean: '', descricao: 'LEITE INT 1L CX12' }, insumos)).toMatchObject({ id: 1 });
    expect(sugerirInsumo({ ean: '', descricao: 'DETERGENTE' }, insumos)).toBeNull();
    expect(fatorPadrao('CX', 'l')).toBe('');
    expect(fatorPadrao('KG', 'g')).toBe(1000);
    expect(fatorPadrao('UN', 'un')).toBe(1);
  });
});

// ── Tela do Admin ──────────────────────────────────────────────────────
const FORA_DO_TESTE = ['js/admin/auth.js', 'js/utils/error-reporter.js', 'js/sw-register.js'];
const $ = sel => document.querySelector(sel);
let harness;

const INSUMOS = [
  { id: 1, nome: 'Leite integral', unidade: 'l', quantidade: 0, custo_medio: 0, ativo: true },
  { id: 2, nome: 'Café em grãos', unidade: 'kg', quantidade: 0, custo_medio: 0, ativo: true }
];

async function abrirAdmin({ cnpj = '99888777000100', consulta, importar } = {}) {
  window.history.replaceState(null, '', '/admin.html');
  const supabase = createSupabaseMock(
    {
      estoque_itens: INSUMOS.map(i => ({ ...i })),
      configuracoes_sistema: cnpj ? [{ chave: 'nfe_compra_cnpj', valor: cnpj }] : [],
      nfe_compras: []
    },
    {
      rpcHandlers: {
        consultar_nfe_compra: () => ({ data: consulta || { ja_importada: null, fornecedor: null, mapa: [] }, error: null }),
        importar_nfe_compra: importar || (() => ({ data: { itens_estocados: 2, despesas: 2 }, error: null }))
      }
    }
  );
  const storage = {
    upload: vi.fn(async () => ({ data: {}, error: null })),
    remove: vi.fn(async () => ({ data: [], error: null }))
  };
  supabase.storage = { from: vi.fn(() => storage) };
  harness = createPageHarness('admin.html', { supabase });
  await harness.carregarScriptsDaPagina(src => !FORA_DO_TESTE.includes(src));
  const ui = window.cafeteriaAdmin;
  ui.session = { isLoggedIn: true, isAdmin: true, user: { id: 'u1' } };
  harness.clicar('#btn-estoque-importar-nfe');
  await harness.aguardarRender(40);
  return { ui, supabase, storage };
}

async function escolherArquivo(conteudo, tamanho) {
  const campo = $('#nfe-arquivo');
  const arquivo = new window.Blob([conteudo], { type: 'text/xml' });
  Object.defineProperty(arquivo, 'size', { value: tamanho ?? conteudo.length });
  Object.defineProperty(campo, 'files', { value: [arquivo], configurable: true });
  campo.dispatchEvent(new Event('change', { bubbles: true }));
  await harness.aguardarRender(60);
}

const linhas = () => Array.from(document.querySelectorAll('.nfe-item'));
function ligar(linha, destino, fator) {
  const select = linha.querySelector('select');
  select.value = destino;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  if (fator !== undefined) harness.preencher(linha.querySelector('.nfe-item__fator'), String(fator));
}
const chamadas = nome => harness.rpcCalls.filter(c => c.fnName === nome);

afterEach(() => {
  harness?.cleanup();
  harness = null;
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('CAF-000155 — importação no Admin (CT02, CT08)', () => {
  it('sem CNPJ configurado fica bloqueada e diz onde preencher', async () => {
    await abrirAdmin({ cnpj: null });
    expect($('#nfe-upload').hidden).toBe(true);
    expect($('#nfe-bloqueio').textContent).toContain('Configurações');
    expect($('#btn-confirmar-nfe').disabled).toBe(true);
  });

  it('CA11: nota para outro CNPJ é recusada sem chamar o servidor', async () => {
    await abrirAdmin({ cnpj: '12345678000195' });
    await escolherArquivo(XML);
    expect($('#nfe-erro').textContent).toContain('outro CNPJ');
    expect($('#nfe-previa').hidden).toBe(true);
    expect(chamadas('consultar_nfe_compra')).toHaveLength(0);
  });

  it('CA02: arquivo acima de 1 MB é recusado antes de ser lido', async () => {
    await abrirAdmin();
    await escolherArquivo(XML, LIMITE_XML_BYTES + 1);
    expect($('#nfe-erro').textContent).toContain('1 MB');
  });

  it('CA10: nota já importada mostra quando e por quem', async () => {
    await abrirAdmin({ consulta: { ja_importada: { importado_em: '2026-12-11T13:00:00Z', importado_por_nome: 'Gerente' }, mapa: [] } });
    await escolherArquivo(XML);
    expect($('#nfe-erro').textContent).toMatch(/já importada em 11\/12\/2026.*Gerente/);
    expect($('#btn-confirmar-nfe').disabled).toBe(true);
  });

  it('CA01/RNF01: mostra os 15 itens e escapa o texto do XML', async () => {
    await abrirAdmin();
    await escolherArquivo(XML.replace('<xProd>DETERGENTE NEUTRO</xProd>', '<xProd>&lt;img src=x onerror=alert(1)&gt;</xProd>'));
    expect(linhas()).toHaveLength(15);
    expect($('#nfe-cabecalho').textContent).toContain('LATICINIO FICTICIO & CIA LTDA');
    expect($('#nfe-cabecalho').textContent).toContain('será cadastrado');
    expect($('#nfe-itens').querySelector('img')).toBeNull();
    expect(linhas()[14].textContent).toContain('<img src=x onerror=alert(1)>');
    expect($('#nfe-despesas').querySelectorAll('li')).toHaveLength(2);
  });

  it('CA05: aplica o de-para do fornecedor sem ação do usuário', async () => {
    await abrirAdmin({
      consulta: {
        ja_importada: null,
        fornecedor: { id: 'f1', nome: 'Laticínio' },
        mapa: [
          { codigo_produto: 'P001', estoque_item_id: 1, nao_estocar: false, fator_conversao: 12, unidade_nota: 'CX' },
          { codigo_produto: 'P015', estoque_item_id: null, nao_estocar: true, fator_conversao: 1, unidade_nota: 'UN' }
        ]
      }
    });
    await escolherArquivo(XML);
    const [primeira] = linhas();
    expect(primeira.querySelector('select').value).toBe('1');
    expect(primeira.querySelector('.nfe-item__fator').value).toBe('12');
    expect(primeira.textContent).toContain('36 l');
    expect(linhas()[14].querySelector('select').value).toBe(NAO_ESTOCAR);
  });

  it('não confirma com item sem destino; depois anexa o XML e envia centavos e fatores (CA03, CA07)', async () => {
    const { ui, storage } = await abrirAdmin();
    await escolherArquivo(XML);
    linhas().forEach(l => ligar(l, ''));
    harness.clicar('#btn-confirmar-nfe');
    await harness.aguardarRender();
    expect($('#nfe-erro').textContent).toContain('Faltam insumo ou fator');
    expect(storage.upload).not.toHaveBeenCalled();

    linhas().forEach(l => ligar(l, NAO_ESTOCAR));
    ligar(linhas()[0], '1', 12);
    ligar(linhas()[1], '2', 1);
    ui.confirm = vi.fn(async () => true);
    harness.clicar('#btn-confirmar-nfe');
    await harness.aguardarRender(60);

    expect(ui.confirm.mock.calls[0][0].msg).toContain('será cadastrado');
    const caminho = storage.upload.mock.calls[0][0];
    expect(caminho).toMatch(new RegExp(`^${CHAVE}/\\d+\\.xml$`));
    const enviado = chamadas('importar_nfe_compra')[0].args.p_payload;
    expect(enviado).toMatchObject({
      chave_acesso: CHAVE, xml_path: caminho, criar_fornecedor: true,
      destinatario_cnpj: '99888777000100', total_centavos: 131800
    });
    expect(enviado.itens[0]).toMatchObject({ estoque_item_id: 1, fator: 12, valor_centavos: 18000, nao_estocar: false });
    expect(enviado.itens[14]).toMatchObject({ nao_estocar: true, estoque_item_id: null });
    expect($('#modal-nfe-compra-overlay').classList.contains('open')).toBe(false);
  });

  it('CA09: falha no servidor destaca o item e remove o XML órfão', async () => {
    const { ui, storage } = await abrirAdmin({
      importar: () => ({ data: null, error: { message: 'Item 2 (CAFE): o insumo "Café" está desativado.', details: 'item:2' } })
    });
    await escolherArquivo(XML);
    linhas().forEach(l => ligar(l, NAO_ESTOCAR));
    ui.confirm = vi.fn(async () => true);
    harness.clicar('#btn-confirmar-nfe');
    await harness.aguardarRender(60);

    expect($('#nfe-erro').textContent).toContain('Nada foi gravado');
    expect(linhas()[1].classList.contains('nfe-item--erro')).toBe(true);
    expect(storage.remove).toHaveBeenCalledWith([storage.upload.mock.calls[0][0]]);
  });

  it('salva o CNPJ só quando é válido', async () => {
    const { supabase } = await abrirAdmin({ cnpj: null });
    await window.renderConfigNfeCompra();
    expect($('#config-nfe-compra-cnpj').value).toBe('');

    harness.preencher('#config-nfe-compra-cnpj', '11.222.333/0001-99');
    harness.clicar('#btn-salvar-config-nfe-compra');
    await harness.aguardarRender();
    expect(supabase._tables.configuracoes_sistema).toHaveLength(0);

    harness.preencher('#config-nfe-compra-cnpj', '11.222.333/0001-81');
    harness.clicar('#btn-salvar-config-nfe-compra');
    await harness.aguardarRender();
    expect(supabase._tables.configuracoes_sistema[0]).toMatchObject({ chave: 'nfe_compra_cnpj', valor: '11222333000181' });
  });
});
