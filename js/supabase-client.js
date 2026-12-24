/* =========================================================
   SUPABASE-CLIENT.JS — Inicialização do Cliente
   ========================================================= */

// Credenciais dinâmicas (com suporte a override isolado para testes E2E em ambiente local/CI)
const e2eConfig = (typeof window !== 'undefined' && window.__CAFETERIA_E2E_CONFIG__) || null;
const SUPABASE_URL = (e2eConfig && e2eConfig.url) || 'https://nyretgvzbnbtiyeioeju.supabase.co';
const SUPABASE_ANON_KEY = (e2eConfig && e2eConfig.anonKey) || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im55cmV0Z3Z6Ym5idGl5ZWlvZWp1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0NDMyNjUsImV4cCI6MjA5MjAxOTI2NX0.095yucTEyF_aZx9BnWDkGKT6439r_S8PCPmJt_TlP3Q';

// Inicializar cliente global (window.supabase vem do SDK via CDN ou shim E2E)
if (!window.supabase) {
  console.error('Supabase SDK não carregado! Verifique a conexão com a CDN.');
}

// CAF-000145: tela pública (display do cliente) no mesmo navegador do PDV não pode herdar o login
const _semSessao = typeof document !== 'undefined' && document.documentElement.hasAttribute('data-sem-sessao');
const _opcoesCliente = _semSessao
  ? [{ auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'cafeteria-display-auth' } }]
  : [];

const _supabaseInstance = (e2eConfig && typeof e2eConfig.createClient === 'function')
  ? e2eConfig.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, ..._opcoesCliente)
  : window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, ..._opcoesCliente);

// Exportar para uso global
window.cafeteriaSupabase = _supabaseInstance;
// CAF-000137: ponto único de acesso ao cliente. Script clássico, por isso a função é global.
window.getSupabase = function getSupabase() {
  return window.cafeteriaSupabase;
};
window.SUPABASE_URL = SUPABASE_URL;
window.SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;

// Escape de HTML disponível em todas as páginas (pedidos/cozinha não carregam db.js)
if (!window.escapeHtml) {
  window.escapeHtml = function(unsafe) {
    if (unsafe === null || unsafe === undefined) return '';
    return String(unsafe)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  };
}

// Utilitário para pegar o início do dia no fuso de SP
if (!window.getInicioDoDiaSaoPaulo) {
  window.getInicioDoDiaSaoPaulo = function() {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    const parts = formatter.formatToParts(new Date());
    const year = parts.find(p => p.type === 'year').value;
    const month = parts.find(p => p.type === 'month').value;
    const day = parts.find(p => p.type === 'day').value;
    
    // Retorna ISO no início do dia de São Paulo (-03:00)
    const d = new Date(`${year}-${month}-${day}T00:00:00-03:00`);
    return d.toISOString();
  };
}

// Utilitário para formatar texto de chamada por voz de pedidos
if (!window.formatarChamadaVozPedido) {
  window.formatarChamadaVozPedido = function(params) {
    if (!params) return '';
    const numeroPedido = params.numeroPedido || params.id || '';
    const mesaCodigo = params.mesaCodigo || '';
    const clienteNome = (params.clienteNome || '').trim();
    const paraViagem = Boolean(params.paraViagem || (mesaCodigo && String(mesaCodigo).toUpperCase() === 'BALCAO'));

    const acao = paraViagem ? 'está pronto para retirada!' : 'está pronto para ser servido!';

    if (clienteNome) {
      return `Atenção! Pedido da ${clienteNome}, ${acao}`;
    }

    if (mesaCodigo && String(mesaCodigo).toUpperCase() !== 'BALCAO') {
      return `Atenção! Pedido número ${numeroPedido}, da mesa ${mesaCodigo}, ${acao}`;
    }

    return `Atenção! Pedido número ${numeroPedido}, ${acao}`;
  };
}
