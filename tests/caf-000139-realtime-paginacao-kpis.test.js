import { describe, it, expect, afterEach, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import { createE2EDatabase } from '../scripts/e2e-db.mjs';

/**
 * CAF-000139 — Realtime filtrado no admin e no site, paginação do admin e KPIs no fuso de SP
 */

const FORA_DO_TESTE = ['js/admin/auth.js', 'js/utils/error-reporter.js', 'js/sw-register.js'];
const $ = sel => document.querySelector(sel);

let harness;

afterEach(() => {
  harness?.cleanup();
  harness = null;
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ── Realtime simulado ────────────────────────────────────────────────
const canaisAbertos = supabase => supabase._channels.filter(
  c => !supabase.removeChannel.mock.calls.some(([removido]) => removido === c));
const tabelasDe = canal => canal.listeners.map(l => l.filter?.table);
const emitir = (supabase, tabela) => canaisAbertos(supabase)
  .flatMap(c => c.listeners)
  .filter(l => l.filter?.table === tabela)
  .forEach(l => l.cb({ eventType: 'UPDATE', schema: 'public', table: tabela }));
const consultas = tabela => harness.fromCalls.filter(c => c.tableName === tabela).length;

const DADOS_CATALOGO = () => ({
  categorias: [{ id: 'cafes', nome: 'Cafés', icone: '☕', ativo: true, ordem: 0 }],
  produtos: [{ id: 'cappuccino', nome: 'Cappuccino', categoria_id: 'cafes', preco: 12, ativo: true, ordem: 0 }]
});

// ── Páginas públicas ─────────────────────────────────────────────────
async function abrirPublica(html, scripts, dados) {
  const supabase = createSupabaseMock(dados);
  harness = createPageHarness(html, { supabase });
  for (const script of scripts) await harness.carregarScript(script);
  vi.useFakeTimers();
  harness.dispararDOMContentLoaded();
  await vi.advanceTimersByTimeAsync(50);
  return supabase;
}

const abrirCardapio = () => abrirPublica(
  'cardapio.html', ['js/db.js', 'js/cardapio-dynamic.js', 'js/cardapio.js'], DADOS_CATALOGO());

describe('CAF-000139 RF01/RF02 — uma assinatura filtrada por página pública', () => {
  it('CA01: o cardápio abre um só canal, com um filtro por tabela e sem pedidos', async () => {
    const supabase = await abrirCardapio();

    expect(canaisAbertos(supabase)).toHaveLength(1);
    const tabelas = tabelasDe(canaisAbertos(supabase)[0]);
    expect(tabelas.every(Boolean)).toBe(true);
    expect(tabelas).toEqual(expect.arrayContaining(['produtos', 'categorias', 'promotions', 'hero_home', 'site_settings']));
    expect(tabelas).not.toContain('pedidos');
    expect(tabelas).not.toContain('pedido_itens');

    const antes = harness.fromCalls.length;
    emitir(supabase, 'pedidos');
    emitir(supabase, 'pedido_itens');
    await vi.advanceTimersByTimeAsync(3000);
    expect(harness.fromCalls.length).toBe(antes);
  });

  it('CA02: 5 eventos de produto em 1 s recarregam o catálogo exatamente uma vez', async () => {
    const supabase = await abrirCardapio();
    const antes = { produtos: consultas('produtos'), hero: consultas('hero_home'), promos: consultas('promotions') };
    supabase._tables.produtos = [{ ...supabase._tables.produtos[0], preco: 15.5 }];

    for (let i = 0; i < 5; i++) {
      emitir(supabase, 'produtos');
      await vi.advanceTimersByTimeAsync(200);
    }
    await vi.advanceTimersByTimeAsync(3000);

    expect(consultas('produtos')).toBe(antes.produtos + 1);
    // Só o que mudou é relido: hero e banners ficam como estavam
    expect(consultas('hero_home')).toBe(antes.hero);
    expect(consultas('promotions')).toBe(antes.promos);
    expect($('#cardapio-root').textContent).toContain('15,50');
  });

  it('D02: voltar o foco relê o catálogo e não redesenha se nada mudou', async () => {
    await abrirCardapio();
    const card = $('#cardapio-root .produto-card');
    const antes = consultas('produtos');

    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(1500);

    expect(consultas('produtos')).toBe(antes + 1);
    expect($('#cardapio-root .produto-card')).toBe(card);
  });

  it('CA01/RNF02: a home ouve só as quatro tabelas que exibe e mostra o texto novo, apesar do cache', async () => {
    const supabase = await abrirPublica('index.html', ['js/db.js', 'js/home-dynamic.js'], {
      site_settings: [{ key: 'sobre_titulo', value: 'Título antigo' }]
    });

    expect(canaisAbertos(supabase)).toHaveLength(1);
    expect(tabelasDe(canaisAbertos(supabase)[0]).sort())
      .toEqual(['business_hours', 'hero_home', 'promotions', 'site_settings']);

    supabase._tables.site_settings = [{ key: 'sobre_titulo', value: 'Título novo' }];
    emitir(supabase, 'site_settings');
    await vi.advanceTimersByTimeAsync(1500);

    expect($('#dyn-sobre-titulo').textContent).toContain('Título novo');
  });
});

// ── Admin ────────────────────────────────────────────────────────────
async function abrirAdmin({ supabase, dados, rpcHandlers } = {}) {
  window.history.replaceState(null, '', '/admin.html');
  const cliente = supabase || createSupabaseMock(dados || DADOS_CATALOGO(), { rpcHandlers });
  harness = createPageHarness('admin.html', { supabase: cliente });
  await harness.carregarScriptsDaPagina(src => !FORA_DO_TESTE.includes(src));
  const ui = window.cafeteriaAdmin;
  ui.session = { isLoggedIn: true, isAdmin: true, user: { id: 'u1', email: 'a@teatro.com' } };
  await harness.aguardarRender();
  return { ui, supabase: cliente };
}

async function abrirAdminAoVivo(pagina) {
  const ambiente = await abrirAdmin();
  await ambiente.ui.loadData();
  ambiente.ui.navigateTo(pagina);
  ambiente.ui.realtime.iniciar();
  await harness.aguardarRender(40);
  return ambiente;
}

const aviso = () => $('#aviso-dados-atualizados');
const avisoVisivel = () => !!aviso() && !aviso().hidden;
const renomearCategoria = (supabase, nome) => {
  supabase._tables.categorias = [{ ...supabase._tables.categorias[0], nome }];
};

describe('CAF-000139 RF03/RF04 — admin ouve só o que a aba exibe', () => {
  it('CA03: em Produtos, um pedido criado não chama loadData nem consulta o catálogo', async () => {
    const { ui, supabase } = await abrirAdminAoVivo('produtos');
    const loadData = vi.spyOn(ui, 'loadData');
    const antes = harness.fromCalls.length;

    expect(canaisAbertos(supabase).flatMap(tabelasDe)).not.toContain('pedidos');
    emitir(supabase, 'pedidos');
    emitir(supabase, 'pedido_itens');
    await harness.aguardarRender(1300);

    expect(loadData).not.toHaveBeenCalled();
    expect(harness.fromCalls.length).toBe(antes);
  });

  it('CA03: mudança de categoria relê só categorias e redesenha a aba', async () => {
    const { supabase } = await abrirAdminAoVivo('categorias');
    const antes = { categorias: consultas('categorias'), produtos: consultas('produtos') };
    renomearCategoria(supabase, 'Cafés especiais');

    emitir(supabase, 'categorias');
    await harness.aguardarRender(1300);

    expect(consultas('categorias')).toBe(antes.categorias + 1);
    expect(consultas('produtos')).toBe(antes.produtos);
    expect($('#page-categorias').textContent).toContain('Cafés especiais');
    expect(avisoVisivel()).toBe(false);
  });

  it('CA04: com o formulário de produto aberto, o texto fica e aparece o aviso', async () => {
    const { supabase } = await abrirAdminAoVivo('produtos');
    harness.clicar('#btn-novo-produto');
    await harness.aguardarRender();
    harness.preencher('#produto-nome', 'Mocha da casa');
    renomearCategoria(supabase, 'Cafés especiais');

    emitir(supabase, 'categorias');
    await harness.aguardarRender(1300);

    expect($('#modal-produto-overlay').classList.contains('open')).toBe(true);
    expect($('#produto-nome').value).toBe('Mocha da casa');
    expect(window.cafeteriaAdmin.appData.categorias[0].nome).toBe('Cafés especiais');
    expect(avisoVisivel()).toBe(true);
    expect(aviso().textContent).toBe('Dados atualizados — recarregar');

    harness.clicar(aviso().querySelector('button'));
    expect(avisoVisivel()).toBe(false);
  });

  it('CA04: formulário da própria página com texto digitado não é sobrescrito', async () => {
    const { supabase } = await abrirAdminAoVivo('conteudo');
    harness.preencher('#c-sobre-titulo', 'Rascunho do gerente');
    supabase._tables.site_settings = [{ key: 'sobre_titulo', value: 'Outro título' }];

    emitir(supabase, 'site_settings');
    await harness.aguardarRender(1300);

    expect($('#c-sobre-titulo').value).toBe('Rascunho do gerente');
    expect(avisoVisivel()).toBe(true);
  });

  it('releitura sem diferença não redesenha nem avisa', async () => {
    const { ui, supabase } = await abrirAdminAoVivo('categorias');
    const redesenhar = vi.spyOn(ui, 'refreshCurrentPage');

    emitir(supabase, 'categorias');
    await harness.aguardarRender(1300);

    expect(redesenhar).not.toHaveBeenCalled();
    expect(avisoVisivel()).toBe(false);
  });

  it('o que a aba anterior não ouvia é relido ao abrir a aba seguinte', async () => {
    const { ui, supabase } = await abrirAdminAoVivo('dashboard');
    supabase._tables.site_settings = [{ key: 'sobre_titulo', value: 'Mudou enquanto isso' }];

    ui.navigateTo('conteudo');
    await harness.aguardarRender(80);

    expect($('#c-sobre-titulo').value).toBe('Mudou enquanto isso');
    expect(canaisAbertos(supabase).flatMap(tabelasDe)).toContain('site_settings');
  });

  it('CA05: em Pedidos, só o canal próprio reage e recarrega a lista uma vez', async () => {
    const { supabase } = await abrirAdminAoVivo('pedidos');
    expect(canaisAbertos(supabase).map(c => c.name)).toEqual(['admin-pedidos-realtime']);
    const antes = { catalogo: consultas('produtos') + consultas('categorias'), pedidos: consultas('pedidos') };

    emitir(supabase, 'pedidos');
    emitir(supabase, 'pedido_itens');
    await harness.aguardarRender(500);

    expect(consultas('produtos') + consultas('categorias')).toBe(antes.catalogo);
    // Uma recarga: a página da lista, os indicadores do dia e a contagem de abertos
    expect(consultas('pedidos')).toBe(antes.pedidos + 3);
  });

  it('toda tabela ouvida por qualquer aba está na publicação', async () => {
    const { ui, supabase } = await abrirAdminAoVivo('dashboard');
    for (const pagina of Object.keys(ui.PAGE_PERMISSIONS)) {
      ui.navigateTo(pagina);
      await harness.aguardarRender(1);
    }
    const publicadas = [...window.cafeteriaDB.TABELAS_CATALOGO, 'pedidos', 'pedido_itens'];
    const ouvidas = supabase._channels.flatMap(tabelasDe);
    expect(ouvidas.length).toBeGreaterThan(0);
    expect(ouvidas.filter(t => !publicadas.includes(t))).toEqual([]);
  });
});

// ── Paginação, exportação e KPIs ─────────────────────────────────────
/** Tabela pedidos com o corte de 1000 linhas por resposta, como o PostgREST. */
function bancoDePedidos(linhas, { erro } = {}) {
  const supabase = createSupabaseMock(DADOS_CATALOGO());
  const registro = [];
  const fromPadrao = supabase.from;
  supabase.from = (tabela) => {
    if (tabela !== 'pedidos') return fromPadrao(tabela);
    const c = { filtros: [], ou: [], opcoes: null, intervalo: null };
    registro.push(c);
    const filtrar = (teste) => (col, valor) => { c.filtros.push({ col, valor, teste }); return b; };
    const b = {
      select(colunas, opcoes) { c.colunas = colunas; c.opcoes = opcoes; return b; },
      order: () => b,
      eq: filtrar((a, v) => a === v),
      in: filtrar((a, v) => v.includes(a)),
      gte: filtrar((a, v) => a >= v),
      lte: filtrar((a, v) => a <= v),
      or(expressao) { c.ou.push(expressao); return b; },
      range(de, ate) { c.intervalo = [de, ate]; return b; },
      then(resolver, rejeitar) {
        const filtradas = linhas.filter(l => c.filtros.every(f => f.teste(l[f.col], f.valor)));
        const [de, ate] = c.intervalo || [0, 999];
        const resposta = erro
          ? { data: null, error: erro, count: null }
          : {
            data: c.opcoes?.head ? null : filtradas.slice(de, Math.min(ate + 1, de + 1000)),
            error: null,
            count: c.opcoes?.count === 'exact' ? filtradas.length : null
          };
        return Promise.resolve(resposta).then(resolver, rejeitar);
      }
    };
    return b;
  };
  return { supabase, registro };
}

const pedido = (i, extras = {}) => ({
  id: i, numero_pedido: i, mesa_codigo: 'M01', status: 'concluido', total: 10,
  created_at: '2026-12-01T12:00:00.000Z', pedido_itens: [], ...extras
});
const pedidos = n => Array.from({ length: n }, (_, i) => pedido(i + 1));
const linhasDaTabela = () => document.querySelectorAll('#pedidos-table-body .btn-detalhes').length;
const info = () => $('#pedidos-paginacao .paginacao__info')?.textContent || '';

async function abrirPedidos(linhas, opcoes) {
  const { supabase, registro } = bancoDePedidos(linhas, opcoes);
  const { ui } = await abrirAdmin({ supabase });
  $('#filter-pedido-periodo').value = 'todos';
  ui.navigateTo('pedidos');
  await harness.aguardarRender(60);
  return { ui, registro };
}

describe('CAF-000139 RF05/RF06 — lista paginada e exportação completa', () => {
  it('CA06: 2.500 pedidos mostram 50, o total e a navegação até a última página', async () => {
    const { registro } = await abrirPedidos(pedidos(2500));

    expect(linhasDaTabela()).toBe(50);
    expect(info()).toContain('1–50 de 2.500 pedidos');
    const lista = registro.find(c => c.colunas.includes('pedido_itens'));
    expect(lista.intervalo).toEqual([0, 49]);
    expect(lista.opcoes).toEqual({ count: 'exact' });

    harness.clicar('[data-paginacao="ultima"]');
    await harness.aguardarRender(60);
    expect(info()).toContain('2.451–2.500 de 2.500');
    expect(linhasDaTabela()).toBe(50);
    expect($('[data-paginacao="proxima"]').disabled).toBe(true);

    // Novo filtro volta à primeira página
    harness.preencher('#filter-pedido-status', 'concluido');
    await harness.aguardarRender(60);
    expect(info()).toContain('1–50 de 2.500');
  });

  it('a busca vai para o servidor, sem caracteres que quebrem o filtro', async () => {
    const { registro } = await abrirPedidos(pedidos(3));
    harness.preencher('#filter-pedido-busca', '12');
    await harness.aguardarRender(400);
    expect(registro.at(-1).ou.concat(registro.flatMap(c => c.ou)))
      .toContain('cliente_nome.ilike.%12%,mesa_codigo.ilike.%12%,numero_pedido.eq.12');

    harness.preencher('#filter-pedido-busca', 'ana, (bar)');
    await harness.aguardarRender(400);
    expect(registro.flatMap(c => c.ou))
      .toContain('cliente_nome.ilike.%ana_ _bar_%,mesa_codigo.ilike.%ana_ _bar_%');
  });

  it('CA10: erro na consulta aparece como erro, não como "0 pedidos"', async () => {
    await abrirPedidos(pedidos(10), { erro: { code: '500', message: 'falha no servidor' } });

    expect($('#pedidos-table-body').textContent).toContain('Erro: falha no servidor');
    expect($('#pedidos-table-body').textContent).not.toContain('Nenhum pedido');
    expect($('#pedidos-paginacao').hidden).toBe(true);
  });

  it('CA07: a exportação avisa o total e traz 2.500 linhas em 3 lotes', async () => {
    const { ui, registro } = await abrirPedidos(pedidos(2500));
    const baixar = vi.spyOn(ui, 'downloadCSV').mockImplementation(() => {});
    const antes = registro.length;

    harness.clicar('#btn-export-pedidos');
    await harness.aguardarRender(150);

    expect($('#toast-container').textContent).toContain('Exportando 2.500 pedido(s)');
    expect(baixar).toHaveBeenCalledTimes(1);
    expect(baixar.mock.calls[0][1].split('\n')).toHaveLength(2501);
    const lotes = registro.slice(antes).filter(c => c.intervalo).map(c => c.intervalo);
    expect(lotes).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    expect($('#btn-export-pedidos').disabled).toBe(false);
    expect($('#btn-export-pedidos').textContent).toContain('Exportar Pedidos CSV');
  });

  it('CA09: navegador em UTC às 22h30 de São Paulo soma só desde 00:00 de São Paulo', async () => {
    vi.stubEnv('TZ', 'UTC');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-24T01:30:00.000Z'));
    expect(new Date().getTimezoneOffset()).toBe(0);

    const { registro } = await abrirPedidos([
      pedido(1, { total: 100, created_at: '2026-12-23T02:59:59.000Z' }),
      pedido(2, { total: 10, created_at: '2026-12-23T03:00:00.000Z' }),
      pedido(3, { total: 5, created_at: '2026-12-24T01:00:00.000Z' })
    ]);

    const kpi = registro.find(c => c.colunas === 'id, total, status, created_at');
    expect(kpi.filtros).toContainEqual(expect.objectContaining({ col: 'created_at', valor: '2026-12-23T03:00:00.000Z' }));
    expect($('#stat-pedidos-faturamento').textContent).toBe('R$ 15,00');
  });
});

describe('CAF-000139 RF07 — relatório, RFV e avaliações sem corte silencioso', () => {
  it('buscarEmLotes não para no corte de 1000 linhas', async () => {
    harness = createPageHarness('admin.html', { supabase: createSupabaseMock() });
    await harness.carregarScript('js/db.js');
    const linhas = Array.from({ length: 2345 }, (_, i) => i);
    const consulta = () => ({
      range: (de, ate) => Promise.resolve({ data: linhas.slice(de, Math.min(ate + 1, de + 500)), error: null, count: linhas.length })
    });

    const { data } = await window.cafeteriaDB.buscarEmLotes(consulta);
    expect(data).toEqual(linhas);
  });

  it('CA08: o relatório de clientes preenche a primeira compra dos 1.500', async () => {
    const resumo = Array.from({ length: 1500 }, (_, i) => ({
      cliente_id: `c${i}`, nome: `Cliente ${i}`, telefone: null, qtd_pedidos: 1,
      valor_total: 10, primeiro_pedido: '2001-01-10T12:00:00Z'
    }));
    await abrirAdmin({ rpcHandlers: {
      get_admin_reports: () => ({ data: {}, error: null }),
      resumo_pedidos_clientes: () => ({ data: resumo, error: null })
    } });

    harness.clicar('#btn-gerar-relatorio');
    await harness.aguardarRender(200);

    const linhas = document.querySelectorAll('#relatorio-ranking-clientes tr');
    expect(linhas).toHaveLength(1500);
    expect(Array.from(linhas).every(tr => tr.lastElementChild.textContent === '10/01/2001')).toBe(true);
    expect($('#relatorio-clientes-recorrentes').textContent).toBe('1500');
    expect(harness.rpcCalls.map(c => c.fnName)).toContain('resumo_pedidos_clientes');
    expect(consultas('pedidos')).toBe(0);
  });

  it('sem a view de RFV, o resumo vem da RPC e não dos pedidos brutos', async () => {
    const supabase = createSupabaseMock(
      { clientes: [{ id: 'c1', nome: 'Ana', telefone: '51999990000', ativo: true }] },
      { rpcHandlers: { resumo_pedidos_clientes: () => ({ data: [{
        cliente_id: 'c1', qtd_pedidos: 3, pedidos_90d: 3, valor_total: 90,
        primeiro_pedido: '2001-01-10T12:00:00Z', ultimo_pedido: new Date().toISOString()
      }], error: null }) } }
    );
    const fromPadrao = supabase.from;
    supabase.from = tabela => {
      if (tabela !== 'v_clientes_rfv') return fromPadrao(tabela);
      const b = { select: () => b, order: () => b, range: () => Promise.resolve({ data: null, error: { code: '42P01' } }) };
      return b;
    };
    await abrirAdmin({ supabase });

    await window.initAdminClientes();
    await harness.aguardarRender(60);

    expect(harness.rpcCalls.map(c => c.fnName)).toContain('resumo_pedidos_clientes');
    expect(consultas('pedidos')).toBe(0);
    expect($('#page-clientes').textContent).toContain('Ana');
  });

  it('avaliações: 50 por página, total visível e indicadores sobre todas', async () => {
    const avaliacoes = Array.from({ length: 120 }, (_, i) => ({
      id: i + 1, pedido_id: i + 1, nota_produto: 5, nota_atendimento: 5, origem: 'cupom',
      created_at: new Date().toISOString()
    }));
    await abrirAdmin({ dados: { avaliacoes } });
    const linhas = () => document.querySelectorAll('#aval-lista-tbody tr').length;

    window.initAdminAvaliacoes();
    await harness.aguardarRender(80);

    expect(linhas()).toBe(50);
    expect($('#aval-kpi-total').textContent).toBe('120');
    expect($('#aval-paginacao').textContent).toContain('1–50 de 120 avaliações');

    harness.clicar('#aval-paginacao [data-paginacao="ultima"]');
    expect(linhas()).toBe(20);
  });
});

// ── Banco ────────────────────────────────────────────────────────────
describe('CAF-000139 RF09 — migration da publicação', () => {
  const ARQUIVO = 'supabase/migration_caf_000139_realtime_catalogo_resumo_clientes.sql';
  let db;
  let tabelas;

  const publicadas = async () => (await db.query(
    "SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public'"
  )).rows.map(r => r.tablename);

  beforeAll(async () => {
    const fonte = fs.readFileSync('js/db.js', 'utf8');
    const bloco = fonte.match(/const TABELAS_CATALOGO = Object\.freeze\(\[([\s\S]*?)\]\)/)[1];
    tabelas = Array.from(bloco.matchAll(/'([a-z_]+)'/g), m => m[1]);
    db = await createE2EDatabase();
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  it('CA11: as tabelas que o front ouve estão publicadas e reaplicar não dá erro', async () => {
    await db.exec(fs.readFileSync(ARQUIVO, 'utf8'));

    expect(tabelas).toHaveLength(13);
    expect(await publicadas()).toEqual(expect.arrayContaining([...tabelas, 'pedidos', 'pedido_itens']));
  });

  it('rollback retira o catálogo e a função, e a migration volta a aplicar', async () => {
    await db.exec(fs.readFileSync('supabase/rollback/rollback_caf_000139.sql', 'utf8'));
    const depois = await publicadas();
    expect(depois.filter(t => tabelas.includes(t))).toEqual([]);
    expect(depois).toEqual(expect.arrayContaining(['pedidos', 'pedido_itens']));

    await db.exec(fs.readFileSync(ARQUIVO, 'utf8'));
    expect(await publicadas()).toEqual(expect.arrayContaining(tabelas));
  });
});
