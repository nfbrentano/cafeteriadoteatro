import { describe, it, expect, afterEach } from 'vitest';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';

const FORA_DO_TESTE = ['js/admin/auth.js', 'js/utils/error-reporter.js', 'js/sw-register.js'];

describe('CAF-000025: a tela de caixa é reinicializada a cada carga de dados', () => {
  let harness;
  afterEach(() => harness?.cleanup());

  it('mesmo reinicializada, um clique em abrir cria um único caixa', async () => {
    const supabase = createSupabaseMock({ caixas: [] }, {
      rpcHandlers: { get_caixa_atual: () => ({ data: [], error: null }) }
    });
    supabase.auth = { ...supabase.auth, getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) };
    harness = createPageHarness('admin.html', { supabase });
    await harness.carregarScriptsDaPagina((src) => !FORA_DO_TESTE.includes(src));
    window.cafeteriaSupabase = supabase;

    // A navegação e o fim do loadData() disparam a inicialização em paralelo
    await Promise.all([window.initAdminCaixa(), window.initAdminCaixa()]);
    await window.initAdminCaixa();

    harness.clicar('#btn-abrir-caixa');
    await harness.aguardarRender(40);

    const { data } = await supabase.from('caixas').select('*');
    expect(data).toHaveLength(1);
  });
});
