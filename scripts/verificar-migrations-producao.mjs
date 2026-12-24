#!/usr/bin/env node
/**
 * scripts/verificar-migrations-producao.mjs
 * CAF-000138 (RF06 / RNF01 / CA08, CA09, CA10)
 *
 * Verifica em modo ESTRITAMENTE SOMENTE LEITURA se o banco de produção possui
 * todas as migrations exigidas pelo manifesto canônico (exigida_producao !== false)
 * e se os checksums registrados conferem com o repositório.
 *
 * Segurança:
 * - Executa apenas SELECT em public.app_migrations (bloqueia qualquer DDL/DML)
 * - Nunca exibe a URL ou senha de conexão em logs ou mensagens de erro
 * - Falha explicitamente se PROD_DB_READONLY_URL estiver ausente ou inválido (nunca pula)
 */

import path from 'path';
import { execFileSync } from 'child_process';
import {
  carregarManifesto,
  calcularDiferencasMigracao
} from './db-migrate.mjs';

export const SQL_CONSULTA_APP_MIGRATIONS =
  "SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) FROM (SELECT versao, arquivo, checksum FROM public.app_migrations ORDER BY versao, arquivo) t;";

const PALAVRAS_ESCRITA_PROIBIDAS =
  /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|COPY|VACUUM|COMMENT|REINDEX|LOCK|CALL|DO|SET|RESET|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|MERGE|LISTEN|NOTIFY|EXECUTE|PREPARE)\b/i;

/**
 * Garante que o SQL emitido contra produção seja estritamente uma única instrução SELECT.
 * @param {string} sql
 * @returns {boolean}
 */
export function validarConsultaSomenteLeitura(sql) {
  const limpo = String(sql || '').trim();
  if (!limpo) {
    throw new Error('[CAF-000138][SEGURANÇA] Consulta SQL vazia bloqueada.');
  }

  // Remove comentários SQL antes de inspecionar
  const semComentarios = limpo
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();

  // Remove apenas strings literais simples ('...') para evitar falsos positivos em nomes
  const semLiterais = semComentarios.replace(/'(?:''|[^'])*'/g, "''");

  if (!/^SELECT\b/i.test(semLiterais)) {
    throw new Error('[CAF-000138][SEGURANÇA] Apenas comandos SELECT são permitidos na checagem de produção.');
  }

  const semPontoVirgulaFinal = semLiterais.replace(/;\s*$/, '');
  if (semPontoVirgulaFinal.includes(';')) {
    throw new Error('[CAF-000138][SEGURANÇA] Múltiplos statements SQL são proibidos na checagem de produção.');
  }

  if (PALAVRAS_ESCRITA_PROIBIDAS.test(semPontoVirgulaFinal)) {
    throw new Error('[CAF-000138][SEGURANÇA] Comando SQL com palavra-chave não permitida (somente leitura) bloqueado.');
  }

  return true;
}

/**
 * Remove URL e senha da mensagem de erro/log (RNF01).
 * @param {string} message
 * @param {string} [dbUrl]
 * @returns {string}
 */
export function sanitizarLogsErro(message, dbUrl = '') {
  let out = String(message || '');
  if (dbUrl) {
    out = out.split(dbUrl).join('[CREDENTIAL_REDACTED]');
    try {
      const parsed = new URL(dbUrl);
      if (parsed.password) {
        out = out.split(parsed.password).join('********');
        out = out.split(decodeURIComponent(parsed.password)).join('********');
      }
    } catch {
      // ignora URL inválida e continua com regex genérica
    }
  }
  out = out.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)([^@\s]+)(@)/gi, '$1********$3');
  return out;
}

/**
 * Retorna apenas as migrations exigidas em produção (D04: a partir da 072 + novas).
 * @param {Object} manifest
 * @returns {Array}
 */
export function obterMigrationsExigidasProducao(manifest) {
  const lista = Array.isArray(manifest?.migrations) ? manifest.migrations : [];
  return lista.filter((m) => m && m.exigida_producao !== false);
}

/**
 * Compara o estado de app_migrations em produção contra as versões exigidas do manifesto.
 * @param {Object} manifest
 * @param {Array} migrationsBanco
 */
export function verificarEstadoMigrations(manifest, migrationsBanco = []) {
  const exigidas = obterMigrationsExigidasProducao(manifest);
  const { pendentes, divergencias, aplicadas } = calcularDiferencasMigracao(exigidas, migrationsBanco);
  return {
    ok: pendentes.length === 0 && divergencias.length === 0,
    totalExigidas: exigidas.length,
    aplicadas,
    faltantes: pendentes,
    divergencias
  };
}

function consultarViaPsql(dbUrl, sql) {
  const raw = execFileSync(
    'psql',
    ['-X', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', sql, dbUrl],
    { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [];
}

/**
 * Executa a verificação completa de migrations de produção.
 * @param {Object} options
 */
export async function executarVerificacaoProducao({
  dbUrl = process.env.PROD_DB_READONLY_URL || '',
  manifest = null,
  manifestPath = undefined,
  queryRunner = consultarViaPsql,
  logger = console
} = {}) {
  const url = String(dbUrl || '').trim();
  if (!url) {
    throw new Error(
      '[CAF-000138] Secret PROD_DB_READONLY_URL ausente ou vazio. Configure uma conexão somente leitura em Settings > Secrets > Actions antes de publicar na main.'
    );
  }

  if (!/^postgres(?:ql)?:\/\//i.test(url)) {
    throw new Error(
      '[CAF-000138] PROD_DB_READONLY_URL inválido: esperado formato postgresql://... (credencial omitida).'
    );
  }

  validarConsultaSomenteLeitura(SQL_CONSULTA_APP_MIGRATIONS);

  const manifesto = manifest || carregarManifesto(manifestPath);
  const exigidas = obterMigrationsExigidasProducao(manifesto);

  let migrationsBanco;
  try {
    migrationsBanco = await queryRunner(url, SQL_CONSULTA_APP_MIGRATIONS);
  } catch (err) {
    const safeMsg = sanitizarLogsErro(err?.stderr ? String(err.stderr).trim() : err?.message, url);
    throw new Error(`[CAF-000138] Falha ao consultar public.app_migrations em produção: ${safeMsg}`);
  }

  const estado = verificarEstadoMigrations(manifesto, migrationsBanco);

  if (estado.faltantes.length > 0) {
    const lista = estado.faltantes.map((m) => `  - versão ${m.versao}: ${m.arquivo}`).join('\n');
    const detalhesDiv = estado.divergencias.length > 0
      ? '\nChecksums divergentes:\n' + estado.divergencias.map((d) => `  - versão ${d.versao} (${d.arquivo})`).join('\n')
      : '';
    throw new Error(
      `[CAF-000138] Deploy bloqueado: ${estado.faltantes.length} migration(s) exigida(s) ausente(s) em produção:\n${lista}${detalhesDiv}`
    );
  }

  if (estado.divergencias.length > 0) {
    const lista = estado.divergencias
      .map((d) => `  - versão ${d.versao} (${d.arquivo}): banco=${d.checksumBanco} | manifesto=${d.checksumManifesto}`)
      .join('\n');
    throw new Error(
      `[CAF-000138] Deploy bloqueado: ${estado.divergencias.length} migration(s) com checksum divergente em produção:\n${lista}`
    );
  }

  logger.log(
    `✓ Produção sincronizada: ${estado.aplicadas.length}/${exigidas.length} migration(s) exigida(s) presente(s) e íntegra(s).`
  );
  return estado;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('scripts/verificar-migrations-producao.mjs')) {
  executarVerificacaoProducao()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`\n❌ ${sanitizarLogsErro(err?.message, process.env.PROD_DB_READONLY_URL)}\n`);
      process.exit(1);
    });
}
