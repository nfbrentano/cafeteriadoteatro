/**
 * js/admin/vales-admin.js — configuração, saldo em aberto e cancelamento de vales (CAF-000148)
 */
const CONFIG = {
  vale_presente_validade_meses: ['vales-validade', 12],
  vale_presente_valor_min: ['vales-min', 10],
  vale_presente_valor_max: ['vales-max', 1000]
};
const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso) => String(iso || '').split('-').reverse().join('/');

export function initValesAdmin(admin) {
  const $ = (id) => document.getElementById(id);
  if (!$('cfg-vales-container')) return;

  async function carregar() {
    const sb = window.cafeteriaSupabase;
    if (!sb) return;
    try {
      const { data } = await sb.from('configuracoes_sistema').select('chave, valor')
        .in('chave', ['vale_presente_ativo', ...Object.keys(CONFIG)]);
      (data || []).forEach(({ chave, valor }) => {
        if (chave === 'vale_presente_ativo') $('vales-ativo').checked = String(valor) === 'true';
        else if (CONFIG[chave]) $(CONFIG[chave][0]).value = valor;
      });
    } catch (err) {
      console.warn('Erro ao carregar vales:', err);
    }
    await carregarPainel();
  }

  async function carregarPainel() {
    const { data, error } = await window.cafeteriaSupabase.rpc('painel_vales', {});
    if (error || !data) return;
    $('vales-resumo').textContent = `Em aberto: ${reais(data.em_aberto)} · vencendo em 30 dias: ${reais(data.vencendo_30_dias)} · `
      + `vendido: ${reais(data.vendido)} · resgatado: ${reais(data.resgatado)} · expirado: ${reais(data.expirado)}`;
    $('vales-lista').replaceChildren(...(data.vales || []).map((vale) => {
      const item = document.createElement('li');
      item.append(`${vale.codigo} · saldo ${reais(vale.saldo)} de ${reais(vale.valor_inicial)} · validade ${dataBR(vale.validade)}`
        + `${vale.status === 'cancelado' ? ' · cancelado' : ''} `);
      if (vale.status === 'ativo' && Number(vale.saldo) > 0) {
        const botao = document.createElement('button');
        botao.type = 'button';
        botao.className = 'btn btn--secondary';
        botao.textContent = 'Cancelar';
        botao.addEventListener('click', () => cancelar(vale, botao));
        item.append(botao);
      }
      return item;
    }));
  }

  // O motivo e a forma do reembolso vêm dos campos do próprio cartão (sem diálogo nativo)
  async function cancelar(vale, botao) {
    const motivo = $('vales-motivo').value.trim();
    if (motivo.length < 3) {
      admin.toast('Atenção', 'Escreva o motivo do cancelamento antes.', 'error');
      $('vales-motivo').focus();
      return;
    }
    botao.disabled = true;
    const { error } = await window.cafeteriaSupabase.rpc('cancelar_vale_presente', {
      p_id: vale.id,
      p_motivo: motivo,
      p_forma_reembolso: $('vales-reembolso').value || null
    });
    if (error) {
      admin.toast('Erro', error.message, 'error');
      botao.disabled = false;
      return;
    }
    $('vales-motivo').value = '';
    admin.toast('Sucesso', 'Vale cancelado.', 'success');
    await carregarPainel();
  }

  $('btn-salvar-vales').addEventListener('click', async () => {
    const agora = new Date().toISOString();
    const linhas = [{ chave: 'vale_presente_ativo', valor: $('vales-ativo').checked, updated_at: agora }];
    Object.entries(CONFIG).forEach(([chave, [id, padrao]]) => {
      linhas.push({ chave, valor: Number($(id).value) || padrao, updated_at: agora });
    });
    const { error } = await window.cafeteriaSupabase.from('configuracoes_sistema').upsert(linhas);
    admin.toast(error ? 'Erro' : 'Sucesso', error ? error.message : 'Vale-presente salvo!', error ? 'error' : 'success');
  });

  carregar();
}
