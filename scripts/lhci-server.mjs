import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * CAF-000140 (RF10) — Servidor estático local com gzip para o Lighthouse CI.
 * Reproduz a compressão de transferência do GitHub Pages ao medir `dist/`.
 */

const DIST_DIR = path.resolve(process.cwd(), 'dist');
const PORT = Number(process.env.LHCI_PORT || 4173);
const COMPRESSIVEIS = /\.(html|js|mjs|css|json|svg)$/i;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2'
};

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0];
  const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const filePath = path.resolve(DIST_DIR, rel);

  if (!filePath.startsWith(DIST_DIR + path.sep) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const body = fs.readFileSync(filePath);
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };

  if (COMPRESSIVEIS.test(ext) && (req.headers['accept-encoding'] || '').includes('gzip')) {
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
    res.writeHead(200, headers);
    res.end(zlib.gzipSync(body));
    return;
  }

  res.writeHead(200, headers);
  res.end(body);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`LHCI static server ready at http://127.0.0.1:${PORT}`);
});
