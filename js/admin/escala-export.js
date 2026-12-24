/**
 * Exportação de horas escaladas do módulo de Escala (CAF-000154 / CAF-000137).
 */
import { csvHorasEscaladas, horasPorColaborador } from '../utils/escala-regras.js';

const LOTE = 1000;

export async function turnosDoPeriodo(exigir, sb, inicio, fim) {
  const todos = [];
  for (let de = 0; ; de += LOTE) {
    const lote = await exigir(sb().from('escala_turnos')
      .select('id, data, colaborador_id, inicio, fim, status')
      .gte('data', inicio).lte('data', fim).order('data').order('id').range(de, de + LOTE - 1));
    todos.push(...(lote || []));
    if ((lote || []).length < LOTE) return todos;
  }
}

export async function exportarHorasEscala(e, { admin, porId, exigir, sb, nomes, falha }) {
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
      const linhas = horasPorColaborador(await turnosDoPeriodo(exigir, sb, inicio, fim), { inicio, fim, nomes: nomes() });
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
