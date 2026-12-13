import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ESLint } from 'eslint';
import { minimatch, escape as minimatchEscape } from 'minimatch';
import eslintConfig from '../eslint.config.js';
import { obterSugestoesCarrinho } from '../js/utils/sugestoes.js';

const require = createRequire(import.meta.url);
const crossSpawn = require('cross-spawn');
const crossSpawnEscape = require('cross-spawn/lib/util/escape');

function parseSemver(versionStr) {
  const clean = String(versionStr || '').replace(/^[\^~>=<]+/, '').trim();
  const [major, minor, patch] = clean.split('.').map((n) => parseInt(n, 10));
  return { major: major || 0, minor: minor || 0, patch: patch || 0, raw: clean };
}

function isAtLeast(versionStr, minMajor, minMinor, minPatch) {
  const v = parseSemver(versionStr);
  if (v.major !== minMajor) return v.major > minMajor;
  if (v.minor !== minMinor) return v.minor > minMinor;
  return v.patch >= minPatch;
}

describe('CAF-000161: Resolução dos Alertas Dependabot #3, #4, #5, #7 e #8 (cross-spawn e minimatch)', () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  const lockPkg = JSON.parse(fs.readFileSync(path.resolve('package-lock.json'), 'utf8'));
  const crossSpawnPkg = JSON.parse(fs.readFileSync(path.resolve('node_modules/cross-spawn/package.json'), 'utf8'));
  const minimatchPkg = JSON.parse(fs.readFileSync(path.resolve('node_modules/minimatch/package.json'), 'utf8'));
  const eslintPkg = JSON.parse(fs.readFileSync(path.resolve('node_modules/eslint/package.json'), 'utf8'));
  const wsPkg = JSON.parse(fs.readFileSync(path.resolve('node_modules/ws/package.json'), 'utf8'));

  describe('CA01: Atualização e proteção de cross-spawn >= 7.1.1 (Alertas Dependabot #5 e #8)', () => {
    it('caminho feliz: cross-spawn instalado e declarado em overrides está em versão >= 7.1.1', () => {
      expect(rootPkg.overrides).toBeDefined();
      expect(isAtLeast(rootPkg.overrides['cross-spawn'], 7, 1, 1)).toBe(true);
      expect(isAtLeast(crossSpawnPkg.version, 7, 1, 1)).toBe(true);
    });

    it('caso negativo/auditoria completa do lockfile: zero instâncias de cross-spawn <= 7.1.0 em toda a árvore', () => {
      const entries = Object.entries(lockPkg.packages || {}).filter(
        ([pkgPath]) => pkgPath === 'node_modules/cross-spawn' || pkgPath.endsWith('/node_modules/cross-spawn')
      );

      expect(entries.length).toBeGreaterThanOrEqual(1);
      for (const [pkgPath, meta] of entries) {
        expect(isAtLeast(meta.version, 7, 1, 1), `${pkgPath}@${meta.version} deve ser >= 7.1.1`).toBe(true);
        expect(meta.version).not.toBe('7.0.6');
        expect(meta.version).not.toBe('7.1.0');
      }
    });
  });

  describe('CA02: Atualização e desduplicação de minimatch >= 11.0.13 (Alertas Dependabot #3, #4 e #7)', () => {
    it('caminho feliz: minimatch instalado, desduplicado e protegido em overrides em versão >= 11.0.13', () => {
      expect(rootPkg.overrides).toBeDefined();
      expect(isAtLeast(rootPkg.overrides['minimatch'], 11, 0, 13)).toBe(true);
      expect(isAtLeast(minimatchPkg.version, 11, 0, 13)).toBe(true);
      // Valida também ws >= 8.22.3 (GHSA-37g9-w4hg-h9qr auditado no lockfile)
      expect(isAtLeast(wsPkg.version, 8, 22, 3)).toBe(true);
    });

    it('caso negativo/auditoria completa do lockfile: zero instâncias de minimatch < 11.0.13 em toda a árvore', () => {
      const entries = Object.entries(lockPkg.packages || {}).filter(
        ([pkgPath]) => pkgPath === 'node_modules/minimatch' || pkgPath.endsWith('/node_modules/minimatch')
      );

      expect(entries.length).toBe(1);
      for (const [pkgPath, meta] of entries) {
        expect(isAtLeast(meta.version, 11, 0, 13), `${pkgPath}@${meta.version} deve ser >= 11.0.13`).toBe(true);
        expect(meta.version).not.toBe('10.2.6');
        expect(meta.version).not.toBe('11.0.8');
        expect(meta.version).not.toBe('11.0.10');
      }
    });
  });

  describe('CA03: Mitigação funcional real dos vetores em cross-spawn (Alertas #5 e #8)', () => {
    it('caminho feliz (Alerta #5): dobra barras invertidas antes de aspas e no final do argumento em batchArgument e preserva literais em processo real', () => {
      // CVE-2026-137198 / CVE-2026-137199: barras invertidas seguidas de aspas duplas no 2º parse de batch
      const escapedWithQuote = crossSpawnEscape.batchArgument('a\\"b & calc.exe');
      expect(escapedWithQuote).toBe('"a\\\\""b & calc.exe"');

      const escapedTrailing = crossSpawnEscape.batchArgument('caminho\\final\\');
      expect(escapedTrailing).toBe('"caminho\\final\\\\"');

      // Execução real de processo filho via crossSpawn.sync preservando argumentos hostis literalmente
      const payloads = ['a\\"b', 'trailing\\\\', '!secret.txt', '& echo INJECTED', '%PATH%'];
      const res = crossSpawn.sync(
        process.execPath,
        ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', '--', ...payloads],
        { encoding: 'utf8' }
      );

      expect(res.status).toBe(0);
      expect(res.error).toBeFalsy();
      expect(JSON.parse(res.stdout)).toEqual(payloads);
    });

    it('limites e casos negativos (Alerta #8): comandos com espaços/delimitadores são estritamente entreaspados e quebras de linha são rejeitadas', () => {
      // CVE-2026-137197: comando não trivial contendo espaços, ponto-e-vírgula ou igual
      expect(crossSpawnEscape.command('npm install')).toBe('"npm install"');
      expect(crossSpawnEscape.batchCommand('tool;calc=1')).toBe('"tool;calc=1"');
      expect(crossSpawnEscape.command('%COMSPEC%')).toBe('"%%cd:~,%COMSPEC%%cd:~,%"');

      // Quebras de linha (\r ou \n) em comandos ou argumentos devem lançar TypeError para impedir separação no cmd.exe
      expect(() => crossSpawnEscape.command('tool\ncalc')).toThrow(TypeError);
      expect(() => crossSpawnEscape.batchCommand('tool\rcalc')).toThrow(TypeError);
      expect(() => crossSpawnEscape.argument('arg1\nwhoami')).toThrow(TypeError);
      expect(() => crossSpawnEscape.batchArgument('arg1\r\nwhoami')).toThrow(TypeError);
    });
  });

  describe('CA04: Mitigação funcional real dos vetores em minimatch (Alertas #3, #4 e #7)', () => {
    it('caminho feliz e negativo (Alerta #7): minimatch.escape() neutraliza !, #, barras com braces e windowsPathsNoEscape + magicalBraces', () => {
      // 1. Leading '!' não pode virar negação
      const escBang = minimatchEscape('!secret.txt');
      expect(minimatch('!secret.txt', escBang)).toBe(true);
      expect(minimatch('public.txt', escBang)).toBe(false);

      // 2. Leading '#' não pode virar comentário vazio
      const escHash = minimatchEscape('#notes.md');
      expect(minimatch('#notes.md', escHash)).toBe(true);
      expect(minimatch('other.md', escHash)).toBe(false);

      // 3. Escape de barra invertida seguido de curinga combinado com expansão de chaves
      const escBackslashWild = `${minimatchEscape('x\\*')}.{js,ts}`;
      expect(minimatch('x\\*.js', escBackslashWild)).toBe(true);
      expect(minimatch('x\\*.ts', escBackslashWild)).toBe(true);
      expect(minimatch('x\\INJECTED.js', escBackslashWild)).toBe(false);

      const escInlineBrace = minimatchEscape('x\\*{,}');
      expect(minimatch('x\\*', escInlineBrace)).toBe(true);
      expect(minimatch('x\\ANYTHING', escInlineBrace)).toBe(false);

      const escMagicalBrace = minimatchEscape('x\\*{,}', { magicalBraces: true });
      expect(minimatch('x\\*{,}', escMagicalBrace, { magicalBraces: true })).toBe(true);
      expect(minimatch('x\\ANYTHING', escMagicalBrace, { magicalBraces: true })).toBe(false);

      // 4. Interação entre windowsPathsNoEscape e magicalBraces
      const opts = { windowsPathsNoEscape: true, magicalBraces: true };
      const escBraces = minimatchEscape('x{a,b}', opts);
      expect(minimatch('x{a,b}', escBraces, opts)).toBe(true);
      expect(minimatch('xa', escBraces, opts)).toBe(false);
      expect(minimatch('x[]a]', escBraces, opts)).toBe(false);
    });

    it('limite de DoS (Alerta #3): padrões repetitivos **/.. sob optimizationLevel >= 2 não causam amplificação descontrolada', () => {
      const start = performance.now();
      const pattern = `${'**/../'.repeat(18)}*.js`;
      let matched = false;
      let threwRangeError = false;

      try {
        matched = minimatch('a/b/index.js', pattern, { optimizationLevel: 2 });
      } catch (err) {
        threwRangeError = err instanceof RangeError;
      }

      const elapsed = performance.now() - start;
      expect(elapsed).toBeLessThan(250);
      expect(typeof matched === 'boolean' || threwRangeError).toBe(true);
    });

    it('isolamento de cache (Alerta #4): opções com __proto__ ou NaN não envenenam o cache compartilhado do minimatch', () => {
      const protoPayload = JSON.parse('{"__proto__":{"nocase":true}}');
      minimatch('ARQUIVO.JS', '*.js', protoPayload);

      // Chamada subsequente sem opções deve continuar case-sensitive (false para ARQUIVO.JS contra *.js)
      expect(minimatch('ARQUIVO.JS', '*.js')).toBe(false);
      expect(minimatch('arquivo.js', '*.js')).toBe(true);

      // Valores numéricos especiais (NaN / Infinity) não devem colidir com null/opções padrão
      minimatch('a/b/c.js', '**/*.js', { maxGlobstarRecursion: Number.NaN });
      expect(minimatch('a/b/c.js', '**/*.js')).toBe(true);
    });
  });

  describe('CA05: Integração real do ESLint atualizado com eslint.config.js e módulos reais da aplicação', () => {
    it('carrega eslint.config.js real (>= 10.17.0), aplica globs de ignore via minimatch e valida código real da aplicação sem erros', async () => {
      expect(isAtLeast(eslintPkg.version, 10, 17, 0)).toBe(true);
      expect(Array.isArray(eslintConfig)).toBe(true);

      // Exercita função real da aplicação para garantir integridade do módulo analisado
      const sugestoes = obterSugestoesCarrinho({
        carrinho: [{ produto_id: 'p1', categoria_id: 'cat-cafes', qtd: 1 }],
        regras: [{ id: 1, gatilho_categoria_id: 'cat-cafes', produto_sugerido_id: 'p2', canal: 'todos', ativo: true }],
        produtos: [
          { id: 'p1', nome: 'Espresso', preco: 8, categoria_id: 'cat-cafes', ativo: true, disponivel: true },
          { id: 'p2', nome: 'Pão de Queijo', preco: 7, categoria_id: 'cat-salgados', ativo: true, disponivel: true }
        ],
        canal: 'mesa',
        limite: 3
      });
      expect(sugestoes.itens).toHaveLength(1);
      expect(sugestoes.itens[0].id).toBe('p2');

      const eslint = new ESLint({ cwd: process.cwd() });

      // Valida matching real de ignores definidos em eslint.config.js (usa minimatch internamente)
      expect(await eslint.isPathIgnored('dist/index.html')).toBe(true);
      expect(await eslint.isPathIgnored('coverage/lcov.info')).toBe(true);
      expect(await eslint.isPathIgnored('js/utils/sugestoes.js')).toBe(false);

      const results = await eslint.lintFiles(['js/supabase-client.js', 'js/utils/sugestoes.js']);
      const errorCount = results.reduce((sum, r) => sum + r.errorCount, 0);
      expect(results).toHaveLength(2);
      expect(errorCount).toBe(0);
    });

    it('regra customizada local/no-bare-supabase-client de eslint.config.js aprova fallback seguro e rejeita acesso direto', async () => {
      const eslint = new ESLint({ cwd: process.cwd() });
      const virtualFile = path.resolve(process.cwd(), 'js/virtual-check-caf161.js');

      const [badResult] = await eslint.lintText(
        'export function ruim() { return window.supabaseClient.from("produtos"); }\n',
        { filePath: virtualFile }
      );
      expect(badResult.errorCount).toBe(1);
      expect(badResult.messages[0].ruleId).toBe('local/no-bare-supabase-client');

      const [goodResult] = await eslint.lintText(
        'export function bom() { const sb = window.cafeteriaSupabase || window.supabaseClient; return sb.from("produtos"); }\n',
        { filePath: virtualFile }
      );
      expect(goodResult.errorCount).toBe(0);
    });
  });
});
