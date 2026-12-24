/* =========================================================
   ADMIN/ESCALA-ADMIN.JS — Escala da equipe por turno/espetáculo (CAF-000154)
   Escrita protegida por RLS ('admin.escala'); todo texto do banco passa por
   escapeHtml antes de virar HTML.
   ========================================================= */

import {
  alertasDeJornada, csvHorasEscaladas, diasDaSemana, horaCurta, horasPorColaborador,
  inicioDaSemana, intervaloDoTurno, somarDias, tabelaSugestao, turnosSobrepostos
} from '../utils/escala-regras.js';
import { hojeSP } from '../utils/datas-sp.js';

(function () {
  'use strict';

  const admin = window.cafeteriaAdmin;
  if (!admin) return;

  const MODAL = 'modal-turno-overlay';
  const LOTE = 1000;
  const SEMANAS_HISTORICO = 8;
  const NOMES_DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const ROTULO_TROCA = {
    pendente_colega: 'Aguardando o colega',
    pendente_gerente: 'Aguardando aprovação',
    aprovada: 'Aprovada',
    recusada_colega: 'Recusada pelo colega',
    recusada_gerente: 'Recusada pela gestão',
    cancelada: 'Cancelada'
  };

  const porId = id => document.getElementById(id);
  const esc = valor => window.escapeHtml(valor);
  const sb = () => window.getSupabase();
  const dataBR = ymd => String(ymd).split('-').reverse().join('/');
  const diaMes = ymd => dataBR(ymd).slice(0, 5);
  const numero = valor => Number(valor).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

  const estado = {
    semana: null,
    colaboradores: [],
    turnos: [],
    modelos: [],
    agenda: [],
    trocas: [],
    config: { descanso_minimo_horas: 11, jornada_maxima_horas: null, pedidos_por_pessoa_hora: null },
    diaSugestao: null,
    editando: null,
    carga: 0
  };

  const nomes = () => Object.fromEntries(estado.colaboradores.map(c => [c.id, c.nome]));
  const nomeDe = id => nomes()[id] || 'Sem nome';
  const fimDaSemana = () => somarDias(estado.semana, 6);
  const daSemana = () => estado.turnos.filter(t => t.data >= estado.semana && t.data <= fimDaSemana());

  async function exigir(consulta) {
    const { data, error } = await consulta;
    if (error) throw error;
    return data;
  }

  function mensagemDeErro(err) {
    if (err?.code === '23P01') return 'O colaborador já tem um turno nesse horário.';
    if (err?.code === '23505') return 'Já existe um registro igual.';
    if (err?.code === '42501') return 'Você não tem permissão para esta ação.';
    return err?.message || 'Falha de comunicação. Tente de novo.';
  }

  function falha(titulo, err) {
    console.error(titulo, err);
    admin.toast(titulo, mensagemDeErro(err), 'error');
  }

  // ── Carga ───────────────────────────────────────────────────────────
  async function carregar() {
    const carga = ++estado.carga;
    // Um dia antes e um depois: descanso e meia-noite atravessam a virada da semana
    const de = somarDias(estado.semana, -1);
    const ate = somarDias(estado.semana, 7);
    try {
      const [colaboradores, turnos, modelos, agenda, config, trocas] = await Promise.all([
        exigir(sb().rpc('get_colaboradores_escala')),
        exigir(sb().from('escala_turnos')
          .select('id, data, colaborador_id, inicio, fim, estacao, status, observacao')
          .gte('data', de).lte('data', ate).order('data').order('inicio')),
        exigir(sb().from('turnos_modelo').select('id, nome, inicio, fim, estacao').eq('ativo', true).order('nome')),
        exigir(sb().from('espetaculos_agenda').select('id, data, horario, intervalo, nome')
          .gte('data', estado.semana).order('data').order('horario').limit(30)),
        exigir(sb().from('escala_config')
          .select('descanso_minimo_horas, jornada_maxima_horas, pedidos_por_pessoa_hora').maybeSingle()),
        exigir(sb().rpc('get_trocas_escala', { p_todas: true }))
      ]);
      if (carga !== estado.carga) return;
      estado.colaboradores = colaboradores || [];
      estado.turnos = turnos || [];
      estado.modelos = modelos || [];
      estado.agenda = agenda || [];
      if (config) estado.config = config;
      estado.trocas = trocas || [];
      desenhar();
      await carregarSugestao();
    } catch (err) {
      falha('Não foi possível carregar a escala', err);
    }
  }

  function desenhar() {
    desenharSemana();
    desenharGrade();
    desenharAlertas();
    desenharTrocas();
    desenharAgenda();
    desenharModelos();
    desenharConfig();
  }

  function desenharSemana() {
    porId('escala-semana-rotulo').textContent = `${dataBR(estado.semana)} a ${dataBR(fimDaSemana())}`;
    const contar = status => daSemana().filter(t => t.status === status).length;
    const planejados = contar('planejado');
    porId('escala-resumo-status').textContent =
      `${planejados} planejado(s) · ${contar('publicado') + contar('trocado')} publicado(s)`;
    porId('btn-escala-publicar').disabled = planejados === 0;
  }

  function cartaoTurno(t) {
    return `<button type="button" class="escala-turno escala-turno--${esc(t.status)}" data-escala="editar" data-id="${esc(t.id)}"
        aria-label="Editar turno de ${esc(nomeDe(t.colaborador_id))} em ${diaMes(t.data)} das ${esc(horaCurta(t.inicio))} às ${esc(horaCurta(t.fim))}, ${esc(t.status)}">
      <strong>${esc(horaCurta(t.inicio))}–${esc(horaCurta(t.fim))}</strong>
      <span>${esc(t.estacao || '')}</span>
      <em>${esc(t.status)}</em>
    </button>`;
  }

  function desenharGrade() {
    const dias = diasDaSemana(estado.semana);
    porId('escala-grade-head').innerHTML = `<tr><th scope="col">Colaborador</th>${dias.map((d, i) => {
      const shows = estado.agenda.filter(a => a.data === d);
      const marca = shows.length ? ` <span title="${esc(shows.map(s => s.nome).join(', '))}">🎭</span>` : '';
      return `<th scope="col">${NOMES_DIAS[i]} ${diaMes(d)}${marca}</th>`;
    }).join('')}</tr>`;

    const turnos = daSemana().filter(t => t.status !== 'cancelado');
    const linhas = estado.colaboradores.filter(c => c.ativo || turnos.some(t => t.colaborador_id === c.id));
    porId('escala-grade-body').innerHTML = linhas.length ? linhas.map(c => `
      <tr>
        <th scope="row">${esc(c.nome)}<small>${esc(c.cargo || '')}${c.ativo ? '' : ' (inativo)'}</small></th>
        ${dias.map(d => `<td data-dia="${d}" data-colaborador="${esc(c.id)}">
          ${turnos.filter(t => t.colaborador_id === c.id && t.data === d).map(cartaoTurno).join('')}
          ${c.ativo ? `<button type="button" class="escala-add" data-escala="novo" data-id="${esc(c.id)}" data-dia="${d}"
              aria-label="Novo turno de ${esc(c.nome)} em ${diaMes(d)}">+</button>` : ''}
        </td>`).join('')}
      </tr>`).join('')
      : '<tr><td colspan="8" class="text-center">Nenhum colaborador ativo.</td></tr>';
  }

  function textoAlerta(a) {
    const quem = `${nomeDe(a.colaboradorId)}, ${diaMes(a.data)}`;
    return a.tipo === 'descanso'
      ? `${quem}: descanso de ${numero(a.horas)} h desde a jornada anterior (mínimo ${numero(a.limite)} h).`
      : `${quem}: jornada de ${numero(a.horas)} h (limite ${numero(a.limite)} h).`;
  }

  function alertasDe(turnos) {
    return alertasDeJornada(turnos, {
      descansoMinimoHoras: estado.config.descanso_minimo_horas,
      jornadaMaximaHoras: estado.config.jornada_maxima_horas
    }).filter(a => a.data >= estado.semana && a.data <= somarDias(estado.semana, 7));
  }

  function desenharAlertas() {
    const lista = porId('escala-alertas');
    const alertas = alertasDe(estado.turnos);
    lista.hidden = !alertas.length;
    lista.innerHTML = alertas.map(a => `<li>⚠️ ${esc(textoAlerta(a))}</li>`).join('');
  }

  function desenharTrocas() {
    const card = porId('escala-trocas-card');
    card.hidden = !estado.trocas.length;
    porId('escala-trocas').innerHTML = estado.trocas.slice(0, 20).map(x => `
      <li>
        <div>
          <strong>${esc(x.solicitante_nome)} → ${esc(x.colega_nome)}</strong>
          <span>${diaMes(x.data)} ${esc(horaCurta(x.inicio))}–${esc(horaCurta(x.fim))} ${esc(x.estacao || '')}</span>
          ${x.motivo ? `<span>“${esc(x.motivo)}”</span>` : ''}
          <span class="escala-nota">${ROTULO_TROCA[x.status] || esc(x.status)}${x.decidido_por_nome ? ` por ${esc(x.decidido_por_nome)}` : ''}</span>
        </div>
        ${x.status === 'pendente_gerente' ? `<div class="escala-acoes">
          <button type="button" class="btn btn--primary btn--sm" data-escala="aprovar" data-id="${esc(x.id)}">Aprovar</button>
          <button type="button" class="btn btn--ghost btn--sm" data-escala="recusar" data-id="${esc(x.id)}">Recusar</button>
        </div>` : ''}
      </li>`).join('');
  }

  function desenharAgenda() {
    const hoje = hojeSP();
    porId('escala-agenda').innerHTML = estado.agenda.length ? estado.agenda.map(a => `
      <li>
        <div>
          <strong>${esc(a.nome)}</strong>
          <span>${dataBR(a.data)} às ${esc(horaCurta(a.horario))} · intervalo ${esc(horaCurta(a.intervalo))}</span>
        </div>
        <div class="escala-acoes">
          ${a.data === hoje ? `<button type="button" class="btn btn--secondary btn--sm" data-escala="ligar-modo" data-id="${esc(a.id)}">Ligar modo espetáculo</button>` : ''}
          <button type="button" class="btn btn--ghost btn--sm" data-escala="excluir-show" data-id="${esc(a.id)}" aria-label="Excluir ${esc(a.nome)} de ${dataBR(a.data)}">Excluir</button>
        </div>
      </li>`).join('') : '<li class="escala-nota">Nenhum espetáculo a partir desta semana.</li>';
  }

  function desenharModelos() {
    porId('escala-modelos').innerHTML = estado.modelos.length ? estado.modelos.map(m => `
      <li>
        <div><strong>${esc(m.nome)}</strong><span>${esc(horaCurta(m.inicio))}–${esc(horaCurta(m.fim))} ${esc(m.estacao || '')}</span></div>
        <button type="button" class="btn btn--ghost btn--sm" data-escala="excluir-modelo" data-id="${esc(m.id)}" aria-label="Excluir modelo ${esc(m.nome)}">Excluir</button>
      </li>`).join('') : '<li class="escala-nota">Nenhum turno modelo.</li>';
  }

  function desenharConfig() {
    const preencher = (id, valor) => {
      const campo = porId(id);
      if (document.activeElement !== campo) campo.value = valor ?? '';
    };
    preencher('escala-cfg-descanso', estado.config.descanso_minimo_horas);
    preencher('escala-cfg-jornada', estado.config.jornada_maxima_horas);
    preencher('escala-cfg-pedidos', estado.config.pedidos_por_pessoa_hora);
  }

  // ── Sugestão de equipe (RF04) ───────────────────────────────────────
  async function carregarSugestao() {
    const seletor = porId('escala-sugestao-dia');
    const dias = diasDaSemana(estado.semana);
    if (!dias.includes(estado.diaSugestao)) {
      estado.diaSugestao = dias.includes(hojeSP()) ? hojeSP() : dias[5];
    }
    seletor.innerHTML = dias.map((d, i) => `<option value="${d}">${NOMES_DIAS[i]} ${diaMes(d)}</option>`).join('');
    seletor.value = estado.diaSugestao;

    const dia = estado.diaSugestao;
    const base = porId('escala-sugestao-base');
    const corpo = porId('escala-sugestao-body');
    try {
      const historico = await exigir(sb().rpc('get_media_pedidos_hora', { p_data: dia, p_semanas: SEMANAS_HISTORICO }));
      if (dia !== estado.diaSugestao) return;
      const porPessoa = estado.config.pedidos_por_pessoa_hora;
      const tipo = historico?.espetaculo ? 'com espetáculo' : 'sem espetáculo';
      const partes = [historico?.dias_base
        ? `Base: ${historico.dias_base} dia(s) ${tipo} deste dia da semana nas últimas ${SEMANAS_HISTORICO} semanas.`
        : `Sem histórico de dias ${tipo} nas últimas ${SEMANAS_HISTORICO} semanas: não há sugestão.`];
      if (!porPessoa) partes.push('Preencha “Pedidos por pessoa/hora” nas regras para ver a sugestão.');
      base.textContent = partes.join(' ');

      const linhas = tabelaSugestao(historico, estado.turnos, dia, porPessoa);
      corpo.innerHTML = linhas.length ? linhas.map(l => `
        <tr class="${l.abaixo ? 'escala-faixa--abaixo' : ''}" data-hora="${l.hora}">
          <td>${String(l.hora).padStart(2, '0')}h–${String((l.hora + 1) % 24).padStart(2, '0')}h</td>
          <td>${numero(l.media)}</td>
          <td>${l.sugeridas ?? '—'}</td>
          <td>${l.escaladas}</td>
          <td>${l.abaixo ? `⚠️ Faltam ${l.sugeridas - l.escaladas}` : (l.sugeridas === null ? '—' : 'OK')}</td>
        </tr>`).join('')
        : '<tr><td colspan="5" class="text-center">Sem vendas no histórico e sem turnos neste dia.</td></tr>';
    } catch (err) {
      console.error('Erro ao calcular a sugestão de equipe:', err);
      base.textContent = 'Não foi possível calcular a sugestão agora.';
      corpo.innerHTML = '';
    }
  }

  // ── Turno ───────────────────────────────────────────────────────────
  function abrirTurno({ turno = null, colaboradorId = '', data = null } = {}) {
    estado.editando = turno;
    porId('modal-turno-title').textContent = turno ? 'Editar turno' : 'Novo turno';
    porId('turno-colaborador').innerHTML = '<option value="">Escolha…</option>' + estado.colaboradores
      .filter(c => c.ativo || c.id === turno?.colaborador_id)
      .map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('');
    porId('turno-modelo').innerHTML = '<option value="">Personalizado</option>' + estado.modelos
      .map(m => `<option value="${esc(m.id)}">${esc(m.nome)} (${esc(horaCurta(m.inicio))}–${esc(horaCurta(m.fim))})</option>`).join('');
    porId('turno-colaborador').value = turno?.colaborador_id || colaboradorId;
    porId('turno-data').value = turno?.data || data || estado.semana;
    porId('turno-inicio').value = horaCurta(turno?.inicio);
    porId('turno-fim').value = horaCurta(turno?.fim);
    porId('turno-estacao').value = turno?.estacao || '';
    porId('turno-observacao').value = turno?.observacao || '';
    porId('btn-turno-remover').hidden = !turno;
    porId('btn-turno-remover').textContent = turno && turno.status !== 'planejado' ? 'Cancelar turno' : 'Remover turno';
    admin.openModal(MODAL);
  }

  async function salvarTurno() {
    const turno = {
      colaborador_id: porId('turno-colaborador').value,
      data: porId('turno-data').value,
      inicio: porId('turno-inicio').value,
      fim: porId('turno-fim').value,
      estacao: porId('turno-estacao').value.trim(),
      observacao: porId('turno-observacao').value.trim() || null
    };
    const valido = admin.validarCampos([
      { id: 'turno-colaborador', valido: !!turno.colaborador_id, mensagem: 'Escolha o colaborador.' },
      { id: 'turno-data', valido: !!turno.data, mensagem: 'Informe a data.' },
      { id: 'turno-inicio', valido: !!turno.inicio, mensagem: 'Informe o início.' },
      { id: 'turno-fim', valido: !!turno.fim && turno.fim !== turno.inicio, mensagem: 'Informe um fim diferente do início.' }
    ]);
    if (!valido || !intervaloDoTurno(turno)) return;

    const editando = estado.editando;
    const outros = estado.turnos.filter(t => t.id !== editando?.id && t.status !== 'cancelado');
    const conflito = outros.find(t => t.colaborador_id === turno.colaborador_id && turnosSobrepostos(t, turno));
    if (conflito) {
      admin.toast('Turnos sobrepostos',
        `${nomeDe(turno.colaborador_id)} já está das ${horaCurta(conflito.inicio)} às ${horaCurta(conflito.fim)} em ${diaMes(conflito.data)}.`,
        'error');
      return;
    }

    await admin.comBotaoOcupado(porId('btn-turno-salvar'), async () => {
      try {
        const tabela = sb().from('escala_turnos');
        await exigir(editando
          ? tabela.update(turno).eq('id', editando.id)
          : tabela.insert({ ...turno, status: 'planejado' }));
        admin.marcarFormularioLimpo(MODAL);
        admin.closeModal(MODAL);
        admin.toast('Sucesso', 'Turno salvo.', 'success');
        if (turno.data < estado.semana || turno.data > fimDaSemana()) estado.semana = inicioDaSemana(turno.data);
        await carregar();
        // RF03: descanso e jornada alertam, sem bloquear. Depois da recarga, para
        // enxergar os turnos vizinhos mesmo quando a data é de outra semana.
        alertasDe(estado.turnos)
          .filter(a => a.colaboradorId === turno.colaborador_id
            && (a.data === turno.data || a.data === somarDias(turno.data, 1)))
          .forEach(a => admin.toast('Atenção à jornada', textoAlerta(a), 'warn', 8000));
      } catch (err) {
        falha('Turno não salvo', err);
      }
    });
  }

  async function removerTurno() {
    const turno = estado.editando;
    if (!turno) return;
    const planejado = turno.status === 'planejado';
    const ok = await admin.confirm({
      icon: '🗓️',
      title: planejado ? 'Remover turno?' : 'Cancelar turno publicado?',
      msg: planejado
        ? 'O turno ainda não foi publicado e será apagado.'
        : 'A equipe já viu este turno. Ele sai da escala e fica registrado como cancelado.',
      okLabel: planejado ? 'Remover' : 'Cancelar turno',
      cancelLabel: 'Voltar'
    });
    if (!ok) return;
    try {
      const tabela = sb().from('escala_turnos');
      await exigir(planejado
        ? tabela.delete().eq('id', turno.id)
        : tabela.update({ status: 'cancelado' }).eq('id', turno.id));
      admin.marcarFormularioLimpo(MODAL);
      admin.closeModal(MODAL);
      await carregar();
    } catch (err) {
      falha('Turno não removido', err);
    }
  }

  // ── Semana ──────────────────────────────────────────────────────────
  async function publicar() {
    const planejados = daSemana().filter(t => t.status === 'planejado').length;
    if (!planejados) return;
    const ok = await admin.confirm({
      icon: '📣',
      title: 'Publicar a semana?',
      msg: `${planejados} turno(s) passam a aparecer para a equipe.`,
      okLabel: 'Publicar',
      okClass: 'btn--primary'
    });
    if (!ok) return;
    await admin.comBotaoOcupado(porId('btn-escala-publicar'), async () => {
      try {
        await exigir(sb().from('escala_turnos').update({ status: 'publicado' })
          .eq('status', 'planejado').gte('data', estado.semana).lte('data', fimDaSemana()));
        admin.toast('Semana publicada', 'A equipe já pode consultar.', 'success');
      } catch (err) {
        falha('Semana não publicada', err);
      }
    }, 'Publicando...');
    await carregar();
  }

  async function copiarSemana() {
    await admin.comBotaoOcupado(porId('btn-escala-copiar'), async () => {
      try {
        const r = await exigir(sb().rpc('copiar_semana_escala', { p_destino_inicio: estado.semana }));
        const criados = r?.criados || 0;
        const ignorados = r?.ignorados || 0;
        const msg = `${criados} turno(s) criado(s) como planejado.${ignorados ? ` ${ignorados} ignorado(s) por conflito ou colaborador inativo.` : ''}`;
        admin.toast(criados ? 'Semana copiada' : 'Nada para copiar', msg, criados ? 'success' : 'warn');
        await carregar();
      } catch (err) {
        falha('Semana não copiada', err);
      }
    }, 'Copiando...');
  }

  // ── Cadastros da tela ───────────────────────────────────────────────
  async function gravar(botaoId, operacao, sucesso, erro) {
    await admin.comBotaoOcupado(porId(botaoId), async () => {
      try {
        await exigir(operacao());
        if (sucesso) admin.toast('Sucesso', sucesso, 'success');
        await carregar();
      } catch (err) {
        falha(erro, err);
      }
    });
  }

  async function adicionarShow(e) {
    e.preventDefault();
    const show = {
      nome: porId('escala-agenda-nome').value.trim(),
      data: porId('escala-agenda-data').value,
      horario: porId('escala-agenda-horario').value,
      intervalo: porId('escala-agenda-intervalo').value
    };
    const valido = admin.validarCampos([
      { id: 'escala-agenda-nome', valido: !!show.nome, mensagem: 'Informe o nome.' },
      { id: 'escala-agenda-data', valido: !!show.data, mensagem: 'Informe a data.' },
      { id: 'escala-agenda-horario', valido: !!show.horario, mensagem: 'Informe o início.' },
      { id: 'escala-agenda-intervalo', valido: !!show.intervalo, mensagem: 'Informe o intervalo.' }
    ]);
    if (!valido) return;
    await gravar('btn-escala-agenda', () => sb().from('espetaculos_agenda').insert(show),
      'Espetáculo adicionado à agenda.', 'Espetáculo não salvo');
    porId('form-escala-agenda').reset();
  }

  async function adicionarModelo(e) {
    e.preventDefault();
    const modelo = {
      nome: porId('escala-modelo-nome').value.trim(),
      inicio: porId('escala-modelo-inicio').value,
      fim: porId('escala-modelo-fim').value,
      estacao: porId('escala-modelo-estacao').value.trim()
    };
    const valido = admin.validarCampos([
      { id: 'escala-modelo-nome', valido: !!modelo.nome, mensagem: 'Informe o nome.' },
      { id: 'escala-modelo-inicio', valido: !!modelo.inicio, mensagem: 'Informe o início.' },
      { id: 'escala-modelo-fim', valido: !!modelo.fim && modelo.fim !== modelo.inicio, mensagem: 'Informe um fim diferente do início.' }
    ]);
    if (!valido) return;
    await gravar('btn-escala-modelo', () => sb().from('turnos_modelo').insert(modelo),
      'Turno modelo salvo.', 'Modelo não salvo');
    porId('form-escala-modelo').reset();
  }

  async function salvarConfig(e) {
    e.preventDefault();
    const ler = id => {
      const texto = porId(id).value.trim();
      return texto === '' ? null : Number(texto);
    };
    const config = {
      descanso_minimo_horas: ler('escala-cfg-descanso'),
      jornada_maxima_horas: ler('escala-cfg-jornada'),
      pedidos_por_pessoa_hora: ler('escala-cfg-pedidos'),
      updated_at: new Date().toISOString()
    };
    const valido = admin.validarCampos([
      { id: 'escala-cfg-descanso', valido: config.descanso_minimo_horas >= 0 && config.descanso_minimo_horas !== null && config.descanso_minimo_horas <= 48, mensagem: 'Informe de 0 a 48 horas.' },
      { id: 'escala-cfg-jornada', valido: config.jornada_maxima_horas === null || (config.jornada_maxima_horas > 0 && config.jornada_maxima_horas <= 24), mensagem: 'Informe até 24 horas ou deixe vazio.' },
      { id: 'escala-cfg-pedidos', valido: config.pedidos_por_pessoa_hora === null || config.pedidos_por_pessoa_hora > 0, mensagem: 'Informe um número maior que zero ou deixe vazio.' }
    ]);
    if (!valido) return;
    estado.config = config;
    await gravar('btn-escala-config', () => sb().from('escala_config').update(config).eq('id', true),
      'Regras salvas.', 'Regras não salvas');
  }

  // ── Exportação (RF07) ───────────────────────────────────────────────
  async function turnosDoPeriodo(inicio, fim) {
    const todos = [];
    for (let de = 0; ; de += LOTE) {
      const lote = await exigir(sb().from('escala_turnos')
        .select('id, data, colaborador_id, inicio, fim, status')
        .gte('data', inicio).lte('data', fim).order('data').order('id').range(de, de + LOTE - 1));
      todos.push(...(lote || []));
      if ((lote || []).length < LOTE) return todos;
    }
  }

  async function exportarHoras(e) {
    e.preventDefault();
    const inicio = porId('escala-export-inicio').value;
    const fim = porId('escala-export-fim').value;
    const valido = admin.validarCampos([
      { id: 'escala-export-inicio', valido: !!inicio, mensagem: 'Informe o início do período.' },
      { id: 'escala-export-fim', valido: !!fim && fim >= inicio, mensagem: 'Informe um fim a partir do início.' }
    ]);
    if (!valido) return;
    await admin.comBotaoOcupado(porId('btn-escala-exportar'), async () => {
      try {
        const linhas = horasPorColaborador(await turnosDoPeriodo(inicio, fim), { inicio, fim, nomes: nomes() });
        if (!linhas.length) {
          admin.toast('Nada para exportar', 'Não há turnos publicados no período.', 'warn');
          return;
        }
        admin.downloadCSV(`escala_horas_${inicio}_${fim}.csv`, csvHorasEscaladas(linhas, { inicio, fim }));
      } catch (err) {
        falha('Horas não exportadas', err);
      }
    }, 'Exportando...');
  }

  // ── Eventos ─────────────────────────────────────────────────────────
  const acoes = {
    novo: el => abrirTurno({ colaboradorId: el.dataset.id, data: el.dataset.dia }),
    editar: el => abrirTurno({ turno: estado.turnos.find(t => String(t.id) === el.dataset.id) }),
    aprovar: el => gravarDecisao(el.dataset.id, true),
    recusar: el => gravarDecisao(el.dataset.id, false),
    'ligar-modo': async el => {
      try {
        const r = await exigir(sb().rpc('aplicar_modo_espetaculo_agenda', { p_id: el.dataset.id }));
        admin.toast('Modo espetáculo ligado', `${r?.nome || ''} · intervalo ${r?.intervalo || ''}`, 'success');
      } catch (err) {
        falha('Modo espetáculo não ligado', err);
      }
    },
    'excluir-show': async el => {
      if (!await admin.confirm({ title: 'Excluir da agenda?', msg: 'O espetáculo deixa de contar na sugestão.', okLabel: 'Excluir' })) return;
      try {
        await exigir(sb().from('espetaculos_agenda').delete().eq('id', el.dataset.id));
        await carregar();
      } catch (err) {
        falha('Espetáculo não excluído', err);
      }
    },
    'excluir-modelo': async el => {
      if (!await admin.confirm({ title: 'Excluir turno modelo?', msg: 'Os turnos já criados não mudam.', okLabel: 'Excluir' })) return;
      try {
        await exigir(sb().from('turnos_modelo').delete().eq('id', el.dataset.id));
        await carregar();
      } catch (err) {
        falha('Modelo não excluído', err);
      }
    }
  };

  async function gravarDecisao(id, aprovar) {
    try {
      await exigir(sb().rpc('decidir_troca_turno', { p_troca_id: id, p_aprovar: aprovar }));
      admin.toast('Sucesso', aprovar ? 'Troca aprovada: o turno mudou de dono.' : 'Troca recusada.', 'success');
    } catch (err) {
      falha('Troca não decidida', err);
    }
    await carregar();
  }

  function irPara(segunda) {
    estado.semana = segunda;
    carregar();
  }

  function ligarEventos() {
    const pagina = porId('page-escala');
    if (!pagina) return;
    pagina.addEventListener('click', e => {
      const alvo = e.target.closest('[data-escala]');
      if (alvo) acoes[alvo.dataset.escala]?.(alvo);
    });
    porId('btn-escala-anterior').addEventListener('click', () => irPara(somarDias(estado.semana, -7)));
    porId('btn-escala-proxima').addEventListener('click', () => irPara(somarDias(estado.semana, 7)));
    porId('btn-escala-hoje').addEventListener('click', () => irPara(inicioDaSemana(hojeSP())));
    porId('btn-escala-novo').addEventListener('click', () => abrirTurno());
    porId('btn-escala-publicar').addEventListener('click', publicar);
    porId('btn-escala-copiar').addEventListener('click', copiarSemana);
    porId('btn-turno-salvar').addEventListener('click', salvarTurno);
    porId('btn-turno-remover').addEventListener('click', removerTurno);
    porId('form-turno').addEventListener('submit', e => { e.preventDefault(); salvarTurno(); });
    porId('turno-modelo').addEventListener('change', e => {
      const modelo = estado.modelos.find(m => String(m.id) === e.target.value);
      if (!modelo) return;
      porId('turno-inicio').value = horaCurta(modelo.inicio);
      porId('turno-fim').value = horaCurta(modelo.fim);
      porId('turno-estacao').value = modelo.estacao || '';
    });
    porId('escala-sugestao-dia').addEventListener('change', e => {
      estado.diaSugestao = e.target.value;
      carregarSugestao();
    });
    porId('form-escala-agenda').addEventListener('submit', adicionarShow);
    porId('form-escala-modelo').addEventListener('submit', adicionarModelo);
    porId('form-escala-config').addEventListener('submit', salvarConfig);
    porId('form-escala-exportar').addEventListener('submit', exportarHoras);

    const hoje = hojeSP();
    porId('escala-export-inicio').value = `${hoje.slice(0, 8)}01`;
    porId('escala-export-fim').value = somarDias(`${somarDias(`${hoje.slice(0, 8)}28`, 4).slice(0, 8)}01`, -1);
  }

  window.initAdminEscala = function initAdminEscala() {
    estado.semana = estado.semana || inicioDaSemana(hojeSP());
    return carregar();
  };

  ligarEventos();
})();
