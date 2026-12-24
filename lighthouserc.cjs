// CAF-000140 (RF10) — orçamento das páginas públicas, medido no PR (mobile emulado, padrão do Lighthouse)
// LCP calibrado na primeira medição em PR (D03): no CI a home ficou em ~4,0 s e o
// cardápio em ~2,55 s. Os tetos barram piora; a meta de 2,5 s segue aberta (CA09).
const orcamento = (lcpMaximo) => ({
  'largest-contentful-paint': ['error', { maxNumericValue: lcpMaximo, aggregationMethod: 'median' }],
  'cumulative-layout-shift': ['error', { maxNumericValue: 0.1, aggregationMethod: 'median' }],
  'resource-summary:script:size': ['error', { maxNumericValue: 200 * 1024, aggregationMethod: 'median' }]
});

module.exports = {
  ci: {
    collect: {
      startServerCommand: 'node scripts/lhci-server.mjs',
      startServerReadyPattern: 'LHCI static server ready',
      url: ['http://127.0.0.1:4173/index.html', 'http://127.0.0.1:4173/cardapio.html'],
      numberOfRuns: 3,
      settings: {
        // GA fica fora do orçamento; os RPCs registrar_* gravariam estatística e erro em produção
        blockedUrlPatterns: ['*googletagmanager.com*', '*google-analytics.com*', '*/rest/v1/rpc/registrar_*']
      }
    },
    assert: {
      assertMatrix: [
        { matchingUrlPattern: '/index\\.html$', assertions: orcamento(4500) },
        { matchingUrlPattern: '/cardapio\\.html$', assertions: orcamento(3000) }
      ]
    },
    upload: {
      target: 'filesystem',
      outputDir: './lighthouse-reports'
    }
  }
};
