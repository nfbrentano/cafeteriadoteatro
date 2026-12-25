import { test, expect } from '@playwright/test';

const PROD_MARKER = 'nyretgvzbnbtiyeioeju';
const E2E_PASS = 'E2E@2026!';

async function setupIsolatedContext(context) {
  const prodRequests = [];
  const pageErrors = [];

  context.on('request', (req) => {
    if (req.url().includes(PROD_MARKER)) {
      prodRequests.push(req.url());
    }
  });

  context.on('page', (page) => {
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
  });

  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.includes(PROD_MARKER)) {
      prodRequests.push(url);
      await route.abort();
      return;
    }

    if (
      url.startsWith('http://127.0.0.1:4173') ||
      url.startsWith('http://localhost:4173') ||
      url.startsWith('data:') ||
      url.startsWith('blob:')
    ) {
      await route.continue();
      return;
    }

    const parsedUrl = new URL(url);
    if (parsedUrl.pathname.endsWith('.css') || parsedUrl.hostname === 'fonts.googleapis.com') {
      await route.fulfill({ status: 200, contentType: 'text/css', body: '' });
      return;
    }

    await route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
  });

  return { prodRequests, pageErrors };
}

async function querySql(request, sql, params = []) {
  const res = await request.post('/e2e/api/sql', {
    data: { sql, params }
  });
  expect(res.ok()).toBe(true);
  const body = await res.json();
  expect(body.error).toBeNull();
  return body.rows || [];
}

async function loginPdvOrKds(page, urlPath, email) {
  await page.goto(urlPath);
  await page.locator('#login-email').fill(email);
  await page.locator('#login-pass').fill(E2E_PASS);
  await page.locator('#login-btn').click();
  await expect(page.locator('#login-screen')).toBeHidden();
}

async function selecionarMesaNoPdv(page, mesaCodigo) {
  await page.locator('#btn-mesa-trigger').click();
  const mesaCardBtn = page.locator(`.mesa-btn-card[data-mesa="${mesaCodigo}"]`);
  await expect(mesaCardBtn).toBeVisible();
  await mesaCardBtn.click();
}

async function adicionarProdutoNoPdv(page, nomeProduto) {
  await page.locator('.cat-tab', { hasText: 'Todos' }).click();
  const card = page.locator('#products-grid .product-card', { hasText: nomeProduto });
  await expect(card).toBeVisible();
  await card.click();
}

test('CAF-000148: vende o vale no PDV, paga uma conta com ele e consulta o saldo', async ({ browser, request }) => {
  await request.post('/e2e/api/reset');
  await querySql(request, "UPDATE public.configuracoes_sistema SET valor = 'true'::jsonb WHERE chave = 'vale_presente_ativo'");
  const ctx = await browser.newContext();
  const guard = await setupIsolatedContext(ctx);
  try {
    const pdv = await ctx.newPage();
    await loginPdvOrKds(pdv, '/pedidos.html', 'barista@e2e.local');
    await pdv.locator('#btn-vender-vale').click();
    await pdv.locator('#vale-valor').fill('50');
    await pdv.locator('#btn-confirmar-venda-vale').click();
    await expect(pdv.locator('#vale-comprovante')).toBeVisible();
    const codigo = (await pdv.locator('#vale-comprovante-codigo').textContent()).replace(/-/g, '');
    await pdv.locator('#btn-fechar-modal-vale').click();

    await selecionarMesaNoPdv(pdv, 'M-01');
    await adicionarProdutoNoPdv(pdv, 'Café Espresso');
    await pdv.locator('#btn-enviar-pedido').click();
    await pdv.locator('#nav-btn-mesas').click();
    await pdv.locator('#mesas-grid .mesa-card', { hasText: 'M-01' }).click();
    await pdv.locator('#modal-mesa-fechar-conta').click();
    await pdv.locator('#btn-fechar-conta-next-1').click();
    await pdv.locator('#btn-fechar-conta-next-2').click();
    await pdv.locator('#fechar-conta-forma').selectOption('vale_presente');
    await pdv.locator('#fechar-conta-vale-codigo').fill(codigo);
    await pdv.locator('#fechar-conta-valor').fill('10');
    await pdv.locator('#btn-add-pagamento').click();
    await pdv.locator('#modal-fechar-conta-confirmar').click();
    await expect(pdv.locator('#modal-fechar-conta')).toBeHidden();

    const [vale] = await querySql(request, 'SELECT saldo::float8 AS saldo FROM public.vales_presente');
    expect(vale.saldo).toBe(40);

    await pdv.goto(`/vale.html?c=${codigo}`);
    await expect(pdv.locator('#vale-resultado')).toContainText('40,00');
    expect(guard.prodRequests).toEqual([]);
  } finally {
    await ctx.close();
  }
});
