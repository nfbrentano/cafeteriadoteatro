import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  createE2EDatabase,
  getOrderedE2EMigrationEntries
} from '../scripts/e2e-db.mjs';
import {
  carregarManifesto,
  validarIntegridadeDiretorio
} from '../scripts/db-migrate.mjs';
import {
  parsearSaidaTap,
  executarArquivoPgTap,
  executarSuitePgTapPglite,
  provisionarBancoPgTap,
  validarAmbienteSeguro,
  PROD_HOST
} from '../scripts/test-db-runner.js';
import {
  SQL_CONSULTA_APP_MIGRATIONS,
  validarConsultaSomenteLeitura,
  obterMigrationsExigidasProducao,
  verificarEstadoMigrations,
  sanitizarLogsErro,
  executarVerificacaoProducao
} from '../scripts/verificar-migrations-producao.mjs';
import {
  parseCsvLine,
  buildSchemaSnapshot
} from '../scripts/gerar-schema-snapshot.mjs';

const ADMIN_ID = '00000000-0000-0000-0000-000000000001';
const BARISTA_ID = '00000000-0000-0000-0000-000000000002';

async function coletarCatalogo(db) {
  const { rows: cols } = await db.query(`
    SELECT table_name, column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
    ORDER BY table_name, ordinal_position
  `);
  const { rows: funcs } = await db.query(`
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.proconfig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f'
    ORDER BY p.proname, args
  `);
  const { rows: trgs } = await db.query(`
    SELECT c.relname AS table_name, t.tgname, pg_get_triggerdef(t.oid) AS def
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND NOT t.tgisinternal
    ORDER BY c.relname, t.tgname
  `);
  return { cols, funcs, trgs };
}

describe('CAF-000138: Banco reconstruível pelo manifesto, E2E fiel, pgTAP real e checagens no deploy', () => {
  let db;
  let manifest;

  beforeAll(async () => {
    manifest = carregarManifesto();
    db = await createE2EDatabase({ env: {}, enableSnapshotReset: false });
    await db.exec(fs.readFileSync(path.resolve('supabase/tests/helpers/pgtap_pglite_compat.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.resolve('supabase/tests/helpers/pgtap_helpers.sql'), 'utf8'));
    await db.exec('SET search_path TO "$user", public, extensions, tap;');
  }, 60000);

  afterAll(async () => {
    if (db) await db.close();
  });

  describe('CA01: Banco vazio reconstruído exclusivamente pelo manifesto', () => {
    it('cria tabelas, triggers e RPCs legadas e executa promocoes_do_dia() e consolidar_contador_dia_anterior()', async () => {
      const integridade = validarIntegridadeDiretorio(manifest);
      expect(integridade.valido, `Órfãos: ${integridade.orfaos.join(', ')}`).toBe(true);

      const { rows: tabelas } = await db.query(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN (
            'adicionais', 'adicional_vinculos', 'pedido_item_adicionais',
            'pedido_item_sabores', 'cortesia_regras', 'promocoes', 'promocao_itens',
            'acessos', 'contador', 'business_hours'
          )
      `);
      expect(tabelas.map(t => t.table_name).sort()).toEqual([
        'acessos',
        'adicionais',
        'adicional_vinculos',
        'business_hours',
        'contador',
        'cortesia_regras',
        'pedido_item_adicionais',
        'pedido_item_sabores',
        'promocao_itens',
        'promocoes'
      ]);

      const { rows: triggers } = await db.query(`
        SELECT tgname FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND NOT t.tgisinternal
          AND tgname IN ('trg_validar_cortesia', 'trg_cancelar_itens_por_pedido', 'trg_cancelar_cortesia_em_cascata')
      `);
      expect(triggers.map(t => t.tgname).sort()).toEqual([
        'trg_cancelar_cortesia_em_cascata',
        'trg_cancelar_itens_por_pedido',
        'trg_validar_cortesia'
      ]);

      const promoRes = await db.query('SELECT * FROM public.promocoes_do_dia()');
      expect(Array.isArray(promoRes.rows)).toBe(true);

      const contRes = await db.query('SELECT public.consolidar_contador_dia_anterior() AS res');
      expect(contRes.rows).toHaveLength(1);
    });
  });

  describe('CA02: Idempotência da baseline aplicada duas vezes', () => {
    it('re-aplicar migration_caf_000138_baseline_legado.sql duas vezes produz 0 erros e catálogo idêntico', async () => {
      const baselineSql = fs.readFileSync(
        path.resolve('supabase/migration_caf_000138_baseline_legado.sql'),
        'utf8'
      );

      await db.exec(baselineSql);
      const catalogoAntes = await coletarCatalogo(db);

      await db.exec(baselineSql);
      const catalogoDepois = await coletarCatalogo(db);

      expect(catalogoDepois.cols).toEqual(catalogoAntes.cols);
      expect(catalogoDepois.funcs).toEqual(catalogoAntes.funcs);
      expect(catalogoDepois.trgs).toEqual(catalogoAntes.trgs);
    });
  });

  describe('CA03: E2E sem arquivos fora do manifesto e tipos alinhados a produção', () => {
    it('getOrderedE2EMigrationEntries retorna exatamente as entradas do manifesto sem remendos externos', () => {
      const ordered = getOrderedE2EMigrationEntries(manifest);
      expect(ordered).toHaveLength(manifest.migrations.length);
      expect(ordered.every(m => m.isManifest === true)).toBe(true);
      expect(ordered.map(m => m.arquivo)).toEqual(manifest.migrations.map(m => m.arquivo));
      expect(ordered.some(m => m.arquivo === 'migration_fase2.sql')).toBe(false);
      expect(ordered.some(m => m.arquivo === 'migration_fase3_final.sql')).toBe(false);
      expect(ordered.some(m => m.arquivo === 'migration_business_hours_fix.sql')).toBe(false);
    });

    it('scripts/e2e-db.mjs não injeta fase2/fase3, não faz replace de texto nem ALTER pronto_em', () => {
      const source = fs.readFileSync(path.resolve('scripts/e2e-db.mjs'), 'utf8');
      expect(source).not.toContain('migration_fase2.sql');
      expect(source).not.toContain('migration_fase3_final.sql');
      expect(source).not.toContain('fechamentos_caixa');
      expect(source).not.toContain('normalizeSqlForE2E');
      expect(source).not.toContain('ADD COLUMN IF NOT EXISTS pronto_em');
    });

    it('lancar_movimento_conta usa p_fechamento_id uuid e cliente_conta_movimentos.fechamento_id é uuid', async () => {
      const { rows: sigs } = await db.query(`
        SELECT pg_get_function_identity_arguments(p.oid) AS args
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'lancar_movimento_conta'
      `);
      expect(sigs).toHaveLength(1);
      expect(sigs[0].args).toContain('p_fechamento_id uuid');
      expect(sigs[0].args).toContain('p_fechamento_mesa_id uuid');

      const { rows: [col] } = await db.query(`
        SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'cliente_conta_movimentos' AND column_name = 'fechamento_id'
      `);
      expect(col?.data_type).toBe('uuid');
    });
  });

  describe('CA04 & CA05: pgcrypto exclusivamente em extensions e auditoria de chamadas sem schema', () => {
    it('pgcrypto está instalado somente no schema extensions e gera/valida totem e qr_token', async () => {
      const { rows: exts } = await db.query(`
        SELECT extnamespace::regnamespace::text AS schema_name
        FROM pg_extension
        WHERE extname = 'pgcrypto'
      `);
      expect(exts).toEqual([{ schema_name: 'extensions' }]);

      await db.exec('BEGIN');
      try {
        await db.exec("INSERT INTO public.mesas (codigo, descricao, ativo, qr_token) VALUES ('M-TEST-138', 'Mesa 138', true, NULL)");
        const { rows: [mesa] } = await db.query("SELECT id, qr_token FROM public.mesas WHERE codigo = 'M-TEST-138'");
        expect(mesa.qr_token).toMatch(/^[a-f0-9]{16}$/);

        const regen = await db.withJwtClaims(
          { sub: ADMIN_ID, role: 'authenticated', email: 'admin@e2e.local' },
          (tx) => tx.query('SELECT public.regenerar_qr_token_mesa($1) AS res', [mesa.id])
        );
        expect(regen.rows[0].res.sucesso).toBe(true);
        expect(regen.rows[0].res.qr_token).toMatch(/^[a-f0-9]{16}$/);

        await db.exec("INSERT INTO public.totens (nome, codigo_pareamento, ativo) VALUES ('Totem Teste 138', '654321', true)");
        const { rows: [pair] } = await db.query("SELECT public.parear_totem('654321') AS res");
        expect(pair.res.sucesso).toBe(true);
        expect(pair.res.token).toMatch(/^[a-f0-9]{64}$/);

        const { rows: [sess] } = await db.query('SELECT public.validar_sessao_totem($1) AS res', [pair.res.token]);
        expect(sess.res.valido).toBe(true);
      } finally {
        await db.exec('ROLLBACK');
      }
    });

    it('nenhuma função em public chama pgcrypto sem schema, e o detector captura função ofensora nomeando-a', async () => {
      const { rows: [clean] } = await db.query('SELECT tap.funcoes_pgcrypto_sem_schema() AS lista');
      expect(clean.lista).toBe('');

      await db.exec('BEGIN');
      try {
        await db.exec(`
          CREATE OR REPLACE FUNCTION public.fn_ofensora_pgcrypto_138()
          RETURNS TEXT LANGUAGE plpgsql SET search_path = public AS $$
          BEGIN
            RETURN encode(digest('x', 'sha256'), 'hex');
          END;
          $$;
        `);
        const { rows: [detected] } = await db.query('SELECT tap.funcoes_pgcrypto_sem_schema() AS lista');
        expect(detected.lista).toContain('fn_ofensora_pgcrypto_138');
      } finally {
        await db.exec('ROLLBACK');
      }
    });
  });

  describe('CA06 & CA07: Runner pgTAP real, parsing estrito e casos negativos', () => {
    it('num PostgreSQL novo, só concede a anon depois que o bootstrap cria o papel', () => {
      const comandos = [];
      provisionarBancoPgTap('postgresql://postgres@localhost:5432/postgres', {
        execFn: (_cmd, _args, opts) => { comandos.push(opts.input || ''); return ''; }
      });

      const sql = comandos.join('\n');
      expect(sql.indexOf('CREATE ROLE anon')).toBeGreaterThan(-1);
      expect(sql.search(/TO anon\b/)).toBeGreaterThan(sql.indexOf('CREATE ROLE anon'));
    });

    it('parsearSaidaTap aprova saída válida e reprova not ok, plano divergente ou plano zero', () => {
      const okTap = parsearSaidaTap('1..2\nok 1 - a\nok 2 - b\n', 'ok.test.sql');
      expect(okTap.valido).toBe(true);
      expect(okTap.ok).toBe(2);
      expect(okTap.planejadas).toBe(2);

      const failTap = parsearSaidaTap('1..2\nok 1 - a\nnot ok 2 - b\n# Looks like you failed 1 test of 2.\n', 'fail.test.sql');
      expect(failTap.valido).toBe(false);
      expect(failTap.notOk).toBe(1);

      const mismatchTap = parsearSaidaTap('1..3\nok 1 - a\nok 2 - b\n', 'mismatch.test.sql');
      expect(mismatchTap.valido).toBe(false);

      const zeroTap = parsearSaidaTap('1..0\n', 'zero.test.sql');
      expect(zeroTap.valido).toBe(false);

      const emptyTap = parsearSaidaTap('ERROR: function plan(integer) does not exist', 'err.test.sql');
      expect(emptyTap.valido).toBe(false);
    });

    it('executarArquivoPgTap invoca psql com ON_ERROR_STOP=1 e bloqueia URL de produção', () => {
      expect(() =>
        executarArquivoPgTap(`postgresql://postgres:x@${PROD_HOST}/postgres`, 'x.test.sql')
      ).toThrow(/banco local\/preview/);
      expect(() => validarAmbienteSeguro(`https://${PROD_HOST}`)).toThrow();

      let capturedArgs = null;
      const res = executarArquivoPgTap(
        'postgresql://postgres:postgres@localhost:5432/postgres',
        'supabase/tests/cupons.test.sql',
        (bin, args) => {
          capturedArgs = { bin, args };
          return '1..1\nok 1 - ok\n';
        }
      );
      expect(capturedArgs.bin).toBe('psql');
      expect(capturedArgs.args).toContain('ON_ERROR_STOP=1');
      expect(res.valido).toBe(true);
    });

    it('executarSuitePgTapPglite falha quando um .test.sql contém asserção falsa ou erro SQL (CA07)', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caf-000138-pgtap-'));
      try {
        const fakeFail = path.join(tmpDir, 'falso.test.sql');
        fs.writeFileSync(fakeFail, "BEGIN;\nSELECT plan(1);\nSELECT ok(false, 'falha proposital');\nSELECT * FROM finish();\nROLLBACK;\n");

        const fakeErr = path.join(tmpDir, 'erro.test.sql');
        fs.writeFileSync(fakeErr, 'BEGIN;\nSELECT plan(1);\nSELECT * FROM tabela_que_nao_existe_138;\nSELECT * FROM finish();\nROLLBACK;\n');

        const silentLogger = { log: () => {}, error: () => {} };
        const resFail = await executarSuitePgTapPglite({ testes: [fakeFail], db, logger: silentLogger });
        expect(resFail.sucesso).toBe(false);
        expect(resFail.totalAssercoesFalhas).toBe(1);

        const resErr = await executarSuitePgTapPglite({ testes: [fakeErr], db, logger: silentLogger });
        expect(resErr.sucesso).toBe(false);
        expect(resErr.falhas).toHaveLength(1);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('CA08, CA09 & CA10: Verificação somente leitura de migrations em produção', () => {
    it('validarConsultaSomenteLeitura aceita apenas SELECT e bloqueia DDL/DML/múltiplos statements', () => {
      expect(validarConsultaSomenteLeitura(SQL_CONSULTA_APP_MIGRATIONS)).toBe(true);
      expect(() => validarConsultaSomenteLeitura('DELETE FROM public.app_migrations;')).toThrow();
      expect(() => validarConsultaSomenteLeitura('SELECT 1; DROP TABLE public.pedidos;')).toThrow();
      expect(() => validarConsultaSomenteLeitura('UPDATE public.app_migrations SET checksum = NULL')).toThrow();
      expect(() => validarConsultaSomenteLeitura('')).toThrow();
    });

    it('aprova quando todas as migrations exigidas existem e ignora legadas pré-072 (D04)', async () => {
      const exigidas = obterMigrationsExigidasProducao(manifest);
      expect(exigidas.length).toBeGreaterThan(0);
      expect(exigidas.every(m => m.exigida_producao !== false)).toBe(true);

      const emittedSql = [];
      const res = await executarVerificacaoProducao({
        dbUrl: 'postgresql://ci_readonly:SuperSecret123@db.example.local:5432/postgres',
        manifest,
        queryRunner: async (_url, sql) => {
          emittedSql.push(sql);
          return exigidas.map(m => ({ versao: m.versao, arquivo: m.arquivo, checksum: m.checksum }));
        },
        logger: { log: () => {} }
      });

      expect(res.ok).toBe(true);
      expect(emittedSql).toHaveLength(1);
      expect(validarConsultaSomenteLeitura(emittedSql[0])).toBe(true);
    });

    it('bloqueia listando versões faltantes (CA08) e checksum divergente (CA09)', async () => {
      const exigidas = obterMigrationsExigidasProducao(manifest);
      const semUltima = exigidas.slice(0, -1).map(m => ({ versao: m.versao, arquivo: m.arquivo, checksum: m.checksum }));
      const ultima = exigidas[exigidas.length - 1];

      await expect(
        executarVerificacaoProducao({
          dbUrl: 'postgresql://ci_readonly:pwd@db.example.local:5432/postgres',
          manifest,
          queryRunner: async () => semUltima,
          logger: { log: () => {} }
        })
      ).rejects.toThrow(new RegExp(ultima.arquivo));

      const comChecksumDivergente = exigidas.map((m, i) => ({
        versao: m.versao,
        arquivo: m.arquivo,
        checksum: i === 0 ? 'checksum_divergente_000' : m.checksum
      }));

      await expect(
        executarVerificacaoProducao({
          dbUrl: 'postgresql://ci_readonly:pwd@db.example.local:5432/postgres',
          manifest,
          queryRunner: async () => comChecksumDivergente,
          logger: { log: () => {} }
        })
      ).rejects.toThrow(/checksum divergente/i);

      const estado = verificarEstadoMigrations(manifest, comChecksumDivergente);
      expect(estado.ok).toBe(false);
      expect(estado.divergencias[0].versao).toBe(exigidas[0].versao);
    });

    it('falha com mensagem clara quando secret ausente/inválido e nunca vaza credencial em erro (CA10 / RNF01)', async () => {
      await expect(
        executarVerificacaoProducao({ dbUrl: '', manifest })
      ).rejects.toThrow(/PROD_DB_READONLY_URL ausente/i);

      await expect(
        executarVerificacaoProducao({ dbUrl: 'http://nao-postgres.invalid', manifest })
      ).rejects.toThrow(/inválido/i);

      const secretUrl = 'postgresql://ci_readonly:SenhaUltraSecreta99@db.example.local:5432/postgres';
      await expect(
        executarVerificacaoProducao({
          dbUrl: secretUrl,
          manifest,
          queryRunner: async () => {
            throw new Error(`connection failed for ${secretUrl}`);
          }
        })
      ).rejects.toThrow(/\[CREDENTIAL_REDACTED\]/);

      const sanitizada = sanitizarLogsErro(`erro com ${secretUrl}`, secretUrl);
      expect(sanitizada).not.toContain('SenhaUltraSecreta99');
    });
  });

  describe('CA11: Snapshot regenerado com extensões, defaults e realtime alinhados ao E2E', () => {
    it('schema-snapshot.json real contém extensions, defaults e realtime e bate com o E2E', async () => {
      const snapshot = JSON.parse(fs.readFileSync(path.resolve('tests/fixtures/schema-snapshot.json'), 'utf8'));
      expect(snapshot.origem).toBe('producao_real');
      expect(snapshot.extensions?.pgcrypto?.schema).toBe('extensions');
      expect(snapshot.defaults?.['acessos.created_at']).toBe('now()');
      expect(snapshot.defaults?.['contador.created_at']).toBe('now()');
      expect(snapshot.realtime?.supabase_realtime).toContain('public.pedidos');
      expect(snapshot.realtime?.supabase_realtime).toContain('public.pedido_itens');

      const { rows: [ext] } = await db.query(
        "SELECT extnamespace::regnamespace::text AS schema_name FROM pg_extension WHERE extname = 'pgcrypto'"
      );
      expect(ext.schema_name).toBe(snapshot.extensions.pgcrypto.schema);

      const { rows: defs } = await db.query(`
        SELECT table_name || '.' || column_name AS key, column_default
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND ((table_name = 'acessos' AND column_name = 'created_at')
            OR (table_name = 'contador' AND column_name = 'created_at'))
      `);
      for (const row of defs) {
        expect(row.column_default).toBe(snapshot.defaults[row.key]);
      }

      // Parser CSV respeita vírgulas internas entre aspas
      expect(parseCsvLine('"12_realtime","supabase_realtime","public.a, public.b"')).toEqual([
        '12_realtime',
        'supabase_realtime',
        'public.a, public.b'
      ]);
      const parsedMini = buildSchemaSnapshot('secao,item,detalhe\n"10_extensao","pgcrypto","extensions | version=1.3"\n"12_realtime","supabase_realtime","public.pedidos, public.pedido_itens"\n');
      expect(parsedMini.extensions.pgcrypto).toEqual({ schema: 'extensions', version: '1.3' });
      expect(parsedMini.realtime.supabase_realtime).toEqual(['public.pedidos', 'public.pedido_itens']);
    });
  });

  describe('CA12: Helpers comportamentais de papel (anon 42501, cargo NULL negado, valor negativo)', () => {
    it('executa as 3 validações-modelo usando tap.como_papel e tap.criar_usuario_teste', async () => {
      const { rows: [resAnon] } = await db.query(`
        SELECT tap.throws_ok(
          $$SELECT tap.como_papel('anon', NULL, $inner$ SELECT public.lancar_movimento_conta('00000000-0000-0000-0000-000000000099'::uuid, 'consumo', 10.00) $inner$)$$,
          '42501',
          NULL,
          'anon 42501'
        ) AS out
      `);
      expect(resAnon.out).toMatch(/^ok /);

      const { rows: [resNeg] } = await db.query(`
        SELECT tap.throws_ok(
          $$SELECT tap.como_papel('authenticated', '${BARISTA_ID}'::uuid, $inner$ SELECT public.lancar_movimento_conta('00000000-0000-0000-0000-000000000099'::uuid, 'consumo', -5.00) $inner$)$$,
          'P0001',
          'O valor do movimento deve ser maior que zero',
          'valor negativo'
        ) AS out
      `);
      expect(resNeg.out).toMatch(/^ok /);

      await db.exec('BEGIN');
      try {
        await db.query("SELECT tap.criar_usuario_teste('00000000-0000-0000-0000-000000009999'::uuid, 'nullrole@e2e.local', 'Sem Cargo', NULL, NULL)");
        await db.exec("INSERT INTO public.mesas (codigo, descricao, ativo) VALUES ('M-ROLE-NULL', 'Mesa Null', true)");
        const { rows: [resNull] } = await db.query(`
          SELECT tap.throws_ok(
            $$SELECT tap.como_papel('authenticated', '00000000-0000-0000-0000-000000009999'::uuid, format('SELECT public.regenerar_qr_token_mesa(%s)', (SELECT id FROM public.mesas WHERE codigo = 'M-ROLE-NULL')))$$,
            '42501',
            NULL,
            'role null negado'
          ) AS out
        `);
        expect(resNull.out).toMatch(/^ok /);
      } finally {
        await db.exec('ROLLBACK');
      }
    });
  });

  describe('CA13: Deploy publica artefato dist-tested sem novo build', () => {
    it('.github/workflows/deploy.yml usa postgres:17-bookworm + pgtap, checa produção e faz download de dist-tested', () => {
      const yml = fs.readFileSync(path.resolve('.github/workflows/deploy.yml'), 'utf8');
      expect(yml).toContain('postgres:17-bookworm');
      expect(yml).toContain('postgresql-17-pgtap');
      expect(yml).toContain('verificar-migrations-producao:');
      expect(yml).toContain('secrets.PROD_DB_READONLY_URL');
      expect(yml).toContain('name: dist-tested');
      expect(yml).toContain('actions/download-artifact@v7');
      expect(yml).toContain('needs: [db-tests, verificar-migrations-producao]');

      // Garante que apenas db-tests executa npm run build (build-and-deploy não refaz build)
      const buildOccurrences = yml.match(/npm run build/g) || [];
      expect(buildOccurrences).toHaveLength(1);
    });
  });
});
