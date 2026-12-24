import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import { calcularChecksum, carregarManifesto } from '../scripts/db-migrate.mjs';
import { sendErrorToDatabase, resetSessionErrorCounts, STORAGE_KEY_SESSAO } from '../js/utils/error-reporter.js';

/**
 * CAF-000141 — Retenção e telemetria. O comportamento no banco (CA01 a CA06 e CA09)
 * está em supabase/tests/retencao_telemetria.test.sql.
 */

const ler = arquivo => fs.readFileSync(path.resolve(process.cwd(), arquivo), 'utf8');

let harness;
const temporarios = [];

afterEach(() => {
  harness?.cleanup();
  harness = null;
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
  resetSessionErrorCounts();
  vi.useRealTimers();
  vi.restoreAllMocks();
  temporarios.splice(0).forEach(dir => fs.rmSync(dir, { recursive: true, force: true }));
});

describe('CAF-000141 RF05 — só o site do cliente conta como visita', () => {
  async function carregarPagina(html, caminho) {
    window.history.replaceState(null, '', caminho);
    sessionStorage.clear();
    const supabase = createSupabaseMock({ acessos: [] });
    vi.useFakeTimers();
    harness = createPageHarness(html, { supabase });
    await harness.carregarScript('js/db.js');
    await vi.advanceTimersByTimeAsync(1500);
    return supabase._tables.acessos.map(linha => linha.pagina);
  }

  it.each([
    ['pedidos.html', '/pedidos.html'],
    ['totem.html', '/totem.html'],
    ['cozinha.html', '/cozinha.html'],
    ['retirada.html', '/retirada.html'],
    ['admin.html', '/admin.html']
  ])('CA07: %s não grava acesso', async (html, caminho) => {
    expect(await carregarPagina(html, caminho)).toEqual([]);
  });

  it.each([
    ['cardapio.html', '/cardapio.html'],
    ['index.html', '/index.html'],
    ['index.html', '/']
  ])('CA08: %s em %s grava exatamente 1 linha', async (html, caminho) => {
    expect(await carregarPagina(html, caminho)).toEqual([caminho]);
  });
});

describe('CAF-000141 RF04 — o navegador identifica a sessão da telemetria', () => {
  async function enviar(mensagem, win, metadados) {
    const supabase = createSupabaseMock({}, { rpcHandlers: { registrar_erro_cliente: () => ({ success: true }) } });
    const rpc = vi.spyOn(supabase, 'rpc');
    await sendErrorToDatabase({ mensagem, metadados }, { window: win, supabase });
    return rpc.mock.calls[0][1].p_metadados;
  }

  it('manda o mesmo identificador em todos os erros da aba e não deixa os metadados trocá-lo', async () => {
    const primeiro = await enviar('um', window);
    const segundo = await enviar('dois', window, { sessao: 'forjada' });

    expect(primeiro.sessao).toBeTruthy();
    expect(segundo.sessao).toBe(primeiro.sessao);
    expect(sessionStorage.getItem(STORAGE_KEY_SESSAO)).toBe(primeiro.sessao);
  });

  it('continua identificando a página quando o armazenamento está bloqueado', async () => {
    const bloqueado = {
      navigator: { userAgent: 'teste', onLine: true },
      location: { pathname: '/totem.html' },
      get sessionStorage() { throw new Error('bloqueado'); }
    };
    const primeiro = await enviar('um', bloqueado);
    const segundo = await enviar('dois', bloqueado);

    expect(primeiro.sessao).toBeTruthy();
    expect(segundo.sessao).toBe(primeiro.sessao);
  });
});

describe('CAF-000141 RF07 — workflow diário só com a service role', () => {
  const yml = ler('.github/workflows/contador_diario.yml');
  const script = yml.slice(yml.indexOf('        run: |\n') + 15)
    .split('\n').map(linha => linha.replace(/^ {10}/, '')).join('\n');

  function rodar(env) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caf-000141-'));
    temporarios.push(dir);
    const log = path.join(dir, 'curl.log');
    fs.writeFileSync(path.join(dir, 'curl'), [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$*" >> "$MOCK_CURL_LOG"',
      'printf "{}\\nHTTP_STATUS:%s\\n" "${MOCK_STATUS:-200}"'
    ].join('\n'), { mode: 0o755 });
    const resultado = spawnSync('bash', ['-e', '-c', script], {
      env: { PATH: `${dir}:${process.env.PATH}`, MOCK_CURL_LOG: log, ...env },
      encoding: 'utf-8'
    });
    const chamadas = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    return { ...resultado, chamadas, rpcs: [...chamadas.matchAll(/rest\/v1\/rpc\/(\w+)/g)].map(m => m[1]) };
  }

  const credenciais = { SUPABASE_URL: 'https://projeto.test', SUPABASE_SERVICE_ROLE_KEY: 'chave-de-teste' };

  it('não agenda cron no GitHub Actions (produção usa pg_cron sem expor service role)', () => {
    expect(yml).not.toMatch(/^\s*schedule:/m);
    expect(yml).not.toMatch(/^\s*-\s*cron:/m);
    expect(yml).toMatch(/^\s*workflow_dispatch:/m);
  });

  it('CA10: sem o secret, falha com mensagem clara e não usa a chave anon', () => {
    const r = rodar({ SUPABASE_URL: 'https://projeto.test', SUPABASE_ANON_KEY: 'chave-anon' });

    expect(r.status).toBe(1);
    expect(r.stdout).toContain('Crie o secret SUPABASE_SERVICE_ROLE_KEY');
    expect(r.chamadas).toBe('');
    expect(yml).not.toContain('SUPABASE_ANON_KEY');
    expect(yml).not.toContain('vars.SUPABASE_SERVICE_ROLE_KEY');
  });

  it('CA04: consolida e depois expurga, sem escrever a chave na saída', () => {
    const r = rodar(credenciais);

    expect(r.status).toBe(0);
    expect(r.rpcs).toEqual(['consolidar_contador_dia_anterior', 'expurgar_dados_antigos']);
    expect(r.stdout + r.stderr).not.toContain('chave-de-teste');
  });

  it('não expurga quando a consolidação falha', () => {
    const r = rodar({ ...credenciais, MOCK_STATUS: '500' });

    expect(r.status).toBe(1);
    expect(r.rpcs).toEqual(['consolidar_contador_dia_anterior']);
  });
});

describe('CAF-000141 — migration no manifesto', () => {
  it('tem checksum atual e rollback', () => {
    const entrada = carregarManifesto().migrations.find(m => m.versao === '141');

    expect(entrada.arquivo).toBe('migration_caf_000141_retencao_telemetria.sql');
    expect(entrada.checksum).toBe(calcularChecksum(fs.readFileSync(`supabase/${entrada.arquivo}`, 'utf8')));
    expect(fs.existsSync(`supabase/rollback/${entrada.rollback}`)).toBe(true);
  });
});

describe('CAF-000141 RF08 a RF10 — avisos de lint, build e cobertura', () => {
  it('CA11: o lint do CI falha com qualquer aviso', () => {
    expect(JSON.parse(ler('package.json')).scripts.lint).toContain('--max-warnings 0');
    expect(ler('.github/workflows/deploy.yml')).toContain('run: npm run lint\n');
  });

  it('CA12: o caixa do admin não usa module.exports', () => {
    expect(ler('js/admin/caixa-admin.js')).not.toContain('module.exports');
  });

  it('CA13: o gerador de Pix entra na cobertura com piso próprio de 90% de linhas', async () => {
    const { default: config } = await import('../vitest.config.js');

    expect(config.test.coverage.exclude).not.toContain('js/pix-brcode.js');
    expect(config.test.coverage.thresholds['js/pix-brcode.js']).toEqual({ lines: 90 });
  });
});

describe('CSV de itens dos pedidos usa as colunas do banco', () => {
  const item = {
    id: 1, nome_produto: 'Cappuccino', quantidade: 2, preco_unitario: 12.5, desconto: 1,
    observacoes: 'Sem açúcar', cortesia_de_item_id: null, cancelado: false,
    pedido_item_adicionais: [{ nome: 'Chantilly', preco: 3.5 }],
    pedido_item_sabores: []
  };
  const cortesia = {
    ...item, id: 2, nome_produto: 'Água', quantidade: 1, desconto: 0, observacoes: null,
    cortesia_de_item_id: 1, cancelado: true, pedido_item_adicionais: []
  };

  it('a massa do teste só usa colunas que existem no schema', () => {
    const { tables } = JSON.parse(ler('tests/fixtures/schema-snapshot.json'));
    const { pedido_item_adicionais: adicionais, pedido_item_sabores: _sabores, ...colunas } = item;

    expect(tables.pedido_itens.columns).toEqual(expect.arrayContaining(Object.keys(colunas)));
    expect(tables.pedido_item_adicionais.columns).toEqual(expect.arrayContaining(Object.keys(adicionais[0])));
  });

  it('exporta produto, observação, adicionais e cortesia preenchidos', async () => {
    window.history.replaceState(null, '', '/admin.html');
    const supabase = createSupabaseMock({
      pedidos: [{
        id: 1, numero_pedido: 42, mesa_codigo: 'M01', status: 'concluido', total: 24,
        created_at: new Date(Date.now() - 60000).toISOString(), pedido_itens: [item, cortesia]
      }]
    });
    harness = createPageHarness('admin.html', { supabase });
    const foraDoTeste = ['js/admin/auth.js', 'js/utils/error-reporter.js', 'js/sw-register.js'];
    await harness.carregarScriptsDaPagina(src => !foraDoTeste.includes(src));
    const ui = window.cafeteriaAdmin;
    ui.session = { isLoggedIn: true, isAdmin: true, user: { id: 'u1', email: 'a@teatro.com' } };
    await harness.aguardarRender();
    const baixar = vi.spyOn(ui, 'downloadCSV').mockImplementation(() => {});
    document.querySelector('#filter-pedido-periodo').value = 'todos';

    harness.clicar('#btn-export-itens');
    await harness.aguardarRender(150);

    expect(baixar).toHaveBeenCalledTimes(1);
    const [, ...linhas] = baixar.mock.calls[0][1].split('\n');
    expect(linhas).toEqual([
      '42;Cappuccino;2;12,50;Chantilly (+R$ 3,50);1,00;Não;Não;Sem açúcar',
      '42;Água;1;12,50;;0,00;Sim;Sim;'
    ]);
  });
});
