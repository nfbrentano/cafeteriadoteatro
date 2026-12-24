/**
 * CAF-000155 — Leitura da NF-e de compra (modelo 55, layout 4.00) e contas da entrada.
 * O XML é entrada não confiável: só é lido com DOMParser, sem DTD nem entidades,
 * e tudo que sai daqui é texto ou número (quem exibe faz o escape).
 * O servidor (importar_nfe_compra) refaz conversão, rateio e parcelas.
 */

export const LIMITE_XML_BYTES = 1024 * 1024;
const NS_NFE = 'http://www.portalfiscal.inf.br/nfe';
export const NAO_ESTOCAR = '__nao_estocar__';

export class ErroNFe extends Error {}

function recusar(mensagem) {
  throw new ErroNFe(mensagem);
}

export function normalizarCnpj(valor) {
  return String(valor || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
}

function digitoModulo11(base) {
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += (base.charCodeAt(i) - 48) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const dv = 11 - (soma % 11);
  return dv >= 10 ? 0 : dv;
}

/** CNPJ numérico ou alfanumérico, com os dois dígitos verificadores. */
export function cnpjValido(valor) {
  const cnpj = normalizarCnpj(valor);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
  return digitoModulo11(cnpj.slice(0, 12)) === Number(cnpj[12])
    && digitoModulo11(cnpj.slice(0, 13)) === Number(cnpj[13]);
}

export function formatarCnpj(valor) {
  const c = normalizarCnpj(valor);
  if (c.length !== 14) return c;
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}

export function chaveAcessoValida(chave) {
  return /^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$/.test(chave || '')
    && digitoModulo11(chave.slice(0, 43)) === Number(chave[43]);
}

// ── Leitura do XML ────────────────────────────────────────────────────
const filhos = (el, nome) => Array.from(el?.children || []).filter(f => f.localName === nome);
const filho = (el, nome) => filhos(el, nome)[0] || null;

function texto(el, caminho, maximo = 200) {
  const alvo = caminho.split('/').reduce(filho, el);
  return (alvo?.textContent || '').trim().slice(0, maximo);
}

function numero(el, caminho, rotulo, { obrigatorio = true } = {}) {
  const bruto = texto(el, caminho, 40);
  if (!bruto && !obrigatorio) return 0;
  if (!/^\d{1,13}(\.\d{1,10})?$/.test(bruto)) recusar(`${rotulo} ausente ou inválido no XML.`);
  return Number(bruto);
}

const centavos = valor => Math.round(valor * 100);

function data(valor) {
  const dia = String(valor || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) && !Number.isNaN(Date.parse(`${dia}T00:00:00Z`)) ? dia : '';
}

function lerItem(det, indice) {
  const prod = filho(det, 'prod');
  const n = Number(det.getAttribute('nItem')) || indice + 1;
  const rotulo = `Item ${n}`;
  const ean = texto(prod, 'cEAN', 20);
  const item = {
    n,
    codigo: texto(prod, 'cProd', 60),
    ean: /^\d{8,14}$/.test(ean) ? ean : '',
    descricao: texto(prod, 'xProd', 120),
    unidade: texto(prod, 'uCom', 6),
    quantidade: numero(prod, 'qCom', `${rotulo}: quantidade`),
    valorUnitario: numero(prod, 'vUnCom', `${rotulo}: valor unitário`),
    valorCentavos: centavos(numero(prod, 'vProd', `${rotulo}: valor`)),
    compoeTotal: texto(prod, 'indTot', 1) !== '0',
    lotes: filhos(prod, 'rastro').map(rastro => ({
      lote: texto(rastro, 'nLote', 60),
      validade: data(texto(rastro, 'dVal', 10)),
      quantidade: numero(rastro, 'qLote', `${rotulo}: quantidade do lote`, { obrigatorio: false })
    }))
  };
  if (!item.codigo || item.quantidade <= 0) recusar(`${rotulo}: código ou quantidade ausente no XML.`);
  return item;
}

/**
 * @param {string} xml conteúdo do arquivo
 * @returns {object} cabeçalho, itens e duplicatas (dinheiro em centavos)
 */
export function parseNFe(xml, { DOMParser: Leitor = globalThis.DOMParser } = {}) {
  if (typeof xml !== 'string' || !xml.trim()) recusar('Arquivo vazio.');
  if (new TextEncoder().encode(xml).length > LIMITE_XML_BYTES) recusar('O arquivo passa de 1 MB.');
  if (/<!(DOCTYPE|ENTITY)/i.test(xml)) recusar('XML com DTD ou entidades não é aceito.');

  const doc = new Leitor().parseFromString(xml.replace(/^\uFEFF/, ''), 'application/xml');
  const raiz = doc?.documentElement;
  if (!raiz || doc.getElementsByTagName('parsererror').length) recusar('O arquivo não é um XML válido.');

  const nfe = raiz.localName === 'nfeProc' ? filho(raiz, 'NFe') : raiz.localName === 'NFe' ? raiz : null;
  const inf = filho(nfe, 'infNFe');
  if (!inf || raiz.namespaceURI !== NS_NFE) recusar('O arquivo não é uma NF-e.');
  if (inf.getAttribute('versao') !== '4.00') recusar('Só é aceita NF-e no layout 4.00.');

  const ide = filho(inf, 'ide');
  const modelo = texto(ide, 'mod', 2);
  if (modelo === '65') recusar('Este é um cupom (NFC-e). Só a NF-e modelo 55 é aceita.');
  if (modelo !== '55') recusar('Só a NF-e modelo 55 é aceita.');
  if (texto(ide, 'tpAmb', 1) === '2') recusar('NF-e de homologação (teste) não tem valor fiscal.');
  if ((texto(ide, 'finNFe', 1) || '1') !== '1') {
    recusar('Só a NF-e normal de venda é aceita (esta é complementar, de ajuste ou de devolução).');
  }

  const chave = String(inf.getAttribute('Id') || '').replace(/^NFe/, '');
  if (!chaveAcessoValida(chave)) recusar('Chave de acesso inválida.');

  const protocolo = filho(filho(raiz, 'protNFe'), 'infProt');
  if (protocolo) {
    if (!['100', '150'].includes(texto(protocolo, 'cStat', 3))) recusar('Esta NF-e não está autorizada pela SEFAZ.');
    if (texto(protocolo, 'chNFe', 44) !== chave) recusar('O protocolo de autorização é de outra nota.');
  }

  const emit = filho(inf, 'emit');
  const emitente = { cnpj: normalizarCnpj(texto(emit, 'CNPJ', 18)), nome: texto(emit, 'xNome', 200) };
  if (!cnpjValido(emitente.cnpj)) recusar('O emitente da nota não tem um CNPJ válido (nota de pessoa física não é aceita).');
  if (!emitente.nome) recusar('Razão social do emitente ausente no XML.');

  const numeroNota = Number(texto(ide, 'nNF', 9));
  const serie = Number(texto(ide, 'serie', 3));
  const dataEmissao = data(texto(ide, 'dhEmi', 25));
  if (!numeroNota || !Number.isInteger(serie) || !dataEmissao) recusar('Número, série ou data de emissão ausente no XML.');

  const dets = filhos(inf, 'det');
  if (!dets.length || dets.length > 990) recusar('A nota não tem itens válidos.');

  const total = filho(filho(inf, 'total'), 'ICMSTot');
  const duplicatas = filhos(filho(inf, 'cobr'), 'dup').map((dup, i) => {
    const vencimento = data(texto(dup, 'dVenc', 10));
    const valorCentavos = centavos(numero(dup, 'vDup', `Duplicata ${i + 1}: valor`));
    if (!vencimento || valorCentavos <= 0) recusar(`Duplicata ${i + 1} sem vencimento ou valor.`);
    return { numero: texto(dup, 'nDup', 60), vencimento, valorCentavos };
  });

  return {
    chave,
    numero: numeroNota,
    serie,
    dataEmissao,
    emitente,
    destinatarioCnpj: normalizarCnpj(texto(filho(inf, 'dest'), 'CNPJ', 18)),
    totalCentavos: centavos(numero(total, 'vNF', 'Total da nota')),
    totalProdutosCentavos: centavos(numero(total, 'vProd', 'Total dos produtos')),
    semProtocolo: !protocolo,
    itens: dets.map(lerItem),
    duplicatas
  };
}

// ── Contas da entrada (mesmas regras da RPC) ──────────────────────────
const arredondar = (valor, casas) => Math.round((valor + Number.EPSILON) * 10 ** casas) / 10 ** casas;

/** Custo de cada item em centavos; com rateio, reparte a diferença entre total e produtos. */
export function ratearCustos(itens, totalCentavos, ratear) {
  const soma = itens.reduce((acc, i) => acc + (i.compoeTotal ? i.valorCentavos : 0), 0);
  const diferenca = totalCentavos - soma;
  let acumulado = 0;
  return itens.map(item => {
    if (!ratear || !item.compoeTotal || soma === 0) return item.valorCentavos;
    const antes = Math.floor((diferenca * acumulado) / soma + 0.5);
    acumulado += item.valorCentavos;
    return item.valorCentavos + Math.floor((diferenca * acumulado) / soma + 0.5) - antes;
  });
}

/** Quantidade no estoque = qCom × fator; custo unitário = custo ÷ quantidade. */
export function converterItem(quantidadeNota, fator, custoCentavos) {
  const f = arredondar(Number(fator) || 0, 4);
  const quantidade = arredondar(quantidadeNota * f, 3);
  if (!(f > 0) || !(quantidade > 0)) return null;
  return { fator: f, quantidade, custoUnitario: arredondar(custoCentavos / 100 / quantidade, 4) };
}

/** Uma parcela por duplicata; o que faltar para o total vence na emissão. */
export function planejarDespesas({ totalCentavos, duplicatas = [], dataEmissao, vencimentoAvista }) {
  const soma = duplicatas.reduce((acc, d) => acc + d.valorCentavos, 0);
  if (soma > totalCentavos) return { erro: 'A soma das duplicatas é maior que o total da nota.', parcelas: [] };
  const parcelas = duplicatas.map(d => ({ vencimento: d.vencimento, valorCentavos: d.valorCentavos }));
  if (soma < totalCentavos) {
    parcelas.push({
      vencimento: duplicatas.length ? dataEmissao : (vencimentoAvista || dataEmissao),
      valorCentavos: totalCentavos - soma
    });
  }
  return { erro: null, parcelas };
}

// ── Sugestões quando não há de-para ───────────────────────────────────
const UNIDADES_NOTA = {
  UN: 'un', UND: 'un', UNID: 'un', UNIDADE: 'un', PC: 'un', PÇ: 'un',
  L: 'l', LT: 'l', LTS: 'l', LITRO: 'l', ML: 'ml',
  KG: 'kg', KGS: 'kg', G: 'g', GR: 'g'
};
const CONVERSOES = { 'l>ml': 1000, 'ml>l': 0.001, 'kg>g': 1000, 'g>kg': 0.001 };

/** Fator óbvio pela unidade; vazio quando é preciso o usuário informar (ex.: caixa). */
export function fatorPadrao(unidadeNota, unidadeEstoque) {
  const de = UNIDADES_NOTA[String(unidadeNota || '').trim().toUpperCase()];
  const para = String(unidadeEstoque || '').toLowerCase();
  if (!de || !para) return '';
  return de === para ? 1 : (CONVERSOES[`${de}>${para}`] || '');
}

const palavras = nome => String(nome || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .split(/[^a-z]+/)
  .filter(p => p.length >= 3);

/** Por código de barras; senão, pelo nome (palavras iguais ou abreviadas). */
export function sugerirInsumo(item, insumos = []) {
  const ativos = insumos.filter(i => i.ativo !== false);
  if (item.ean) {
    const porEan = ativos.find(i => String(i.codigo_barras || '').trim() === item.ean);
    if (porEan) return { id: porEan.id, motivo: 'código de barras' };
  }
  const daNota = palavras(item.descricao);
  let melhor = null;
  let nota = 0;
  ativos.forEach(insumo => {
    const doInsumo = palavras(insumo.nome);
    if (!doInsumo.length) return;
    const iguais = doInsumo.filter(p => daNota.some(n => n.startsWith(p) || p.startsWith(n))).length;
    const pontos = iguais / doInsumo.length;
    if (pontos > nota) {
      nota = pontos;
      melhor = insumo;
    }
  });
  return nota >= 0.6 ? { id: melhor.id, motivo: 'nome parecido' } : null;
}
