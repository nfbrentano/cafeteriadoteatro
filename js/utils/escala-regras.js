/**
 * CAF-000154 — Regras da escala da equipe (puras, sem DOM nem banco).
 * Datas 'AAAA-MM-DD' e horários 'HH:MM' são civis de São Paulo; turno com fim
 * menor que o início cruza a meia-noite.
 */

import { exportarParaCsv } from './csv-export.js';

export const DESCANSO_MINIMO_PADRAO = 11;
export const STATUS_PUBLICADOS = ['publicado', 'trocado'];

const DIA_MIN = 24 * 60;

export function minutosDoHorario(horario) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(String(horario || '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export const horaCurta = horario => String(horario || '').slice(0, 5);

/** Número do dia civil: contas de calendário sem depender do fuso do aparelho. */
const numeroDoDia = ymd => Date.parse(`${ymd}T00:00:00Z`) / 86400000;

export function somarDias(ymd, dias) {
  return new Date((numeroDoDia(ymd) + dias) * 86400000).toISOString().slice(0, 10);
}

/** Segunda-feira da semana da data. */
export function inicioDaSemana(ymd) {
  const diaSemana = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  return somarDias(ymd, -((diaSemana + 6) % 7));
}

export const diasDaSemana = segunda => Array.from({ length: 7 }, (_, i) => somarDias(segunda, i));

/** Início e fim do turno em minutos corridos; null quando o turno é inválido. */
export function intervaloDoTurno(turno) {
  const ini = minutosDoHorario(turno?.inicio);
  const fim = minutosDoHorario(turno?.fim);
  const dia = numeroDoDia(turno?.data);
  if (ini === null || fim === null || ini === fim || !Number.isFinite(dia)) return null;
  const base = dia * DIA_MIN;
  return { inicio: base + ini, fim: base + fim + (fim < ini ? DIA_MIN : 0) };
}

export function duracaoHoras(turno) {
  const i = intervaloDoTurno(turno);
  return i ? (i.fim - i.inicio) / 60 : 0;
}

export function turnosSobrepostos(a, b) {
  const x = intervaloDoTurno(a);
  const y = intervaloDoTurno(b);
  return !!x && !!y && x.inicio < y.fim && y.inicio < x.fim;
}

/**
 * RF03: a jornada é o conjunto de turnos do colaborador na mesma data. O descanso
 * é medido entre jornadas (o intervalo entre dois turnos do mesmo dia não conta).
 * Jornada máxima vazia = sem alerta.
 */
export function alertasDeJornada(turnos, { descansoMinimoHoras = DESCANSO_MINIMO_PADRAO, jornadaMaximaHoras = null } = {}) {
  const porPessoa = new Map();
  for (const turno of turnos || []) {
    const intervalo = intervaloDoTurno(turno);
    if (!intervalo || turno.status === 'cancelado') continue;
    if (!porPessoa.has(turno.colaborador_id)) porPessoa.set(turno.colaborador_id, new Map());
    const dias = porPessoa.get(turno.colaborador_id);
    const jornada = dias.get(turno.data) || { data: turno.data, inicio: Infinity, fim: -Infinity, horas: 0 };
    jornada.inicio = Math.min(jornada.inicio, intervalo.inicio);
    jornada.fim = Math.max(jornada.fim, intervalo.fim);
    jornada.horas += (intervalo.fim - intervalo.inicio) / 60;
    dias.set(turno.data, jornada);
  }

  const descanso = Number(descansoMinimoHoras);
  const maxima = jornadaMaximaHoras === null || jornadaMaximaHoras === '' ? null : Number(jornadaMaximaHoras);
  const alertas = [];
  for (const [colaboradorId, dias] of porPessoa) {
    const jornadas = [...dias.values()].sort((a, b) => a.inicio - b.inicio);
    jornadas.forEach((jornada, i) => {
      if (maxima > 0 && jornada.horas > maxima) {
        alertas.push({ tipo: 'jornada', colaboradorId, data: jornada.data, horas: jornada.horas, limite: maxima });
      }
      if (i === 0 || !(descanso > 0)) return;
      const horas = (jornada.inicio - jornadas[i - 1].fim) / 60;
      if (horas < descanso) {
        alertas.push({ tipo: 'descanso', colaboradorId, data: jornada.data, horas, limite: descanso });
      }
    });
  }
  return alertas;
}

/** Pessoas necessárias; sem referência configurada não há sugestão (D03). */
export function pessoasSugeridas(media, pedidosPorPessoaHora) {
  const porPessoa = Number(pedidosPorPessoaHora);
  const pedidos = Number(media);
  if (!(porPessoa > 0) || !(pedidos >= 0)) return null;
  return Math.ceil(Number((pedidos / porPessoa).toFixed(6)));
}

/** Pessoas escaladas por hora do dia: conta quem cobre ao menos metade da faixa. */
export function escaladosPorHora(turnos, data) {
  const base = numeroDoDia(data) * DIA_MIN;
  const faixas = Array.from({ length: 24 }, () => new Set());
  for (const turno of turnos || []) {
    const i = turno.status === 'cancelado' ? null : intervaloDoTurno(turno);
    if (!i) continue;
    for (let hora = 0; hora < 24; hora++) {
      const de = base + hora * 60;
      if (Math.min(i.fim, de + 60) - Math.max(i.inicio, de) >= 30) faixas[hora].add(turno.colaborador_id);
    }
  }
  return faixas.map(pessoas => pessoas.size);
}

/**
 * RF04: uma linha por hora com venda histórica ou gente escalada.
 * @param {{horas?: Array<{hora:number, media:number}>}} historico retorno de get_media_pedidos_hora
 */
export function tabelaSugestao(historico, turnos, data, pedidosPorPessoaHora) {
  const medias = new Map((historico?.horas || []).map(h => [Number(h.hora), Number(h.media)]));
  const escalados = escaladosPorHora(turnos, data);
  const linhas = [];
  for (let hora = 0; hora < 24; hora++) {
    if (!medias.has(hora) && !escalados[hora]) continue;
    const media = medias.get(hora) || 0;
    const sugeridas = historico?.dias_base ? pessoasSugeridas(media, pedidosPorPessoaHora) : null;
    linhas.push({
      hora, media, sugeridas,
      escaladas: escalados[hora],
      abaixo: sugeridas !== null && escalados[hora] < sugeridas
    });
  }
  return linhas;
}

/** RF07: soma dos turnos publicados (ou trocados) que começam dentro do período. */
export function horasPorColaborador(turnos, { inicio, fim, nomes = {} } = {}) {
  const totais = new Map();
  for (const turno of turnos || []) {
    if (!STATUS_PUBLICADOS.includes(turno.status)) continue;
    if ((inicio && turno.data < inicio) || (fim && turno.data > fim)) continue;
    const linha = totais.get(turno.colaborador_id)
      || { colaboradorId: turno.colaborador_id, nome: nomes[turno.colaborador_id] || 'Sem nome', turnos: 0, minutos: 0 };
    linha.turnos += 1;
    linha.minutos += Math.round(duracaoHoras(turno) * 60);
    totais.set(turno.colaborador_id, linha);
  }
  return [...totais.values()]
    .map(({ minutos, ...linha }) => ({ ...linha, horas: minutos / 60 }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

const dataBR = ymd => String(ymd).split('-').reverse().join('/');

export function csvHorasEscaladas(linhas, { inicio, fim }) {
  const colunas = [
    { key: 'nome', label: 'Colaborador' },
    { key: 'turnos', label: 'Turnos' },
    { key: 'horas', label: 'Horas escaladas' },
    { key: 'inicio', label: 'De' },
    { key: 'fim', label: 'Até' }
  ];
  const dados = linhas.map(l => ({
    nome: l.nome,
    turnos: l.turnos,
    horas: l.horas.toFixed(2).replace('.', ','),
    inicio: dataBR(inicio),
    fim: dataBR(fim)
  }));
  return exportarParaCsv(colunas, dados, { separator: ';', includeBom: false });
}
