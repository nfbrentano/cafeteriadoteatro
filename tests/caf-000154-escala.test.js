import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createPageHarness, lerCodigoFontePDV } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';
import {
  alertasDeJornada, csvHorasEscaladas, duracaoHoras, escaladosPorHora, horasPorColaborador,
  inicioDaSemana, pessoasSugeridas, somarDias, tabelaSugestao, turnosSobrepostos
} from '../js/utils/escala-regras.js';
import { hojeSP } from '../js/utils/datas-sp.js';

/**
 * CAF-000154 — Escala da equipe por turno/espetáculo.
 */

const turno = (data, inicio, fim, extra = {}) =>
  ({ data, inicio, fim, colaborador_id: 'c1', status: 'publicado', ...extra });

describe('CAF-000154 — regras da escala (CT03, CT04, CT07)', () => {
  it('RNF02: turno que cruza a meia-noite dura o certo e ocupa o dia seguinte', () => {
    expect(duracaoHoras(turno('2026-12-31', '18:00', '00:30'))).toBe(6.5);
    expect(turnosSobrepostos(turno('2026-12-31', '22:00', '02:00'), turno('2027-01-01', '01:00', '05:00'))).toBe(true);
    expect(turnosSobrepostos(turno('2026-12-31', '14:00', '20:00'), turno('2026-12-31', '19:00', '23:00'))).toBe(true);
    expect(turnosSobrepostos(turno('2026-12-31', '14:00', '20:00'), turno('2026-12-31', '20:00', '23:00'))).toBe(false);
  });

  it('CA04: fim às 00:30 e início às 8h alerta descanso de 7,5 h', () => {
    const alertas = alertasDeJornada([
      turno('2026-12-11', '18:00', '00:30'),
      turno('2026-12-12', '08:00', '12:00')
    ]);
    expect(alertas).toEqual([
      { tipo: 'descanso', colaboradorId: 'c1', data: '2026-12-12', horas: 7.5, limite: 11 }
    ]);
  });

  it('intervalo entre dois turnos do mesmo dia não é descanso entre jornadas', () => {
    expect(alertasDeJornada([turno('2026-12-12', '10:00', '14:00'), turno('2026-12-12', '18:00', '22:00')])).toEqual([]);
  });

  it('jornada máxima só alerta quando configurada (D02)', () => {
    const dia = [turno('2026-12-12', '08:00', '13:00'), turno('2026-12-12', '14:00', '20:00')];
    expect(alertasDeJornada(dia)).toEqual([]);
    expect(alertasDeJornada(dia, { jornadaMaximaHoras: 10 })).toEqual([
      { tipo: 'jornada', colaboradorId: 'c1', data: '2026-12-12', horas: 11, limite: 10 }
    ]);
  });

  it('CA05: 30 pedidos e 15 por pessoa/hora pedem 2 pessoas; sem referência não há sugestão (D03)', () => {
    expect(pessoasSugeridas(30, 15)).toBe(2);
    expect(pessoasSugeridas(31, 15)).toBe(3);
    expect(pessoasSugeridas(30, null)).toBeNull();
    const historico = { dias_base: 8, horas: [{ hora: 21, media: 30 }] };
    const linhas = tabelaSugestao(historico, [turno('2026-12-12', '18:00', '23:00')], '2026-12-12', 15);
    expect(linhas.find(l => l.hora === 21)).toEqual({ hora: 21, media: 30, sugeridas: 2, escaladas: 1, abaixo: true });
    expect(tabelaSugestao(historico, [], '2026-12-12', null)[0]).toMatchObject({ sugeridas: null, abaixo: false });
  });

  it('cobertura por hora conta metade da faixa e o turno que veio da véspera', () => {
    const porHora = escaladosPorHora([
      turno('2026-12-11', '22:00', '01:00'),
      turno('2026-12-12', '00:45', '03:00', { colaborador_id: 'c2' }),
      turno('2026-12-12', '00:00', '01:00', { colaborador_id: 'c3', status: 'cancelado' })
    ], '2026-12-12');
    expect(porHora.slice(0, 3)).toEqual([1, 1, 1]);
  });

  it('CA09: horas por colaborador somam os publicados e descontam cancelados', () => {
    const turnos = [
      turno('2026-12-01', '14:00', '20:00'),
      turno('2026-12-02', '18:00', '00:30', { status: 'trocado' }),
      turno('2026-12-03', '08:00', '12:00', { status: 'cancelado' }),
      turno('2026-12-04', '08:00', '12:00', { status: 'planejado' }),
      turno('2027-01-01', '08:00', '12:00'),
      turno('2026-12-05', '08:00', '12:20', { colaborador_id: 'c2' })
    ];
    const periodo = { inicio: '2026-12-01', fim: '2026-12-31' };
    const linhas = horasPorColaborador(turnos, { ...periodo, nomes: { c1: 'Ana', c2: '=Bia' } });
    expect(linhas).toEqual([
      { colaboradorId: 'c2', nome: '=Bia', turnos: 1, horas: 260 / 60 },
      { colaboradorId: 'c1', nome: 'Ana', turnos: 2, horas: 12.5 }
    ]);
    const csv = csvHorasEscaladas(linhas, periodo);
    expect(csv).toContain('Ana;2;12,50;01/12/2026;31/12/2026');
    expect(csv).toContain("'=Bia;1;4,33"); // fórmula neutralizada
  });

  it('a semana começa na segunda', () => {
    expect(inicioDaSemana('2026-12-13')).toBe('2026-12-07');
    expect(inicioDaSemana('2026-12-07')).toBe('2026-12-07');
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01');
  });
});

// ── Telas ────────────────────────────────────────────────────────────
const FORA_DO_TESTE = ['js/admin/auth.js', 'js/utils/error-reporter.js', 'js/sw-register.js'];
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));
const SEMANA = inicioDaSemana(hojeSP());
const dia = n => somarDias(SEMANA, n);
let harness;
let timers = [];
const setTimeoutOriginal = globalThis.setTimeout;

beforeEach(() => {
  timers = [];
  globalThis.setTimeout = (...args) => {
    const id = setTimeoutOriginal(...args);
    timers.push(id);
    return id;
  };
});

afterEach(() => {
  timers.forEach((id) => clearTimeout(id));
  timers = [];
  globalThis.setTimeout = setTimeoutOriginal;
  harness?.cleanup();
  harness = null;
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

const EQUIPE = ['Ana', 'Bia', 'Caio', 'Duda', 'Edu', 'Fabi']
  .map((nome, i) => ({ id: `c${i + 1}`, nome, cargo: 'Atendente / Barista', ativo: true }));

const salvo = (id, data, inicio, fim, extra = {}) =>
  ({ id, data, inicio, fim, colaborador_id: 'c1', estacao: 'Bar', status: 'publicado', observacao: null, ...extra });

async function abrirEscala({ turnos = [], config = {}, trocas = [], agenda = [], handlers = {} } = {}) {
  window.history.replaceState(null, '', '/admin.html');
  const supabase = createSupabaseMock(
    {
      escala_turnos: turnos,
      turnos_modelo: [{ id: 'm1', nome: 'Noite', inicio: '18:00', fim: '23:00', estacao: 'Bar', ativo: true }],
      espetaculos_agenda: agenda,
      escala_config: [{
        id: true, descanso_minimo_horas: 11, jornada_maxima_horas: null, pedidos_por_pessoa_hora: null, ...config
      }]
    },
    {
      rpcHandlers: {
        get_colaboradores_escala: () => ({ data: EQUIPE, error: null }),
        get_trocas_escala: () => ({ data: trocas, error: null }),
        get_media_pedidos_hora: () => ({ data: { espetaculo: false, dias_base: 8, horas: [{ hora: 21, media: 30 }] }, error: null }),
        ...handlers
      }
    }
  );
  harness = createPageHarness('admin.html', { supabase });
  await harness.carregarScriptsDaPagina(src => !FORA_DO_TESTE.includes(src));
  const ui = window.cafeteriaAdmin;
  ui.session = { isLoggedIn: true, isAdmin: true, user: { id: 'u1' } };
  const toast = vi.spyOn(ui, 'toast');
  ui.navigateTo('escala');
  await harness.aguardarRender(60);
  return { ui, supabase, toast };
}

async function criarTurno({ colaborador, data, inicio, fim }) {
  harness.clicar('#btn-escala-novo');
  $('#turno-colaborador').value = colaborador;
  $('#turno-data').value = data;
  $('#turno-inicio').value = inicio;
  $('#turno-fim').value = fim;
  harness.clicar('#btn-turno-salvar');
  await harness.aguardarRender(60);
}

const enviar = id => $(id).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

describe('CAF-000154 — escala no Admin (CT01)', () => {
  it('CA01: cria turnos para 6 colaboradores, publica e a grade mostra todos como publicados', async () => {
    const { supabase, toast } = await abrirEscala();
    for (const [i, pessoa] of EQUIPE.entries()) {
      await criarTurno({ colaborador: pessoa.id, data: dia(i), inicio: '14:00', fim: '20:00' });
    }
    expect($$('.escala-turno--planejado')).toHaveLength(6);

    harness.clicar('#btn-escala-publicar');
    harness.clicar('#confirm-ok');
    await harness.aguardarRender(80);

    expect($$('.escala-turno--publicado')).toHaveLength(6);
    expect($$('.escala-turno--planejado')).toHaveLength(0);
    expect(supabase._tables.escala_turnos.every(t => t.status === 'publicado')).toBe(true);
    expect($('#btn-escala-publicar').disabled).toBe(true);
    expect(toast).toHaveBeenCalledWith('Semana publicada', expect.any(String), 'success');
  });

  it('CA02: copiar semana anterior chama o servidor com a semana na tela e mostra os turnos', async () => {
    const copiar = vi.fn((args, tables) => {
      tables.escala_turnos.push(salvo('n1', args.p_destino_inicio, '14:00', '20:00', { status: 'planejado' }));
      return { data: { criados: 1, ignorados: 0 }, error: null };
    });
    const { toast } = await abrirEscala({ handlers: { copiar_semana_escala: copiar } });
    harness.clicar('#btn-escala-copiar');
    await harness.aguardarRender(60);
    expect(copiar.mock.calls[0][0]).toEqual({ p_destino_inicio: SEMANA });
    expect($$('.escala-turno--planejado')).toHaveLength(1);
    expect(toast).toHaveBeenCalledWith('Semana copiada', expect.stringContaining('1 turno(s)'), 'success');
  });

  it('CA03: turno sobreposto é bloqueado antes de gravar', async () => {
    const { supabase, toast } = await abrirEscala({ turnos: [salvo('t1', dia(0), '14:00', '20:00')] });
    await criarTurno({ colaborador: 'c1', data: dia(0), inicio: '19:00', fim: '23:00' });
    expect(supabase._tables.escala_turnos).toHaveLength(1);
    expect(toast).toHaveBeenCalledWith('Turnos sobrepostos', expect.stringContaining('14:00 às 20:00'), 'error');
    expect($('#modal-turno-overlay').classList.contains('open')).toBe(true);
  });

  it('CA04: descanso menor que 11 h alerta sem bloquear', async () => {
    const { supabase, toast } = await abrirEscala({ turnos: [salvo('t1', dia(0), '18:00', '00:30')] });
    await criarTurno({ colaborador: 'c1', data: dia(1), inicio: '08:00', fim: '12:00' });
    expect(supabase._tables.escala_turnos).toHaveLength(2);
    expect(toast).toHaveBeenCalledWith('Atenção à jornada', expect.stringContaining('descanso de 7,5 h'), 'warn', 8000);
    expect($('#escala-alertas').hidden).toBe(false);
    expect($('#escala-alertas').textContent).toContain('mínimo 11 h');
  });

  it('CA05/CA06: sugestão do sábado com a base informada e faixa abaixo destacada', async () => {
    const media = vi.fn(() => ({ data: { espetaculo: true, dias_base: 3, horas: [{ hora: 21, media: 30 }] }, error: null }));
    await abrirEscala({
      turnos: [salvo('t1', dia(5), '18:00', '23:00')],
      config: { pedidos_por_pessoa_hora: 15 },
      handlers: { get_media_pedidos_hora: media }
    });
    $('#escala-sugestao-dia').value = dia(5);
    $('#escala-sugestao-dia').dispatchEvent(new Event('change', { bubbles: true }));
    await harness.aguardarRender(40);

    expect(media.mock.calls.at(-1)[0]).toEqual({ p_data: dia(5), p_semanas: 8 });
    const linha = $('#escala-sugestao-body tr[data-hora="21"]');
    expect(Array.from(linha.children, td => td.textContent.trim())).toEqual(['21h–22h', '30', '2', '1', '⚠️ Faltam 1']);
    expect(linha.classList.contains('escala-faixa--abaixo')).toBe(true);
    expect($('#escala-sugestao-base').textContent).toContain('3 dia(s) com espetáculo');
  });

  it('D03: sem pedidos por pessoa configurado não sugere quantidade', async () => {
    await abrirEscala();
    expect($('#escala-cfg-pedidos').value).toBe('');
    expect($('#escala-cfg-jornada').value).toBe('');
    expect($('#escala-cfg-descanso').value).toBe('11');
    const linha = $('#escala-sugestao-body tr[data-hora="21"]');
    expect(linha.children[2].textContent).toBe('—');
    expect($('#escala-sugestao-base').textContent).toContain('Pedidos por pessoa/hora');
  });

  it('CA08: a gestão aprova o pedido aceito pelo colega', async () => {
    const decidir = vi.fn(() => ({ data: 'aprovada', error: null }));
    await abrirEscala({
      trocas: [{
        id: 'x1', status: 'pendente_gerente', data: dia(2), inicio: '14:00', fim: '20:00', estacao: 'Bar',
        solicitante_nome: '<img src=x onerror=alert(1)>', colega_nome: 'Bia', motivo: null
      }],
      handlers: { decidir_troca_turno: decidir }
    });
    expect($('#escala-trocas img')).toBeNull();
    harness.clicar('[data-escala="aprovar"]');
    await harness.aguardarRender(40);
    expect(decidir.mock.calls[0][0]).toEqual({ p_troca_id: 'x1', p_aprovar: true });
  });

  it('CA09: exporta o CSV das horas do período, sem os cancelados', async () => {
    const { ui } = await abrirEscala({
      turnos: [
        salvo('t1', '2026-12-01', '14:00', '20:00'),
        salvo('t2', '2026-12-02', '14:00', '18:00'),
        salvo('t3', '2026-12-03', '14:00', '18:00', { status: 'cancelado' })
      ]
    });
    const baixar = vi.spyOn(ui, 'downloadCSV').mockImplementation(() => {});
    $('#escala-export-inicio').value = '2026-12-01';
    $('#escala-export-fim').value = '2026-12-31';
    enviar('#form-escala-exportar');
    await harness.aguardarRender(40);
    expect(baixar).toHaveBeenCalledWith('escala_horas_2026-12-01_2026-12-31.csv', expect.stringContaining('Ana;2;10,00'));
  });

  it('RNF01: cargo sem admin.escala não vê o item nem abre a página', async () => {
    const { ui } = await abrirEscala();
    ui.session = { isLoggedIn: true, isAdmin: false, user: { id: 'u2' } };
    ui.permissoes = ['pdv.vender'];
    ui.aplicarPermissoesSidebar();
    expect($('#nav-escala').style.display).toBe('none');
    expect(ui.podeAcessarPagina('escala')).toBe(false);
  });
});

async function abrirMinhaEscala({ turnos, trocas = [], handlers = {}, sessao = { user: { id: 'c1' } } }) {
  const supabase = createSupabaseMock(
    { escala_turnos: turnos },
    {
      rpcHandlers: {
        get_escala_equipe: () => ({
          data: [{ data: dia(2), inicio: '14:00:00', fim: '20:00:00', estacao: 'Bar', nome: 'Bia' }], error: null
        }),
        get_trocas_escala: () => ({ data: trocas, error: null }),
        get_colegas_escala: () => ({ data: [{ id: 'c2', nome: 'Bia' }], error: null }),
        ...handlers
      }
    }
  );
  supabase.auth = {
    getSession: vi.fn(async () => ({ data: { session: sessao } })),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(async () => ({}))
  };
  harness = createPageHarness('minha-escala.html', { supabase });
  await harness.carregarScriptsDaPagina(src => !FORA_DO_TESTE.includes(src));
  await harness.aguardarRender(40);
  return { supabase };
}

describe('CAF-000154 — Minha escala no celular (CT05)', () => {
  const turnos = () => [
    salvo('meu', dia(6), '14:00:00', '20:00:00'),
    salvo('rascunho', dia(6), '08:00:00', '10:00:00', { status: 'planejado' }),
    salvo('alheio', dia(6), '09:00:00', '11:00:00', { colaborador_id: 'c2' })
  ];

  it('CA07: mostra só os próprios turnos publicados e a escala da equipe', async () => {
    await abrirMinhaEscala({ turnos: turnos() });
    expect($$('#meus-turnos li')).toHaveLength(1);
    expect($('#meus-turnos').textContent).toContain('14:00–20:00');
    expect($('#equipe').textContent).toContain('Bia');
    expect($('#app').hidden).toBe(false);
    expect($('#login-screen').hidden).toBe(true);
  });

  it('sem sessão a página pede login e não consulta a escala', async () => {
    await abrirMinhaEscala({ turnos: turnos(), sessao: null });
    expect($('#login-screen').hidden).toBe(false);
    expect($('#app').hidden).toBe(true);
    expect(harness.fromCalls).toEqual([]);
  });

  it('CA08: pede troca indicando um colega', async () => {
    const solicitar = vi.fn(() => ({ data: 'x1', error: null }));
    await abrirMinhaEscala({ turnos: turnos(), handlers: { solicitar_troca_turno: solicitar } });
    harness.clicar('[data-acao="trocar"]');
    await harness.aguardarRender(20);
    $('#troca-colega').value = 'c2';
    $('#troca-motivo').value = ' consulta ';
    enviar('#form-troca');
    await harness.aguardarRender(40);
    expect(solicitar.mock.calls[0][0]).toEqual({ p_turno_id: 'meu', p_colega_id: 'c2', p_motivo: 'consulta' });
    expect($('#aviso').textContent).toContain('enviado');
  });

  it('CA08: o colega aceita o pedido recebido', async () => {
    const responder = vi.fn(() => ({ data: 'pendente_gerente', error: null }));
    await abrirMinhaEscala({
      turnos: turnos(),
      trocas: [{
        id: 'x1', status: 'pendente_colega', turno_id: 't9', data: dia(3), inicio: '14:00', fim: '20:00',
        estacao: 'Bar', solicitante_id: 'c2', solicitante_nome: 'Bia', colega_id: 'c1', colega_nome: 'Ana', motivo: null
      }],
      handlers: { responder_troca_turno: responder }
    });
    harness.clicar('[data-acao="aceitar"]');
    await harness.aguardarRender(40);
    expect(responder.mock.calls[0][0]).toEqual({ p_troca_id: 'x1', p_aceitar: true });
  });

  it('CA11: o login do PDV não consulta a escala; o PDV só tem o atalho', () => {
    expect(lerCodigoFontePDV()).not.toMatch(/escala_turnos|get_escala|escala_config/);
  });
});
