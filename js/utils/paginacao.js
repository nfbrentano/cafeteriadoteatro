/**
 * js/utils/paginacao.js
 * CAF-000139 — Controles de paginação das listas do Admin (total sempre visível).
 */
const numero = (v) => v.toLocaleString('pt-BR');

export function renderizarPaginacao(nav, { pagina, porPagina, total, rotulo, aoMudar }) {
  if (!nav) return;
  nav.replaceChildren();
  nav.hidden = !total;
  if (!total) return;

  const paginas = Math.ceil(total / porPagina);
  const info = document.createElement('span');
  info.className = 'paginacao__info';
  info.setAttribute('role', 'status');
  info.textContent = `${numero(pagina * porPagina + 1)}–${numero(Math.min(total, (pagina + 1) * porPagina))} de ${numero(total)} ${rotulo}`
    + ` · página ${numero(pagina + 1)} de ${numero(paginas)}`;

  const botoes = document.createElement('div');
  botoes.className = 'paginacao__botoes';
  [
    ['primeira', '« Primeira', 0],
    ['anterior', '‹ Anterior', pagina - 1],
    ['proxima', 'Próxima ›', pagina + 1],
    ['ultima', 'Última »', paginas - 1]
  ].forEach(([acao, texto, destino]) => {
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'btn btn--ghost';
    botao.dataset.paginacao = acao;
    botao.textContent = texto;
    botao.disabled = destino < 0 || destino >= paginas || destino === pagina;
    botao.addEventListener('click', () => aoMudar(destino));
    botoes.appendChild(botao);
  });

  nav.append(info, botoes);
}
