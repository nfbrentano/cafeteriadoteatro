/**
 * js/admin/fidelidade-admin.js — níveis de fidelidade e painel do programa (CAF-000149)
 */
const CONFIG = {
  fidelidade_janela_dias: 'fid-janela-dias',
  fidelidade_temporada_inicio: 'fid-temporada-inicio',
  fidelidade_temporada_fim: 'fid-temporada-fim',
  fidelidade_aniversario_valor_max: 'fid-aniversario-max'
};
const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function initFidelidadeAdmin(admin) {
  const $ = (id) => document.getElementById(id);
  if (!$('cfg-fidelidade-container')) return;
  const linhas = Array.from(document.querySelectorAll('[data-nivel]'));
  const campo = (linha, nome) => linha.querySelector(`[data-campo="${nome}"]`);

  async function carregar() {
    const sb = window.cafeteriaSupabase;
    if (!sb) return;
    try {
      const [niveis, config] = await Promise.all([
        sb.from('fidelidade_niveis').select('nome, ordem, gasto_minimo, percentual').order('ordem'),
        sb.from('configuracoes_sistema').select('chave, valor').in('chave', ['fidelidade_niveis_ativo', ...Object.keys(CONFIG)])
      ]);
      (niveis.data || []).forEach((n, i) => {
        if (!linhas[i]) return;
        campo(linhas[i], 'nome').value = n.nome;
        campo(linhas[i], 'gasto_minimo').value = n.gasto_minimo;
        campo(linhas[i], 'percentual').value = n.percentual;
      });
      (config.data || []).forEach(({ chave, valor }) => {
        if (chave === 'fidelidade_niveis_ativo') $('fid-ativa').checked = String(valor) === 'true';
        else if (CONFIG[chave]) $(CONFIG[chave]).value = valor ?? '';
      });
    } catch (err) {
      console.warn('Erro ao carregar fidelidade:', err);
    }
    await carregarPainel();
  }

  async function carregarPainel() {
    const { data, error } = await window.cafeteriaSupabase.rpc('painel_fidelidade', {});
    if (error || !data) return;
    $('fid-painel').replaceChildren(...[
      ...(data.clientes_por_nivel || []).map((n) => `${n.nivel}: ${n.clientes} cliente(s), ${reais(n.cashback)} de cashback no mês`),
      `Custo do programa no mês: ${reais(Number(data.cashback) + Number(data.beneficios))} (${data.custo_percentual}% do faturamento)`
    ].map((texto) => Object.assign(document.createElement('li'), { textContent: texto })));
  }

  $('btn-salvar-fidelidade').addEventListener('click', async (e) => {
    const botao = e.currentTarget;
    botao.disabled = true;
    try {
      const niveis = linhas.filter((l) => campo(l, 'nome').value.trim()).map((l) => ({
        nome: campo(l, 'nome').value.trim(),
        gasto_minimo: Number(campo(l, 'gasto_minimo').value || 0),
        percentual: Number(campo(l, 'percentual').value || 0)
      }));
      const sb = window.cafeteriaSupabase;
      if (niveis.length) {
        const { error } = await sb.rpc('salvar_fidelidade_niveis', { p_niveis: niveis });
        if (error) throw error;
      }
      const config = {
        fidelidade_niveis_ativo: $('fid-ativa').checked,
        fidelidade_janela_dias: parseInt($('fid-janela-dias').value, 10) || 180,
        fidelidade_temporada_inicio: $('fid-temporada-inicio').value,
        fidelidade_temporada_fim: $('fid-temporada-fim').value,
        fidelidade_aniversario_valor_max: Number($('fid-aniversario-max').value) || 15
      };
      const { error } = await sb.rpc('salvar_fidelidade_config', { p_config: config });
      if (error) throw error;
      admin.toast('Sucesso', 'Fidelidade salva!', 'success');
      await carregarPainel();
    } catch (err) {
      admin.toast('Erro', err.message || 'Não foi possível salvar.', 'error');
    } finally {
      botao.disabled = false;
    }
  });

  carregar();
}
