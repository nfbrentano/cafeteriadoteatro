/**
 * js/admin/capacidade-admin.js
 * Capacidade por janela de retirada e ocupação do intervalo (CAF-000146)
 */
const CHAVES_NUMERICAS = {
  capacidade_janela_normal_min: ['cap-janela-normal', 5, 60],
  capacidade_janela_intervalo_min: ['cap-janela-intervalo', 1, 30],
  capacidade_intervalo_duracao_min: ['cap-duracao-intervalo', 5, 120],
  capacidade_tempo_minimo_min: ['cap-tempo-minimo', 5, 120]
};
const ESTACOES = { bar: 'Bar', cozinha: 'Cozinha' };
const MODOS = ['normal', 'espetaculo'];

export function initCapacidadeAdmin(admin) {
  const $ = (id) => document.getElementById(id);
  const container = $('cfg-capacidade-container');
  if (!container) return;

  const toggle = $('cap-ativa');
  const btnSalvar = $('btn-salvar-capacidade');
  const btnPausar = $('btn-pausar-reservas');
  const btnAtualizar = $('btn-atualizar-ocupacao');
  const lista = $('cap-ocupacao');
  const status = $('cap-ocupacao-status');
  const campoCapacidade = (estacao, modo) => $(`cap-${estacao}-${modo}`);
  let pausado = false;

  async function carregar() {
    const sb = window.cafeteriaSupabase;
    if (!sb) return;
    try {
      const [config, capacidade] = await Promise.all([
        sb.from('configuracoes_sistema').select('chave, valor')
          .in('chave', ['capacidade_dinamica_ativa', ...Object.keys(CHAVES_NUMERICAS)]),
        sb.from('capacidade_producao').select('estacao, modo, minutos_por_janela')
      ]);
      if (config.error) throw config.error;
      if (capacidade.error) throw capacidade.error;
      (config.data || []).forEach(({ chave, valor }) => {
        if (chave === 'capacidade_dinamica_ativa') toggle.checked = String(valor) === 'true';
        else if (CHAVES_NUMERICAS[chave]) $(CHAVES_NUMERICAS[chave][0]).value = parseInt(valor, 10) || '';
      });
      (capacidade.data || []).forEach((l) => {
        const campo = campoCapacidade(l.estacao, l.modo);
        if (campo) campo.value = l.minutos_por_janela;
      });
    } catch (err) {
      console.warn('Erro ao carregar capacidade:', err);
    }
    await carregarOcupacao();
  }

  function desenharOcupacao(dados) {
    pausado = Boolean(dados?.pausado);
    btnPausar.textContent = pausado ? 'Retomar reservas' : 'Pausar novas reservas';
    status.textContent = [
      dados?.ativo ? 'Capacidade ligada.' : 'Capacidade desligada: vale o limite fixo de pedidos por janela.',
      pausado ? 'Reservas pausadas.' : ''
    ].join(' ').trim();

    lista.replaceChildren(...(dados?.janelas || []).map((janela) => {
      const item = document.createElement('li');
      const hora = document.createElement('strong');
      hora.textContent = janela.inicio;
      item.append(hora);
      Object.entries(ESTACOES).forEach(([estacao, nome]) => {
        const carga = Number(janela.carga?.[estacao] || 0);
        const cap = Number(janela.capacidade?.[estacao] || 0);
        if (!cap && !carga) return;
        const rotulo = document.createElement('label');
        rotulo.textContent = ` ${nome}: ${carga}${cap ? ` de ${cap}` : ''} min `;
        if (cap) {
          const medidor = document.createElement('meter');
          medidor.max = cap;
          medidor.high = cap * 0.8;
          medidor.value = Math.min(carga, cap);
          rotulo.append(medidor);
        }
        item.append(rotulo);
      });
      return item;
    }));
  }

  async function carregarOcupacao() {
    try {
      const { data, error } = await window.cafeteriaSupabase.rpc('consultar_ocupacao_intervalo', {});
      if (error) throw error;
      desenharOcupacao(data);
    } catch (err) {
      console.warn('Erro ao consultar ocupação:', err);
      status.textContent = 'Não foi possível consultar a ocupação das janelas.';
    }
  }

  async function executar(botao, acao, sucesso) {
    botao.disabled = true;
    try {
      await acao();
      admin.toast('Sucesso', sucesso, 'success');
      await carregarOcupacao();
    } catch (err) {
      console.error('Erro na capacidade:', err);
      admin.toast('Erro', err.message || 'Não foi possível salvar.', 'error');
    } finally {
      botao.disabled = false;
    }
  }

  btnSalvar.addEventListener('click', () => executar(btnSalvar, async () => {
    const sb = window.cafeteriaSupabase;
    const agora = new Date().toISOString();
    const config = [{ chave: 'capacidade_dinamica_ativa', valor: toggle.checked, updated_at: agora }];
    Object.entries(CHAVES_NUMERICAS).forEach(([chave, [id, min, max]]) => {
      const n = parseInt($(id).value, 10);
      if (Number.isFinite(n)) config.push({ chave, valor: Math.min(max, Math.max(min, n)), updated_at: agora });
    });

    const gravar = [];
    const apagar = [];
    Object.keys(ESTACOES).forEach((estacao) => MODOS.forEach((modo) => {
      const n = parseInt(campoCapacidade(estacao, modo).value, 10);
      if (n > 0) gravar.push({ estacao, modo, minutos_por_janela: Math.min(600, n), updated_at: agora });
      else apagar.push({ estacao, modo });
    }));

    // Capacidade primeiro: ligar a chave só depois de os limites existirem
    if (gravar.length) {
      const { error } = await sb.from('capacidade_producao').upsert(gravar, { onConflict: 'estacao,modo' });
      if (error) throw error;
    }
    for (const { estacao, modo } of apagar) {
      const { error } = await sb.from('capacidade_producao').delete().eq('estacao', estacao).eq('modo', modo);
      if (error) throw error;
    }
    const { error } = await sb.from('configuracoes_sistema').upsert(config);
    if (error) throw error;
  }, 'Capacidade salva!'));

  btnPausar.addEventListener('click', () => executar(btnPausar, async () => {
    const { error } = await window.cafeteriaSupabase.rpc('pausar_reservas_capacidade', { p_pausar: !pausado });
    if (error) throw error;
  }, 'Reservas atualizadas.'));

  btnAtualizar.addEventListener('click', carregarOcupacao);
  carregar();
}
