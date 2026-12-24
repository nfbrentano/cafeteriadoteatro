// CAF-000140 (RF10) — orçamento das páginas públicas, medido no PR (mobile emulado, padrão do Lighthouse)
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
      assertions: {
        'largest-contentful-paint': ['error', { maxNumericValue: 2500, aggregationMethod: 'median' }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.1, aggregationMethod: 'median' }],
        'resource-summary:script:size': ['error', { maxNumericValue: 200 * 1024, aggregationMethod: 'median' }]
      }
    },
    upload: {
      target: 'filesystem',
      outputDir: './lighthouse-reports'
    }
  }
};
