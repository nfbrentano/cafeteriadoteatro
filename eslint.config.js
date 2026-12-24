import globals from 'globals';

// CAF-000137: um nome só para o cliente (getSupabase) e para o admin (cafeteriaAdmin)
const propriedadesProibidas = ['window', 'globalThis'].flatMap(object => [
  { object, property: 'supabaseClient', message: 'Use window.getSupabase() (js/supabase-client.js).' },
  { object, property: 'admin', message: 'Use window.cafeteriaAdmin.' }
]);

export default [
  {
    ignores: [
      'dist/**',
      'coverage/**',
      'node_modules/**',
      'playwright-report/**',
      'test-results/**',
      '.e2e-data/**',
      'js/libs/**',
      'js/vendor/**'
    ]
  },
  {
    files: ['e2e/**/*.js', 'playwright.config.js', 'scripts/e2e-*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.browser,
        ...globals.es2021
      }
    },
    rules: {
      'no-undef': 'error',
      'no-redeclare': 'error',
      'no-unused-vars': ['warn', {
        args: 'none',
        caughtErrors: 'none',
        varsIgnorePattern: '^_'
      }]
    }
  },
  {
    files: ['js/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.es2021,
        module: 'readonly',
        exports: 'readonly',
        require: 'readonly',
        process: 'readonly',
        global: 'readonly',
        supabase: 'readonly',
        Chart: 'readonly',
        QRCode: 'readonly',
        qrcode: 'readonly',
        pdfjsLib: 'readonly',
        PageFlip: 'readonly',
        St: 'readonly',
        gtag: 'readonly',
        dataLayer: 'writable',
        Html5Qrcode: 'readonly',
        cafeteriaDB: 'readonly',
        cafeteriaSupabase: 'readonly',
        cafeteriaAdmin: 'readonly',
        PixBRCode: 'readonly',
        SUPABASE_URL: 'readonly',
        SUPABASE_ANON_KEY: 'readonly',
        showToast: 'readonly',
        showConfirm: 'readonly'
      }
    },
    rules: {
      'no-undef': 'error',
      'no-redeclare': 'error',
      'no-restricted-properties': ['error', ...propriedadesProibidas],
      'no-unused-vars': ['warn', {
        args: 'none',
        caughtErrors: 'none',
        varsIgnorePattern: '^_'
      }],
      'no-implicit-globals': 'off'
    }
  }
];
