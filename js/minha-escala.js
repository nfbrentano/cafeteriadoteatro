/* =========================================================
   MINHA-ESCALA.JS — Escala do colaborador no celular (CAF-000154)
   Página protegida pela mesma sessão do PDV/Cozinha. O banco (RLS e funções)
   decide o que cada um vê; todo texto do banco passa por escapeHtml.
   ========================================================= */

import { diasDaSemana, horaCurta, inicioDaSemana, somarDias } from './utils/escala-regras.js';
import { hojeSP } from './utils/datas-sp.js';

const NOMES_DIAS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const ROTULO_TROCA = {
  pendente_colega: 'Aguardando o colega',
  pendente_gerente: 'Aguardando a gestão',
  aprovada: 'Aprovada',
  recusada_colega: 'Recusada pelo colega',
  recusada_gerente: 'Recusada pela gestão',
  cancelada: 'Cancelada'
};
const ABERTAS = ['pendente_colega', 'pendente_gerente'];

const porId = id => document.getElementById(id);
const esc = valor => window.escapeHtml(valor);
const sb = () => window.getSupabase();
const dataBR = ymd => String(ymd).split('-').reverse().join('/');
const faixa = t => `${horaCurta(t.inicio)}–${horaCurta(t.fim)}`;
const rotuloDia = ymd => `${NOMES_DIAS[diasDaSemana(inicioDaSemana(ymd)).indexOf(ymd)]}, ${dataBR(ymd).slice(0, 5)}`;

const estado = { userId: null, semana: inicioDaSemana(hojeSP()), turnos: [], trocas: [], turnoEmTroca: null, carga: 0 };

async function exigir(consulta) {
  const { data, error } = await consulta;
  if (error) throw error;
  return data;
}

function avisar(mensagem, erro = false) {
  const el = porId('aviso');
  el.textContent = mensagem || '';
  el.hidden = !mensagem;
  el.classList.toggle('erro', erro);
}

function mostrarTela(id) {
  porId('carregando').hidden = true;
  porId('login-screen').hidden = id !== 'login-screen';
  porId('app').hidden = id !== 'app';
}

async function carregar() {
  const carga = ++estado.carga;
  const fim = somarDias(estado.semana, 6);
  porId('semana-rotulo').textContent = `${dataBR(estado.semana).slice(0, 5)} a ${dataBR(fim).slice(0, 5)}`;
  try {
    const [turnos, equipe, trocas] = await Promise.all([
      exigir(sb().from('escala_turnos')
        .select('id, data, inicio, fim, estacao, status, observacao')
        .eq('colaborador_id', estado.userId)
        .in('status', ['publicado', 'trocado'])
        .gte('data', estado.semana).lte('data', fim)
        .order('data').order('inicio')),
      exigir(sb().rpc('get_escala_equipe', { p_inicio: estado.semana, p_fim: fim })),
      exigir(sb().rpc('get_trocas_escala', { p_todas: false }))
    ]);
    if (carga !== estado.carga) return;
    estado.turnos = turnos || [];
    estado.trocas = trocas || [];
    desenharTurnos();
    desenharTrocas();
    desenharEquipe(equipe || []);
  } catch (err) {
    console.error('Erro ao carregar a escala:', err);
    avisar('Não foi possível carregar a escala. Verifique a conexão e tente de novo.', true);
  }
}

function desenharTurnos() {
  const hoje = hojeSP();
  porId('meus-turnos').innerHTML = estado.turnos.length ? estado.turnos.map(t => {
    const aberta = estado.trocas.find(x => x.turno_id === t.id && ABERTAS.includes(x.status));
    return `<li>
      <strong>${esc(rotuloDia(t.data))} · ${esc(faixa(t))}</strong>
      <span class="detalhe">${esc(t.estacao || 'Estação a definir')}${t.status === 'trocado' ? ' · assumido em troca' : ''}</span>
      ${t.observacao ? `<span class="detalhe">${esc(t.observacao)}</span>` : ''}
      ${aberta ? `<span class="detalhe">Troca: ${ROTULO_TROCA[aberta.status]}</span>` : ''}
      ${!aberta && t.data >= hoje ? `<div class="acoes"><button type="button" data-acao="trocar" data-id="${esc(t.id)}">Pedir troca</button></div>` : ''}
    </li>`;
  }).join('') : '<li class="detalhe">Nenhum turno publicado para você nesta semana.</li>';
}

const descricaoTroca = x => `${rotuloDia(x.data)} · ${faixa(x)}${x.estacao ? ` · ${x.estacao}` : ''}`;

function desenharTrocas() {
  const recebidas = estado.trocas.filter(x => x.colega_id === estado.userId && x.status === 'pendente_colega');
  porId('secao-pedidos-recebidos').hidden = !recebidas.length;
  porId('trocas-recebidas').innerHTML = recebidas.map(x => `<li>
    <strong>${esc(x.solicitante_nome)} quer passar um turno para você</strong>
    <span class="detalhe">${esc(descricaoTroca(x))}</span>
    ${x.motivo ? `<span class="detalhe">“${esc(x.motivo)}”</span>` : ''}
    <div class="acoes">
      <button type="button" class="primario" data-acao="aceitar" data-id="${esc(x.id)}">Aceitar</button>
      <button type="button" data-acao="recusar" data-id="${esc(x.id)}">Recusar</button>
    </div>
  </li>`).join('');

  const enviadas = estado.trocas.filter(x => x.solicitante_id === estado.userId
    || (x.colega_id === estado.userId && x.status !== 'pendente_colega')).slice(0, 10);
  porId('secao-meus-pedidos').hidden = !enviadas.length;
  porId('trocas-enviadas').innerHTML = enviadas.map(x => `<li>
    <strong>${esc(x.solicitante_nome)} → ${esc(x.colega_nome)}</strong>
    <span class="detalhe">${esc(descricaoTroca(x))}</span>
    <span class="detalhe">${ROTULO_TROCA[x.status] || esc(x.status)}</span>
    ${x.solicitante_id === estado.userId && ABERTAS.includes(x.status)
      ? `<div class="acoes"><button type="button" data-acao="cancelar" data-id="${esc(x.id)}">Cancelar pedido</button></div>` : ''}
  </li>`).join('');
}

function desenharEquipe(equipe) {
  const porDia = diasDaSemana(estado.semana)
    .map(dia => ({ dia, turnos: equipe.filter(t => t.data === dia) }))
    .filter(d => d.turnos.length);
  porId('equipe').innerHTML = porDia.length ? porDia.map(d => `<li>
    <strong>${esc(rotuloDia(d.dia))}</strong>
    ${d.turnos.map(t => `<span class="detalhe">${esc(faixa(t))} · ${esc(t.nome)}${t.estacao ? ` · ${esc(t.estacao)}` : ''}</span>`).join('')}
  </li>`).join('') : '<li class="detalhe">A escala desta semana ainda não foi publicada.</li>';
}

async function abrirTroca(turnoId) {
  const turno = estado.turnos.find(t => String(t.id) === turnoId);
  if (!turno) return;
  try {
    const colegas = await exigir(sb().rpc('get_colegas_escala'));
    estado.turnoEmTroca = turno;
    porId('troca-turno').textContent = `${rotuloDia(turno.data)} · ${faixa(turno)}`;
    porId('troca-colega').innerHTML = '<option value="">Escolha um colega…</option>' +
      (colegas || []).map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('');
    porId('troca-motivo').value = '';
    porId('form-troca').hidden = false;
    porId('troca-colega').focus();
  } catch (err) {
    console.error('Erro ao listar colegas:', err);
    avisar('Não foi possível listar os colegas agora.', true);
  }
}

function fecharTroca() {
  estado.turnoEmTroca = null;
  porId('form-troca').hidden = true;
}

/** Executa uma função de troca e recarrega a tela. */
async function executar(botao, funcao, args, sucesso) {
  if (botao) botao.disabled = true;
  try {
    await exigir(sb().rpc(funcao, args));
    avisar(sucesso);
    fecharTroca();
  } catch (err) {
    console.error(`Erro em ${funcao}:`, err);
    avisar(err?.message || 'Não foi possível concluir. Tente de novo.', true);
  } finally {
    if (botao) botao.disabled = false;
  }
  await carregar();
}

const acoes = {
  trocar: botao => abrirTroca(botao.dataset.id),
  aceitar: botao => executar(botao, 'responder_troca_turno', { p_troca_id: botao.dataset.id, p_aceitar: true },
    'Você aceitou. Falta a gestão aprovar.'),
  recusar: botao => executar(botao, 'responder_troca_turno', { p_troca_id: botao.dataset.id, p_aceitar: false },
    'Pedido recusado.'),
  cancelar: botao => executar(botao, 'cancelar_troca_turno', { p_troca_id: botao.dataset.id }, 'Pedido cancelado.')
};

function irPara(semana) {
  estado.semana = semana;
  avisar('');
  fecharTroca();
  carregar();
}

async function entrar(session) {
  estado.userId = session.user.id;
  mostrarTela('app');
  await carregar();
}

porId('app').addEventListener('click', e => {
  const botao = e.target.closest('[data-acao]');
  if (botao) acoes[botao.dataset.acao]?.(botao);
});
porId('btn-anterior').addEventListener('click', () => irPara(somarDias(estado.semana, -7)));
porId('btn-proxima').addEventListener('click', () => irPara(somarDias(estado.semana, 7)));
porId('btn-troca-fechar').addEventListener('click', fecharTroca);
porId('form-troca').addEventListener('submit', e => {
  e.preventDefault();
  const colega = porId('troca-colega').value;
  if (!estado.turnoEmTroca || !colega) {
    avisar('Escolha o colega que vai assumir o turno.', true);
    return;
  }
  executar(porId('btn-troca-enviar'), 'solicitar_troca_turno',
    { p_turno_id: estado.turnoEmTroca.id, p_colega_id: colega, p_motivo: porId('troca-motivo').value.trim() || null },
    'Pedido enviado ao colega.');
});

porId('login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const botao = porId('login-btn');
  porId('login-error').textContent = '';
  botao.disabled = true;
  const { data, error } = await sb().auth.signInWithPassword({
    email: porId('login-email').value.trim(),
    password: porId('login-pass').value
  });
  botao.disabled = false;
  if (error) {
    porId('login-error').textContent = 'E-mail ou senha incorretos, ou sem conexão.';
    return;
  }
  porId('login-pass').value = '';
  await entrar(data.session || { user: data.user });
});

porId('btn-sair').addEventListener('click', async () => {
  await sb().auth.signOut();
  window.location.reload();
});

(async function verificarSessao() {
  const { data } = await sb().auth.getSession();
  if (data?.session) await entrar(data.session);
  else mostrarTela('login-screen');
})();
