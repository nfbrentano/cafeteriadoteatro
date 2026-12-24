import fs from 'node:fs';
import path from 'node:path';

/**
 * CAF-000140 (RF08 / RF09) — JSON-LD do site gerado no build a partir do Supabase.
 *
 * Lê, com a chave anônima pública, o catálogo e os horários. Sem rede (ou com SEO_OFFLINE=1),
 * usa o último resultado gravado em seo/dados-publicos.json; o build nunca falha por isso.
 */

export const ARQUIVO_DADOS = 'seo/dados-publicos.json';
const SITE = 'https://cafeteriadoteatro.com.br';
const TEMPO_LIMITE_MS = 8000;
const CAMPOS_HORARIO = ['seg_qui_abre', 'seg_qui_fecha', 'sex_abre', 'sex_fecha', 'sab_dom_ativo', 'sab_dom_abre', 'sab_dom_fecha'];
const DIAS_SEG_QUI = ['Monday', 'Tuesday', 'Wednesday', 'Thursday'];

const porOrdem = (a, b) => (a.ordem || 0) - (b.ordem || 0) || String(a.nome).localeCompare(String(b.nome), 'pt-BR');
const texto = (valor) => String(valor ?? '').trim();

/** Só o que aparece no cardápio público: categoria ativa e produto ativo e disponível. */
export function montarCategorias(categorias, produtos) {
  const vendaveis = produtos.filter((p) => p.ativo === true && p.disponivel !== false && texto(p.nome));

  return categorias
    .filter((c) => c.ativo === true)
    .sort(porOrdem)
    .map((c) => ({
      nome: texto(c.nome),
      descricao: texto(c.descricao),
      itens: vendaveis
        .filter((p) => p.categoria_id === c.id)
        .sort(porOrdem)
        .map((p) => ({ nome: texto(p.nome), descricao: texto(p.descricao), preco: Number(p.preco) || 0 }))
    }))
    .filter((c) => c.itens.length > 0);
}

export function montarMenu(categorias) {
  if (!categorias?.length) return null;
  const comDescricao = (descricao) => (descricao ? { description: descricao } : {});

  return {
    '@type': 'Menu',
    name: 'Cardápio — Cafeteria do Teatro',
    url: `${SITE}/cardapio.html`,
    inLanguage: 'pt-BR',
    hasMenuSection: categorias.map((c) => ({
      '@type': 'MenuSection',
      name: c.nome,
      ...comDescricao(c.descricao),
      hasMenuItem: c.itens.map((i) => ({
        '@type': 'MenuItem',
        name: i.nome,
        ...comDescricao(i.descricao),
        ...(i.preco > 0 ? { offers: { '@type': 'Offer', price: i.preco.toFixed(2), priceCurrency: 'BRL' } } : {})
      }))
    }))
  };
}

/** Aceita "14:30", "14h30", "14h" e "14:30:00"; devolve HH:MM ou null. */
export function formatarHora(valor) {
  const partes = texto(valor).match(/^(\d{1,2})(?:\s*[h:]\s*(\d{2})?)?(?::\d{2})?$/i);
  if (!partes) return null;
  const hora = Number(partes[1]);
  const minuto = Number(partes[2] || 0);
  if (hora > 24 || minuto > 59) return null;
  return `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`;
}

export function montarHorarios(linha) {
  if (!linha) return [];
  const faixas = [
    [DIAS_SEG_QUI, linha.seg_qui_abre, linha.seg_qui_fecha],
    [['Friday'], linha.sex_abre, linha.sex_fecha],
    ...(linha.sab_dom_ativo ? [[['Saturday', 'Sunday'], linha.sab_dom_abre, linha.sab_dom_fecha]] : [])
  ];

  return faixas.flatMap(([dias, abre, fecha]) => {
    const opens = formatarHora(abre);
    const closes = formatarHora(fecha);
    return opens && closes ? [{ '@type': 'OpeningHoursSpecification', dayOfWeek: dias, opens, closes }] : [];
  });
}

// "<" escapado: um nome de produto com "</script>" não fecha o bloco nem quebra a página
export function serializarJsonLd(objeto) {
  return JSON.stringify(objeto, null, 2).replace(/</g, '\\u003c');
}

/**
 * Atualiza o bloco JSON-LD do estabelecimento em index.html ou cardapio.html.
 * Sem dado novo, mantém o que está escrito no HTML.
 */
export function aplicarJsonLd(html, pagina, dados) {
  return html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/, (_, abre, corpo, fecha) => {
    const objeto = JSON.parse(corpo);
    if (!texto(objeto.telephone)) delete objeto.telephone;

    if (pagina === 'index.html') {
      const horarios = montarHorarios(dados?.horarios);
      if (horarios.length) objeto.openingHoursSpecification = horarios;
    }
    if (pagina === 'cardapio.html') {
      const menu = montarMenu(dados?.categorias);
      if (menu) objeto.hasMenu = menu;
    }
    return `${abre}\n${serializarJsonLd(objeto)}\n  ${fecha}`;
  });
}

function credenciais(rootDir, env) {
  const cliente = () => fs.readFileSync(path.join(rootDir, 'js/supabase-client.js'), 'utf8');
  return {
    url: env.SEO_SUPABASE_URL || cliente().match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0],
    chave: env.SEO_SUPABASE_ANON_KEY || cliente().match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)?.[0]
  };
}

function lerArquivo(arquivo) {
  try {
    const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    return { horarios: dados.horarios || null, categorias: dados.categorias || [] };
  } catch {
    return { horarios: null, categorias: [] };
  }
}

/**
 * @returns {Promise<{ horarios: object|null, categorias: object[] }>}
 */
export async function carregarDados({ rootDir, env = process.env, fetchImpl = globalThis.fetch, log = console } = {}) {
  const arquivo = path.join(rootDir, ARQUIVO_DADOS);
  const salvo = lerArquivo(arquivo);
  if (env.SEO_OFFLINE === '1') {
    log.log(`[SEO] SEO_OFFLINE=1: usando ${ARQUIVO_DADOS}`);
    return salvo;
  }

  const { url, chave } = credenciais(rootDir, env);
  const consultar = async (consulta) => {
    const resposta = await fetchImpl(`${url}/rest/v1/${consulta}`, {
      headers: { apikey: chave, Authorization: `Bearer ${chave}` },
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS)
    });
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    const linhas = await resposta.json();
    if (!Array.isArray(linhas)) throw new Error('resposta inesperada');
    return linhas;
  };
  const avisar = (parte) => (erro) => {
    log.warn(`[SEO] Não foi possível ler ${parte} (${erro.message}); usando ${ARQUIVO_DADOS}`);
    return null;
  };

  const [categorias, horarios] = await Promise.all([
    Promise.all([consultar('categorias?select=*'), consultar('produtos?select=*')])
      .then(([cats, prods]) => montarCategorias(cats, prods))
      .catch(avisar('o catálogo')),
    consultar('business_hours?select=*&id=eq.1')
      .then(([linha]) => (linha ? Object.fromEntries(CAMPOS_HORARIO.map((c) => [c, linha[c] ?? null])) : null))
      .catch(avisar('os horários'))
  ]);

  // Resposta vazia não apaga o último resultado bom do arquivo
  const paraGravar = {
    horarios: horarios || salvo.horarios,
    categorias: categorias?.length ? categorias : salvo.categorias
  };
  if (JSON.stringify(paraGravar) !== JSON.stringify(salvo)) {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    fs.writeFileSync(arquivo, `${JSON.stringify(paraGravar, null, 2)}\n`, 'utf8');
  }

  return {
    horarios: horarios || salvo.horarios,
    categorias: categorias ?? salvo.categorias
  };
}

export function seoJsonLdPlugin({ rootDir }) {
  let dados = null;
  const obterDados = () => (dados ??= carregarDados({ rootDir }));

  return {
    name: 'seo-jsonld-plugin',
    apply: 'build',
    buildStart() {
      dados = null;
    },
    transformIndexHtml: {
      order: 'pre',
      async handler(html, ctx) {
        const pagina = path.basename(ctx.filename);
        if (pagina !== 'index.html' && pagina !== 'cardapio.html') return html;
        return aplicarJsonLd(html, pagina, await obterDados());
      }
    }
  };
}
