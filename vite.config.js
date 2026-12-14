import { resolve, basename } from 'path';
import { defineConfig } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { generatePrecache } from './scripts/sw-precache-generator.js';
import { expandHtmlPartials } from './scripts/html-partials.mjs';

function htmlPartialsPlugin() {
  return {
    name: 'html-partials-plugin',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return expandHtmlPartials(html, import.meta.dirname);
      }
    }
  };
}

function swPrecachePlugin() {
  return {
    name: 'sw-precache-plugin',
    apply: 'build',
    enforce: 'post',
    closeBundle: async () => {
      const distDir = resolve(import.meta.dirname, 'dist');
      const res = await generatePrecache(distDir);
      console.log(`[SW Precache] Gerado com sucesso: versão ${res.version}, ${res.assetsCount} arquivos (${(res.totalSizeBytes / (1024 * 1024)).toFixed(2)} MB)`);
    }
  };
}

function inlineCssPlugin() {
  return {
    name: 'inline-css-plugin',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html, ctx) {
      if (!ctx || !ctx.bundle) return html;

      let resultHtml = html;
      for (const [fileName, file] of Object.entries(ctx.bundle)) {
        if (fileName.endsWith('.css') && file.type === 'asset') {
          const fileBase = basename(fileName);
          const cssContent = typeof file.source === 'string' ? file.source : file.source.toString();
          
          // Match any <link> tag that references this css file
          const linkRegex = new RegExp(
            `<link\\s+[^>]*?href=["'][^"']*?${fileBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*?>`,
            'gi'
          );

          if (linkRegex.test(resultHtml)) {
            resultHtml = resultHtml.replace(linkRegex, `<style>${cssContent}</style>`);
          }
        }
      }

      // Reposiciona bundles <script type="module" ... src="/assets/..."> que o Vite
      // move para o <head>, colocando-os no final do <body> apos scripts defer clasicos
      // (supabase-client.js, db.js, pix-brcode.js) e antes do sw-register.js.
      const moduleBundleTags = [];
      const moduleScriptRegex = /[ \t]*<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']\/?assets\/[^"']+["'])[^>]*><\/script>\r?\n?/gi;
      let prevHtml;
      do {
        prevHtml = resultHtml;
        resultHtml = resultHtml.replace(moduleScriptRegex, (tag) => {
          moduleBundleTags.push(tag.trim());
          return '';
        });
      } while (resultHtml !== prevHtml);

      if (moduleBundleTags.length > 0) {
        const block = moduleBundleTags.join('\n') + '\n';
        const swRegisterRegex = /([ \t]*<script\b[^>]*\bsrc=["']js\/sw-register\.js["'][^>]*><\/script>)/i;
        if (swRegisterRegex.test(resultHtml)) {
          resultHtml = resultHtml.replace(swRegisterRegex, `${block}$1`);
        } else {
          resultHtml = resultHtml.replace(/<\/body>/i, `${block}</body>`);
        }
      }

      return resultHtml;
    }
  };
}

export default defineConfig({
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        cardapio: resolve(import.meta.dirname, 'cardapio.html'),
        admin: resolve(import.meta.dirname, 'admin.html'),
        pedidos: resolve(import.meta.dirname, 'pedidos.html'),
        cozinha: resolve(import.meta.dirname, 'cozinha.html'),
        retirada: resolve(import.meta.dirname, 'retirada.html'),
        totem: resolve(import.meta.dirname, 'totem.html'),
        avaliar: resolve(import.meta.dirname, 'avaliar.html'),
        notfound: resolve(import.meta.dirname, '404.html')
      }
    }
  },
  plugins: [
    htmlPartialsPlugin(),
    inlineCssPlugin(),
    viteStaticCopy({
      targets: [
        { src: 'CNAME', dest: '' },
        { src: 'sw.js', dest: '' },
        { src: 'manifest.json', dest: '' },
        { src: 'robots.txt', dest: '' },
        { src: 'sitemap.xml', dest: '' },
        { src: ['assets/audio', 'assets/icons', 'assets/images'], dest: '' },
        { src: 'css', dest: '' },
        { src: 'js', dest: '' }
      ]
    }),
    swPrecachePlugin()
  ],
  server: {
    port: 3000
  }
});
