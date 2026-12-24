/**
 * CAF-000151 — Utilitário compartilhado de Dayparting (Faixas de Horário)
 * e Cardápio Expresso do Intervalo.
 *
 * Todas as comparações de dia da semana e hora usam o fuso America/Sao_Paulo,
 * independente do relógio local do dispositivo (RNF01).
 */

const DOW_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

export function parseTimeToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return (h * 60) + m;
}

export function formatHoraFaixa(timeStr) {
  const mins = parseTimeToMinutes(timeStr);
  if (mins === null) return String(timeStr || '');
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`;
}

export function getSaoPauloParts(referenceDate = new Date()) {
  const d = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(d);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  const hour = parseInt(map.hour, 10) % 24;
  const minute = parseInt(map.minute, 10);
  return {
    dow: DOW_MAP[map.weekday] ?? d.getDay(),
    dateStr: `${map.year}-${map.month}-${map.day}`,
    minutes: (hour * 60) + minute,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  };
}

export function isFaixaAtiva(faixa, referenceDate = new Date(), customSpParts = null) {
  if (!faixa || faixa.ativo === false) return false;
  const sp = customSpParts || getSaoPauloParts(referenceDate);

  if (Array.isArray(faixa.dias_semana) && faixa.dias_semana.length > 0) {
    if (!faixa.dias_semana.map(Number).includes(sp.dow)) return false;
  }

  const ini = parseTimeToMinutes(faixa.hora_inicio);
  const fim = parseTimeToMinutes(faixa.hora_fim);
  if (ini === null || fim === null) return false;

  if (ini <= fim) {
    return sp.minutes >= ini && sp.minutes < fim;
  }
  return sp.minutes >= ini || sp.minutes < fim;
}

export function isProdutoExpresso(produto, categoria = null) {
  return Boolean(produto?.expresso || categoria?.expresso);
}

export function isIntervaloExpressoAtivo(espetaculoConfig, referenceDate = new Date(), customSpParts = null) {
  if (!espetaculoConfig || typeof espetaculoConfig !== 'object') return false;
  const ativo = espetaculoConfig.ativo === true ||
    espetaculoConfig.espetaculo_ativo === true ||
    espetaculoConfig.espetaculo_ativo === 'true';
  if (!ativo) return false;

  const nome = String(espetaculoConfig.nome || espetaculoConfig.espetaculo_nome || '').trim();
  if (!nome) return false;

  const sp = customSpParts || getSaoPauloParts(referenceDate);
  const dataConfig = String(espetaculoConfig.data || espetaculoConfig.espetaculo_data || '').trim();
  if (dataConfig && dataConfig !== sp.dateStr) return false;

  const horarioStr = String(espetaculoConfig.horario_intervalo || espetaculoConfig.espetaculo_horario_intervalo || '21:00').trim();
  const inicio = parseTimeToMinutes(horarioStr);
  if (inicio === null) return false;

  return sp.minutes >= inicio && sp.minutes <= (inicio + 120);
}

export function avaliarProdutoVigente(produto, categoria = null, options = {}) {
  const {
    faixas = [],
    precosFaixa = [],
    momento = new Date(),
    spParts = null,
    espetaculoConfig = null,
    isIntervalo = false,
    canal = 'cliente'
  } = options;

  if (!produto) {
    return { visivel: false, disponivel: false, preco: 0, precoPadrao: 0, expresso: false, motivo: 'Produto inválido' };
  }

  const sp = spParts || getSaoPauloParts(momento);
  const precoPadrao = Number(produto.preco || 0);
  const expresso = isProdutoExpresso(produto, categoria);
  const faixasMap = new Map((faixas || []).map((f) => [String(f.id), f]));

  const prodFaixas = Array.isArray(produto.disponivel_em_faixas) ? produto.disponivel_em_faixas : [];
  const catFaixas = Array.isArray(categoria?.disponivel_em_faixas) ? categoria.disponivel_em_faixas : [];
  const faixasVinculadas = prodFaixas.length > 0 ? prodFaixas : catFaixas;

  let disponivelNaFaixa = true;
  if (faixasVinculadas.length > 0) {
    disponivelNaFaixa = faixasVinculadas.some((fid) => {
      const f = faixasMap.get(String(fid));
      return f ? isFaixaAtiva(f, momento, sp) : false;
    });
  }

  let preco = precoPadrao;
  let faixaPrecoNome = null;
  const precosDoProd = (precosFaixa || [])
    .filter((pf) => String(pf.produto_id) === String(produto.id))
    .map((pf) => ({ pf, faixa: faixasMap.get(String(pf.faixa_id)) }))
    .filter((item) => item.faixa && isFaixaAtiva(item.faixa, momento, sp))
    .sort((a, b) => (a.faixa.ordem || 0) - (b.faixa.ordem || 0) || Number(a.pf.preco) - Number(b.pf.preco));

  if (precosDoProd.length > 0) {
    preco = Number(precosDoProd[0].pf.preco);
    faixaPrecoNome = precosDoProd[0].faixa.nome;
  }

  let motivo = null;
  let bloqueadoExpresso = false;

  if (!disponivelNaFaixa) {
    const primeira = faixasVinculadas.map((fid) => faixasMap.get(String(fid))).find(Boolean);
    motivo = primeira
      ? `Item disponível das ${formatHoraFaixa(primeira.hora_inicio)} às ${formatHoraFaixa(primeira.hora_fim)} (${produto.nome}).`
      : `Item "${produto.nome}" indisponível neste horário.`;
  } else if (canal !== 'pdv') {
    const intervaloAtivo = Boolean(isIntervalo) || isIntervaloExpressoAtivo(espetaculoConfig, momento, sp);
    if (intervaloAtivo && !expresso) {
      bloqueadoExpresso = true;
      motivo = `O item "${produto.nome}" não está disponível no cardápio expresso do intervalo.`;
    }
  }

  const disponivel = disponivelNaFaixa && !bloqueadoExpresso;
  const visivel = canal === 'pdv' ? true : disponivel;

  return {
    visivel,
    disponivel,
    disponivelNaFaixa,
    bloqueadoExpresso,
    preco,
    precoPadrao,
    temPrecoFaixa: precosDoProd.length > 0,
    faixaPrecoNome,
    expresso,
    motivo
  };
}

export function filtrarCatalogoVigente(categorias = [], produtos = [], options = {}) {
  const {
    faixas = [],
    precosFaixa = [],
    momento = new Date(),
    spParts = null,
    espetaculoConfig = null,
    isIntervalo = false,
    canal = 'cliente'
  } = options;

  const sp = spParts || getSaoPauloParts(momento);
  const catMap = new Map((categorias || []).map((c) => [String(c.id), c]));
  const intervaloExpressoAtivo = Boolean(isIntervalo) || isIntervaloExpressoAtivo(espetaculoConfig, momento, sp);

  const produtosAvaliados = [];
  for (const prod of (produtos || [])) {
    const cat = catMap.get(String(prod.categoria_id || prod.categoriaId)) || null;
    const av = avaliarProdutoVigente(prod, cat, {
      faixas,
      precosFaixa,
      momento,
      spParts: sp,
      espetaculoConfig,
      isIntervalo,
      canal
    });
    if (av.visivel) {
      produtosAvaliados.push({
        ...prod,
        preco: av.preco,
        preco_padrao: av.precoPadrao,
        expresso: av.expresso,
        _vigencia: av
      });
    }
  }

  const categoriasVisiveis = (categorias || []).filter((cat) => {
    if (cat.id === 'promos') return true;
    if (canal === 'pdv') return true;
    return produtosAvaliados.some((p) => String(p.categoria_id || p.categoriaId) === String(cat.id));
  });

  return {
    categorias: categoriasVisiveis,
    produtos: produtosAvaliados,
    intervaloExpressoAtivo
  };
}

export function validarCarrinhoNaVirada(carrinho = [], categorias = [], produtos = [], options = {}) {
  const catMap = new Map((categorias || []).map((c) => [String(c.id), c]));
  const prodMap = new Map((produtos || []).map((p) => [String(p.id), p]));

  const itensIndisponiveis = [];
  const itensValidos = [];

  for (const item of (carrinho || [])) {
    const prodId = item.produto_id || item.produto?.id;
    const prod = prodMap.get(String(prodId)) || item.produto;
    const cat = prod ? catMap.get(String(prod.categoria_id || prod.categoriaId)) || null : null;
    const av = avaliarProdutoVigente(prod, cat, options);

    if (!av.disponivel) {
      itensIndisponiveis.push({
        item,
        produto_id: prodId,
        nome: item.nome_produto || prod?.nome || String(prodId),
        motivo: av.motivo
      });
    } else {
      itensValidos.push(item);
    }
  }

  return {
    valido: itensIndisponiveis.length === 0,
    itensIndisponiveis,
    itensValidos
  };
}

export const FaixasHorario = {
  parseTimeToMinutes,
  formatHoraFaixa,
  getSaoPauloParts,
  isFaixaAtiva,
  isProdutoExpresso,
  isIntervaloExpressoAtivo,
  avaliarProdutoVigente,
  filtrarCatalogoVigente,
  validarCarrinhoNaVirada
};

export default FaixasHorario;

if (typeof window !== 'undefined') {
  window.FaixasHorario = FaixasHorario;
}
