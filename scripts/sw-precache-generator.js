import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

/**
 * CAF-000118 — Gerador Automático de Precache e Versionamento para Service Worker (PWA)
 * 
 * Regras:
 * - CA01 / CA02: Hash determinístico baseado no conteúdo dos arquivos gerados no build.
 * - CA03: Todo arquivo referenciado existe em dist/; inclui HTML, CSS, JS de PDV, KDS, Totem, Retirada e Admin.
 * - RNF02: Tamanho total do precache estritamente abaixo de 5 MB (sem imagens pesadas de galeria/decorativas).
 *
 * CAF-000140 — Precache por perfil:
 * - Público (instalado para qualquer visitante): só o que as páginas públicas referenciam (<= 1,5 MB).
 * - Operação (admin, PDV, KDS, totem, retirada): baixado pelo sw.js só em quem abre uma dessas telas.
 * - Fontes em js/ e css/ que nenhuma página publicada referencia saem do dist/.
 * - Estourar um dos limites é erro de build, com a lista dos maiores arquivos.
 */

export const MAX_PRECACHE_BYTES = 5 * 1024 * 1024; // 5 MB (público + operação)
export const MAX_PUBLIC_PRECACHE_BYTES = 1.5 * 1024 * 1024; // 1,5 MB

export const OPERATION_PAGES = ['admin.html', 'pedidos.html', 'cozinha.html', 'totem.html', 'retirada.html', 'minha-escala.html', 'display.html'];

/**
 * Determina se um arquivo relativo ao dist/ deve fazer parte do precache do Service Worker.
 * @param {string} relPath 
 * @returns {boolean}
 */
export function isPrecacheAsset(relPath) {
  const norm = relPath.replace(/\\/g, '/');

  // Arquivos do sistema ou de deploy que NÃO devem entrar em cache
  if (
    norm === 'sw.js' ||
    norm === 'CNAME' ||
    norm === 'robots.txt' ||
    norm === 'sitemap.xml' ||
    norm.endsWith('.map') ||
    norm.includes('.DS_Store') ||
    norm.includes('images_backup/')
  ) {
    return false;
  }

  // Excluir imagens pesadas da galeria, decorações e fotos (RNF02: manter precache < 5MB)
  if (
    norm.includes('assets/arte-') ||
    norm.includes('assets/galeria-') ||
    norm.includes('sobre-cafe') ||
    norm.includes('mapa-estatico') ||
    norm.includes('Prancheta')
  ) {
    return false;
  }

  // Inclusões essenciais
  const isHtml = norm.endsWith('.html');
  const isJs = norm.endsWith('.js');
  const isCss = norm.endsWith('.css');
  const isManifest = /^manifest(-[\w-]+)?\.json$/.test(norm) || norm.startsWith('assets/manifest-');
  const isAudio = norm.includes('audio/') || norm.endsWith('.wav');
  const isEssentialIcon =
    norm.includes('favicon') ||
    norm.includes('icon-192') ||
    norm.includes('logo-cafeteria');

  return isHtml || isJs || isCss || isManifest || isAudio || isEssentialIcon;
}

/**
 * Varre recursivamente um diretório e retorna lista de arquivos com caminhos relativos e tamanhos.
 * @param {string} dir 
 * @param {string} baseDir 
 * @returns {Array<{ relativePath: string, fullPath: string, size: number }>}
 */
export function scanDirectory(dir, baseDir = dir) {
  let results = [];
  if (!fs.existsSync(dir)) return results;

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results = results.concat(scanDirectory(fullPath, baseDir));
    } else if (entry.isFile()) {
      const stat = fs.statSync(fullPath);
      const relativePath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      results.push({ relativePath, fullPath, size: stat.size });
    }
  }
  return results;
}

/**
 * Computa um hash SHA-256 determinístico consolidado a partir do conteúdo dos arquivos.
 * @param {Array<{ relativePath: string, content: Buffer|string }>} filesWithContent 
 * @returns {string} Hash determinístico no formato 'v-[10chars]'
 */
export function computePrecacheHash(filesWithContent) {
  // Ordenar alfabeticamente pelo caminho relativo para garantir determinismo absoluto
  const sorted = [...filesWithContent].sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const hasher = crypto.createHash('sha256');
  for (const item of sorted) {
    hasher.update(`path:${item.relativePath}\n`);
    hasher.update(Buffer.isBuffer(item.content) ? item.content : Buffer.from(item.content, 'utf8'));
    hasher.update('\n---\n');
  }

  const hex = hasher.digest('hex');
  return `v-${hex.slice(0, 10)}`;
}

/**
 * Monta a lista formatada de URLs para STATIC_ASSETS no Service Worker.
 * @param {string[]} relativePaths 
 * @returns {string[]} Lista de URLs com '/' inicial, garantindo '/' na raiz.
 */
export function buildStaticAssetsList(relativePaths) {
  const assetSet = new Set();
  assetSet.add('/'); // Raiz sempre presente

  for (const p of relativePaths) {
    const clean = p.replace(/^\/+/, '');
    assetSet.add(`/${clean}`);
  }

  // Ordenar para consistência
  return Array.from(assetSet).sort();
}

const HTML_REF_TAG = /<(?:script|link|img|source|audio|video)\b[^>]*>/gi;
const HTML_REF_ATTR = /\s(?:src|href|poster)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const CSS_REF = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"'()\s]+))\s*\)|@import\s+(?:"([^"]*)"|'([^']*)')/gi;
const JS_IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*["'`]((?:\.{1,2}\/|\/)[^"'`$]+)["'`]/g;
const PATH_STRING = /["'`]((?:\.{0,2}\/)*(?:assets|js|css)\/[\w./-]+\.(?:js|css|webp|png|jpe?g|svg|wav|json|woff2?))(?:\?[^"'`\s]*)?["'`]/g;
const EXTERNAL_SCRIPT = /<script\b[^>]*\bsrc\s*=\s*["'](https:\/\/[^"']+)["']/gi;

function capturas(texto, regex) {
  return [...texto.matchAll(regex)].map((m) => m.slice(1).find(Boolean)).filter(Boolean);
}

function referenciasDe(relPath, conteudo) {
  if (relPath.endsWith('.html')) {
    // <a href> fica de fora: link para outra tela não é recurso da página
    const tags = conteudo.match(HTML_REF_TAG) || [];
    return [...tags.flatMap((tag) => capturas(tag, HTML_REF_ATTR)), ...capturas(conteudo, CSS_REF)];
  }
  if (relPath.endsWith('.css')) return capturas(conteudo, CSS_REF);
  if (relPath.endsWith('.js')) return [...capturas(conteudo, JS_IMPORT), ...capturas(conteudo, PATH_STRING)];
  if (relPath.endsWith('.json')) return capturas(conteudo, PATH_STRING);
  return [];
}

function resolverReferencia(ref, origem, existentes) {
  const limpa = ref.split(/[?#]/)[0];
  if (!limpa || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(limpa)) return [];
  const candidatos = limpa.startsWith('/')
    ? [limpa.slice(1)]
    : [path.posix.join(path.posix.dirname(origem), limpa), path.posix.normalize(limpa)];
  return candidatos.filter((c) => existentes.has(c)).slice(0, 1);
}

/**
 * Arquivos do dist/ que as páginas informadas usam, direta ou indiretamente.
 * @param {string} distDir
 * @param {string[]} pages nomes das páginas HTML na raiz do dist
 * @returns {Set<string>}
 */
export function collectPageAssets(distDir, pages, files = scanDirectory(distDir)) {
  const existentes = new Map(files.map((f) => [f.relativePath, f.fullPath]));
  const vistos = new Set(pages.filter((p) => existentes.has(p)));
  const fila = [...vistos];

  while (fila.length) {
    const atual = fila.pop();
    if (!/\.(html|css|js|json)$/.test(atual)) continue;
    const conteudo = fs.readFileSync(existentes.get(atual), 'utf8');
    for (const ref of referenciasDe(atual, conteudo)) {
      for (const alvo of resolverReferencia(ref, atual, existentes)) {
        // Páginas só entram como ponto de partida
        if (alvo.endsWith('.html') || vistos.has(alvo)) continue;
        vistos.add(alvo);
        fila.push(alvo);
      }
    }
  }
  return vistos;
}

function paginasDoDist(files) {
  return files.map((f) => f.relativePath).filter((p) => !p.includes('/') && p.endsWith('.html'));
}

/**
 * Remove de dist/js e dist/css os fontes que nenhuma página publicada referencia
 * (o código deles já está nos bundles de assets/).
 * @param {string} distDir
 * @returns {string[]} caminhos removidos
 */
export function pruneUnreferencedSources(distDir) {
  const files = scanDirectory(distDir);
  const usados = collectPageAssets(distDir, paginasDoDist(files), files);
  const removidos = [];

  for (const file of files) {
    if (!/^(js|css)\//.test(file.relativePath) || usados.has(file.relativePath)) continue;
    fs.rmSync(file.fullPath);
    removidos.push(file.relativePath);

    let pasta = path.dirname(file.fullPath);
    while (path.relative(distDir, pasta) && fs.readdirSync(pasta).length === 0) {
      fs.rmdirSync(pasta);
      pasta = path.dirname(pasta);
    }
  }
  return removidos;
}

function exigirLimite(nome, entries, limite) {
  const total = entries.reduce((soma, e) => soma + e.size, 0);
  if (total <= limite) return;

  const mb = (bytes) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  const maiores = [...entries]
    .sort((a, b) => b.size - a.size)
    .slice(0, 10)
    .map((e) => `  ${(e.size / 1024).toFixed(1).padStart(8)} KB  ${e.relativePath}`)
    .join('\n');
  throw new Error(`[SW Precache] Precache ${nome} (${mb(total)}) excede o limite de ${mb(limite)}. 10 maiores arquivos:\n${maiores}`);
}

/**
 * Gera ou injeta as listas de precache e a versão no sw.js e gera version.json.
 * @param {string} distDir 
 * @param {object} options { allowLargePrecache, maxPublicBytes, maxTotalBytes }
 * @returns {Promise<{ version: string, totalSizeBytes: number, publicSizeBytes: number, assetsCount: number,
 *   assetsList: string[], publicAssets: string[], operationAssets: string[], externalOperationAssets: string[] }>}
 */
export async function generatePrecache(distDir, options = {}) {
  const allFiles = scanDirectory(distDir);
  const pages = paginasDoDist(allFiles);
  const publicPages = pages.filter((p) => !OPERATION_PAGES.includes(p));
  const operationPages = pages.filter((p) => OPERATION_PAGES.includes(p));

  const publicRefs = collectPageAssets(distDir, publicPages, allFiles);
  const operationRefs = collectPageAssets(distDir, operationPages, allFiles);

  const elegiveis = allFiles.filter(f => isPrecacheAsset(f.relativePath));
  const publicEntries = elegiveis.filter((f) => publicRefs.has(f.relativePath));
  const operationEntries = elegiveis.filter((f) => operationRefs.has(f.relativePath) && !publicRefs.has(f.relativePath));
  const precacheEntries = [...publicEntries, ...operationEntries];

  if (!options.allowLargePrecache) {
    exigirLimite('público', publicEntries, options.maxPublicBytes ?? MAX_PUBLIC_PRECACHE_BYTES);
    exigirLimite('total', precacheEntries, options.maxTotalBytes ?? MAX_PRECACHE_BYTES);
  }

  let totalSizeBytes = 0;
  let publicSizeBytes = 0;
  const filesWithContent = [];

  for (const entry of precacheEntries) {
    const content = fs.readFileSync(entry.fullPath);
    totalSizeBytes += entry.size;
    if (publicRefs.has(entry.relativePath)) publicSizeBytes += entry.size;
    filesWithContent.push({
      relativePath: entry.relativePath,
      content
    });
  }

  // Scripts de CDN das telas de operação, para abrirem offline já na primeira visita
  const externalOperationAssets = [...new Set(operationPages.flatMap((p) =>
    capturas(fs.readFileSync(path.join(distDir, p), 'utf8'), EXTERNAL_SCRIPT)
  ))].filter((url) => new URL(url).hostname !== 'www.googletagmanager.com').sort();

  // Gera a versão com hash do conteúdo
  const version = computePrecacheHash(filesWithContent);
  const publicAssets = buildStaticAssetsList(publicEntries.map(e => e.relativePath));
  const operationAssets = buildStaticAssetsList(operationEntries.map(e => e.relativePath)).filter((u) => u !== '/');
  const assetsList = [...publicAssets, ...operationAssets].sort();

  // Injetar no sw.js dentro de dist/
  const swDestPath = path.join(distDir, 'sw.js');
  if (fs.existsSync(swDestPath)) {
    let swContent = fs.readFileSync(swDestPath, 'utf8');

    // Substituir CACHE_VERSION
    swContent = swContent.replace(
      /const\s+CACHE_VERSION\s*=\s*['"][^'"]*['"];?/,
      `const CACHE_VERSION = '${version}';`
    );

    // Substituir as três listas
    for (const [nome, lista] of [
      ['STATIC_ASSETS', publicAssets],
      ['OPERATION_ASSETS', operationAssets],
      ['OPERATION_EXTERNAL_ASSETS', externalOperationAssets]
    ]) {
      swContent = swContent.replace(
        new RegExp(`const\\s+${nome}\\s*=\\s*\\[[\\s\\S]*?\\];`),
        () => `const ${nome} = ${JSON.stringify(lista, null, 2)};`
      );
    }

    fs.writeFileSync(swDestPath, swContent, 'utf8');
  }

  // Gerar dist/version.json para consumo da aplicação e admin
  const versionInfo = {
    version,
    buildTime: new Date().toISOString(),
    filesCount: assetsList.length,
    totalSizeBytes,
    publicSizeBytes
  };
  fs.writeFileSync(path.join(distDir, 'version.json'), JSON.stringify(versionInfo, null, 2), 'utf8');

  return {
    version,
    totalSizeBytes,
    publicSizeBytes,
    assetsCount: assetsList.length,
    assetsList,
    publicAssets,
    operationAssets,
    externalOperationAssets
  };
}
