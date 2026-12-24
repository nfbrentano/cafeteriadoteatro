#!/usr/bin/env node
/**
 * CAF-000092 / CAF-000099 / CAF-000138 — Test DB Runner (pgTAP real)
 * Valida estrutura, provisiona o banco exclusivamente com o manifesto canônico,
 * instala pgTAP no schema `tap` e executa todos os arquivos `.test.sql` com
 * ON_ERROR_STOP=1 e validação estrita da saída TAP.
 *
 * Regra Crítica (RNF01 / CA15):
 * Aborta imediatamente com erro se tentar apontar para o host de produção.
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import {
  carregarManifesto,
  calcularChecksum,
  getSqlSetupAppMigrations,
  SQL_DIR
} from './db-migrate.mjs';
import { createE2EDatabase } from './e2e-db.mjs';

export const PROD_HOST = 'nyretgvzbnbtiyeioeju.supabase.co';
export const DEFAULT_BOOTSTRAP_PATH = path.resolve(SQL_DIR, 'e2e/00_bootstrap.sql');
export const DEFAULT_SEED_PATH = path.resolve(SQL_DIR, 'e2e/01_seed.sql');
export const DEFAULT_HELPERS_PATH = path.resolve(SQL_DIR, 'tests/helpers/pgtap_helpers.sql');
export const DEFAULT_PGLITE_COMPAT_PATH = path.resolve(SQL_DIR, 'tests/helpers/pgtap_pglite_compat.sql');

export function validarAmbienteSeguro(dbUrl = process.env.TEST_DATABASE_URL || process.env.SUPABASE_DB_URL || process.env.DATABASE_URL || '') {
  if (dbUrl && (dbUrl.includes(PROD_HOST) || dbUrl.includes('nyretgvzbnbtiyeioeju'))) {
    throw new Error('testes SQL só rodam em banco local/preview');
  }
  return true;
}

export function listarTestesSql(dir = 'supabase/tests') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.test.sql'))
    .sort()
    .map(f => path.join(dir, f));
}

export function validarEstruturaPgTap(conteudoSql) {
  const temBegin = /BEGIN;/i.test(conteudoSql);
  const temPlan = /plan\s*\(/i.test(conteudoSql);
  const temFinish = /finish\s*\(\s*\)/i.test(conteudoSql);
  const temRollback = /ROLLBACK;/i.test(conteudoSql);
  const temOkTrue = /ok\s*\(\s*true\b/i.test(conteudoSql);

  return {
    valido: temBegin && temPlan && temFinish && temRollback && !temOkTrue,
    temBegin,
    temPlan,
    temFinish,
    temRollback,
    temOkTrue
  };
}

/**
 * Faz o parse estrito da saída TAP produzida por pgTAP via psql.
 * Reprova se houver `not ok`, plano ausente/zero, divergência entre planejado e executado ou aviso de falha.
 * @param {string} output
 * @param {string} [arquivo]
 */
export function parsearSaidaTap(output, arquivo = '') {
  const linhas = String(output || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  let planejadas = null;
  let ok = 0;
  let notOk = 0;
  const falhasDetalhes = [];

  for (const linha of linhas) {
    const planMatch = linha.match(/^1\.\.(\d+)$/);
    if (planMatch) {
      planejadas = Number(planMatch[1]);
      continue;
    }

    if (/^ok\s+\d+\b/.test(linha)) {
      ok++;
      continue;
    }

    if (/^not ok\s+\d+\b/.test(linha)) {
      notOk++;
      falhasDetalhes.push(linha);
      continue;
    }

    if (/^#\s*Looks like you (failed|planned)\b/i.test(linha)) {
      falhasDetalhes.push(linha);
    }
  }

  const executadas = ok + notOk;
  const erros = [];

  if (planejadas === null || planejadas <= 0) {
    erros.push(`Plano TAP ausente ou inválido (${arquivo || 'desconhecido'})`);
  }
  if (notOk > 0) {
    erros.push(`${notOk} asserção(ões) falharam: ${falhasDetalhes.join(' | ')}`);
  }
  if (planejadas !== null && executadas !== planejadas) {
    erros.push(`Plano divergente: planejadas=${planejadas}, executadas=${executadas}`);
  }
  if (falhasDetalhes.length > 0 && notOk === 0) {
    erros.push(`Resumo TAP reportou falha: ${falhasDetalhes.join(' | ')}`);
  }

  return {
    valido: erros.length === 0,
    planejadas: planejadas ?? 0,
    executadas,
    ok,
    notOk,
    falhasDetalhes,
    erros
  };
}

function executarPsql(dbUrl, args, inputSql = undefined, execFn = execFileSync) {
  return execFn('psql', ['-X', '-v', 'ON_ERROR_STOP=1', ...args, dbUrl], {
    input: inputSql,
    encoding: 'utf-8',
    stdio: inputSql !== undefined ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe']
  });
}

function readSqlNormalized(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

/**
 * Provisiona o banco PostgreSQL de teste com:
 * 1. Schema `tap` + extensão pgTAP no schema `tap` + search_path persistido
 * 2. Bootstrap (`00_bootstrap.sql`)
 * 3. Tabela `public.app_migrations`
 * 4. 100% das migrations do manifesto canônico (ZERO arquivos fora do manifesto, ZERO text replace)
 * 5. Seed sintético (`01_seed.sql`)
 * 6. Helpers comportamentais (`pgtap_helpers.sql`)
 */
export function provisionarBancoPgTap(dbUrl, options = {}) {
  validarAmbienteSeguro(dbUrl);

  const execFn = options.execFn || execFileSync;
  const sqlDir = options.sqlDir || SQL_DIR;
  const bootstrapPath = options.bootstrapPath || DEFAULT_BOOTSTRAP_PATH;
  const seedPath = options.seedPath || DEFAULT_SEED_PATH;
  const helpersPath = options.helpersPath || DEFAULT_HELPERS_PATH;
  const manifest = options.manifest || carregarManifesto(options.manifestPath);

  const setupExtSql = `
    CREATE SCHEMA IF NOT EXISTS extensions;
    CREATE SCHEMA IF NOT EXISTS tap;
    CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA tap;
    DO $$
    BEGIN
      EXECUTE format('ALTER DATABASE %I SET search_path TO "$user", public, extensions, tap;', current_database());
    END $$;
  `;
  executarPsql(dbUrl, ['-q'], setupExtSql, execFn);

  // Aplica bootstrap pré-manifesto
  executarPsql(dbUrl, ['-q'], readSqlNormalized(bootstrapPath), execFn);
  // Só depois do bootstrap: num PostgreSQL novo os papéis ainda não existem antes dele
  executarPsql(dbUrl, ['-q'], 'GRANT USAGE ON SCHEMA tap TO anon, authenticated, service_role;', execFn);
  executarPsql(dbUrl, ['-q'], getSqlSetupAppMigrations(), execFn);

  // Aplica exclusivamente o manifesto canônico em ordem
  const migrations = Array.isArray(manifest?.migrations) ? manifest.migrations : [];
  for (const entry of migrations) {
    const filePath = path.resolve(sqlDir, entry.arquivo);
    if (!fs.existsSync(filePath)) {
      throw new Error(`[CAF-000138] Arquivo de migration ausente: ${filePath}`);
    }
    const sql = readSqlNormalized(filePath);
    executarPsql(dbUrl, ['-q'], sql, execFn);

    const checksum = entry.checksum || calcularChecksum(sql);
    const versaoEsc = String(entry.versao).replace(/'/g, "''");
    const arqEsc = String(entry.arquivo).replace(/'/g, "''");
    const chkEsc = String(checksum).replace(/'/g, "''");
    executarPsql(
      dbUrl,
      ['-q'],
      `INSERT INTO public.app_migrations (versao, arquivo, checksum)
       VALUES ('${versaoEsc}', '${arqEsc}', '${chkEsc}')
       ON CONFLICT (versao) DO UPDATE SET arquivo = EXCLUDED.arquivo, checksum = EXCLUDED.checksum;`,
      execFn
    );
  }

  // Aplica seed sintético e helpers pgTAP
  if (fs.existsSync(seedPath)) {
    executarPsql(dbUrl, ['-q'], readSqlNormalized(seedPath), execFn);
  }
  if (fs.existsSync(helpersPath)) {
    executarPsql(dbUrl, ['-q'], readSqlNormalized(helpersPath), execFn);
  }

  return { migrationsAplicadas: migrations.length };
}

/**
 * Executa um único arquivo `.test.sql` contra o PostgreSQL via psql com ON_ERROR_STOP=1
 * e valida a saída TAP.
 */
export function executarArquivoPgTap(dbUrl, arquivo, execFn = execFileSync) {
  validarAmbienteSeguro(dbUrl);
  const output = executarPsql(dbUrl, ['-q', '-t', '-A', '-f', arquivo], undefined, execFn);
  const resultado = parsearSaidaTap(output, path.basename(arquivo));
  return { arquivo, output, ...resultado };
}

/**
 * Executa a suíte completa pgTAP contra um PostgreSQL local com pgtap instalado.
 */
export function executarSuitePgTap({
  dbUrl,
  testes = listarTestesSql(),
  skipProvision = process.env.PGTAP_SKIP_PROVISION === '1',
  execFn = execFileSync,
  logger = console
} = {}) {
  validarAmbienteSeguro(dbUrl);

  if (!skipProvision) {
    logger.log('--- Provisionando banco PostgreSQL de teste pelo manifesto canônico ---');
    const prov = provisionarBancoPgTap(dbUrl, { execFn });
    logger.log(`✓ Banco provisionado: ${prov.migrationsAplicadas} migrations do manifesto aplicadas + pgTAP no schema tap.`);
  }

  let totalArquivos = 0;
  let totalAssercoesOk = 0;
  let totalAssercoesFalhas = 0;
  const falhas = [];

  logger.log('\n--- Executando suíte pgTAP com ON_ERROR_STOP=1 ---');
  for (const arq of testes) {
    totalArquivos++;
    const nome = path.basename(arq);
    try {
      const res = executarArquivoPgTap(dbUrl, arq, execFn);
      totalAssercoesOk += res.ok;
      totalAssercoesFalhas += res.notOk;

      if (!res.valido) {
        logger.error(`❌ ${nome}: ${res.erros.join('; ')}`);
        falhas.push({ arquivo: arq, erros: res.erros, output: res.output });
      } else {
        logger.log(`✓ ${nome}: ${res.ok}/${res.planejadas} asserções aprovadas`);
      }
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr).trim() : err.message;
      logger.error(`❌ ${nome}: erro SQL na execução — ${stderr}`);
      falhas.push({ arquivo: arq, erros: [stderr], output: '' });
    }
  }

  return {
    sucesso: falhas.length === 0 && totalAssercoesOk > 0,
    totalArquivos,
    totalAssercoesOk,
    totalAssercoesFalhas,
    falhas
  };
}

/**
 * Executa a suíte pgTAP localmente em PostgreSQL 17 real (PGlite WASM) utilizando
 * exclusivamente o manifesto canônico e a camada de compatibilidade no schema `tap`.
 */
export async function executarSuitePgTapPglite({
  testes = listarTestesSql(),
  helpersPath = DEFAULT_HELPERS_PATH,
  compatPath = DEFAULT_PGLITE_COMPAT_PATH,
  db = null,
  logger = console
} = {}) {
  validarAmbienteSeguro();

  const ownDb = !db;
  const e2eDb = db || await createE2EDatabase({ env: {}, enableSnapshotReset: false });

  try {
    if (fs.existsSync(compatPath)) {
      await e2eDb.exec(readSqlNormalized(compatPath));
    }
    if (fs.existsSync(helpersPath)) {
      await e2eDb.exec(readSqlNormalized(helpersPath));
    }
    await e2eDb.exec('SET search_path TO "$user", public, extensions, tap;');

    let totalArquivos = 0;
    let totalAssercoesOk = 0;
    let totalAssercoesFalhas = 0;
    const falhas = [];

    logger.log('\n--- Executando suíte pgTAP em PostgreSQL 17 (PGlite local) ---');
    for (const arq of testes) {
      totalArquivos++;
      const nome = path.basename(arq);
      const sql = readSqlNormalized(arq);
      try {
        const results = await e2eDb.exec(sql);
        const linhas = [];
        for (const res of results || []) {
          for (const row of res?.rows || []) {
            for (const val of Object.values(row)) {
              if (val !== null && val !== undefined && String(val).trim() !== '') {
                linhas.push(String(val));
              }
            }
          }
        }
        const output = linhas.join('\n');
        const parsed = parsearSaidaTap(output, nome);
        totalAssercoesOk += parsed.ok;
        totalAssercoesFalhas += parsed.notOk;

        if (!parsed.valido) {
          logger.error(`❌ ${nome}: ${parsed.erros.join('; ')}`);
          falhas.push({ arquivo: arq, erros: parsed.erros, output });
        } else {
          logger.log(`✓ ${nome}: ${parsed.ok}/${parsed.planejadas} asserções aprovadas`);
        }
      } catch (err) {
        // Garante que transação abortada não contamine os próximos testes
        try {
          await e2eDb.exec('ROLLBACK;');
        } catch {
          // ignora se já fora de transação
        }
        logger.error(`❌ ${nome}: erro SQL na execução — ${err.message}`);
        falhas.push({ arquivo: arq, erros: [err.message], output: '' });
      }
    }

    return {
      sucesso: falhas.length === 0 && totalAssercoesOk > 0,
      totalArquivos,
      totalAssercoesOk,
      totalAssercoesFalhas,
      falhas
    };
  } finally {
    if (ownDb && e2eDb) {
      await e2eDb.close();
    }
  }
}

export async function run() {
  console.log('--- CAF-000092 / CAF-000099 / CAF-000138: Executor de Testes SQL Isolados (pgTAP) ---');

  // 1. Trava de Produção (CA15 / RNF01)
  try {
    validarAmbienteSeguro();
    console.log('✓ Trava de segurança: host de produção NÃO detectado.');
  } catch (err) {
    console.error(`❌ ERRO FATAL: ${err.message}`);
    process.exit(1);
  }

  // 2. Coletar e validar estrutura dos arquivos de teste pgTAP
  const testes = listarTestesSql();
  console.log(`✓ Encontrados ${testes.length} arquivos de teste em supabase/tests/`);

  let falhasEstrutura = 0;
  for (const arq of testes) {
    const conteudo = fs.readFileSync(arq, 'utf8');
    const checagem = validarEstruturaPgTap(conteudo);
    if (!checagem.valido) {
      if (checagem.temOkTrue) {
        console.error(`❌ Arquivo ${arq} contém asserção placeholder ok(true, ...). É obrigatório utilizar asserções pgTAP reais.`);
      } else {
        console.error(`❌ Arquivo ${arq} não possui estrutura pgTAP transacional válida (BEGIN, plan, finish, ROLLBACK).`);
      }
      falhasEstrutura++;
    } else {
      console.log(`✓ ${path.basename(arq)}: estrutura pgTAP e asserções reais OK`);
    }
  }

  if (falhasEstrutura > 0) {
    console.error(`❌ Total de falhas de estrutura em testes SQL: ${falhasEstrutura}`);
    process.exit(1);
  }

  // 3. Execução real em PostgreSQL com pgTAP (psql se TEST_DATABASE_URL/DATABASE_URL existir; senão PGlite)
  const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (dbUrl) {
    const resumo = executarSuitePgTap({ dbUrl, testes });
    console.log(
      `\nResumo pgTAP: ${resumo.totalArquivos} arquivo(s), ${resumo.totalAssercoesOk} asserção(ões) aprovada(s), ${resumo.totalAssercoesFalhas} falha(s).`
    );
    if (!resumo.sucesso) {
      console.error(`❌ Suíte pgTAP falhou em ${resumo.falhas.length} arquivo(s).`);
      process.exit(1);
    }
  } else {
    const resumo = await executarSuitePgTapPglite({ testes });
    console.log(
      `\nResumo pgTAP (PGlite): ${resumo.totalArquivos} arquivo(s), ${resumo.totalAssercoesOk} asserção(ões) aprovada(s), ${resumo.totalAssercoesFalhas} falha(s).`
    );
    if (!resumo.sucesso) {
      console.error(`❌ Suíte pgTAP falhou em ${resumo.falhas.length} arquivo(s).`);
      process.exit(1);
    }
  }

  console.log('✓ Todos os testes SQL pgTAP foram validados com sucesso.');
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  run().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
